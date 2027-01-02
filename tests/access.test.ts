import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './fixture'

test('new project uses full access for both thread and turn without changing global config', async (t) => {
  const f = fixture()
  t.after(f.close)
  const base = f.project('full')
  const project = f.db.must('projects', base)
  f.cat.project({ ...project, sandbox: undefined as any })
  const work = f.cat.enqueue(f.task(base, 'ready'))!
  f.port.handlers['thread/start'] = () => ({ ...f.port.thread(), sandbox: { type: 'dangerFullAccess' } })
  await f.start()
  assert.equal(f.run(work).state, 'running')
  assert.equal(f.port.calls.find((c) => c.method === 'thread/start')!.params.sandbox, 'danger-full-access')
  assert.deepEqual(f.port.calls.find((c) => c.method === 'turn/start')!.params.sandboxPolicy, {
    type: 'dangerFullAccess',
  })
})
test('project write permission sends just the chosen project explicitly, including on a resumed session', async (t) => {
  const f = fixture()
  t.after(f.close)
  const p = f.project('writer'),
    stored = f.db.must('projects', p)
  f.cat.project({ ...stored, sandbox: 'workspace-write' })
  const tid = f.task(p, 'resume', { session: 'reuse' })
  f.db.put('tasks', { ...f.db.must('tasks', tid), threadId: 'my-thread' })
  f.cat.enqueue(tid)
  f.port.handlers['thread/resume'] = () => ({
    ...f.port.thread('my-thread'),
    sandbox: { type: 'workspaceWrite' },
  })
  await f.start()
  assert.deepEqual(f.port.calls.find((c) => c.method === 'turn/start')!.params.sandboxPolicy, {
    type: 'workspaceWrite',
    writableRoots: [stored.path],
    networkAccess: false,
  })
})
test('a more permissive thread than requested cannot silently run commands', async (t) => {
  const f = fixture()
  t.after(f.close)
  const p = f.project('readonly'),
    id = f.cat.enqueue(f.task(p, 'safe'))!
  f.port.handlers['thread/start'] = () => ({ ...f.port.thread(), sandbox: { type: 'dangerFullAccess' } })
  await f.start()
  assert.equal(f.run(id).state, 'failed')
  assert.equal(f.port.count('turn/start'), 0)
})
