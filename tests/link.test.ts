import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { detectExternal } from '../src/main/detect'
import { commandStarted, TerminalIndex } from '../src/main/terminal-index'
import { cleanEnvironment } from '../src/main/linked-server'
import { fixture } from './fixture'

test('activity hints require a writer lock, latest in-progress turn, and non-archived thread', () => {
  mkdirSync(resolve('.tmp'), { recursive: true })
  const root = mkdtempSync(resolve('.tmp/hints-'))
  assert.equal(detectExternal(root).items.length, 0)
  const locks = join(root, 'thread-writer-locks')
  mkdirSync(locks)
  const hist = new DatabaseSync(join(root, 'thread_history_1.sqlite'))
  const state = new DatabaseSync(join(root, 'state_5.sqlite'))
  hist.exec(
    'CREATE TABLE thread_turns(thread_id TEXT,turn_id TEXT,status TEXT,started_at INTEGER,rollout_ordinal INTEGER)',
  )
  state.exec('CREATE TABLE threads(id TEXT,title TEXT,cwd TEXT,originator TEXT,name TEXT,archived INTEGER)')
  const add = hist.prepare('INSERT INTO thread_turns VALUES(?,?,?,1798000123,?)')
  const meta = state.prepare("INSERT INTO threads VALUES(?,?,'D:\\Project','Codex','',?)")
  let valid = ''
  for (const name of ['current', 'done', 'archived', 'unlocked']) {
    const key = randomUUID()
    if (name === 'current') valid = key
    if (name !== 'unlocked') writeFileSync(join(locks, key + '.lock'), '')
    meta.run(key, name, name === 'archived' ? 1 : 0)
    add.run(key, 't1', 'inProgress', 1)
    if (name === 'done') add.run(key, 't2', 'completed', 2)
  }
  hist.close()
  state.close()
  const result = detectExternal(root)
  assert.equal(result.items.length, 1)
  assert.equal(result.items[0].threadId, valid)
  assert.equal(result.items[0].title, 'current')
})
test('the link keeps only correlated IDs, rejects unrelated messages and never changes its parent environment', () => {
  const e = { threadId: 't1', turnId: 'u1', itemId: 'i1', processId: 'p1' }
  const frame = {
    method: 'item/started',
    params: {
      threadId: 't1',
      turnId: 'u1',
      item: { type: 'commandExecution', id: 'i1', processId: 'p1', command: 'private text' },
    },
  }
  const ids = commandStarted(Buffer.from(JSON.stringify(frame)))
  assert.deepEqual(ids, e)
  const index = new TerminalIndex()
  index.add(ids!)
  assert.ok(index.owns(e))
  for (const field of Object.keys(e)) assert.equal(index.owns({ ...e, [field]: 'successor' }), false)
  assert.equal(commandStarted(Buffer.from('not json')), undefined)
  assert.equal(commandStarted(Buffer.from(JSON.stringify({ ...frame, method: 'item/completed' }))), undefined)
  const before = process.env.CODEX_WINDOWS_REGISTERED_CORE
  const env = cleanEnvironment()
  assert.equal(env.CODEX_WINDOWS_REGISTERED_CORE, undefined)
  assert.equal(env.FLOW_LINK_TOKEN, undefined)
  assert.equal(process.env.CODEX_WINDOWS_REGISTERED_CORE, before)
})
test('restart marks in-flight external attempts unconfirmed and never resends them', async () => {
  const f = fixture()
  try {
    const now = f.time.value
    f.db.put('stop_plans', {
      id: 'was-checking',
      scope: 'selected',
      taskIds: [],
      names: [],
      when: now - 1000,
      created: now - 5000,
      processedAt: now - 1000,
      status: 'fired',
      interrupted: [],
      cancelled: [],
      held: 0,
      pause: false,
      cancelQueued: false,
      external: { owner: 'gone', targets: [], all: true },
      externalResult: { state: 'checking', message: 'pending', entries: [] },
    })
    await f.start()
    assert.equal(f.engine.snapshot().plans[0].externalResult?.state, 'unknown')
    assert.equal(f.port.count('turn/interrupt'), 0)
  } finally {
    f.close()
  }
})
