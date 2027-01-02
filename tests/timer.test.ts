import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { fixture, latch, settle } from './fixture'

test('selected deadline is exact, idempotent, and never targets the unselected project', async (t) => {
  const f = fixture()
  t.after(f.close)
  f.db.set('prefs', { ...f.db.prefs, concurrency: 2 })
  const a = f.task(f.project('A'), 'one'),
    b = f.task(f.project('B'), 'two')
  const aa = f.cat.enqueue(a)!,
    bb = f.cat.enqueue(b)!
  const id = f.plan([a, a])
  await f.start()
  await f.advance(999)
  assert.equal(f.port.count('turn/interrupt'), 0)
  await f.advance(1)
  await f.advance(1)
  assert.deepEqual(
    f.port.calls.filter((c) => c.method === 'turn/interrupt').map((c) => c.params),
    [{ threadId: f.run(aa).threadId, turnId: f.run(aa).turnId }],
  )
  assert.equal(f.run(aa).state, 'stopping')
  assert.equal(f.run(bb).state, 'running')
  f.emit(aa, 'turn/completed', { turn: { id: f.run(bb).turnId, status: 'interrupted' } })
  assert.equal(f.run(aa).state, 'stopping')
  f.finish(bb)
  f.finish(aa, 'interrupted')
  assert.equal(f.run(aa).state, 'stopped')
  assert.equal(f.run(bb).state, 'completed')
  assert.equal(f.db.prefs.paused, false)
  assert.equal(f.db.must('stop_plans', id).processedAt, 1899990001000)
  assert.equal(f.engine.snapshot().plans[0].result?.stopped, 1)
})
test('all includes new tasks added after scheduling, holds future automation and cancels queue before claiming it', async (t) => {
  const f = fixture()
  t.after(f.close)
  const id = f.plan(null),
    p = f.project('A')
  const a = f.cat.enqueue(f.task(p, 'running'))!,
    b = f.cat.enqueue(f.task(p, 'queued'))!
  await f.start()
  await f.advance(1100)
  assert.equal(f.run(a).state, 'stopping')
  assert.equal(f.run(b).state, 'cancelled')
  assert.equal(f.db.prefs.paused, true)
  const plan = f.db.must('stop_plans', id)
  assert.deepEqual(plan.cancelled, [b])
  assert.deepEqual(plan.interrupted, [a])
  f.finish(a, 'interrupted')
  f.task(p, 'new', { trigger: 'available', enabled: true })
  await f.advance(12000)
  assert.equal(f.port.count('turn/start'), 1)
  assert.equal(f.db.all('tasks').length, 3)
})
test('multiple selected tasks can be stopped across projects without touching another queue entry', async (t) => {
  const f = fixture()
  t.after(f.close)
  const a = f.project('A'),
    b = f.project('B'),
    c = f.project('C')
  const ta = f.task(a, 'a', { trigger: 'recovery', enabled: true, repeat: true })
  const tb = f.task(b, 'b', { trigger: 'recovery', enabled: true, repeat: true })
  const tc = f.task(c, 'c', { trigger: 'recovery', enabled: true, repeat: true })
  const ra = f.cat.enqueue(ta)!,
    rb = f.cat.enqueue(tb)!,
    rc = f.cat.enqueue(tc)!
  f.plan([ta, tb])
  await f.start()
  await f.advance(1000)
  assert.equal(f.run(ra).state, 'stopping')
  assert.equal(f.run(rb).state, 'cancelled')
  assert.equal(f.run(rc).state, 'queued')
  assert.deepEqual(
    [ta, tb, tc].map((id) => f.db.must('tasks', id).enabled),
    [false, false, true],
  )
  f.finish(ra, 'interrupted')
  await f.advance(500)
  assert.equal(f.run(rc).state, 'running')
})
test('a cancelled plan never fires, editing it cannot change the plan already stored', async (t) => {
  const f = fixture()
  t.after(f.close)
  const id = f.plan(null),
    plan = f.db.must('stop_plans', id)
  f.cat.savePlan({ ...plan, when: plan.when + 5000 })
  await f.start()
  await f.advance(1100)
  assert.equal(f.db.must('stop_plans', id).status, 'pending')
  await f.engine.action({ type: 'cancelPlan', id })
  await f.advance(8000)
  assert.equal(f.db.must('stop_plans', id).status, 'cancelled')
  assert.equal(f.db.prefs.paused, false)
  assert.throws(() => f.cat.savePlan({ ...plan, when: f.time.value + 2000 }))
})
test('invalid times and nonexistent targets fail without broadening a selection to all', (t) => {
  const f = fixture()
  t.after(f.close)
  for (const v of [0, -1, NaN, Infinity]) assert.throws(() => f.plan(null, v))
  assert.throws(() => f.plan([]))
  assert.throws(() => f.plan(['missing']))
  assert.equal(f.db.all('stop_plans').length, 0)
  const p = f.project('A'),
    a = f.task(p, 'task')
  const id = f.plan([a])
  assert.throws(() => f.cat.remove('projects', p))
  assert.throws(() => f.cat.remove('tasks', a))
  f.cat.cancelPlan(id)
  f.cat.remove('tasks', a)
  assert.equal(f.db.get('tasks', a), undefined)
})
test('cancellation during thread/start never submits the prompt after the late response', async (t) => {
  const f = fixture()
  t.after(f.close)
  const ready = latch<any>()
  f.port.handlers['thread/start'] = () => ready.promise
  const a = f.task(f.project('A'), 'a'),
    r = f.cat.enqueue(a)!
  f.plan([a])
  await f.start()
  assert.equal(f.run(r).state, 'preparing')
  await f.advance(1000)
  ready.resolve(f.port.thread())
  await settle()
  assert.equal(f.run(r).state, 'cancelled')
  assert.equal(f.port.count('turn/start'), 0)
})
test('if stop fires while turn/start is awaiting a receipt, it interrupts only that receipt', async (t) => {
  const f = fixture()
  t.after(f.close)
  const ack = latch<any>()
  f.port.handlers['turn/start'] = () => ack.promise
  const a = f.task(f.project('A'), 'a'),
    r = f.cat.enqueue(a)!
  f.plan([a])
  await f.start()
  assert.equal(f.run(r).state, 'submitting')
  await f.advance(1000)
  assert.equal(f.port.count('turn/interrupt'), 0)
  ack.resolve({ turn: { id: 'right-turn', status: 'inProgress' } })
  await settle()
  assert.equal(f.port.count('turn/interrupt'), 1)
  assert.equal(f.port.calls.at(-1)!.params.turnId, 'right-turn')
  f.finish(r, 'interrupted')
  assert.equal(f.run(r).state, 'stopped')
})
test('two simultaneous plans do not duplicate an interrupt, and a racing normal completion wins', async (t) => {
  const f = fixture()
  t.after(f.close)
  const a = f.task(f.project('A'), 'a'),
    r = f.cat.enqueue(a)!
  f.plan([a])
  f.plan(null)
  await f.start()
  await f.advance(1000)
  assert.equal(f.port.count('turn/interrupt'), 1)
  f.finish(r)
  assert.equal(f.run(r).state, 'completed')
  assert(!f.db.all('stop_plans').some((p) => p.status !== 'fired'))
})
test('a completed task is not touched and a one-shot timer does not apply to future reruns', async (t) => {
  const f = fixture()
  t.after(f.close)
  const a = f.task(f.project('A'), 'task')
  const r = f.cat.enqueue(a)!
  f.plan([a])
  await f.start()
  f.finish(r)
  await f.advance(1500)
  assert.equal(f.port.count('turn/interrupt'), 0)
  const next = f.cat.enqueue(a)!
  await f.advance(1000)
  assert.equal(f.run(next).state, 'running')
})
test('retaining queued tasks and future schedules is independent of a stop request', async (t) => {
  const f = fixture()
  t.after(f.close)
  const p = f.project('A')
  const one = f.cat.enqueue(f.task(p, 'one'))!,
    two = f.cat.enqueue(f.task(p, 'two'))!
  f.plan(null, 500, { pause: false, cancelQueued: false })
  await f.start()
  await f.advance(500)
  assert.equal(f.run(two).state, 'queued')
  assert(!f.db.prefs.paused)
  f.finish(one, 'interrupted')
  await f.advance(500)
  assert.equal(f.run(two).state, 'running')
})
test('reopening a real SQLite file applies missed stop before any prompt, only once', async (t) => {
  mkdirSync(resolve('.tmp'), { recursive: true })
  const path = join(mkdtempSync(resolve('.tmp/recovery-')), 'runs.sqlite')
  const before = fixture(path),
    a = before.task(before.project('A'), 'restart'),
    r = before.cat.enqueue(a)!
  const id = before.plan(null)
  before.close()
  const f = fixture(path)
  f.time.value += 500000
  await f.start()
  assert.equal(f.run(r).state, 'cancelled')
  assert.equal(f.port.count('turn/start'), 0)
  const stamp = f.db.must('stop_plans', id).processedAt
  f.close()
  const after = fixture(path)
  t.after(after.close)
  after.time.value += 600000
  await after.start()
  assert.equal(after.db.must('stop_plans', id).processedAt, stamp)
  assert.equal(after.db.events(r).filter((e) => e.kind === 'stop').length, 1)
  assert(after.db.prefs.paused)
})
test('loss of the interrupt response cannot create a false stop or release the project lock', async (t) => {
  const f = fixture()
  t.after(f.close)
  f.port.handlers['turn/interrupt'] = () => {
    throw Error('offline')
  }
  const p = f.project('A'),
    task = f.task(p, 'a')
  const a = f.cat.enqueue(task)!,
    b = f.cat.enqueue(f.task(p, 'b'))!
  f.plan([task])
  await f.start()
  await f.advance(1500)
  assert.equal(f.run(a).state, 'uncertain')
  assert.equal(f.run(b).state, 'queued')
  await f.advance(5000)
  assert.equal(f.port.count('turn/start'), 1)
  f.finish(a, 'interrupted')
  assert.equal(f.run(a).state, 'stopped')
})
test('manual pause is independent of deadlines and of explicit requests to run', async (t) => {
  const f = fixture()
  t.after(f.close)
  const r = f.cat.enqueue(f.task(f.project('A'), 'a'))!
  f.db.set('prefs', { ...f.db.prefs, paused: true })
  f.plan(null)
  await f.start()
  assert.equal(f.run(r).state, 'running')
  await f.advance(1000)
  assert.equal(f.run(r).state, 'stopping')
})
