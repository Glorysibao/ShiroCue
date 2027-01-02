import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { WebSocketServer } from 'ws'
import { ExternalController } from '../src/main/external'

test('shared browsing pages through saved sessions and history without resuming or writing', async (t) => {
  const remote = new WebSocketServer({host:'127.0.0.1',port:0})
  await once(remote,'listening')
  const addr = remote.address()
  assert(addr && typeof addr !== 'string')
  const shared = new ExternalController(()=>{},()=>new Set(),Date.now)
  t.after(()=>{shared.disconnect(); remote.close()})
  const methods: string[] = []
  remote.on('connection',socket=>socket.on('message',raw=>{
    const {id,method,params}=JSON.parse(String(raw))
    if(id===undefined)return
    methods.push(method)
    const result = method==='initialize' ? {userAgent:'test'}
      : method==='thread/loaded/list' ? {data:[]}
      : method==='thread/list' ? {data:[{id:params.cursor?'session2':'session1',name:'Project',cwd:'L:/Example',updatedAt:1700000000,status:{type:'idle'}}],nextCursor:params.cursor?null:'next'}
      : method==='thread/turns/list' ? {data:[{id:'turn1',status:'completed',startedAt:1700000000,items:[{type:'userMessage',content:[{type:'text',text:'Task input'}]},{type:'agentMessage',text:'Task output'}]}],nextCursor:null}
      : assert.fail(method)
    socket.send(JSON.stringify({id,result}))
  }))
  await shared.connect(async()=>({port:addr.port}))
  const owner = shared.state.owner!
  const first = await shared.sessions(owner,false)
  assert.equal(first.data[0].cwd,'L:/Example')
  assert.equal(first.nextCursor,'next')
  assert.equal((await shared.sessions(owner,false,first.nextCursor)).data[0].id,'session2')
  const history = await shared.sessionTurns(owner,'session1')
  assert.deepEqual(history.data[0].messages,[{role:'user',text:'Task input'},{role:'assistant',text:'Task output'}])
  assert(!methods.includes('thread/resume'))
  await assert.rejects(shared.sessions('wrong-owner',false))
})
