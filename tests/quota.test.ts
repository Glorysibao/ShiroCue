import { test } from 'node:test'
import assert from 'node:assert/strict'
import { canStart, evaluate, observe } from '../src/main/quota'
import { emptyQuota } from '../src/common/types'
import { fixture, settle } from './fixture'
const now = 1700000000000
const both = {
  primary: { windowDurationMins: 300, resetsAt: 1700000100, usedPercent: 12 },
  secondary: { windowDurationMins: 10080, resetsAt: 1700000500, usedPercent: 37 },
}
const single = (usedPercent: number, resetsAt: number) => ({
  rateLimits: { primary: { ...both.primary, usedPercent, resetsAt } },
})
test('any exhausted window blocks, including the week after a short-window reset', () => {
  for (const k of ['primary', 'secondary'] as const) {
    const limits = { ...both, [k]: { ...both[k], usedPercent: 100 } }
    const q = evaluate({ rateLimits: limits }, now)
    assert.equal(q.state, 'blocked')
    assert(!canStart({ ...emptyQuota, ...q, checked: now }, 0, now))
  }
})
test('zero on a local countdown does not prove recovery', () => {
  assert.equal(evaluate({ rateLimits: both }, now + 101000).state, 'checking')
  const q = { ...emptyQuota, ...evaluate({ rateLimits: both }, now), checked: now }
  assert(canStart(q, 62, now))
  assert(!canStart(q, 63, now))
  assert(!canStart(q, 0, now + 100000))
  const w = evaluate(single(56, 1700005000), now)
  assert.equal(w.windows.length, 1)
  assert(!canStart({ ...emptyQuota, ...w, checked: now }, 0, now + 300001))
  assert.equal(evaluate({ rateLimits: { primary: {} as any } }, now).state, 'unknown')
  assert.equal(evaluate({ rateLimits: {}, ordinaryUsageAllowed: false }, now).state, 'blocked')
})
test('overlapping confirmed recovery windows advance exactly one cycle', () => {
  const old = observe(undefined, 'one', evaluate({ rateLimits: both }, now), now)!
  const fresh = evaluate(
    {
      rateLimits: {
        primary: { ...both.primary, resetsAt: 1700002000 },
        secondary: { ...both.secondary, resetsAt: 1700003000 },
      },
    },
    now + 550000,
  )
  const next = observe(old, 'one', fresh, now + 550000)!
  assert.equal(next.cycle, 1)
  assert.equal(observe(next, 'one', fresh, now + 600000)?.cycle, 1)
  assert.equal(observe(next, 'two', fresh, now + 600000)?.cycle, 0)
})
test('a confirmed recovery triggers promptly, repeated polling cannot duplicate it', async (t) => {
  const f = fixture()
  t.after(f.close)
  f.task(f.project('A'), 'cycle', { trigger: 'recovery', enabled: true, repeat: true })
  await f.start()
  assert.equal(f.db.open().length, 0)
  f.port.limits.rateLimits.primary.usedPercent = 100
  await f.engine.action({ type: 'refresh' })
  f.port.limits.rateLimits.primary.usedPercent = 0
  await f.engine.action({ type: 'refresh' })
  await settle()
  assert.equal(f.db.open().length, 1)
  f.finish(f.db.open()[0].id)
  await f.engine.action({ type: 'refresh' })
  await f.advance(3000)
  assert.equal(f.port.count('turn/start'), 1)
  assert.equal(f.db.historyCount(), 1)
})
test('an automatic task with usable quota runs once; manual and next-recovery tasks do not leak', async (t) => {
  const f = fixture()
  t.after(f.close)
  const p = f.project('P')
  f.task(p, 'manual')
  f.task(p, 'future', { trigger: 'recovery', enabled: true })
  f.task(p, 'now', { trigger: 'available', enabled: true })
  await f.start()
  assert.deepEqual(
    f.db.open().map((r) => r.task.title),
    ['now'],
  )
  f.finish(f.db.open()[0].id)
  await f.advance(5000)
  assert.equal(f.db.open().length, 0)
})
test('unknown or signed-out account retains queue; a changed account cannot reuse previous sessions', async (t) => {
  const f = fixture()
  t.after(f.close)
  f.port.handlers['account/read'] = () => ({ account: null })
  const r = f.cat.enqueue(f.task(f.project('p'), 'private'))!
  await f.start()
  assert.equal(f.run(r).state, 'queued')
  delete f.port.handlers['account/read']
  f.port.limits.rateLimits.primary.usedPercent = 100
  await f.engine.action({ type: 'refresh' })
  f.port.userId = 'stranger'
  f.port.limits.rateLimits.primary.usedPercent = 0
  await f.engine.action({ type: 'refresh' })
  assert.equal(f.engine.monitor.quota.state, 'changed')
  assert.equal(f.port.count('turn/start'), 0)
  await assert.rejects(f.engine.action({ type: 'acceptAccount' }))
})
test('usage failure cannot retry a turn in the same recovery cycle even if a stale snapshot says available', async (t) => {
  const f = fixture()
  t.after(f.close)
  const r = f.cat.enqueue(f.task(f.project('P'), 'work', { session: 'reuse' }))!
  await f.start()
  const old = f.run(r)
  const err = { message: 'usage limit reached', codexErrorInfo: 'usageLimitExceeded' }
  f.finish(r, 'failed', err)
  assert.equal(f.run(r).state, 'waiting')
  f.port.handlers['thread/read'] = () => ({
    thread: { id: old.threadId, turns: [{ id: old.turnId, status: 'failed', error: err }] },
  })
  await f.advance(18000)
  await f.advance(600)
  assert.equal(f.run(r).state, 'waiting')
  assert.equal(f.port.count('turn/start'), 1)
  f.port.limits.rateLimits.primary.usedPercent = 100
  await f.engine.action({ type: 'refresh' })
  f.port.limits.rateLimits.primary.usedPercent = 1
  await f.engine.action({ type: 'refresh' })
  await settle()
  await f.advance(1000)
  assert.equal(f.db.open()[0]?.origin, 'resume')
  assert.equal(f.db.open()[0]?.threadId, old.threadId)
  assert.equal(f.port.count('turn/start'), 2)
})
