import { active, causes, type Run, type State, type Action, type Request, type Question } from '../common/types'
import { Store } from './store'
import { Port, Reply, RpcError, requestId } from './rpc'
import { Monitor } from './monitor'
import { Catalog } from './catalog'
import { textPrompt, type AttachmentStore } from './attachments'
import { errorText, canStart, isUsageError } from './quota'
import { dirPath, field, requireThat } from './validate'

type Hooks = { changed: () => void; notify: (title: string, detail: string) => void; checkDue: () => void }
const noEnd = (r: Run | undefined): r is Run => !!r && r.endedAt == null
export class Executor {
  private handlers = new Map<string, { runId: string; reply: Reply }>()
  private interrupts = new Set<string>()
  // A very short turn can finish before turn/start's response reaches us.
  // Keep at most four candidates for each pending receipt. Never guess an ID.
  private earlyCompletions = new Map<string, Map<string, any>>()
  private reconciling = new Set<string>()
  private fragments = new Map<string, string>()
  private workers = new Map<string, Port>()
  private settling = new Set<string>()
  private draining = new Map<string, Promise<boolean>>()
  private drainedBad = new Set<string>()
  private closed = false
  constructor(
    private d: Store,
    private port: Port,
    private cat: Catalog,
    private monitor: Monitor,
    private hooks: Hooks,
    private now: () => number,
    private attachments?: AttachmentStore,
  ) {
    port.notice = (method, p) => this.notice(method, p)
    port.request = (method, p, reply) => this.onRequest(method, p, reply)
    port.disconnected = (why) => this.lost(why)
  }
  private get(id: string) {
    return this.closed ? undefined : this.d.get('task_runs', id)
  }
  private allocate(id: string) {
    if (!this.port.createWorker) return this.port
    const worker = this.port.createWorker()
    this.workers.set(id, worker)
    worker.notice = (method, p) => {
      if (!this.closed && this.workers.get(id) === worker) this.port.notice(method, p)
    }
    worker.request = (method, p, reply) => {
      if (this.workers.get(id) === worker) this.port.request(method, p, reply)
      else reply('该任务已经结束。', true)
    }
    worker.disconnected = (why) => {
      if (this.workers.get(id) !== worker || this.settling.has(id)) return
      const r = this.get(id)
      if (noEnd(r) && r.state !== 'preparing') this.uncertain(id, why + '，请核实会话状态。')
      void this.drain(id)
    }
    return worker
  }
  hasWorker(id: string) {
    return this.workers.has(id) || this.draining.has(id)
  }
  drain(id: string): Promise<boolean> {
    const current = this.draining.get(id)
    if (current) return current
    const worker = this.workers.get(id)
    if (!worker) return Promise.resolve(!this.drainedBad.has(id))
    this.workers.delete(id)
    const drain = (worker.drain ? worker.drain() : Promise.resolve(false))
      .catch(() => false)
      .then((ok) => {
        this.draining.delete(id)
        if (!ok) this.drainedBad.add(id)
        if (!this.closed) {
          this.d.log(
            id,
            this.now(),
            ok ? 'state' : 'error',
            ok ? 'Windows 已确认本次运行的进程树已退出' : '未确认本次运行的全部子进程已退出',
          )
        }
        return ok
      })
    this.draining.set(id, drain)
    return drain
  }
  async hardDeadline(id: string) {
    if (this.settling.has(id) || !this.workers.has(id)) return
    const ok = await this.drain(id)
    const r = this.get(id)
    if (noEnd(r) && r.stopCause && !this.settling.has(id)) {
      this.uncertain(
        id,
        ok ? '本地进程已退出，尚未收到 Codex 中断确认。' : '未能确认本地进程已退出，请手动核实。',
      )
    }
  }
  private save(r: Run, reason: string, kind: 'state' | 'error' | 'stop' = 'state') {
    if (this.closed) return
    r.reason = reason
    this.d.put('task_runs', r)
    this.d.log(r.id, this.now(), kind, reason)
    this.hooks.changed()
  }
  private dropRequests(r: Run) {
    for (const [key, v] of this.handlers) if (v.runId === r.id) this.handlers.delete(key)
    r.requests = []
  }
  private clear(id: string) {
    this.interrupts.delete(id)
    this.earlyCompletions.delete(id)
    this.fragments.delete(id)
  }
  private uncertain(id: string, reason: string) {
    const r = this.get(id)
    if (!noEnd(r)) return
    this.earlyCompletions.delete(id)
    this.dropRequests(r)
    r.state = 'uncertain'
    this.save(r, reason, 'error')
    this.hooks.notify('需要核实执行状态', r.task.title + ' · ' + reason)
  }
  private lost(why: string) {
    if (this.closed) return
    this.monitor.invalidate(why, 8000)
    for (const r of this.d.open()) {
      if (this.hasWorker(r.id)) continue
      if (r.state === 'preparing') this.requeue(r, '连接中断，等待重新连接')
      else if (active.includes(r.state)) this.uncertain(r.id, why + '，请核实会话状态。')
    }
  }
  private requeue(r: Run, note: string) {
    void this.drain(r.id)
    this.save({ ...r, state: 'queued', startedAt: undefined, readyAt: this.now() + 1200 }, note)
  }
  async start(claimed: Run) {
    const runId = claimed.id
    let submitted = false
    try {
      if (dirPath(claimed.project.path) !== claimed.project.path)
        throw Error('目录指向已改变，请重新选择项目目录。')
      const { project: p, task: t } = claimed
      if (this.draining.has(runId)) {
        const finished = await this.drain(runId)
        if (this.get(runId)?.state !== 'preparing') return
        if (!finished) {
          this.uncertain(runId, '上次连接未能正常关闭，请核实。')
          return
        }
      }
      const worker = this.allocate(runId)
      if (worker !== this.port) await worker.connect()
      if (this.closed || this.get(runId)?.state !== 'preparing') return
      const options = {
        cwd: p.path,
        sandbox: p.sandbox,
        approvalPolicy: 'on-request',
        model: p.model || undefined,
      }
      const res = claimed.threadId
        ? await worker.call(
            'thread/resume',
            { ...options, threadId: claimed.threadId, excludeTurns: true },
            45000,
          )
        : await worker.call('thread/start', options, 45000)
      if (this.closed) return
      this.hooks.checkDue()
      const current = this.get(runId)
      if (!noEnd(current) || current.state !== 'preparing') return
      const threadId = res?.thread?.id
      requireThat(typeof threadId === 'string' && threadId.length > 0, 'Codex 没有返回会话编号。')
      requireThat(!claimed.threadId || claimed.threadId === threadId, '会话编号不一致，已阻止提交。')
      requireThat(
        !['active', 'systemError'].includes(res.thread.status?.type),
        '该会话已在运行或状态异常，请核实后重试。',
      )
      const sandboxPolicy =
        p.sandbox === 'danger-full-access'
          ? { type: 'dangerFullAccess' }
          : p.sandbox === 'workspace-write'
            ? { type: 'workspaceWrite', writableRoots: [p.path], networkAccess: false }
            : { type: 'readOnly', networkAccess: false }
      requireThat(res.sandbox?.type === sandboxPolicy.type, 'Codex 未确认所选权限范围，已取消提交。')
      requireThat(
        res.approvalPolicy === 'on-request' || res.approvalPolicy === 'untrusted',
        'Codex 未确认审批策略，已取消提交。',
      )
      const pref = this.d.prefs
      if (
        !canStart(this.monitor.quota, pref.reserve, this.now()) ||
        this.d.meta('account') !== claimed.accountKey ||
        this.d.must('projects', p.id).paused ||
        (pref.paused && claimed.origin !== 'manual')
      ) {
        this.requeue(current, '调度条件已变更，等待再次确认')
        return
      }
      if (this.d.due(this.now()).length) {
        this.hooks.checkDue()
        const again = this.get(runId)
        if (noEnd(again) && again.state === 'preparing') this.requeue(again, '停止计划已处理，重新排队')
        return
      }
      const prompt =
        claimed.origin === 'resume'
          ? '上次执行因额度不足中断。请先核对已完成的工作，再从未完成的部分继续，避免重复操作。\n\n原任务\n' +
            t.prompt
          : t.prompt
      requireThat(this.attachments || !t.attachments?.length, '附件服务暂不可用。')
      const input = this.attachments?.input(prompt, t.attachments) ?? [textPrompt(prompt)]
      this.save({ ...current, threadId, state: 'submitting' }, '正在提交提示词')
      submitted = true
      const response = await worker.call(
        'turn/start',
        {
          threadId,
          cwd: p.path,
          sandboxPolicy,
          input,
          effort: p.effort === 'default' ? undefined : p.effort,
        },
        45000,
      )
      if (this.closed) return
      const turn = response?.turn
      requireThat(typeof turn?.id === 'string' && turn.id.length > 0, 'Codex 未返回执行编号。')
      const early = this.earlyCompletions.get(runId)?.get(turn.id)
      this.earlyCompletions.delete(runId)
      this.receipt(runId, turn.id)
      if (early) this.finished(runId, early)
      else if (turn.status && turn.status !== 'inProgress') this.finished(runId, turn)
    } catch (e) {
      const r = this.get(runId)
      if (!noEnd(r) || r.state === 'queued' || r.state === 'uncertain' || this.draining.has(runId)) return
      if (submitted && (!(e instanceof RpcError) || r.turnId)) {
        void this.drain(runId)
        this.uncertain(runId, '提交结果待核实 · ' + errorText(e))
      } else if (
        !submitted &&
        claimed.threadId &&
        /\b(?:session|thread)\b.*\b(?:is|was) archived\b/i.test(errorText(e))
      ) {
        this.end(
          r,
          'failed',
          '原会话已归档。在 Codex 中恢复归档，或在任务列表选择“下次使用新会话”后重试。',
          r.task.failure === 'pause',
        )
      } else if (isUsageError(e) && !r.stopCause) this.exhausted(r)
      else this.end(r, 'failed', errorText(e))
    }
  }
  private receipt(runId: string, turnId: string) {
    const r = this.get(runId)
    if (!noEnd(r) || (r.turnId && r.turnId !== turnId) || !r.threadId) return
    if (!r.turnId) {
      r.turnId = turnId
      if (r.task.session === 'reuse') {
        const task = this.d.get('tasks', r.taskId)
        if (task?.session === 'reuse') this.d.put('tasks', { ...task, threadId: r.threadId })
      }
      r.state = r.stopCause ? 'stopping' : r.requests.length ? 'attention' : 'running'
      this.save(r, r.stopCause ? '已取得回执，正在请求中断' : 'Codex 已开始执行')
    }
    this.hooks.checkDue()
    if (r.stopCause) void this.interrupt(runId)
  }
  async interrupt(runId: string) {
    const r = this.get(runId)
    if (!noEnd(r) || !r.stopCause || !r.turnId || !r.threadId || this.interrupts.has(runId)) return
    this.interrupts.add(runId)
    try {
      const server = this.workers.get(runId) ?? this.port
      await server.call('turn/interrupt', { threadId: r.threadId, turnId: r.turnId }, 15000)
      const live = this.get(runId)
      if (noEnd(live) && live.state === 'stopping') {
        this.save(live, causes[r.stopCause] + ' · 已发送中断，等待结束事件', 'stop')
      }
    } catch (e) {
      if (noEnd(this.get(runId)) && !this.settling.has(runId) && !this.draining.has(runId)) {
        if (this.workers.has(runId)) await this.drain(runId)
        if (!noEnd(this.get(runId)) || this.settling.has(runId)) return
        this.uncertain(runId, '中断请求未确认 · ' + errorText(e))
        await this.reconcile(runId, false)
      }
    }
  }
  private exhausted(r: Run) {
    void this.drain(r.id)
    this.dropRequests(r)
    this.clear(r.id)
    r.state = 'waiting'
    r.recoveryCycle = this.monitor.quota.cycle
    this.save(r, '执行时额度用尽，等待额度恢复后核对会话')
    this.monitor.invalidate('执行时额度用尽，等待重新确认', 15000)
    this.hooks.notify('任务等待额度', r.task.title)
  }
  async resumeWaiting(id: string) {
    const r = this.get(id)
    if (!r || r.state !== 'waiting' || this.reconciling.has(id)) return
    this.reconciling.add(id)
    try {
      if (r.threadId && r.turnId) {
        const prior = await this.readTurn(r)
        if (!prior || prior.status === 'inProgress') {
          this.uncertain(id, '无法确认上次执行已结束，未自动续接。')
          return
        }
        if (prior.status !== 'failed') {
          this.finished(id, prior)
          return
        }
      }
      if (this.closed) return
      this.hooks.checkDue()
      const live = this.get(id)
      if (
        !live ||
        live.state !== 'waiting' ||
        live.stopCause ||
        this.d.prefs.paused ||
        this.monitor.quota.cycle <= (live.recoveryCycle ?? 0) ||
        !canStart(this.monitor.quota, this.d.prefs.reserve, this.now())
      )
        return
      this.d.transaction(() => {
        this.save({ ...live, state: 'failed', endedAt: this.now() }, '上次额度用尽，已另建续接记录')
        this.cat.enqueue(live.taskId, 'resume', 'resume/' + id, live)
      })
    } catch (e) {
      this.uncertain(id, '续接前核实失败 · ' + errorText(e))
    } finally {
      this.reconciling.delete(id)
    }
  }
  private async readTurn(r: Run) {
    if (!r.threadId || !r.turnId) return undefined
    await this.port.connect()
    const result = await this.port.call('thread/read', { threadId: r.threadId, includeTurns: true }, 18000)
    if (result?.thread?.id !== r.threadId) return undefined
    return result.thread.turns?.find((t: any) => t.id === r.turnId)
  }
  async reconcile(id: string, retry = true) {
    const r = this.get(id)
    if (!noEnd(r) || this.reconciling.has(id) || !['uncertain', 'stopping'].includes(r.state)) return
    this.reconciling.add(id)
    try {
      const turn = await this.readTurn(r)
      const live = this.get(id)
      if (!noEnd(live)) return
      if (!turn) {
        this.uncertain(id, '缺少可信的执行回执，请手动核实。')
        return
      }
      if (turn.status !== 'inProgress') {
        this.finished(id, turn)
        return
      }
      if (retry && live.stopCause) {
        this.interrupts.delete(id)
        this.save({ ...live, state: 'stopping', stopAt: this.now() }, '仍在运行，正在重新请求停止', 'stop')
        await this.interrupt(id)
      } else this.uncertain(id, '会话仍显示运行中，请稍后再核实。')
    } catch (e) {
      this.uncertain(id, '核实失败 · ' + errorText(e))
    } finally {
      this.reconciling.delete(id)
    }
  }
  resolve(id: string) {
    const r = this.d.must('task_runs', id)
    requireThat(r.state === 'uncertain', '只可解除待核实记录的占用。')
    this.drainedBad.delete(id)
    this.end(r, 'failed', '用户已核实并解除占用，未收到 Codex 结束确认。', false)
  }
  private end(r: Run, state: State, note: string, handleFailure = true) {
    if (!noEnd(r) || this.settling.has(r.id)) return
    if (this.hasWorker(r.id)) {
      this.settling.add(r.id)
      void this.drain(r.id).then((ok) => {
        this.settling.delete(r.id)
        if (!ok) {
          this.uncertain(r.id, '未确认本地进程已退出，暂不释放项目。')
          return
        }
        if (!this.closed) this.end(r, state, note, handleFailure)
      })
      return
    }
    if (this.drainedBad.has(r.id)) {
      this.uncertain(r.id, '请核实本地进程是否已经退出。')
      return
    }
    this.flush(r.id)
    const live = this.get(r.id)
    if (!noEnd(live)) return
    // A stop may have been committed while waiting for Windows to drain the
    // process tree. Retain it even if the turn's terminal event arrived first.
    if (live.stopCause && !r.stopCause) {
      r.stopAt = live.stopAt
      r.stopCause = live.stopCause
      if (state === 'completed' && !r.commands?.failed) note = '中断确认前任务已正常完成'
    }
    r.response = r.response || live.response
    this.dropRequests(r)
    this.clear(r.id)
    r.endedAt = this.now()
    r.state = state
    this.d.transaction(() => {
      this.save(r, note, state === 'failed' ? 'error' : 'state')
      if (!handleFailure || state !== 'failed' || r.stopCause) return
      if (r.task.failure === 'pause') this.cat.pause(r.projectId, true)
      else if (r.task.failure === 'retry' && r.attempt < 2)
        this.cat.enqueue(r.taskId, 'retry', 'retry/' + r.id, r)
    })
    this.hooks.notify(
      state === 'completed'
        ? r.commands?.failed
          ? '有命令执行异常'
          : '任务已完成'
        : state === 'stopped'
          ? '已确认停止'
          : '任务未完成',
      r.task.title + ' · ' + note,
    )
  }
  private finished(runId: string, turn: any) {
    this.flush(runId)
    const r = this.get(runId)
    if (!noEnd(r) || !r.turnId || turn?.id !== r.turnId) return
    const final = (turn.items ?? []).filter((i: any) => i.type === 'agentMessage' && i.text).at(-1)?.text
    if (final) r.response = String(final).slice(-120000)
    if (turn.status === 'completed') {
      if (r.commands?.launchFailed && r.commands.failed === r.commands.count)
        this.end(r, 'failed', '命令未能启动，请在执行日志中检查本地运行环境。')
      else if (r.commands?.failed)
        this.end(r, 'completed', 'Codex 已结束，' + r.commands.failed + ' 次命令执行异常，请核对输出。')
      else this.end(r, 'completed', r.stopCause ? '中断确认前任务已正常完成' : 'Codex 正常完成')
    } else if (turn.status === 'interrupted')
      this.end(r, 'stopped', (r.stopCause ? causes[r.stopCause] : '会话中断') + ' · Codex 已确认')
    else if (turn.status === 'failed') {
      if (!r.stopCause && isUsageError(turn.error)) this.exhausted(r)
      else this.end(r, 'failed', errorText(turn.error?.message || 'Codex 执行失败'))
    } else this.uncertain(runId, '未识别的 Codex 结束状态。')
  }
  private match(p: any) {
    const thread = p?.threadId,
      turn = p?.turnId ?? p?.turn?.id
    if (!thread || !turn) return
    return this.d.open().find((r) => active.includes(r.state) && r.threadId === thread && r.turnId === turn)
  }
  private notice(method: string, p: any) {
    if (this.closed) return
    if (method === 'account/rateLimits/updated') {
      this.monitor.changedLimits()
      return
    }
    if (method === 'account/updated') {
      this.monitor.invalidate('账户信息已更新，正在重新确认')
      return
    }
    if (method === 'turn/started') {
      // Do not adopt unrelated turns: bind only the matching turn/start response.
      return
    }
    if (
      ![
        'item/agentMessage/delta',
        'item/completed',
        'item/started',
        'turn/completed',
        'error',
        'serverRequest/resolved',
      ].includes(method)
    )
      return
    const r = this.match(p)
    if (!r && method === 'turn/completed' && p.threadId && typeof p.turn?.id === 'string') {
      const pending = this.d
        .open()
        .find(
          (x) => !x.turnId && x.threadId === p.threadId && (x.state === 'submitting' || x.state === 'stopping'),
        )
      if (pending) {
        const buffered = this.earlyCompletions.get(pending.id) ?? new Map<string, any>()
        if (buffered.size < 4) buffered.set(p.turn.id, p.turn)
        this.earlyCompletions.set(pending.id, buffered)
      }
      return
    }
    if (!r) return
    if (method === 'turn/completed') {
      this.finished(r.id, p.turn)
      return
    }
    if (method === 'item/agentMessage/delta') {
      this.fragments.set(r.id, ((this.fragments.get(r.id) ?? '') + String(p.delta ?? '')).slice(-120000))
      return
    }
    if (method === 'error') {
      this.d.log(r.id, this.now(), 'error', errorText(p.error?.message ?? '服务异常'))
      this.hooks.changed()
      return
    }
    const it = p.item
    if (!it) return
    if (method === 'item/started') {
      const label: Record<string, string> = {
        commandExecution: '执行命令',
        fileChange: '修改文件',
        webSearch: '搜索资料',
        mcpToolCall: '调用工具',
        reasoning: '正在分析',
        agentMessage: '正在回复',
      }
      if (label[it.type])
        this.d.log(r.id, this.now(), 'tool', label[it.type] + (it.command ? ' · ' + it.command : ''))
    } else if (method === 'item/completed') {
      if (it.type === 'agentMessage' && it.text) {
        this.flush(r.id)
        const cur = this.get(r.id)!
        cur.response = String(it.text).slice(-120000)
        this.d.put('task_runs', cur)
        this.d.log(r.id, this.now(), 'output', cur.response)
      }
      if (it.type === 'commandExecution') {
        const commands = r.commands ?? { count: 0, failed: 0, launchFailed: 0, lastExit: null }
        const output = String(it.aggregatedOutput ?? '')
        const launch =
          /failed to create unified exec process|app runtime provisioning service is unavailable|failed to spawn|could not start process/i.test(
            output,
          )
        const bad = it.exitCode != null ? it.exitCode !== 0 : it.status === 'failed' || it.status === 'declined'
        commands.count++
        commands.lastExit = it.exitCode ?? null
        if (bad) commands.failed++
        if (launch && bad) commands.launchFailed++
        this.d.put('task_runs', { ...r, commands })
        this.d.log(
          r.id,
          this.now(),
          bad ? 'error' : 'tool',
          '命令结束 · 退出码 ' + (it.exitCode ?? '未知') + '\n' + output.slice(-8000),
        )
      }
      if (it.type === 'fileChange') {
        const paths: string[] = (it.changes ?? []).map((c: any) => String(c.path))
        if (it.status === 'completed')
          this.d.put('task_runs', { ...r, changed: [...new Set([...r.changed, ...paths])] })
        this.d.log(r.id, this.now(), 'tool', '文件变更 · ' + it.status + '\n' + paths.join('\n'))
      }
    }
    this.hooks.changed()
  }
  flush(id?: string) {
    for (const [rid, text] of this.fragments) {
      if (id && id !== rid) continue
      const r = this.get(rid)
      this.fragments.delete(rid)
      if (noEnd(r) && text) {
        this.d.put('task_runs', { ...r, response: (r.response + text).slice(-120000) })
        this.hooks.changed()
      }
    }
  }
  private onRequest(method: string, p: any, reply: Reply) {
    const r = this.match(p)
    if (!r || r.stopCause) {
      reply('任务已停止或不在当前调度范围内', true)
      return
    }
    const base = { id: requestId(), time: this.now(), questions: [] as Question[] }
    let request: Request
    if (method === 'item/commandExecution/requestApproval') {
      request = {
        ...base,
        kind: 'command',
        title: '命令需要授权',
        detail: [p.command, p.cwd, p.reason, JSON.stringify(p.networkApprovalContext ?? '')]
          .filter((x) => x && x !== '""')
          .join('\n'),
      }
    } else if (method === 'item/fileChange/requestApproval') {
      request = {
        ...base,
        kind: 'file',
        title: '文件修改需要授权',
        detail: [p.reason, p.grantRoot].filter(Boolean).join('\n') || '请核实项目文件修改范围。',
      }
    } else if (
      method === 'item/tool/requestUserInput' &&
      Array.isArray(p.questions) &&
      p.questions.length &&
      !p.questions.some((q: any) => q.isSecret)
    ) {
      request = { ...base, kind: 'questions', title: 'Codex 需要你的回复', questions: p.questions, detail: '' }
    } else {
      if (method === 'item/permissions/requestApproval') reply({ permissions: {}, scope: 'turn' })
      else if (method === 'mcpServer/elicitation/request') reply({ action: 'decline' })
      else reply('不支持此交互，请在 Codex 中处理。', true)
      this.d.log(r.id, this.now(), 'error', '已拒绝未支持的请求 · ' + method)
      return
    }
    this.handlers.set(request.id, { runId: r.id, reply })
    r.requests.push(request)
    r.state = 'attention'
    this.save(r, request.title)
    this.hooks.notify(request.title, r.task.title)
  }
  respond(a: Extract<Action, { type: 'respond' }>) {
    const r = this.d.must('task_runs', a.id),
      req = r.requests.find((q) => q.id === a.request),
      handler = this.handlers.get(a.request)
    requireThat(
      !r.stopCause && r.state === 'attention' && req && handler && handler.runId === r.id,
      '这条请求已失效。',
    )
    if (req.kind === 'questions') {
      requireThat(a.decision === 'answer', '请填写回复。')
      const answers = Object.fromEntries(
        req.questions.map((q) => [q.id, { answers: [field(a.answers?.[q.id], '回复', 8000)] }]),
      )
      handler.reply({ answers })
    } else {
      requireThat(a.decision === 'accept' || a.decision === 'decline', '请选择允许或拒绝。')
      handler.reply({ decision: a.decision })
    }
    this.handlers.delete(req.id)
    r.requests = r.requests.filter((q) => q.id !== req.id)
    if (!r.requests.length) r.state = 'running'
    this.save(r, a.decision === 'accept' ? '本次已允许' : a.decision === 'decline' ? '已拒绝' : '已回复')
  }
  close() {
    this.flush()
    this.closed = true
    this.handlers.clear()
    for (const worker of this.workers.values()) worker.close()
    this.workers.clear()
  }
}
