import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { WebSocketServer } from 'ws'
import { SharedSchedules } from '../src/main/shared-schedules'
import { fixture, latch } from './fixture'

test('scheduled prompt waits for the original shared gateway, then submits once to the original thread', async (t) => {
  const f = fixture()
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  await once(server, 'listening')
  const a = server.address()
  assert(a && typeof a !== 'string')
  const url = (path: string) => 'ws://127.0.0.1:' + a.port + '/' + path
  const calls: any[] = []
  let active = true
  server.on('connection', ws => ws.on('message', raw => {
    const m = JSON.parse(String(raw))
    if (m.id === undefined) return
    calls.push(m)
    const thread = {id:'original-thread',name:'Shared session',cwd:process.cwd(),status:{type:active?'active':'idle'}}
    const result = m.method==='initialize' ? {userAgent:'test'}
      : m.method==='thread/loaded/list' ? {data:[]}
      : m.method==='account/read' ? {account:{type:'chatgpt',email:'test@example.invalid'}}
      : m.method==='thread/read' ? {thread: {...thread,status:{type:active?'active':'notLoaded'}}}
      : m.method==='thread/resume' ? {thread,approvalPolicy:'never',sandbox:{type:'workspaceWrite'}}
      : m.method==='turn/start' ? {turn:{id:'new-turn'}} : assert.fail(m.method)
    ws.send(JSON.stringify({id:m.id,result}))
  }))
  await f.start()
  t.after(()=> { f.close(); for(const ws of server.clients)ws.terminate(); server.close() })
  const connect = (path:string) => f.engine.action({type:'connectExternal',address:url(path)})
  const disconnect = () => f.engine.action({type:'disconnectExternal'})
  await connect('private-origin')
  const when=f.time.value+2000
  const plan=await f.engine.action({type:'scheduleShared',owner:f.engine.external.state.owner!,threadId:'original-thread',when,prompt:'A new prompt'})
  await f.engine.shared.tick()
  assert.equal(calls.filter(m=>m.method==='turn/start').length,0)
  await disconnect()
  f.time.value=when
  await connect('other-gateway')
  await f.engine.shared.tick()
  assert.equal(calls.filter(m=>m.method==='turn/start').length,0)
  await disconnect()
  await connect('private-origin')
  await f.engine.shared.tick()
  assert.equal(calls.filter(m=>m.method==='turn/start').length,0)
  active=false
  f.time.value+=5000
  await Promise.all([f.engine.shared.tick(),f.engine.shared.tick()])
  const submits=calls.filter(m=>m.method==='turn/start')
  assert.equal(submits.length,1, JSON.stringify({ calls: calls.map(m => m.method), state: f.engine.snapshot().sharedSchedules.map(s => s.status) }))
  assert.equal(calls.filter(m=>m.method==='thread/resume').length,1)
  assert.equal(submits[0].params.threadId,'original-thread')
  assert.equal(submits[0].params.input[0].text,'A new prompt')
  assert.equal(submits[0].params.sandboxPolicy.type,'workspaceWrite')
  assert.equal(f.engine.snapshot().sharedSchedules.find(s=>s.id===plan)?.status,'submitted')
  assert(!JSON.stringify(f.engine.snapshot()).includes('private-origin'))
})


test('a persisted submitting intent is marked uncertain after restart and never resubmitted', async (t) => {
  const f = fixture()
  t.after(f.close)
  const d = f.db
  d.put('shared_schedules', {
    id:'in-flight',threadId:'original-thread',title:'Original',prompt:'Do not repeat',
    when:f.time.value-1000,status:'submitting',backendKey:'private-hash',accountKey:'account-hash',cwd:process.cwd(),
  })
  const schedules = new SharedSchedules(d,f.engine.external,()=>{},()=>f.time.value)
  schedules.recover()
  await schedules.tick()
  assert.equal(d.must('shared_schedules','in-flight').status,'uncertain')
  assert(!JSON.stringify(schedules.snapshot()).includes('private-hash'))
  assert.throws(()=>schedules.cancel('in-flight'))
})
for (const initialUsed of [45, 100]) test('shared quota trigger waits for fresh recovery from ' + initialUsed + '% and submits once', async (t) => {
  const f = fixture()
  t.after(f.close)
  const calls: { method: string; params: any }[] = []
  const reset = f.time.value + 10000
  let recovered = false
  let busy = false
  const client = {
    async call(method: string, params: any) {
      calls.push({ method, params })
      if (method === 'account/read') return { account: { type: 'chatgpt', email: 'quota@example.invalid' } }
      if (method === 'account/rateLimits/read')
        return { rateLimits: { primary: { usedPercent: recovered ? 5 : initialUsed, resetsAt: (recovered ? reset + 3600000 : reset) / 1000, windowDurationMins: 60 } } }
      if (method === 'thread/read')
        return { thread: { id: 'target', cwd: process.cwd(), status: { type: busy ? 'active' : 'idle' } } }
      if (method === 'turn/start') return { turn: { id: 'done' } }
      assert.fail(method)
    },
  }
  const conn = { client, owner: 'owner', scheduleKey: 'gateway' }
  const schedules = new SharedSchedules(f.db, { scheduleConnection: () => conn } as any, () => {}, () => f.time.value)
  const id = await schedules.add({ type: 'scheduleShared', owner: 'owner', threadId: 'target',
    when: 0, quotaRecovery: true, prompt: 'original' })
  await schedules.tick()
  assert.equal(calls.filter(({method}) => method === 'turn/start').length, 0)
  schedules.edit({ type: 'editSharedSchedule', id, prompt: 'edited' })
  f.time.value = reset + 30000
  await schedules.tick()
  assert.equal(calls.filter(({method}) => method === 'turn/start').length, 0)
  f.time.value += 30000
  recovered = true
  busy = true
  await schedules.tick()
  assert.equal(calls.filter(({method}) => method === 'turn/start').length, 0)
  f.time.value += 5000
  busy = false
  await schedules.tick()
  assert.deepEqual(calls.filter(({method}) => method === 'turn/start').map(({params}) => params.input[0].text), ['edited'])
  assert.equal(schedules.snapshot()[0].status, 'submitted')
  assert.throws(() => schedules.edit({ type: 'editSharedSchedule', id, prompt: 'too late' }))
  schedules.archive(id, true)
  assert(schedules.snapshot()[0].archivedAt)
  schedules.archive(id, false)
  assert.equal(schedules.snapshot()[0].archivedAt, undefined)
})

test('shared cancellation immediately hides the schedule and undo restores its prompt', (t) => {
  const f = fixture()
  t.after(f.close)
  const id = 'recoverable'
  f.db.put('shared_schedules', {
    id, threadId: 'target', title: 'Shared', prompt: 'original', when: f.time.value + 120000,
    status: 'waiting', backendKey: 'gateway', accountKey: 'account', cwd: process.cwd(),
  })
  const schedules = f.engine.shared
  schedules.edit({ type: 'editSharedSchedule', id, prompt: 'edited' })
  schedules.cancel(id)
  assert.equal(schedules.snapshot().length, 0)
  schedules.undo(id)
  assert.equal(schedules.snapshot()[0].status, 'waiting')
  assert.equal(schedules.snapshot()[0].prompt, 'edited')
  assert.throws(() => schedules.undo(id))
})

test('cancel and undo invalidate a dispatch already checking the thread', async (t) => {
  const f = fixture()
  t.after(f.close)
  const checking = latch<void>()
  const proceed = latch<void>()
  const submitted: string[] = []
  let checkThread = false
  const client = {
    async call(method: string, params: any) {
      if (method === 'account/read') return { account: { type: 'chatgpt', email: 'queue@example.invalid' } }
      if (method === 'thread/read') {
        if (checkThread) {
          checkThread = false
          checking.resolve()
          await proceed.promise
        }
        return { thread: { id: 'target', cwd: process.cwd(), status: { type: 'idle' } } }
      }
      if (method === 'turn/start') {
        submitted.push(params.input[0].text)
        return { turn: { id: 'done' } }
      }
      assert.fail(method)
    },
  }
  const conn = { client, owner: 'owner', scheduleKey: 'gateway' }
  const schedules = new SharedSchedules(f.db, { scheduleConnection: () => conn } as any, () => {}, () => f.time.value)
  const when = f.time.value + 1000
  const id = await schedules.add({ type: 'scheduleShared', owner: 'owner', threadId: 'target', when, prompt: 'old prompt' })
  f.time.value = when
  checkThread = true
  const attempt = schedules.tick()
  await checking.promise
  schedules.cancel(id)
  schedules.undo(id)
  schedules.edit({ type: 'editSharedSchedule', id, prompt: 'new prompt' })
  proceed.resolve()
  await attempt
  assert.deepEqual(submitted, [])
  await schedules.tick()
  assert.deepEqual(submitted, ['new prompt'])
})
