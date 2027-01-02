import type { Port } from './rpc'
import type { Store } from './store'
import { emptyQuota, type Quota, type SharedQuota } from '../common/types'
import { accountKey, delayFor, errorText, evaluate, observe } from './quota'

export class Monitor {
  quota: Quota
  sharedQuota?: SharedQuota
  private pending?: Promise<void>
  private failures = 0
  private newAccount?: string
  private lastModelFetch = 0
  private closed = false
  private invalidation = 0
  private sharedRead = 0
  constructor(
    private db: Store,
    private port: Port,
    private changed: () => void,
    private time: () => number,
    private readShared?: () => Promise<SharedQuota | undefined>,
  ) {
    const prev = db.meta('quota')
    this.quota = { ...emptyQuota, ...prev, state: 'loading', note: '正在连接本机 Codex', nextCheck: 0 }
  }
  private update(patch: Partial<Quota>) {
    if (this.closed) return
    if (patch.state && patch.state !== 'unknown') this.sharedQuota = undefined
    this.quota = { ...this.quota, ...patch, version: this.port.version || this.quota.version }
    this.db.set('quota', this.quota)
    this.changed()
  }
  invalidate(why: string, delay = 0) {
    this.invalidation++
    this.clearSharedQuota()
    this.update({ state: 'unknown', note: why, nextCheck: this.time() + delay })
  }
  clearSharedQuota() {
    this.sharedRead++
    if (!this.sharedQuota) return
    this.sharedQuota = undefined
    if (!this.closed) this.changed()
  }
  checkClock(now: number) {
    const q = this.quota
    if (
      (q.state === 'available' || q.state === 'blocked') &&
      q.windows.some((w) => w.reset != null && w.reset <= now)
    ) {
      this.update({
        state: 'checking',
        note: '已到预计恢复时间，正在等待最新额度',
        nextCheck: Math.min(q.nextCheck, now + 12000),
      })
    }
  }
  changedLimits() {
    // Do not overwrite complete windows from a sparse notification.
    const now = this.time()
    if (!this.pending && this.quota.state !== 'changed')
      this.update({
        state: 'checking',
        note: '正在确认最新额度',
        nextCheck: Math.min(now + 1300, this.quota.nextCheck || Infinity),
      })
  }
  accept() {
    if (!this.newAccount || this.quota.state !== 'changed') throw Error('请先刷新当前账户。')
    if (this.db.open().length) throw Error('切换前请先处理原账户仍在队列或待核实的任务。')
    this.db.transaction(() => {
      this.db.set('prefs', { ...this.db.prefs, paused: true })
      this.db.set('account', this.newAccount!)
      for (const t of this.db.all('tasks'))
        this.db.put('tasks', { ...t, enabled: false, threadId: undefined, lastCycle: 0 })
    })
    this.newAccount = undefined
    this.invalidate('已切换账户，请确认任务配置。')
  }
  async refresh() {
    if (this.closed) return
    if (!this.pending)
      this.pending = (async () => {
        // The first account/updated can arrive during initialization. Re-read if it
        // invalidated a snapshot so startup recovery sees the verified owner.
        for (let i = 0; i < 3 && !this.closed; i++) {
          const before = this.invalidation
          await this.read()
          if (before === this.invalidation || this.quota.nextCheck > this.time()) break
        }
      })().finally(() => {
        this.pending = undefined
      })
    await this.pending
  }
  private async read() {
    try {
      await this.port.connect()
      if (this.closed) return
      const revision = this.invalidation
      const session = await this.port.call('account/read', { refreshToken: false }, 12000)
      const account = session?.account
      if (!account || account.type !== 'chatgpt') {
        this.update({
          state: 'signedOut',
          userHint: '',
          windows: [],
          checked: this.time(),
          plan: '',
          note: account ? '需要使用 ChatGPT 账户登录 Codex' : '请先在 Codex 中登录，再刷新连接',
          nextCheck: this.time() + 60000,
        })
        return
      }
      const limits = await this.port.call('account/rateLimits/read', undefined, 20000)
      if (this.closed || revision !== this.invalidation) return
      const stable = [session.userId, limits?.accountId].filter(Boolean).join('/') || account.email
      if (!stable) throw Error('无法确认账户身份，已暂停提交。')
      const key = accountKey(stable)
      const old = this.db.meta('account')
      const now = this.time(),
        plan = String(account.planType ?? 'ChatGPT')
      const hint =
        typeof account.email === 'string'
          ? account.email.slice(0, 1) + '•••@' + account.email.split('@').at(-1)
          : '已登录'
      if (old && old !== key) {
        this.newAccount = key
        this.update({
          state: 'changed',
          plan,
          windows: [],
          userHint: hint,
          checked: now,
          note: 'Codex 登录账户已变更，请在设置里确认。',
          nextCheck: now + 60000,
        })
        return
      }
      this.newAccount = undefined
      const limitsState = evaluate(limits, now),
        prev = this.db.meta('limits')
      // A short, partial response must not remove an exhausted weekly limit.
      // A first-time account reporting a single window is fully supported.
      if (limitsState.state === 'available' && prev?.key === key && this.quota.plan === plan) {
        const reserve = this.db.prefs.reserve
        const absent = prev.windows.some(
          (old) =>
            old.remaining <= reserve &&
            old.reset != null &&
            old.reset > now &&
            !limitsState.windows.some((w) => w.minutes === old.minutes),
        )
        if (absent) {
          limitsState.state = 'unknown'
          limitsState.note = '上次受限的额度窗口缺少最新数据，等待复查。'
        }
      }
      const observed = observe(prev, key, limitsState, now)
      const updated: Quota = {
        ...this.quota,
        ...limitsState,
        plan,
        userHint: hint,
        checked: now,
        cycle: observed?.key === key ? observed.cycle : 0,
      }
      updated.nextCheck = now + delayFor(updated, now)
      this.db.transaction(() => {
        if (!old) this.db.set('account', key)
        if (observed) this.db.set('limits', observed)
        this.update(updated)
      })
      this.failures = 0
      if (!this.lastModelFetch || now - this.lastModelFetch > 3600000) {
        this.lastModelFetch = now
        void this.port
          .call('model/list', { limit: 100 }, 14000)
          .then((r) => {
            if (this.closed) return
            this.update({
              models: (r?.data ?? [])
                .filter((m: any) => !m.hidden && typeof m.id === 'string')
                .map((m: any) => ({
                  id: m.id,
                  efforts: (m.supportedReasoningEfforts ?? []).map((e: any) => e.reasoningEffort),
                })),
            })
          })
          .catch(() => {
            this.lastModelFetch = 0
          })
      }
    } catch (e) {
      const delay = Math.min(300000, 10000 * 2 ** Math.min(5, this.failures++))
      const msg = errorText(e)
      const signedOut = /401|unauthorized|not authenticated|login required/i.test(msg)
      this.update({
        state: signedOut ? 'signedOut' : 'unknown',
        note: signedOut ? '登录已失效，请在 Codex 中重新登录' : msg,
        nextCheck: this.time() + delay,
      })
      if (!signedOut && !this.closed && this.readShared) {
        const attempt = this.sharedRead
        const quota = await this.readShared().catch(() => undefined)
        if (!this.closed && attempt === this.sharedRead) {
          this.sharedQuota = quota
          this.changed()
        }
      }
    }
  }
  close() {
    this.closed = true
  }
}
