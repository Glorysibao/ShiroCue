import { SharedSchedules } from './shared-schedules'
import type { AttachmentStore } from './attachments'
import { readSharedQuota } from './shared-quota'
import { localEndpoint } from './local-client'
import { version } from '../common/brand'
import { Catalog } from './catalog'
import { ExternalController, unknownExternal } from './external'
import type { Endpoint } from './local-client'
import { Executor } from './executor'
import { Monitor } from './monitor'
import { Store } from './store'
import type { Port } from './rpc'
import {
  active,
  waiting,
  summarize,
  type Action,
  type Details,
  type Run,
  type Snapshot,
  type Plan,
  type StopCause,
} from '../common/types'
import { canStart, errorText } from './quota'
import { requireThat, id, checkPrefs, choice, num } from './validate'

export type Hooks = {
  changed?: () => void
  notify?: (title: string, text: string) => void
  launch?: (enabled: boolean) => void
  autoConnect?: () => Promise<Endpoint>
  rememberEndpoint?: (endpoint: Endpoint) => void
  link?: (target: 'desktop' | 'terminal') => Promise<Endpoint>
  fail?: (message: string) => void
}
export class Engine {
  readonly shared: SharedSchedules
  readonly external: ExternalController
  readonly catalog: Catalog
  readonly executor: Executor
  readonly monitor: Monitor
  private interval?: NodeJS.Timeout
  private dispatching = false
  private closed = false
  private quitting = false
  private lastAuto = -Infinity
  private checkedCycle = -1
  private nextPoll = 0
  private initialized = false
  private readonly change = () => {
    if (!this.closed) this.hooks.changed?.()
  }
  private readonly notify = (title: string, text: string) => {
    if (!this.closed && this.db.prefs.notify) this.hooks.notify?.(title, text)
  }
  constructor(
    readonly db: Store,
    readonly port: Port,
    private hooks: Hooks = {},
    readonly now: () => number = Date.now,
    attachments?: AttachmentStore,
  ) {
    this.catalog = new Catalog(db, now, attachments)
    this.external = new ExternalController(
      this.change,
      () => new Set(db.open().flatMap((r) => (r.threadId ? [r.threadId] : []))),
      now,
    )
    this.shared = new SharedSchedules(db, this.external, this.change, now, attachments)
    this.monitor = new Monitor(db, port, this.change, now, () =>
      readSharedQuota(() => this.external.scheduleConnection()?.client),
    )
    this.executor = new Executor(
      db,
      port,
      this.catalog,
      this.monitor,
      { changed: this.change, notify: this.notify, checkDue: () => this.deadlines() },
      now,
      attachments,
    )
  }
  async start(ticking = true) {
    if (this.initialized) return
    this.initialized = true
    this.shared.recover()
    const d = this.db
    d.transaction(() => {
      for (const p of d.all('stop_plans')) {
        if (p.status === 'fired' && p.externalResult?.state === 'checking') {
          p.externalResult = unknownExternal('上次退出时尚未确认，未重复发送中断。')
          d.put('stop_plans', p)
        }
      }
      for (const r of d.open().filter((r) => active.includes(r.state))) {
        if (r.state === 'preparing' && !r.stopCause) {
          d.put('task_runs', {
            ...r,
            state: 'queued',
            startedAt: undefined,
            reason: '尚未提交，重启后重新排队',
          })
        } else {
          d.put('task_runs', {
            ...r,
            state: 'uncertain',
            requests: [],
            reason: '应用重启，等待核实上次执行状态',
          })
          d.log(r.id, this.now(), 'state', '重启后保留项目占用，未重复提交')
        }
      }
    })
    this.deadlines()
    if (ticking)
      this.interval = setInterval(() => {
        try {
          this.tick()
        } catch (e) {
          this.fail(e)
        }
      }, 250)
    await this.monitor.refresh()
    if (this.closed) return
    if (!['changed', 'signedOut', 'unknown'].includes(this.monitor.quota.state)) {
      for (const r of d.open().filter((r) => r.state === 'uncertain')) void this.executor.reconcile(r.id)
    }
    this.tick()
  }
  private fail(e: unknown) {
    this.hooks.fail?.(errorText(e))
  }
  private handlePlan(p: Plan) {
    for (const id of p.cancelled) void this.executor.drain(id)
    for (const runId of p.interrupted) {
      const r = this.db.must('task_runs', runId)
      if (r.state === 'uncertain') void this.executor.reconcile(runId)
      else void this.executor.interrupt(runId)
    }
    if (p.external) {
      void this.external
        .run(p.external, p.when)
        .then((result) => {
          if (this.closed) return
          this.db.put('stop_plans', { ...p, externalResult: result })
          this.notify(p.immediate ? '外部任务' : '外部任务定时停止', result.message)
          this.change()
        })
        .catch((e) => this.fail(e))
    }
    const scope = p.scope === 'all' ? '全部白铃任务' : p.taskIds.length + ' 项指定任务'
    if (p.scope === 'all' || p.taskIds.length)
      this.notify(
        '定时停止已触发',
        scope + ' · 请求中断 ' + p.interrupted.length + ' 项，取消 ' + p.cancelled.length + ' 项',
      )
    this.change()
  }
  deadlines() {
    if (this.closed) return
    const now = this.now()
    this.catalog.fire(now).forEach((p) => this.handlePlan(p))
    for (const r of this.db.open()) {
      if (!active.includes(r.state) || r.state === 'uncertain') continue
      if (r.stopCause) {
        if (r.stopAt != null && now - r.stopAt >= 2500 && this.executor.hasWorker(r.id)) {
          void this.executor.hardDeadline(r.id)
          continue
        }
        if (r.stopAt != null && now - r.stopAt >= 25000 && r.state === 'stopping') {
          const note = '未及时收到中断确认，保留项目占用。'
          this.db.put('task_runs', { ...r, state: 'uncertain', reason: note })
          this.db.log(r.id, now, 'error', note)
          this.change()
          void this.executor.reconcile(r.id, false)
        }
        continue
      }
      if (r.startedAt != null && r.task.timeout > 0 && now - r.startedAt >= r.task.timeout * 60000)
        this.stop(r, 'timeout')
      else if (r.requests.length && now - r.requests[0].time >= this.db.prefs.waitMinutes * 60000)
        this.stop(r, 'attention')
    }
  }
  private stop(r: Run, cause: StopCause) {
    const updated = this.db.transaction(() => this.catalog.markStop(r, cause))
    if (updated?.state === 'uncertain') void this.executor.reconcile(r.id)
    else if (updated?.state === 'stopping') void this.executor.interrupt(r.id)
    else if (updated?.state === 'cancelled') void this.executor.drain(r.id)
    this.change()
  }
  private runnable(now: number) {
    const d = this.db,
      pref = d.prefs,
      open = d.open(),
      busy = open.filter((r) => active.includes(r.state))
    if (busy.length >= pref.concurrency) return false
    const projects = d.all('projects')
    return open.some(
      (r) =>
        waiting.includes(r.state) &&
        r.readyAt <= now &&
        (r.state !== 'waiting' || this.monitor.quota.cycle > (r.recoveryCycle ?? 0)) &&
        ((r.origin === 'manual' && r.state === 'queued') || !pref.paused) &&
        !busy.some((x) => x.projectId === r.projectId) &&
        projects.some((p) => p.id === r.projectId && !p.paused),
    )
  }
  tick() {
    if (this.closed) return
    this.deadlines()
    this.executor.flush()
    if (this.quitting || !this.initialized) return
    const now = this.now()
    if (now < this.nextPoll && this.monitor.quota.checked <= now) return
    this.nextPoll = now + 500
    void this.shared.tick().catch((e) => this.fail(e))
    this.monitor.checkClock(now)
    const q = this.monitor.quota
    if (now >= q.nextCheck || q.checked > now) {
      void this.monitor.refresh().catch((e) => this.fail(e))
      return
    }
    if (!canStart(q, this.db.prefs.reserve, now)) return
    if (now - this.lastAuto >= 1500 || this.checkedCycle !== q.cycle || this.lastAuto > now) {
      this.lastAuto = now
      this.checkedCycle = q.cycle
      const count = this.db.open().length
      this.db.transaction(() => this.catalog.automatic(q.cycle))
      if (this.db.open().length !== count) this.change()
    }
    if (!this.dispatching && this.runnable(now)) void this.dispatch().catch((e) => this.fail(e))
  }
  private async dispatch() {
    if (this.dispatching || this.closed || this.quitting) return
    this.dispatching = true
    try {
      // A short burst shares one verified snapshot. Stale values never release the queue.
      if (this.now() - this.monitor.quota.checked >= 8000) await this.monitor.refresh()
      if (this.closed || this.quitting) return
      this.deadlines()
      const d = this.db,
        q = this.monitor.quota
      if (!canStart(q, d.prefs.reserve, this.now())) return
      for (const r of d.open()) {
        if (
          r.state === 'waiting' &&
          q.cycle > (r.recoveryCycle ?? 0) &&
          !d.prefs.paused &&
          q.checked >= r.readyAt &&
          !d.must('projects', r.projectId).paused
        )
          void this.executor.resumeWaiting(r.id)
      }
      while (!this.quitting && canStart(this.monitor.quota, d.prefs.reserve, this.now())) {
        this.deadlines()
        const r = this.catalog.claim(this.now())
        if (!r) break
        this.change()
        void this.executor.start(r).catch((e) => this.fail(e))
      }
    } finally {
      this.dispatching = false
    }
  }
  async wake() {
    if (this.closed) return
    this.deadlines()
    this.monitor.invalidate('正在重新确认额度')
    this.nextPoll = 0
    await this.monitor.refresh()
    this.tick()
  }
  async action(a: Action): Promise<string | undefined> {
    requireThat(a && typeof a === 'object' && !this.closed && !this.quitting, '应用正在退出。')
    this.deadlines()
    const d = this.db,
      c = this.catalog
    if (a.type === 'scheduleShared') return this.shared.add(a)
    if (a.type === 'cancelSharedSchedule') { this.shared.cancel(a.id); return }
    if (a.type === 'editSharedSchedule') { this.shared.edit(a); return }
    if (a.type === 'undoSharedSchedule') { this.shared.undo(a.id); return }
    if (a.type === 'archiveSharedSchedule' || a.type === 'restoreSharedSchedule') {
      this.shared.archive(a.id, a.type === 'archiveSharedSchedule')
      return
    }
    if (a.type === 'refresh') await this.monitor.refresh()
    else if (a.type === 'autoConnectCodex') {
      const connect = this.hooks.autoConnect
      requireThat(connect, '当前环境不支持一键接入。')
      if (!this.external.state.owner) await this.external.connect(connect)
    } else if (a.type === 'connectExternal') {
      const endpoint = a.address === undefined ? { port: a.port, token: a.token } : localEndpoint(a.address, a.token)
      await this.external.connect(async () => endpoint)
      this.hooks.rememberEndpoint?.(endpoint)
    } else if (a.type === 'launchLinked' || a.type === 'launchTerminal') {
      const launch = this.hooks.link
      requireThat(launch, '当前环境不支持联动启动。')
      await this.external.connect(() => launch(a.type === 'launchLinked' ? 'desktop' : 'terminal'))
    } else if (a.type === 'disconnectExternal') {
      this.external.disconnect()
      this.monitor.clearSharedQuota()
    }
    else if (a.type === 'refreshExternal') await this.external.refresh()
    else if (a.type === 'scanExternal') this.external.scan()
    else if (a.type === 'acceptAccount') {
      this.monitor.accept()
      await this.monitor.refresh()
    } else if (a.type === 'reconcile') await this.executor.reconcile(id(a.id))
    else if (a.type === 'stop') {
      const r = d.must('task_runs', id(a.id))
      requireThat(r.endedAt == null && !r.stopCause, '本次执行已经结束或已请求停止。')
      this.stop(r, 'manual')
    } else {
      const result = d.transaction(() => {
        switch (a.type) {
          case 'workspace':
            return c.workspace(a.name, a.id)
          case 'project':
            return c.project(a.data)
          case 'projectPause':
            c.pause(a.id, a.value)
            break
          case 'task': {
            const taskId = c.task(a.data)
            if (a.run === true) c.enqueue(taskId)
            return taskId
          }
          case 'enabled':
            c.enable(a.id, a.value)
            break
          case 'resetThread':
            c.resetThread(a.id)
            break
          case 'removeProject':
            c.remove('projects', a.id)
            break
          case 'removeTask':
            c.remove('tasks', a.id)
            break
          case 'move':
            c.reorder(a.id, a.delta)
            break
          case 'order':
            c.reorder(a.id, id(a.before))
            break
          case 'enqueue':
            return c.enqueue(a.id)
          case 'editRunPrompt':
            c.editRunPrompt(a.id, a.prompt, a.attachments)
            break
          case 'cancelQueuedRun':
            c.cancelQueuedRun(a.id)
            break
          case 'undoQueuedRun':
            c.undoQueuedRun(a.id)
            break
          case 'archiveRun':
            c.archiveRun(a.id, a.value)
            break
          case 'plan':
            return c.savePlan({
              ...a.data,
              external: a.data.external ? this.external.validate(a.data.external) : undefined,
            })
          case 'stopExternal': {
            const external = this.external.validate(a.external)
            requireThat(!external.all, '立即停止需要选择具体的执行。')
            return c.savePlan(
              { external, scope: 'selected', taskIds: [], cancelQueued: false, pause: false, when: this.now() },
              true,
            )
          }
          case 'cancelPlan':
            c.cancelPlan(a.id)
            break
          case 'resolve':
            this.executor.resolve(id(a.id))
            break
          case 'respond':
            id(a.id)
            this.executor.respond(a)
            break
          case 'verify': {
            const r = d.must('task_runs', id(a.id))
            requireThat(r.endedAt != null, '执行结束后才能记录验证结果。')
            const verification = choice(a.value, ['none', 'passed', 'failed'] as const)
            d.put('task_runs', { ...r, verification })
            d.log(
              r.id,
              this.now(),
              'state',
              '用户标记验证结果 · ' + { none: '未验证', passed: '通过', failed: '未通过' }[verification],
            )
            break
          }
          case 'prefs': {
            const old = d.prefs,
              p = checkPrefs({ ...old, ...a.data })
            if (p.launch !== old.launch) this.hooks.launch?.(p.launch)
            d.set('prefs', p)
            break
          }
          default:
            throw Error('不支持此操作。')
        }
      })
      this.change()
      this.nextPoll = 0
      this.lastAuto = -Infinity
      this.tick()
      return result
    }
    if ((a.type === 'autoConnectCodex' || a.type === 'connectExternal') && this.monitor.quota.state === 'unknown')
      await this.monitor.refresh()
    this.change()
    this.nextPoll = 0
    this.tick()
  }
  snapshot(): Snapshot {
    const d = this.db
    return {
      external: this.external.state,
      sharedSchedules: this.shared.snapshot(),
      prefs: d.prefs,
      quota: this.monitor.quota,
      sharedQuota: this.monitor.sharedQuota?.fromConnection && !this.external.scheduleConnection()
        ? undefined : this.monitor.sharedQuota,
      workspaces: d.all('workspaces'),
      projects: d.all('projects'),
      tasks: d.all('tasks').sort((a, b) => a.position - b.position),
      plans: d
        .all('stop_plans')
        .map((p) => {
          if (p.status === 'fired') {
            const states = p.interrupted.map((runId) => d.get('task_runs', runId)?.state)
            const stopped = states.filter((s) => s === 'stopped').length,
              completed = states.filter((s) => s === 'completed').length,
              failed = states.filter((s) => s === 'failed').length
            p.result = { stopped, completed, failed, unconfirmed: states.length - stopped - completed - failed }
          }
          return p
        })
        .sort((a, b) => a.when - b.when),
      runs: [...d.open(), ...d.history()].map(summarize),
      historyCount: d.historyCount(),
      archivedHistoryCount: d.historyCount(true),
      paths: { database: d.file, cli: this.port.path },
      version,
    }
  }
  detail(runId: string): Details {
    return { run: this.db.must('task_runs', id(runId)), events: this.db.events(runId) }
  }
  history(offset: number, archived = false) {
    return this.db.history(num(offset, 0, 10000000, '页码'), archived === true).map(summarize)
  }
  get running() {
    return this.db.open().filter((r) => active.includes(r.state) && r.state !== 'uncertain')
  }
  async shutdown() {
    if (this.closed || this.quitting) return
    this.quitting = true
    this.shared.close()
    this.deadlines()
    for (const r of this.running) this.stop(r, 'quit')
    const end = Date.now() + 10000
    while (this.running.length && Date.now() < end) await new Promise((r) => setTimeout(r, 100))
    this.close()
  }
  close() {
    if (this.closed) return
    clearInterval(this.interval)
    this.shared.close()
    this.executor.close()
    this.monitor.close()
    this.closed = true
    this.external.disconnect()
    this.port.close()
    this.db.close()
  }
}
