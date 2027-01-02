import { randomUUID } from 'node:crypto'
import { basename, normalize } from 'node:path'
import type { Action, SharedSchedule, SharedScheduleSummary } from '../common/types'
import type { AttachmentStore } from './attachments'
import type { ExternalController } from './external'
import type { LocalClient } from './local-client'
import { accountKey, evaluate, observe } from './quota'
import type { Store } from './store'
import { dirPath, field, id, num, requireThat } from './validate'

const isArchived = (thread: any) =>
  typeof thread.path === 'string' && /(?:^|[\\/])archived_sessions(?:[\\/]|$)/i.test(thread.path)
const sameDirectory = (a: string, b: string) => normalize(a).toLowerCase() === normalize(b).toLowerCase()

async function identity(client: LocalClient) {
  const result = await client.call('account/read', { refreshToken: false })
  const account = result?.account
  const key = account?.email || result?.userId
  return account?.type === 'chatgpt' && typeof key === 'string' && key ? accountKey(key.toLowerCase()) : undefined
}

export class SharedSchedules {
  private processing?: Promise<void>
  private current?: { id: string; invalidated: boolean }
  private closed = false
  private readonly retryAt = new Map<string, number>()
  constructor(
    private readonly db: Store,
    private readonly external: ExternalController,
    private readonly changed: () => void,
    private readonly now: () => number,
    private readonly attachments?: AttachmentStore,
  ) {}

  snapshot(): SharedScheduleSummary[] {
    return this.db.all('shared_schedules')
      .filter((s) => s.status !== 'cancelled')
      .map(({ backendKey, accountKey, cwd, quotaBaseline, quotaReady, ...summary }) => summary)
      .sort((a, b) => b.when - a.when)
  }

  recover() {
    for (const item of this.db.all('shared_schedules'))
      if (item.status === 'submitting') this.save({ ...item, status: 'uncertain' })
  }

  async add(action: Extract<Action, { type: 'scheduleShared' }>) {
    const conn = this.external.scheduleConnection()
    requireThat(conn && conn.owner === action.owner && !this.closed, '请先连接要调度的本机 Codex 共享服务。')
    const quotaRecovery = action.quotaRecovery === true
    const when = quotaRecovery ? this.now() : num(action.when, this.now() + 1, this.now() + 366 * 86400000, '执行时间')
    const threadId = id(action.threadId)
    const prompt = field(action.prompt, '提示词', 12000)
    const attachments = this.validateAttachments(action.attachments)
    const [account, result, quota] = await Promise.all([
      identity(conn.client),
      conn.client.call('thread/read', { threadId, includeTurns: false }),
      quotaRecovery ? this.readQuota(conn.client) : undefined,
    ])
    const thread = result?.thread
    requireThat(!this.closed && conn === this.external.scheduleConnection(), '连接已变化，请重新连接 Codex。')
    requireThat(account, '无法确认共享服务的 ChatGPT 账户。')
    requireThat(thread?.id === threadId && !isArchived(thread), '会话不可用或已归档。')
    requireThat(quotaRecovery || when > this.now(), '执行时间须晚于当前时间。')
    const cwd = dirPath(thread.cwd)
    const title = typeof thread.name === 'string' && thread.name.trim() ? thread.name.trim().slice(0, 150) : basename(cwd)
    const item = this.save({
      id: randomUUID(), when, threadId, prompt, cwd, title, quotaRecovery, attachments,
      quotaBaseline: this.initialBaseline(quota),
      accountKey: account, backendKey: conn.scheduleKey!, status: 'waiting',
    })
    return item.id
  }

  edit(action: Extract<Action, { type: 'editSharedSchedule' }>) {
    const item = this.db.must('shared_schedules', id(action.id))
    requireThat(item.status === 'waiting', '只能编辑尚未提交的调度。')
    const prompt = field(action.prompt, '提示词', 12000)
    const attachments = this.validateAttachments(action.attachments)
    this.invalidate(item.id)
    this.save({ ...item, prompt, attachments })
  }

  cancel(value: string) {
    const item = this.db.must('shared_schedules', id(value))
    requireThat(item.status === 'waiting', '只能取消尚未提交的调度。')
    this.invalidate(item.id)
    this.save({ ...item, status: 'cancelled' })
  }

  undo(value: string) {
    const item = this.db.must('shared_schedules', id(value))
    requireThat(item.status === 'cancelled', '只能撤销已取消的调度。')
    this.save({ ...item, status: 'waiting' })
  }

  archive(value: string, enabled: boolean) {
    const item = this.db.must('shared_schedules', id(value))
    requireThat(['submitted', 'failed', 'uncertain'].includes(item.status), '只能归档已结束的调度。')
    this.save({ ...item, archivedAt: enabled ? this.now() : undefined })
  }

  private validateAttachments(value: unknown) {
    if (this.attachments) return this.attachments.validate(value)
    requireThat(value === undefined || Array.isArray(value) && value.length === 0, '当前环境不支持附件。')
  }

  private invalidate(id: string) {
    if (this.current?.id === id) this.current.invalidated = true
    this.retryAt.delete(id)
  }

  tick() {
    if (!this.processing) this.processing = this.run().finally(() => { this.processing = undefined })
    return this.processing
  }

  private async readQuota(client: LocalClient) {
    try {
      return evaluate(await client.call('account/rateLimits/read', {}), this.now())
    } catch {
      return undefined
    }
  }

  private initialBaseline(quota: Awaited<ReturnType<SharedSchedules['readQuota']>>) {
    if (quota?.state === 'available' || quota?.state === 'blocked')
      return { available: quota.state === 'available', windows: quota.windows }
    if (quota?.state === 'checking')
      return { available: quota.windows.every((w) => w.remaining > 0), windows: quota.windows }
    return undefined
  }

  private checkRecovery(item: SharedSchedule, quota: Awaited<ReturnType<SharedSchedules['readQuota']>>) {
    if (!quota) return item
    const previous = item.quotaBaseline
    const next = previous ? observe(
      { ...previous, key: item.accountKey, cycle: 0, checked: this.now() },
      item.accountKey,
      quota,
      this.now(),
    ) : undefined
    const quotaReady = item.quotaReady || !!next?.cycle
    const quotaBaseline = next ? { available: next.available, windows: next.windows } : previous ?? this.initialBaseline(quota)
    if (JSON.stringify(item.quotaBaseline) === JSON.stringify(quotaBaseline) && item.quotaReady === quotaReady) return item
    return this.save({ ...item, quotaBaseline, quotaReady })
  }

  private async run() {
    if (this.closed || this.db.prefs.paused) return
    const conn = this.external.scheduleConnection()
    if (!conn) return
    const now = this.now()
    let item = this.db.all('shared_schedules').filter((s) =>
      s.status === 'waiting' && s.backendKey === conn.scheduleKey && s.when <= now && (this.retryAt.get(s.id) ?? 0) <= now,
    ).sort((a, b) => a.when - b.when)[0]
    if (!item) return
    const attempt = this.current = { id: item.id, invalidated: false }
    let submitted = false
    let quotaValidUntil = Infinity
    const available = () => !this.closed && !attempt.invalidated && this.external.scheduleConnection() === conn &&
      !this.db.prefs.paused && this.db.must('shared_schedules', item.id).status === 'waiting'
    try {
      this.retryAt.set(item.id, now + 5000)
      if (await identity(conn.client) !== item.accountKey || !available()) return
      if (item.quotaRecovery) {
        const quota = await this.readQuota(conn.client)
        if (!available()) return
        item = this.checkRecovery(item, quota)
        if (!item.quotaReady || quota?.state !== 'available' || quota.windows.some((w) => w.remaining <= this.db.prefs.reserve)) {
          this.retryAt.set(item.id, this.now() + 30000)
          return
        }
        quotaValidUntil = Math.min(...quota.windows.map((w) => w.reset ?? Infinity))
      }
      const { thread } = await conn.client.call('thread/read', { threadId: item.threadId, includeTurns: false })
      if (!available()) return
      requireThat(thread?.id === item.threadId && !isArchived(thread), '会话不可用或已归档。')
      requireThat(sameDirectory(dirPath(thread.cwd), item.cwd), '会话目录已变化。')
      if (thread.status?.type === 'active') return
      requireThat(['idle', 'notLoaded'].includes(thread.status?.type), '无法确认会话状态。')
      if (thread.status.type === 'notLoaded') {
        const result = await conn.client.call('thread/resume', {
          threadId: item.threadId, cwd: item.cwd, sandbox: 'workspace-write',
          approvalPolicy: 'never', excludeTurns: true,
        }, 20000)
        if (!available()) return
        requireThat(result?.thread?.id === item.threadId && !isArchived(result.thread), '会话不可用或已归档。')
        if (result.thread.status?.type === 'active') return
        requireThat(result.thread.status?.type === 'idle' &&
          result.sandbox?.type === 'workspaceWrite' && result.approvalPolicy === 'never', 'Codex 未确认定时执行权限。')
      }
      const input = this.attachments
        ? await this.attachments.input(item.prompt, item.attachments)
        : [{ type: 'text', text: item.prompt, text_elements: [] }]
      if (!available() || await identity(conn.client) !== item.accountKey || !available() || this.now() >= quotaValidUntil) return
      this.save({ ...item, status: 'submitting' })
      submitted = true
      const response = await conn.client.call('turn/start', {
        threadId: item.threadId, cwd: item.cwd, approvalPolicy: 'never',
        sandboxPolicy: { type: 'workspaceWrite', writableRoots: [item.cwd], networkAccess: false },
        input,
      }, 45000)
      if (!this.closed) this.save({ ...item, status: 'submitted', turnId: id(response?.turn?.id) })
    } catch {
      if (submitted && !this.closed) this.save({ ...item, status: 'uncertain' })
      else if (available()) this.save({ ...item, status: 'failed' })
    } finally {
      this.current = undefined
      if (!this.closed && this.db.get('shared_schedules', item.id)?.status !== 'waiting') this.retryAt.delete(item.id)
    }
  }

  close() {
    this.closed = true
  }

  private save(item: SharedSchedule) {
    const row = this.db.put('shared_schedules', item)
    this.changed()
    return row
  }
}
