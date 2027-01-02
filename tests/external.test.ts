import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { WebSocketServer } from 'ws'
import { localEndpoint } from '../src/main/local-client'
import { fixture } from './fixture'
import type { ExternalSelection, Plan, PlanDraft } from '../src/common/types'

async function setup(path?: string) {
  const f = fixture()
  const service = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  await once(service, 'listening')
  const addr = service.address()
  assert.ok(addr && typeof addr !== 'string')
  const turns = new Map(
    ['one', 'two'].map((id) => [
      id,
      { id: 'turn-' + id, status: 'inProgress', startedAt: f.time.value / 1000 },
    ]),
  )
  const requests: string[] = []
  const stoppedTerminals: string[] = []
  const shells = new Map<string, { itemId: string; processId: string }[]>()
  let quiet = false,
    noTargets = false
  service.on('connection', (ws, request) => {
    if (path ? request.url !== path : request.headers.authorization !== 'Bearer test-only') {
      ws.close()
      return
    }
    ws.on('message', (b) => {
      const { method, params: p, id } = JSON.parse(String(b))
      if (method === 'initialized') return
      const reply = (result: any) => ws.send(JSON.stringify({ id, result }))
      const t = turns.get(p?.threadId)
      if (method === 'initialize') reply({ userAgent: 'codex/test' })
      else if (method === 'thread/backgroundTerminals/list') reply({ data: shells.get(p.threadId) || [] })
      else if (method === 'thread/backgroundTerminals/terminate') {
        stoppedTerminals.push(p.threadId + '/' + p.processId)
        const list = shells.get(p.threadId) ?? []
        shells.set(
          p.threadId,
          list.filter((x) => x.processId !== p.processId),
        )
        reply({ terminated: true })
      } else if (method === 'thread/loaded/list')
        reply(
          noTargets ? { data: [] } : p.cursor ? { data: ['two'] } : { data: ['one'], nextCursor: 'cursor-2' },
        )
      else if (method === 'thread/read')
        reply({
          thread: {
            id: p.threadId,
            name: 'Demo ' + p.threadId,
            originator: 'other',
            cwd: 'D:\\Example',
            status: { type: t?.status === 'inProgress' ? 'active' : 'idle' },
          },
        })
      else if (method === 'thread/turns/list') reply({ data: t ? [t] : [] })
      else if (method === 'turn/interrupt') {
        requests.push(p.threadId + '/' + p.turnId)
        assert.equal(p.turnId, t?.id)
        if (t && !quiet) t.status = 'interrupted'
        reply({})
      } else assert.fail('unexpected method ' + method)
    })
  })
  await f.start()
  const connect = () => f.engine.action(path
    ? { type: 'connectExternal', address: 'ws://127.0.0.1:' + addr.port + path }
    : { type: 'connectExternal', port: addr.port, token: 'test-only' })
  try {
    await connect()
  } catch (error) {
    f.close()
    for (const ws of service.clients) ws.terminate()
    service.close()
    throw error
  }
  const get = () => f.engine.snapshot().external
  const select = (all = false): ExternalSelection => ({
    owner: get().owner!,
    all,
    targets: all ? [] : get().rows.filter((r) => r.threadId === 'one'),
  })
  const plan = (external = select(), opts: Partial<PlanDraft> = {}) =>
    f.engine.action({
      type: 'plan',
      data: {
        external,
        scope: 'selected',
        taskIds: [],
        cancelQueued: false,
        pause: false,
        when: f.time.value + 1000,
        ...opts,
      },
    })
  async function result(id: string | undefined) {
    let p: Plan
    for (let i = 0; i < 300; i++) {
      p = f.db.must('stop_plans', id!)
      if (p.externalResult && p.externalResult.state !== 'checking') return p.externalResult
      await delay(30)
    }
    throw Error('no result')
  }
  return {
    ...f,
    select,
    plan,
    get,
    connect,
    turns,
    requests,
    result,
    shells,
    stoppedTerminals,
    quiet: () => {
      quiet = true
    },
    unload: () => {
      noTargets = true
    },
    cleanup: () => {
      f.close()
      for (const w of service.clients) w.terminate()
      service.close()
    },
  }
}
test('external connection: paginated, explicit, one selected, secrets never enter the plan or snapshot', async (t) => {
  const f = await setup()
  t.after(f.cleanup)
  assert.equal(f.get().rows.length, 2)
  const id = await f.plan()
  assert.ok(!JSON.stringify(f.engine.snapshot()).includes('test-only'))
  await f.advance(1000)
  assert.equal((await f.result(id)).entries[0].status, 'interrupted')
  assert.deepEqual(f.requests, ['one/turn-one'])
  assert.equal(f.turns.get('two')?.status, 'inProgress')
  assert.equal(f.db.prefs.paused, false)
  assert.equal(f.port.count('turn/interrupt'), 0)
})
test('external immediate stop and overlapping deadline share a request', async (t) => {
  const f = await setup()
  t.after(f.cleanup)
  const target = f.select()
  const id = await f.plan()
  const manual = await f.engine.action({ type: 'stopExternal', external: target })
  await f.advance(1100)
  await Promise.all([f.result(id), f.result(manual)])
  assert.equal(f.requests.length, 1)
  assert.equal(f.db.must('stop_plans', manual!).immediate, true)
})
test('same thread, new turn: skip instead of interrupting its successor', async (t) => {
  const f = await setup()
  t.after(f.cleanup)
  const id = await f.plan()
  f.turns.get('one')!.id = 'replacement'
  await f.advance(1250)
  assert.equal((await f.result(id)).entries[0].status, 'skipped')
  assert.deepEqual(f.requests, [])
})
test('direct service leaves unrelated shells and reused terminal IDs untouched', async (t) => {
  const f = await setup()
  t.after(f.cleanup)
  const accepted = { itemId: 'exec-sleep', processId: 'p1' },
    previous = { itemId: 'exec-stay', processId: 'p2' }
  f.shells.set('one', [accepted, previous])
  await f.engine.action({ type: 'refreshExternal' })
  const sel = f.select()
  sel.targets[0].terminals = [accepted]
  const id = await f.plan(sel)
  f.shells.set('one', [{ itemId: 'different-command', processId: 'p1' }, previous])
  await f.advance(1100)
  const r = await f.result(id)
  assert.equal(r.entries[0].remaining, 2)
  assert.deepEqual(f.stoppedTerminals, [])
})
test('direct service honors an explicit terminal but never additional ones', async (t) => {
  const f = await setup()
  t.after(f.cleanup)
  const accepted = { itemId: 'exec-sleep', processId: 'p1' },
    previous = { itemId: 'exec-stay', processId: 'p2' }
  f.shells.set('one', [accepted, previous])
  await f.engine.action({ type: 'refreshExternal' })
  const sel = f.select()
  sel.targets[0].terminals = [{ ...accepted, itemId: 'missing' }]
  await assert.rejects(f.plan(sel))
  sel.targets[0].terminals = [accepted]
  const id = await f.plan(sel)
  await f.advance(1100)
  const r = await f.result(id)
  assert.equal(r.entries[0].terminated, 1)
  assert.deepEqual(f.stoppedTerminals, ['one/p1'])
  assert.deepEqual(f.shells.get('one'), [previous])
})
test('unloaded history cannot authorize a stop; disconnect and reattach cannot inherit plans', async (t) => {
  const f = await setup()
  t.after(f.cleanup)
  const id = await f.plan()
  const old = f.select(true)
  const again = await f.plan(old, { when: f.time.value + 2000 })
  f.unload()
  await f.advance(1000)
  assert.equal((await f.result(id)).entries[0].status, 'unknown')
  await f.engine.action({ type: 'disconnectExternal' })
  await f.connect()
  await assert.rejects(f.plan(old))
  await f.advance(1000)
  assert.equal((await f.result(again)).state, 'unknown')
  assert.deepEqual(f.requests, [])
})
test('all external resolves at trigger time, excludes new turns after a missed deadline, leaves ShiroCue queue alone', async (t) => {
  const f = await setup()
  t.after(f.cleanup)
  const id = await f.plan(f.select(true))
  f.turns.get('two')!.startedAt = f.time.value / 1000 + 2
  const rid = f.cat.enqueue(f.task(f.project('held'), 'stay'))
  f.db.set('prefs', { ...f.db.prefs, paused: true })
  await f.advance(3000)
  await f.result(id)
  assert.deepEqual(f.requests, ['one/turn-one'])
  assert.ok(f.db.must('task_runs', rid!).state !== 'cancelled')
})
test('only explicit mixed plan stops external turns as well as ShiroCue queue', async (t) => {
  const f = await setup()
  t.after(f.cleanup)
  const id = await f.plan(f.select(true), { scope: 'all', pause: true, cancelQueued: true })
  const local = f.cat.enqueue(f.task(f.project('both'), 'both'))
  await f.advance(1000)
  await f.result(id)
  assert.deepEqual(f.requests.sort(), ['one/turn-one', 'two/turn-two'])
  assert.equal(f.db.must('task_runs', local!).state, 'cancelled')
  assert.equal(f.db.prefs.paused, true)
})
test('ACK without terminal status is unconfirmed', async (t) => {
  const f = await setup()
  t.after(f.cleanup)
  f.quiet()
  const id = await f.plan()
  await f.advance(1000)
  const check = await f.result(id)
  assert.equal(check.state, 'unknown')
  assert.equal(check.entries[0].status, 'unknown')
  assert.deepEqual(f.requests, ['one/turn-one'])
})
test('empty or forged targets, invalid port, mismatched owner and empty selection never broaden scope', async (t) => {
  const f = await setup()
  t.after(f.cleanup)
  const one = f.select()
  await assert.rejects(f.plan({ ...one, targets: [] }))
  await assert.rejects(f.plan({ ...one, owner: 'forged' }))
  await assert.rejects(f.plan({ ...one, targets: [{ ...one.targets[0], turnId: 'forged' }] }))
  await assert.rejects(f.engine.action({ type: 'stopExternal', external: f.select(true) }))
  await f.engine.action({ type: 'disconnectExternal' })
  await assert.rejects(f.engine.action({ type: 'connectExternal', port: -1 }))
  assert.deepEqual(f.requests, [])
})


test('private WebSocket path lists and interrupts only the selected shared turn', async (t) => {
  const path = '/private-test-path?client=desktop'
  const f = await setup(path)
  t.after(f.cleanup)
  assert.equal(f.get().rows.length, 2)
  const id = await f.engine.action({ type: 'stopExternal', external: f.select() })
  assert.equal((await f.result(id)).entries[0].status, 'interrupted')
  assert.deepEqual(f.requests, ['one/turn-one'])
  assert.equal(f.turns.get('two')?.status, 'inProgress')
  assert(!JSON.stringify(f.engine.snapshot()).includes(path))
  assert(!JSON.stringify(f.db.must('stop_plans', id!)).includes(path))
})

test('full address only accepts explicit IPv4 loopback WebSockets without URL credentials', () => {
  assert.equal(localEndpoint('ws://127.0.0.1:4518/private').port, 4518)
  for (const invalid of [
    'ws://127.0.0.1:4518@remote.example/private',
    'ws://remote.example:4518/private',
    'ws://127.0.0.1:4518\\@remote.example',
    'ws://127.0.0.1:4518/private#fragment',
    'ws://127.0.0.1:65536/private',
    'wss://127.0.0.1:4518/private',
    'ws://127.0.0.1/private',
  ]) assert.throws(() => localEndpoint(invalid), (error: Error) => !error.message.includes(invalid))
})
