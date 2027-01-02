import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { AttachmentStore } from '../src/main/attachments'
import { fixture } from './fixture'

test('prompt attachments survive removal of originals and submit stable copies', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'shiro-attachments-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const image = join(root, 'screen.png')
  const file = join(root, 'my notes.pdf')
  const data = join(root, 'data')
  writeFileSync(image, 'image bytes')
  writeFileSync(file, 'document bytes')
  const refs = await new AttachmentStore(data).import([image, file])
  assert.equal(refs[0].kind, 'image')
  assert.equal(refs[1].kind, 'file')
  assert.equal(refs[1].name, 'my notes.pdf')
  unlinkSync(image)
  unlinkSync(file)

  const reopened = new AttachmentStore(data)
  const imageCopy = join(data, refs[0].id, 'screen.png')
  const fileCopy = join(data, refs[1].id, 'my notes.pdf')
  assert.deepEqual(reopened.validate(refs), refs)
  const [prompt, picture] = reopened.input('Inspect both items', refs)
  assert.equal(prompt.type, 'text')
  assert.ok(prompt.text.startsWith('Inspect both items'))
  assert.ok(prompt.text.includes(JSON.stringify(fileCopy)))
  assert.deepEqual(picture, { type: 'localImage', path: imageCopy })
  assert.equal(readFileSync(imageCopy, 'utf8'), 'image bytes')
  assert.equal(readFileSync(fileCopy, 'utf8'), 'document bytes')
  assert.deepEqual(reopened.input('Existing task'), [{ type: 'text', text: 'Existing task', text_elements: [] }])
})

test('attachment selection validates references and avoids partial batches', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'shiro-attachments-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, 'notes.txt')
  const folder = join(root, 'folder')
  const data = join(root, 'data')
  writeFileSync(file, 'notes')
  mkdirSync(folder)
  const store = new AttachmentStore(data)
  await assert.rejects(store.import([file, folder]))
  assert.deepEqual(readdirSync(data), [])
  await assert.rejects(store.import([file, file], 1))
  const [ref] = await store.import([file])
  assert.throws(() => store.validate([{ ...ref, id: '../' }]))
  assert.throws(() => store.input('Inspect notes', [{ ...ref, kind: 'image' }]))
  unlinkSync(join(data, ref.id, ref.name))
  assert.throws(() => store.input('Inspect notes', [ref]))
})

test('local runs submit their queued attachments and fail safely when a copy is missing', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'shiro-run-attachments-'))
  const image = join(root, 'screen.png')
  const data = join(root, 'data')
  const store = new AttachmentStore(data)
  const f = fixture(':memory:', store)
  t.after(() => {
    f.close()
    rmSync(root, { recursive: true, force: true })
  })
  writeFileSync(image, 'image bytes')
  const attachments = await store.import([image])
  const project = f.project('attachment-dispatch')
  const task = f.task(project, 'review', { attachments })
  const run = f.cat.enqueue(task)!
  f.cat.task({ ...f.db.must('tasks', task), attachments: [] })
  const stale = f.cat.enqueue(f.task(project, 'stale review', { attachments }))!
  await f.start()
  assert.equal(f.run(run).state, 'running')
  const copy = join(data, attachments[0].id, 'screen.png')
  assert.deepEqual(f.port.calls.find(({ method }) => method === 'turn/start')?.params.input, [
    { type: 'text', text: 'only review', text_elements: [] },
    { type: 'localImage', path: copy },
  ])
  unlinkSync(copy)
  f.finish(run)
  await f.advance(1000)
  assert.equal(f.run(stale).state, 'failed')
  assert.equal(f.port.count('turn/start'), 1)
})
