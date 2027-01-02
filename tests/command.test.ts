import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './fixture'

test('a completed model turn must not hide an unavailable PowerShell runtime', async (t) => {
  const f = fixture()
  t.after(f.close)
  const r = f.cat.enqueue(f.task(f.project('a'), 'probe'))!
  await f.start()
  f.emit(r, 'item/completed', {
    item: {
      id: 'command1',
      type: 'commandExecution',
      exitCode: -1,
      status: 'failed',
      aggregatedOutput:
        'Failed to create unified exec process: app runtime provisioning service is unavailable',
    },
  })
  f.finish(r)
  assert.equal(f.run(r).state, 'failed')
  assert.match(f.run(r).reason, /命令.*启动/)
  assert.equal(f.run(r).verification, 'none')
})
test('a nonzero test command is visible without confusing it with a model error or successful verification', async (t) => {
  const f = fixture()
  t.after(f.close)
  const r = f.cat.enqueue(f.task(f.project('a'), 'check'))!
  await f.start()
  f.emit(r, 'item/completed', {
    item: {
      id: 'command1',
      type: 'commandExecution',
      exitCode: 1,
      status: 'failed',
      aggregatedOutput: 'Tests failed.',
    },
  })
  f.finish(r)
  assert.equal(f.run(r).state, 'completed')
  assert.match(f.run(r).reason, /命令.*失败|命令.*异常/)
  assert.equal(f.run(r).verification, 'none')
})
