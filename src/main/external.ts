import { createHash, randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import type {
  ExternalEntry,
  ExternalRef,
  ExternalResult,
  ExternalRow,
  ExternalSelection,
  ExternalState,
  TerminalRef,
  SharedPage,
  SharedSession,
  SharedTurn,
} from '../common/types'
import { LocalClient, type Endpoint } from './local-client'
import { requireThat, id, flag, field } from './validate'
import { detectExternal } from './detect'

const empty = (): ExternalState => ({
  rows: [],
  candidates: [],
  label: '',
  connecting: false,
  checked: 0,
  scanned: 0,
  notice: '',
  scanNote: '',
})
type Connection = { owner: string; client: LocalClient; owns?: Endpoint['owns']; scheduleKey?: string }
type TurnInfo = { id: string; status: string; startedAt?: number }
type Inspection = { row?: ExternalRow; unknown?: boolean }
const clean = (s: unknown, limit = 90) =>
  typeof s === 'string'
    ? s
        .replace(/[\u0000-\u001f\u007f]+/g, ' ')
        .trim()
        .slice(0, limit)
    : ''
function ref(r: ExternalRef): ExternalRef {
  return { threadId: r.threadId, turnId: r.turnId, title: r.title, startedAt: r.startedAt }
}
async function bounded<T, R>(tasks: T[], fn: (v: T) => Promise<R>): Promise<R[]> {
  const out: R[] = []
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(8, tasks.length) }, async () => {
      while (next < tasks.length) {
        const at = next++
        out[at] = await fn(tasks[at])
      }
    }),
  )
  return out
}
export const unknownExternal = (message: string): ExternalResult => ({ state: 'unknown', entries: [], message })
export class ExternalController {
  private info = empty()
  private conn?: Connection
  private timer?: NodeJS.Timeout
  private reading?: Promise<void>
  private generation = 0
  private outgoing = new Map<string, Promise<ExternalEntry>>()
  constructor(
    private readonly changed: () => void,
    private readonly owned: () => Set<string>,
    private readonly now: () => number,
  ) {}
  get count() {
    return this.info.rows.length
  }
  get state(): ExternalState {
    const busy = new Set(this.info.rows.map((t) => t.threadId))
    const owned = this.info.candidates.length ? this.owned() : new Set<string>()
    return {
      ...this.info,
      candidates: this.info.candidates.filter((t) => !owned.has(t.threadId) && !busy.has(t.threadId)),
    }
  }
  scan() {
    const { items, note } = detectExternal()
    this.info = { ...this.info, candidates: items, scanned: this.now(), scanNote: note }
    this.changed()
  }
  async connect(get: () => Promise<Endpoint>) {
    requireThat(!this.conn && !this.info.connecting, '已有连接，请先断开后再切换。')
    const generation = ++this.generation
    this.info = { ...this.info, connecting: true, notice: '' }
    this.changed()
    let client: LocalClient | undefined
    try {
      const endpoint = await get()
      requireThat(generation === this.generation, '已取消连接。')
      const owner = randomUUID()
      client = await LocalClient.connect(endpoint, () => {
        if (this.conn?.owner === owner) this.disconnect('连接已断开，关联计划不会自动转给其他连接。')
      })
      requireThat(generation === this.generation, '已取消连接。')
      const scheduleKey = endpoint.owns ? undefined : createHash('sha256')
        .update(JSON.stringify(endpoint.scheduleScope ?? [new URL(endpoint.address || 'ws://127.0.0.1:' + endpoint.port).href, endpoint.token || '']))
        .digest('hex')
      const conn = { owner, client, owns: endpoint.owns, scheduleKey }
      this.conn = conn
      this.info = {
        ...this.info,
        owner,
        linked: !!endpoint.owns,
        label: endpoint.label || '127.0.0.1:' + endpoint.port,
      }
      await this.read(conn, true)
      requireThat(this.conn === conn, '本机服务已断开。')
      this.info.connecting = false
      this.timer = setInterval(() => {
        void this.refresh()
      }, 4000)
      this.timer.unref()
      this.changed()
    } catch (e) {
      if (generation === this.generation) this.disconnect('接入失败，请检查本机服务后重试。')
      client?.close()
      throw e
    }
  }
  disconnect(notice = '') {
    this.generation++
    clearInterval(this.timer)
    const conn = this.conn
    this.conn = undefined
    this.reading = undefined
    const { candidates, scanned, scanNote } = this.info
    this.info = { ...empty(), candidates, scanned, scanNote, notice }
    conn?.client.close()
    this.changed()
  }
  async refresh() {
    if (!this.conn || this.info.connecting) return
    if (this.reading) return this.reading
    const conn = this.conn
    this.reading = this.read(conn, false).finally(() => {
      if (conn === this.conn) this.reading = undefined
    })
    return this.reading
  }
  scheduleConnection() {
    return !this.info.connecting && this.conn?.scheduleKey ? this.conn : undefined
  }
  private sharedConnection(owner: string) {
    const conn = this.conn
    requireThat(conn && conn.owner === owner && !this.info.connecting, '连接已变化，请重新连接 Codex。')
    return conn
  }
  private async sharedPage<T>(
    owner: string,
    method: 'thread/list' | 'thread/turns/list',
    params: object,
    cursor: string | undefined,
    select: (value: any) => T,
  ): Promise<SharedPage<T>> {
    const conn = this.sharedConnection(owner)
    const page = await conn.client.call(method, {
      ...params,
      cursor: cursor === undefined ? undefined : field(cursor, '分页位置', 4096),
    })
    this.sharedConnection(owner)
    requireThat(Array.isArray(page?.data), 'Codex 未返回有效的会话历史。')
    const next = page.nextCursor || undefined
    requireThat(next === undefined || (typeof next === 'string' && next.length <= 4096 && next !== cursor), '会话分页异常。')
    return { data: page.data.map(select), nextCursor: next }
  }
  sessions(owner: string, archived: boolean, cursor?: string) {
    return this.sharedPage<SharedSession>(
      owner, 'thread/list', { archived: flag(archived), limit: 50, sortKey: 'updated_at', currentAccountOnly: false }, cursor,
      (t) => ({
        id: id(t?.id),
        cwd: clean(t?.cwd, 1024),
        title: clean(t?.name) || clean(t?.preview, 150),
        updatedAt: typeof t?.updatedAt === 'number' ? t.updatedAt * 1000 : undefined,
        status: clean(t?.status?.type, 30),
      }),
    )
  }
  sessionTurns(owner: string, thread: string, cursor?: string) {
    return this.sharedPage<SharedTurn>(
      owner, 'thread/turns/list', { threadId: id(thread), limit: 6, sortDirection: 'desc', itemsView: 'full' }, cursor,
      (turn) => ({
        id: id(turn?.id),
        status: clean(turn?.status, 30),
        startedAt: typeof turn?.startedAt === 'number' ? turn.startedAt * 1000 : undefined,
        messages: (Array.isArray(turn?.items) ? turn.items : []).flatMap((item: any) => {
          const role = item?.type === 'userMessage' ? 'user' : item?.type === 'agentMessage' ? 'assistant' : null
          if (!role) return []
          const text = role === 'user' && Array.isArray(item.content)
            ? item.content.filter((c: any) => c?.type === 'text' && typeof c.text === 'string').map((c: any) => c.text).join('\n')
            : item.text
          return typeof text === 'string' && text.trim() ? [{ role, text: text.slice(0, 12000) }] : []
        }),
      }),
    )
  }
  private async loaded(conn: Connection) {
    const set = new Set<string>(),
      cursors = new Set<string>()
    let cursor: string | undefined
    do {
      const page = await conn.client.call('thread/loaded/list', { limit: 100, cursor })
      requireThat(Array.isArray(page?.data), '本机服务未提供已加载会话列表。')
      for (const threadId of page.data) set.add(id(threadId))
      cursor = page.nextCursor || undefined
      if (cursor) {
        requireThat(typeof cursor === 'string' && !cursors.has(cursor) && cursors.size < 100, '会话分页异常。')
        cursors.add(cursor)
      }
    } while (cursor)
    for (const key of this.owned()) set.delete(key)
    return set
  }
  private async latest(conn: Connection, threadId: string): Promise<TurnInfo> {
    const page = await conn.client.call('thread/turns/list', {
      threadId,
      limit: 1,
      sortDirection: 'desc',
      itemsView: 'notLoaded',
    })
    const turn = page?.data?.[0]
    return {
      id: id(turn?.id),
      status: turn.status,
      startedAt: typeof turn.startedAt === 'number' ? turn.startedAt * 1000 : undefined,
    }
  }
  private async inspect(conn: Connection, threadId: string): Promise<Inspection> {
    try {
      const { thread: t } = await conn.client.call('thread/read', { threadId, includeTurns: false })
      if (t?.id !== threadId || !t.status?.type || t.status.type === 'notLoaded') return { unknown: true }
      if (t.status.type === 'idle') return {}
      if (t.status.type !== 'active') return { unknown: true }
      const turn = await this.latest(conn, threadId)
      if (turn.status !== 'inProgress') return { unknown: true }
      const cwd = clean(t.cwd, 1024)
      return {
        row: {
          threadId,
          turnId: turn.id,
          startedAt: turn.startedAt,
          title: clean(t.name) || clean(t.title) || basename(cwd) || '未命名会话',
          source: clean(t.originator, 45) || 'Codex',
          cwd,
        },
      }
    } catch {
      return { unknown: true }
    }
  }
  private async terminals(conn: Connection, threadId: string): Promise<TerminalRef[] | undefined> {
    try {
      const result = await conn.client.call('thread/backgroundTerminals/list', { threadId, limit: 100 }, 2200)
      if (!Array.isArray(result?.data) || result.nextCursor) return
      return result.data.map((v: any) => ({ itemId: id(v.itemId), processId: id(v.processId) }))
    } catch {
      return
    }
  }
  private async inspectAll(conn: Connection) {
    const loaded = await this.loaded(conn)
    const result = await bounded([...loaded], async (key) => {
      const result = await this.inspect(conn, key)
      const row = result.row
      if (row) {
        const list = await this.terminals(conn, key)
        row.unassigned = list?.filter((v) => !conn.owns?.({ threadId: key, turnId: row.turnId, ...v }))
      }
      return result
    })
    return {
      rows: result
        .flatMap((r) => (r.row ? [r.row] : []))
        .sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0)),
      unknown: result.filter((r) => r.unknown).length,
    }
  }
  private async read(conn: Connection, first: boolean) {
    try {
      const { rows, unknown } = await this.inspectAll(conn)
      if (this.conn !== conn) return
      this.info = {
        ...this.info,
        rows,
        checked: this.now(),
        notice: unknown ? unknown + ' 个会话无法核对当前执行，已排除。' : '',
      }
    } catch {
      if (first) throw Error('服务无法列出当前加载的会话，请确认 Codex 版本支持此功能。')
      if (this.conn !== conn) return
      this.info = { ...this.info, rows: [], notice: '刷新失败，暂时无法确认外部任务状态。' }
    }
    this.changed()
  }
  validate(input: ExternalSelection): ExternalSelection {
    requireThat(
      input && this.conn && this.conn.owner === input.owner && !this.info.connecting,
      '连接已变化，请重新选择外部任务。',
    )
    const all = flag(input.all)
    requireThat(
      Array.isArray(input.targets) && (all ? input.targets.length === 0 : input.targets.length > 0),
      '请选择外部任务。',
    )
    const targets = new Map<string, ExternalRef>()
    for (const v of input.targets) {
      const row = this.info.rows.find((t) => t.threadId === v?.threadId && t.turnId === v?.turnId)
      requireThat(row, '这次执行已经结束或发生变化，请刷新后重新选择。')
      const target = ref(row)
      if (v.terminals?.length) {
        requireThat(Array.isArray(v.terminals), '终端选择无效。')
        target.terminals = v.terminals.map((key) => {
          const exact = row.unassigned?.find(
            (proc) => proc.itemId === key.itemId && proc.processId === key.processId,
          )
          requireThat(exact, '终端已变化，请重新选择。')
          return { itemId: exact.itemId, processId: exact.processId }
        })
      }
      targets.set(row.threadId, target)
    }
    return { owner: this.conn.owner, all, targets: [...targets.values()] }
  }
  private async stopOne(conn: Connection, target: ExternalRef): Promise<ExternalEntry> {
    const key = [conn.owner, target.threadId, target.turnId].join('/')
    const pending = this.outgoing.get(key)
    if (pending) return pending
    const attempt = this.interrupt(conn, target).finally(() => this.outgoing.delete(key))
    this.outgoing.set(key, attempt)
    return attempt
  }
  private async afterInterrupt(conn: Connection, t: ExternalRef): Promise<ExternalEntry> {
    const entry: ExternalEntry = { ...ref(t), status: 'interrupted', note: 'Codex 已确认本轮中断' }
    const { threadId, turnId } = t
    const list = await this.terminals(conn, threadId)
    if (!list) {
      entry.unverified = true
      entry.note += '，未能核对后台终端'
      return entry
    }
    const matches = (v: TerminalRef) =>
      conn.owns?.({ threadId, turnId, ...v }) ||
      t.terminals?.some((p) => p.itemId === v.itemId && p.processId === v.processId)
    const eligible = list.filter(matches)
    let terminated = 0
    for (const proc of eligible) {
      if (conn !== this.conn) break
      try {
        // Never use thread-wide cleanup or OS PIDs. Re-check both terminal
        // identifiers just before addressing the original session.
        const current = await this.terminals(conn, threadId)
        if (!current?.some((v) => v.itemId === proc.itemId && v.processId === proc.processId)) continue
        const value = await conn.client.call(
          'thread/backgroundTerminals/terminate',
          { threadId, processId: proc.processId },
          3500,
        )
        if (value?.terminated === true) terminated++
      } catch {}
    }
    const left = eligible.length ? await this.terminals(conn, threadId) : list
    const pending = left?.filter(matches).length
    entry.terminated = terminated
    entry.remaining = left?.length
    if (terminated) entry.note += '，已结束 ' + terminated + ' 个终端'
    if (left === undefined || pending) {
      entry.unverified = true
      entry.note += '，仍有终端待核实'
    } else if (left.length) {
      entry.note += '，保留 ' + left.length + ' 个未指定的终端'
    }
    return entry
  }
  private async interrupt(conn: Connection, t: ExternalRef): Promise<ExternalEntry> {
    const out = (status: ExternalEntry['status'], note: string): ExternalEntry => ({ ...ref(t), status, note })
    const { threadId, turnId } = t
    try {
      const info = await this.inspect(conn, threadId)
      if (info.unknown || conn !== this.conn || this.owned().has(threadId))
        return out('unknown', '无法确认当前执行，未发送中断')
      if (!info.row) return out('skipped', '执行已经结束')
      if (info.row.turnId !== turnId) return out('skipped', '已切换到新一轮，保留新任务')
      // Supply BOTH IDs. Never retry an ambiguous send or target a successor.
      await conn.client.call('turn/interrupt', { threadId, turnId }, 6000)
      for (const ms of [0, 120, 240, 400, 650, 900, 1100, 1300]) {
        if (ms) await wait(ms)
        if (conn !== this.conn) break
        const turn = await this.latest(conn, threadId)
        if (turn.id !== turnId) break
        if (turn.status === 'interrupted') {
          // A detached history reader can synthesize an interrupted state.
          // Only the live owner may confirm the final result.
          if (!(await this.loaded(conn)).has(threadId)) break
          return this.afterInterrupt(conn, t)
        }
        if (turn.status === 'completed' || turn.status === 'failed') return out('skipped', '本轮已自行结束')
      }
      return out('unknown', '已请求中断，未收到最终状态')
    } catch {
      return out('unknown', '连接或执行状态已变化，请在原客户端确认')
    }
  }
  async run(selection: ExternalSelection, deadline: number): Promise<ExternalResult> {
    const conn = this.conn
    if (!conn || conn.owner !== selection.owner) return unknownExternal('原连接已断开，未向其他连接发送中断。')
    try {
      let targets = selection.targets,
        missing = 0
      const loaded = await this.loaded(conn)
      if (selection.all) {
        const active = await bounded([...loaded], (key) => this.inspect(conn, key))
        missing = active.filter((x) => x.unknown).length
        targets = active.flatMap((x) => (x.row ? [ref(x.row)] : []))
      }
      const entries = await bounded(targets, async (t): Promise<ExternalEntry> => {
        if (!loaded.has(t.threadId)) return { ...t, status: 'unknown', note: '原会话已卸载，未发送中断' }
        if (selection.all && (!t.startedAt || t.startedAt > deadline))
          return {
            ...t,
            status: t.startedAt ? 'skipped' : 'unknown',
            note: t.startedAt ? '在计划时间后启动，已保留' : '无法核对启动时间，未发送中断',
          }
        return this.stopOne(conn, t)
      })
      const count = entries.filter((x) => x.status === 'interrupted').length
      const skip = entries.filter((x) => x.status === 'skipped').length
      const unknown = missing + entries.length - count - skip
      const unverified = entries.some((v) => v.unverified)
      const terminals = entries.reduce((n, r) => n + (r.terminated || 0), 0)
      const left = entries.reduce((n, r) => n + (r.remaining || 0), 0)
      const message =
        entries.length || missing
          ? [
              '已中断 ' + count + ' 项',
              skip ? '跳过 ' + skip + ' 项' : '',
              unknown ? '未确认 ' + unknown + ' 项' : '',
              terminals ? '已结束 ' + terminals + ' 个终端' : '',
              unverified ? '终端待核实' : left ? '另有 ' + left + ' 个终端保留' : '',
            ]
              .filter(Boolean)
              .join('，')
          : '到点时没有运行中的外部任务'
      return {
        state: unknown ? (count || skip ? 'partial' : 'unknown') : unverified ? 'partial' : 'confirmed',
        entries,
        message,
      }
    } catch {
      return unknownExternal('无法核对原连接上的运行状态，请在原客户端确认。')
    } finally {
      if (conn === this.conn) void this.refresh()
    }
  }
}
