import { randomUUID } from 'node:crypto'
import {
  type ProjectDraft,
  type TaskDraft,
  type PlanDraft,
  type Run,
  type Origin,
  type Plan,
  active,
  waiting,
  type StopCause,
  causes,
} from '../common/types'
import { Store } from './store'
import type { AttachmentStore } from './attachments'
import { checkProject, checkTask, checkPlan, flag, id, requireThat, field, choice } from './validate'

export class Catalog {
  constructor(
    readonly db: Store,
    readonly time: () => number = Date.now,
    readonly attachments?: AttachmentStore,
  ) {}
  workspace(name: string, existing?: string) {
    const d = this.db,
      label = field(name, '工作区名称', 60)
    const old = existing ? d.must('workspaces', id(existing)) : undefined
    requireThat(!d.all('workspaces').some((w) => w.id !== existing && w.name === label), '工作区名称已存在。')
    return d.put('workspaces', {
      id: old?.id || randomUUID(),
      name: label,
      created: old?.created ?? this.time(),
    }).id
  }
  project(data: ProjectDraft) {
    const d = this.db,
      values = checkProject(data),
      old = data.id ? d.must('projects', id(data.id)) : undefined
    d.must('workspaces', values.workspace)
    requireThat(
      !d.all('projects').some((p) => p.id !== old?.id && p.path.toLowerCase() === values.path.toLowerCase()),
      '该目录已添加到工作区。',
    )
    if (old && old.path !== values.path) {
      requireThat(!d.open().some((r) => r.projectId === old.id), '请先结束该项目的任务，再更换目录。')
      for (const t of d.all('tasks').filter((t) => t.project === old.id))
        d.put('tasks', { ...t, threadId: undefined })
    }
    return d.put('projects', {
      ...values,
      id: old?.id || randomUUID(),
      created: old?.created ?? this.time(),
      lastClaim: old?.lastClaim ?? 0,
    }).id
  }
  task(data: TaskDraft) {
    const d = this.db,
      values = checkTask(data),
      old = data.id ? d.must('tasks', id(data.id)) : undefined
    d.must('projects', values.project)
    requireThat(!old || old.project === values.project, '无法变更任务所属项目。')
    const list = d.all('tasks').filter((t) => t.project === values.project)
    requireThat(
      !list.some((t) => t.id !== old?.id && t.title === values.title),
      '项目里已有同名任务，请换一个名称。',
    )
    const cycle = d.meta('limits')?.cycle ?? 0
    const changed = !old || !old.enabled || old.trigger !== values.trigger || old.repeat !== values.repeat
    requireThat(data.attachments === undefined || this.attachments, '附件服务暂不可用。')
    const attachments = data.attachments === undefined ? old?.attachments : this.attachments?.validate(data.attachments)
    return d.put('tasks', {
      ...values,
      attachments,
      id: old?.id || randomUUID(),
      created: old?.created ?? this.time(),
      revision: (old?.revision ?? 0) + 1,
      position: old?.position ?? Math.max(0, ...list.map((t) => t.position)) + 1,
      threadId: values.session === 'reuse' ? old?.threadId : undefined,
      armed: (old?.armed ?? 0) + (changed ? 1 : 0),
      lastCycle: changed ? (values.trigger === 'available' ? cycle - 1 : cycle) : old.lastCycle,
    }).id
  }
  enable(taskId: string, value: boolean) {
    const t = this.db.must('tasks', id(taskId))
    if (t.enabled === flag(value)) return
    const cycle = this.db.meta('limits')?.cycle ?? 0
    this.db.put('tasks', {
      ...t,
      enabled: value,
      armed: t.armed + 1,
      lastCycle: t.trigger === 'available' ? cycle - 1 : cycle,
    })
  }
  pause(projectId: string, value: boolean) {
    const p = this.db.must('projects', id(projectId))
    this.db.put('projects', { ...p, paused: flag(value) })
  }
  resetThread(taskId: string) {
    const t = this.db.must('tasks', id(taskId))
    requireThat(!this.db.open().some((r) => r.taskId === taskId), '请先结束这项任务。')
    this.db.put('tasks', { ...t, threadId: undefined })
  }
  reorder(taskId: string, target: string | number) {
    const t = this.db.must('tasks', id(taskId))
    const tasks = this.db
      .all('tasks')
      .filter((x) => x.project === t.project)
      .sort((a, b) => a.position - b.position)
    const index = tasks.findIndex((x) => x.id === t.id)
    const other =
      typeof target === 'string' ? tasks.findIndex((x) => x.id === target) : index + choice(target, [-1, 1])
    if (other < 0 || other >= tasks.length || other === index) return
    tasks.splice(index, 1)
    tasks.splice(other, 0, t)
    tasks.forEach((row, i) => this.db.put('tasks', { ...row, position: i + 1 }))
  }
  remove(kind: 'projects' | 'tasks', rowId: string) {
    id(rowId)
    const ids =
      kind === 'tasks'
        ? [rowId]
        : this.db
            .all('tasks')
            .filter((t) => t.project === rowId)
            .map((t) => t.id)
    requireThat(!this.db.open().some((r) => ids.includes(r.taskId)), '请先结束或取消相关任务。')
    requireThat(
      !this.db.all('stop_plans').some((p) => p.status === 'pending' && p.taskIds.some((t) => ids.includes(t))),
      '请先在定时停止中修改或撤销关联计划。',
    )
    ids.forEach((t) => this.db.remove('tasks', t))
    if (kind === 'projects') this.db.remove('projects', rowId)
  }
  savePlan(data: PlanDraft, immediate = false) {
    const now = this.time(),
      values = immediate ? checkPlan({ ...data, when: now }, now - 1) : checkPlan(data, now)
    const old = data.id ? this.db.must('stop_plans', id(data.id)) : undefined
    requireThat(!old || (old.status === 'pending' && old.when > now), '这条计划已触发或已撤销。')
    const names = values.taskIds.map((taskId) => {
      const t = this.db.must('tasks', taskId),
        p = this.db.must('projects', t.project)
      return p.name + ' / ' + t.title
    })
    return this.db.put('stop_plans', {
      ...values,
      names,
      immediate: immediate || undefined,
      id: old?.id || randomUUID(),
      created: old?.created ?? now,
      status: 'pending',
      interrupted: [],
      cancelled: [],
      held: 0,
    }).id
  }
  cancelPlan(planId: string) {
    const plan = this.db.must('stop_plans', id(planId))
    requireThat(plan.status === 'pending' && plan.when > this.time(), '这条计划已触发或已撤销。')
    this.db.put('stop_plans', { ...plan, status: 'cancelled', processedAt: this.time() })
  }
  enqueue(taskId: string, origin: Origin = 'manual', key?: string, previous?: Run) {
    const d = this.db,
      t = d.must('tasks', id(taskId)),
      p = d.must('projects', t.project),
      now = this.time()
    requireThat(!d.open().some((r) => r.taskId === taskId), '这项任务已在队列中。')
    const runId = randomUUID()
    if (key && !d.reserve(key, runId, now)) return
    const retry = origin === 'retry',
      resume = origin === 'resume'
    const attempt = retry ? (previous?.attempt ?? 0) + 1 : 0
    const cycle = d.meta('limits')?.cycle ?? 0
    const run: Run = {
      id: runId,
      taskId: t.id,
      projectId: p.id,
      task: previous?.task ?? t,
      project: previous?.project ?? p,
      state: 'queued',
      origin,
      queuedAt: now,
      readyAt: now + (retry ? 15000 * attempt : 0),
      reason: retry ? '等待有限重试' : resume ? '等待续接会话' : '等待调度',
      continuedFrom: previous?.id,
      attempt,
      response: '',
      changed: [],
      requests: [],
      verification: 'none',
      threadId: resume ? previous?.threadId : t.session === 'reuse' ? t.threadId : undefined,
      accountKey: d.meta('account'),
      recoveryCycle: cycle,
    }
    d.put('task_runs', run)
    d.log(run.id, now, 'state', run.reason)
    if (origin === 'automatic' || (origin === 'manual' && t.enabled && t.trigger === 'available')) {
      d.put('tasks', { ...t, lastCycle: cycle, enabled: t.repeat && t.enabled })
    }
    return run.id
  }
  automatic(cycle: number) {
    const d = this.db
    if (d.prefs.paused) return
    const projects = d.all('projects'),
      busy = new Set(d.open().map((r) => r.taskId))
    for (const t of d.all('tasks')) {
      if (!t.enabled || busy.has(t.id) || t.trigger === 'manual' || t.lastCycle >= cycle) continue
      const project = projects.find((p) => p.id === t.project)
      if (!project || project.paused) continue
      this.enqueue(t.id, 'automatic', [d.meta('account'), t.id, t.armed, cycle].join('/'))
    }
  }
  // Persist intent in the same transaction as the schedule. The RPC comes after COMMIT.
  markStop(run: Run, cause: StopCause, at = this.time()) {
    if (run.endedAt || run.stopCause) return
    const unsubmitted = waiting.includes(run.state) || run.state === 'preparing'
    const reason = causes[cause] + (unsubmitted ? ' · 提交前已取消' : ' · 等待 Codex 确认')
    const next: Run = {
      ...run,
      reason,
      state: unsubmitted ? 'cancelled' : run.state === 'uncertain' ? 'uncertain' : 'stopping',
      stopCause: cause,
      stopAt: at,
      endedAt: unsubmitted ? at : undefined,
    }
    this.db.put('task_runs', next)
    this.db.log(run.id, at, 'stop', reason)
    return next
  }
  editRunPrompt(runId: string, prompt: string, attachments: unknown) {
    const r = this.db.must('task_runs', id(runId))
    requireThat(waiting.includes(r.state), '只能编辑尚未派发的任务。')
    requireThat(this.attachments || attachments === undefined, '附件服务不可用。')
    this.db.put('task_runs', {
      ...r,
      task: {
        ...r.task,
        prompt: field(prompt, '提示词', 12000),
        attachments: attachments === undefined ? r.task.attachments : this.attachments?.validate(attachments),
      },
    })
    this.db.log(r.id, this.time(), 'state', '已更新排队提示词')
  }
  cancelQueuedRun(runId: string) {
    const r = this.db.must('task_runs', id(runId))
    requireThat(r.state === 'queued' || r.state === 'waiting', '只能取消尚未派发的任务。')
    this.markStop({ ...r, cancelledQueue: { state: r.state, reason: r.reason } }, 'manual')
  }
  undoQueuedRun(runId: string) {
    const d = this.db
    const r = d.must('task_runs', id(runId))
    const previous = r.cancelledQueue
    requireThat(r.state === 'cancelled' && previous, '这项取消已无法撤销。')
    const task = d.must('tasks', r.taskId)
    const project = d.must('projects', r.projectId)
    requireThat(task.project === r.projectId && project.path === r.project.path, '任务的项目目录已变更。')
    requireThat(!d.open().some((open) => open.taskId === task.id), '这项任务已在队列中。')
    d.put('task_runs', {
      ...r, ...previous, cancelledQueue: undefined, endedAt: undefined, stopCause: undefined, stopAt: undefined,
    })
    d.log(r.id, this.time(), 'state', '已撤销取消')
  }
  archiveRun(runId: string, archived: boolean) {
    const r = this.db.must('task_runs', id(runId))
    requireThat(r.endedAt != null && r.state !== 'cancelled', '只能归档已结束的执行记录。')
    this.db.put('task_runs', { ...r, archivedAt: flag(archived) ? r.archivedAt ?? this.time() : undefined })
  }
  fire(now = this.time()): Plan[] {
    const d = this.db
    if (!d.due(now).length) return []
    return d.transaction(() => {
      const result: Plan[] = []
      for (const plan of d.due(now)) {
        const match = (taskId: string) => plan.scope === 'all' || plan.taskIds.includes(taskId)
        if (plan.pause) {
          if (plan.scope === 'all') {
            d.set('prefs', { ...d.prefs, paused: true })
            plan.held = 1
          } else
            for (const taskId of plan.taskIds) {
              const t = d.get('tasks', taskId)
              if (t?.enabled && t.trigger !== 'manual') {
                this.enable(t.id, false)
                plan.held++
              }
            }
        }
        for (const r of d.open()) {
          if (!match(r.taskId) || r.stopCause || (!plan.cancelQueued && waiting.includes(r.state))) continue
          const next = this.markStop(r, 'schedule', now)
          if (next) (next.state === 'cancelled' ? plan.cancelled : plan.interrupted).push(r.id)
        }
        plan.processedAt = now
        plan.status = 'fired'
        if (plan.external) plan.externalResult = { state: 'checking', message: '正在核对外部任务', entries: [] }
        d.put('stop_plans', plan)
        result.push(plan)
      }
      return result
    })
  }
  // Project priority ages by one level per two missed rounds. Equal tiers rotate.
  claim(now = this.time()): Run | undefined {
    const d = this.db
    return d.transaction(() => {
      if (d.due(now).length) return
      const prefs = d.prefs,
        open = d.open(),
        running = open.filter((r) => active.includes(r.state))
      if (running.length >= prefs.concurrency) return
      const tasks = d.all('tasks'),
        projects = d.all('projects')
      const serial = d.meta('serial') ?? 0
      const candidates = projects.flatMap((p) => {
        if (p.paused || running.some((r) => r.projectId === p.id)) return []
        const ready = open.filter(
          (r) =>
            r.projectId === p.id &&
            r.state === 'queued' &&
            r.readyAt <= now &&
            (r.origin === 'manual' || !prefs.paused),
        )
        const order = (run: Run) => tasks.find((t) => t.id === run.taskId)?.position ?? run.task.position
        const score = (r: Run) => r.task.priority + Math.max(0, Math.floor((now - r.queuedAt) / 1800000))
        ready.sort((a, b) => score(b) - score(a) || order(a) - order(b) || a.queuedAt - b.queuedAt)
        return ready.length
          ? [
              {
                p,
                r: ready[0],
                weight: p.priority + Math.floor((serial - p.lastClaim) / Math.max(projects.length, 2)),
              },
            ]
          : []
      })
      candidates.sort(
        (a, b) => b.weight - a.weight || a.p.lastClaim - b.p.lastClaim || a.r.queuedAt - b.r.queuedAt,
      )
      if (!candidates.length) return
      const { p, r } = candidates[0]
      // A queued automatic task (including a quota continuation) can span
      // several resets. Its actual start uses the latest available cycle.
      // Do not mark a fresh trigger the user explicitly armed in the interim.
      if (r.origin !== 'manual') {
        const t = tasks.find((t) => t.id === r.taskId)
        const cycle = d.meta('limits')?.cycle ?? 0
        if (t?.enabled && t.trigger !== 'manual' && t.armed === r.task.armed && t.lastCycle < cycle)
          d.put('tasks', { ...t, lastCycle: cycle })
      }
      const next: Run = {
        ...r,
        state: 'preparing',
        startedAt: now,
        reason: '正在连接项目会话',
        accountKey: d.meta('account'),
      }
      d.set('serial', serial + 1)
      d.put('projects', { ...p, lastClaim: serial + 1 })
      d.put('task_runs', next)
      d.log(r.id, now, 'state', next.reason)
      return next
    })
  }
}
