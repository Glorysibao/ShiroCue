import { createHash } from 'node:crypto'
import type { Limit, Quota, Connection } from '../common/types'
import type { LimitMemory } from './store'

export type RawLimits = {
  accountId?: string
  ordinaryUsageAllowed?: boolean | null
  rateLimits?: {
    limitId?: string
    planType?: string
    spendControlReached?: boolean | null
    rateLimitReachedType?: unknown
    primary?: RawLimit | null
    secondary?: RawLimit | null
    individualLimit?: { remainingPercent?: number; resetsAt?: number } | null
  }
}
type RawLimit = { usedPercent?: number; resetsAt?: number | null; windowDurationMins?: number | null }
// Preserve the on-disk identity namespace across upgrades so the same account
// retains its queue, quota cycle and recovery state.
export function accountKey(id: string) {
  return createHash('sha256')
    .update('codex-flow/account/' + id)
    .digest('hex')
}
export function evaluate(raw: RawLimits, now: number): Pick<Quota, 'windows' | 'state' | 'note'> {
  const l = raw?.rateLimits
  const windows: Limit[] = []
  let invalid = !l
  const add = (used?: number, minutes?: number | null, reset?: number | null) => {
    if (typeof used !== 'number' || !Number.isFinite(used) || used < 0) {
      invalid = true
      return
    }
    windows.push({
      remaining: Math.max(0, 100 - used),
      minutes: minutes && minutes > 0 ? minutes : null,
      reset: reset && Number.isFinite(reset) && reset > 0 ? reset * 1000 : null,
    })
  }
  for (const w of [l?.primary, l?.secondary])
    if (w != null) add(w.usedPercent, w.windowDurationMins, w.resetsAt)
  if (l?.individualLimit?.remainingPercent != null)
    add(100 - l.individualLimit.remainingPercent, null, l.individualLimit.resetsAt)
  const result = (state: Connection, note: string) => ({ state, note, windows })
  if (raw?.ordinaryUsageAllowed === false || l?.spendControlReached === true || l?.rateLimitReachedType != null)
    return result('blocked', '账户报告当前受限，等待重新确认')
  if (!windows.length || invalid) return result('unknown', '未取得完整额度，已暂停提交')
  if (windows.some((w) => w.reset != null && w.reset <= now))
    return result('checking', '已到预计恢复时间，正在等待最新额度')
  if (windows.some((w) => w.remaining <= 0)) return result('blocked', '仍有额度窗口用尽，等待恢复')
  return result('available', '已确认额度可用')
}
// A deadline is only a reason to re-read. Only a successful full read can advance a cycle.
export function observe(
  previous: LimitMemory | undefined,
  key: string,
  fresh: ReturnType<typeof evaluate>,
  now: number,
): LimitMemory | undefined {
  if (fresh.state !== 'available' && fresh.state !== 'blocked') return previous
  const prev = previous?.key === key ? previous : undefined
  const available = fresh.state === 'available'
  const rolled = prev?.windows.some((old, index) => {
    if (old.reset == null || old.reset > now) return false
    const next = fresh.windows.find((w, i) => w.minutes === old.minutes && (w.minutes !== null || index === i))
    return !!next?.reset && next.reset > old.reset
  })
  const recovered = available && !!prev && (!prev.available || rolled)
  return {
    key,
    windows: fresh.windows,
    available,
    cycle: (prev?.cycle ?? 0) + (recovered ? 1 : 0),
    checked: now,
  }
}
export function delayFor(quota: Quota, now: number) {
  if (quota.state === 'checking') return 18000
  const positive = quota.windows.map((w) => w.reset).filter((t): t is number => t != null && t > now)
  if (!positive.length) return 210000
  const left = Math.min(...positive) - now
  if (left < 60000) return left + 12000
  if (left < 300000) return 45000
  return Math.min(210000, left - 45000)
}
export function canStart(q: Quota, reserve: number, now: number) {
  return (
    q.state === 'available' &&
    now - q.checked >= 0 &&
    now - q.checked < 300000 &&
    !!q.windows.length &&
    q.windows.every((w) => w.remaining > reserve && (!w.reset || w.reset > now))
  )
}
export function errorText(e: unknown) {
  return String(e instanceof Error ? e.message : e)
    .replace(/(bearer\s+|sk-)[a-z0-9_.-]+/gi, '[已隐藏]')
    .slice(0, 1300)
}
export function isUsageError(err: any) {
  const code = err?.codexErrorInfo
  return (
    code === 'usageLimitExceeded' ||
    code === 'usageLimitReached' ||
    /usage limit (?:has been )?(?:reached|exceeded)|you.ve hit your usage limit|已达到.*(?:使用|用量)上限/i.test(
      String(err?.message || err),
    )
  )
}
