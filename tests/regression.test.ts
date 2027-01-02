import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture, latch } from './fixture'
import { resolve, join } from 'node:path'
import { mkdirSync, mkdtempSync } from 'node:fs'

test('per-project occupancy and equal-priority project rotation A1 B1 C1 A2 B2', async (t) => {
  const f = fixture()
  t.after(f.close)
  for (const label of ['A', 'B', 'C']) {
    const p = f.project(label)
    for (let i = 1; i <= (label === 'C' ? 1 : 2); i++) f.cat.enqueue(f.task(p, label + i))
  }
  const order: string[] = []
  await f.start()
  for (let i = 0; i < 5; i++) {
    const running = f.db.open().filter((r) => r.state === 'running')
    assert.equal(running.length, 1)
    order.push(running[0].task.title)
    f.finish(running[0].id)
    await f.advance(550)
  }
  assert.deepEqual(order, ['A1', 'B1', 'C1', 'A2', 'B2'])
})
test('high priority respects global slots, project mutex and retained queue order', async (t) => {
  const f = fixture()
  t.after(f.close)
  f.db.set('prefs', { ...f.db.prefs, concurrency: 2 })
  const p = f.project('A'),
    q = f.project('B')
  const one = f.cat.enqueue(f.task(p, 'one'))!,
    two = f.cat.enqueue(f.task(p, 'two', { priority: 2 }))!,
    three = f.cat.enqueue(f.task(q, 'three'))!
  await f.start()
  assert.deepEqual(
    [one, two, three].map((id) => f.run(id).state),
    ['queued', 'running', 'running'],
  )
  assert.throws(() => f.db.put('task_runs', { ...f.run(one), state: 'submitting' }))
  assert.equal(f.run(one).state, 'queued')
})
test('snapshots preserve the submitted prompt, project and model after edits', async (t) => {
  const f = fixture()
  t.after(f.close)
  const p = f.project('A'),
    a = f.task(p, 'original'),
    id = f.cat.enqueue(a)!
  await f.start()
  f.cat.task({ ...f.db.must('tasks', a), prompt: 'new text' })
  f.cat.project({ ...f.db.must('projects', p), name: 'other', model: 'other model' })
  const { run } = f.engine.detail(id)
  assert.equal(run.task.prompt, 'only original')
  assert.equal(run.project.model, '')
  assert.equal(f.port.calls.find((c) => c.method === 'turn/start')?.params.input[0].text, 'only original')
  f.finish(id)
  assert.equal(f.run(id).verification, 'none')
  await f.engine.action({ type: 'verify', id, value: 'passed' })
  assert.equal(f.run(id).verification, 'passed')
})
test('project pause stops new claims, does not stop a running task, manual cancellation keeps definition', async (t) => {
  const f = fixture()
  t.after(f.close)
  const p = f.project('P'),
    t1 = f.task(p, 'one'),
    t2 = f.task(p, 'two')
  const r = f.cat.enqueue(t1)!,
    q = f.cat.enqueue(t2)!
  await f.start()
  await f.engine.action({ type: 'projectPause', id: p, value: true })
  assert.equal(f.run(r).state, 'running')
  f.finish(r)
  await f.advance(1000)
  assert.equal(f.run(q).state, 'queued')
  await f.engine.action({ type: 'stop', id: q })
  assert.equal(f.run(q).state, 'cancelled')
  assert.equal(f.db.must('tasks', t2).title, 'two')
})
test('human approval is never automatic, and timed stop rejects a late approval', async (t) => {
  const f = fixture()
  t.after(f.close)
  const p = f.project('P'),
    tid = f.task(p, 'check'),
    r = f.cat.enqueue(tid)!
  f.plan([tid])
  await f.start()
  const results: any[] = []
  f.port.request(
    'item/commandExecution/requestApproval',
    { threadId: f.run(r).threadId, turnId: f.run(r).turnId, command: 'test' },
    (reply) => results.push(reply),
  )
  assert.equal(f.run(r).state, 'attention')
  assert.deepEqual(results, [])
  const req = f.run(r).requests[0].id
  await f.advance(1000)
  await assert.rejects(f.engine.action({ type: 'respond', id: r, request: req, decision: 'accept' }))
  assert.deepEqual(results, [])
  f.finish(r, 'interrupted')
  assert.deepEqual(f.run(r).requests, [])
})
test('max runtime and unattended questions independently trigger a targeted interrupt', async (t) => {
  for (const timeout of [1, 0]) {
    const f = fixture()
    t.after(f.close)
    f.db.set('prefs', { ...f.db.prefs, waitMinutes: 1 })
    const id = f.cat.enqueue(f.task(f.project('A'), 'qa', { timeout }))!
    await f.start()
    if (!timeout)
      f.port.request(
        'item/tool/requestUserInput',
        { threadId: f.run(id).threadId, turnId: f.run(id).turnId, questions: [{ id: 'q', question: 'name?' }] },
        () => assert.fail(),
      )
    await f.advance(59999)
    assert.equal(f.port.count('turn/interrupt'), 0)
    await f.advance(1)
    assert.equal(f.port.count('turn/interrupt'), 1)
    assert.equal(f.run(id).stopCause, timeout ? 'timeout' : 'attention')
  }
})
test('manual task retries stop after two attempts; scheduled cancellation never causes an automatic retry', async (t) => {
  const f = fixture()
  t.after(f.close)
  const a = f.task(f.project('P'), 'retry', { failure: 'retry' })
  f.cat.enqueue(a)
  await f.start()
  for (let i = 0; i < 3; i++) {
    const r = f.db.open()[0]
    assert.equal(r.attempt, i)
    assert.equal(r.state, 'running')
    f.finish(r.id, 'failed', { message: 'ordinary error' })
    await f.advance((i + 1) * 15000 + 10)
    await f.advance(600)
  }
  assert.equal(f.db.historyCount(), 3)
  assert.equal(f.db.open().length, 0)
  const last = f.cat.enqueue(a)!
  f.plan([a], 2000)
  await f.advance(700)
  await f.advance(1400)
  f.finish(last, 'interrupted')
  assert.equal(f.db.open().length, 0)
})
test('an interrupted submission without a receipt is never re-issued on restart', async (t) => {
  mkdirSync(resolve('.tmp'), { recursive: true })
  const path = join(mkdtempSync(resolve('.tmp/recover-')), 'db.sqlite')
  const f = fixture(path)
  const r = f.cat.enqueue(f.task(f.project('A'), 'uncertain'))!
  const pending = latch<any>()
  f.port.handlers['turn/start'] = () => pending.promise
  await f.start()
  assert.equal(f.run(r).state, 'submitting')
  f.close()
  const after = fixture(path)
  t.after(after.close)
  await after.start()
  await after.advance(5000)
  assert.equal(after.run(r).state, 'uncertain')
  assert.equal(after.port.count('turn/start'), 0)
  await after.engine.action({ type: 'resolve', id: r })
  assert.equal(after.run(r).state, 'failed')
})
test('restarting after a confirmed cycle does not generate a duplicate run', async (t) => {
  mkdirSync(resolve('.tmp'), { recursive: true })
  const path = join(mkdtempSync(resolve('.tmp/trigger-')), 'db.sqlite')
  const f = fixture(path)
  f.task(f.project('A'), 'once-per-window', {
    trigger: 'available',
    enabled: true,
    repeat: true,
    session: 'reuse',
  })
  await f.start()
  f.finish(f.db.open()[0].id)
  f.close()
  const next = fixture(path)
  t.after(next.close)
  await next.start()
  await next.advance(8000)
  assert.equal(next.db.historyCount(), 1)
  assert.equal(next.db.open().length, 0)
})
test('transaction rollback leaves no duplicate execution or stale project lock', (t) => {
  const f = fixture()
  t.after(f.close)
  const a = f.task(f.project('A'), 'atomic')
  assert.throws(() =>
    f.db.transaction(() => {
      f.cat.enqueue(a)
      f.cat.enqueue(a)
    }),
  )
  assert.equal(f.db.open().length, 0)
  assert(f.cat.enqueue(a))
})
