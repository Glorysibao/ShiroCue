import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture, latch, settle, TestPort } from './fixture'
import type { Port } from '../src/main/rpc'

function workerPair() {
  const f = fixture(),
    finish = latch<boolean>()
  const children: TestPort[] = []
  ;(f.port as Port).createWorker = () => {
    const worker = new TestPort()
    children.push(worker)
    ;(worker as Port).drain = () => finish.promise
    return worker
  }
  const p = f.project('a')
  const r = f.cat.enqueue(f.task(p, 'check'))!
  f.plan([f.run(r).taskId], 600)
  return { ...f, r, children, drained: finish }
}
test('stopped is visible only after the matching turn AND its local worker have both ended', async (t) => {
  const f = workerPair()
  t.after(f.close)
  await f.start()
  await f.advance(600)
  assert.equal(f.children.length, 1)
  assert.equal(f.port.count('turn/start'), 0)
  assert.equal(f.children[0].count('turn/interrupt'), 1)
  f.finish(f.r, 'interrupted')
  assert.equal(f.run(f.r).state, 'stopping')
  f.drained.resolve(true)
  await settle()
  assert.equal(f.run(f.r).state, 'stopped')
  assert.equal(f.run(f.r).endedAt, f.time.value)
})
test('cannot certify stop on a worker cleanup failure', async (t) => {
  const f = workerPair()
  t.after(f.close)
  await f.start()
  await f.advance(600)
  f.finish(f.r, 'interrupted')
  f.drained.resolve(false)
  await settle()
  assert.equal(f.run(f.r).state, 'uncertain')
  assert.equal(f.run(f.r).endedAt, undefined)
})
test('lost interrupt notification still releases the local worker while retaining the audit hold', async (t) => {
  const f = workerPair()
  t.after(f.close)
  await f.start()
  await f.advance(600)
  f.drained.resolve(true)
  await f.advance(4000)
  assert.equal(f.run(f.r).state, 'uncertain')
  assert.equal(f.run(f.r).endedAt, undefined)
})
