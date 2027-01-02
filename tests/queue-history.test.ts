import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fixture } from './fixture'

test('queued prompt edits change only the pending execution', async (t) => {
  const f = fixture()
  t.after(f.close)
  const taskId = f.task(f.project('queue-edit'), 'edit')
  const id = f.cat.enqueue(taskId)!
  await f.engine.action({ type: 'editRunPrompt', id, prompt: 'Updated prompt' })
  assert.equal(f.run(id).task.prompt, 'Updated prompt')
  assert.equal(f.db.must('tasks', taskId).prompt, 'only edit')
  await f.start()
  assert.equal(f.port.calls.find((call) => call.method === 'turn/start')?.params.input[0].text, 'Updated prompt')
  await assert.rejects(f.engine.action({ type: 'editRunPrompt', id, prompt: 'Too late' }))
})

test('cancelled queue entries stay out of history and undo restores their exact draft', async (t) => {
  const f = fixture()
  t.after(f.close)
  const task = f.task(f.project('queue-undo'), 'undo')
  const id = f.cat.enqueue(task)!
  await f.engine.action({ type: 'editRunPrompt', id, prompt: 'Keep these edits' })
  await f.engine.action({ type: 'cancelQueuedRun', id })
  assert.equal(f.run(id).state, 'cancelled')
  assert.equal(f.engine.snapshot().runs.length, 0)
  assert.equal(f.engine.snapshot().historyCount, 0)
  assert.deepEqual(f.engine.history(0, true), [])
  await f.engine.action({ type: 'undoQueuedRun', id })
  assert.equal(f.run(id).state, 'queued')
  assert.equal(f.run(id).task.prompt, 'Keep these edits')
  await f.engine.action({ type: 'cancelQueuedRun', id })
  const replacement = f.cat.enqueue(task)!
  await assert.rejects(f.engine.action({ type: 'undoQueuedRun', id }))
  assert.equal(f.run(replacement).state, 'queued')
})

test('completed history can be archived and restored without losing details', async (t) => {
  const f = fixture()
  t.after(f.close)
  const task = f.task(f.project('queue-archive'), 'archive')
  const id = f.cat.enqueue(task)!
  await f.start()
  f.finish(id)
  await f.engine.action({ type: 'archiveRun', id, value: true })
  assert.equal(f.engine.snapshot().historyCount, 0)
  assert.equal(f.engine.snapshot().archivedHistoryCount, 1)
  assert.equal(f.engine.history(0, true)[0].id, id)
  assert.equal(f.engine.detail(id).run.task.prompt, 'only archive')
  await f.engine.action({ type: 'archiveRun', id, value: false })
  assert.equal(f.engine.history(0)[0].id, id)
  assert.equal(f.engine.snapshot().archivedHistoryCount, 0)
})