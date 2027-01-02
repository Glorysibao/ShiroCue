import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture, latch, settle, TestPort } from './fixture'
import type { Port } from '../src/main/rpc'

test('an archived session needs an explicit new conversation and never silently retries or unarchives', async (t) => {
  const f = fixture()
  t.after(f.close)
  const task = f.task(f.project('old'), 'archived', { session: 'reuse', failure: 'retry' })
  f.db.put('tasks', { ...f.db.must('tasks', task), threadId: 'old' })
  f.port.handlers['thread/resume'] = () => {
    throw Error('session old is archived. Run codex unarchive old to unarchive it first.')
  }
  const run = f.cat.enqueue(task)!
  await f.start()
  assert.equal(f.run(run).state, 'failed')
  assert.match(f.run(run).reason, /已归档.*新会话/)
  assert.equal(f.db.open().length, 0)
  assert.equal(f.port.count('thread/unarchive'), 0)
  assert.equal(f.port.count('turn/start'), 0)
  assert.equal(f.db.must('tasks', task).threadId, 'old')
  await f.engine.action({ type: 'resetThread', id: task })
  await f.engine.action({ type: 'enqueue', id: task })
  await settle()
  assert.equal(f.port.count('thread/start'), 1)
  assert.equal(f.port.count('turn/start'), 1)
})

test('automatic work is never released while the last observed blocking window is missing', async (t) => {
  const f = fixture()
  t.after(f.close)
  const week = f.port.limits.rateLimits.secondary
  week.usedPercent = 100
  f.task(f.project('blocked'), 'auto', { trigger: 'available', enabled: true })
  await f.start()
  assert.equal(f.engine.snapshot().quota.state, 'blocked')
  delete f.port.limits.rateLimits.secondary
  await f.engine.action({ type: 'refresh' })
  await settle()
  assert.equal(f.port.count('turn/start'), 0)
  assert.equal(f.engine.snapshot().quota.state, 'unknown')
  f.port.limits.rateLimits.secondary = { ...week, usedPercent: 5 }
  await f.engine.action({ type: 'refresh' })
  await settle()
  assert.equal(f.port.count('turn/start'), 1)
})

test('a successful quota continuation consumes the repeating task for that same recovery', async (t) => {
  const f = fixture()
  t.after(f.close)
  const task = f.task(f.project('auto'), 'only-once', {
    session: 'reuse',
    trigger: 'available',
    repeat: true,
    enabled: true,
  })
  await f.start()
  const old = f.db.open()[0]
  assert.equal(old.taskId, task)
  const error = { codexErrorInfo: 'usageLimitExceeded', message: 'usage limit reached' }
  f.finish(old.id, 'failed', error)
  f.port.handlers['thread/read'] = () => ({
    thread: { id: old.threadId, turns: [{ id: old.turnId, status: 'failed', error }] },
  })
  f.port.limits.rateLimits.primary.usedPercent = 100
  await f.engine.action({ type: 'refresh' })
  f.port.limits.rateLimits.primary.usedPercent = 1
  await f.engine.action({ type: 'refresh' })
  await settle()
  await f.advance(800)
  const resumed = f.db.open()[0]
  assert.equal(resumed.origin, 'resume')
  assert.equal(resumed.threadId, old.threadId)
  f.finish(resumed.id)
  await f.advance(3500)
  assert.equal(f.port.count('turn/start'), 2)
  assert.equal(f.db.open().length, 0)
  f.port.limits.rateLimits.primary.usedPercent = 100
  await f.engine.action({ type: 'refresh' })
  f.port.limits.rateLimits.primary.usedPercent = 2
  await f.engine.action({ type: 'refresh' })
  await settle()
  assert.equal(f.port.count('turn/start'), 3)
})

test('a deadline during local cleanup is preserved and suppresses the retry of a failed turn', async (t) => {
  const f = fixture()
  t.after(f.close)
  const done = latch<boolean>()
  ;(f.port as Port).createWorker = () => {
    const child: Port = new TestPort()
    child.drain = () => done.promise
    return child
  }
  const task = f.task(f.project('race'), 'race', { failure: 'retry' })
  const run = f.cat.enqueue(task)!
  f.plan([task], 1000)
  await f.start()
  f.finish(run, 'failed', { message: 'test error' })
  await f.advance(1000)
  assert.equal(f.run(run).state, 'stopping')
  done.resolve(true)
  await settle()
  assert.equal(f.run(run).state, 'failed')
  assert.equal(f.run(run).stopCause, 'schedule')
  assert.equal(f.db.open().length, 0)
})

test('a matching early completion is processed only after the actual receipt, never by thread alone', async (t) => {
  const f = fixture()
  t.after(f.close)
  const ack = latch<any>()
  f.port.handlers['turn/start'] = () => ack.promise
  const run = f.cat.enqueue(f.task(f.project('early'), 'early'))!
  await f.start()
  const threadId = f.run(run).threadId
  f.port.notice('turn/completed', { threadId, turn: { id: 'external', status: 'interrupted' } })
  f.port.notice('turn/completed', {
    threadId,
    turn: { id: 'ours', status: 'completed', items: [{ type: 'agentMessage', text: 'ok' }] },
  })
  f.port.notice('turn/completed', { threadId, turn: { id: 'unrelated', status: 'failed' } })
  assert.equal(f.run(run).state, 'submitting')
  ack.resolve({ turn: { id: 'ours', status: 'inProgress' } })
  await settle()
  assert.equal(f.run(run).state, 'completed')
  assert.equal(f.run(run).response, 'ok')
})

test('after the displayed reset time, status is checking until a fresh read succeeds', async (t) => {
  const f = fixture()
  t.after(f.close)
  f.port.limits.rateLimits.primary.resetsAt = (f.time.value + 12000) / 1000
  await f.start()
  assert.equal(f.engine.snapshot().quota.state, 'available')
  await f.advance(12000)
  assert.equal(f.engine.snapshot().quota.state, 'checking')
  f.cat.enqueue(f.task(f.project('clock'), 'after reset'))
  await f.advance(1000)
  assert.equal(f.port.count('turn/start'), 0)
  f.port.limits.rateLimits.primary.resetsAt = (f.time.value + 15000000) / 1000
  await f.advance(12200)
  await f.advance(700)
  assert.equal(f.engine.snapshot().quota.state, 'available')
  assert.equal(f.port.count('turn/start'), 1)
})

test('queued automatic work coalesces missed recovery windows instead of immediately starting again', async (t) => {
  const f = fixture()
  t.after(f.close)
  const p = f.project('missed')
  const run = f.cat.enqueue(f.task(p, 'long'))!
  f.task(p, 'backlog', { trigger: 'available', enabled: true, repeat: true })
  await f.start()
  assert.equal(f.db.open().length, 2)
  f.port.limits.rateLimits.primary.usedPercent = 100
  await f.engine.action({ type: 'refresh' })
  f.port.limits.rateLimits.primary.usedPercent = 2
  await f.engine.action({ type: 'refresh' })
  f.finish(run)
  await f.advance(800)
  const pending = f.db.open()[0]
  assert.equal(pending.state, 'running')
  f.finish(pending.id)
  await f.advance(3200)
  assert.equal(f.port.count('turn/start'), 2)
  assert.equal(f.db.open().length, 0)
})
