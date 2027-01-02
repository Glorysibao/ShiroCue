/** Opt-in real client A + ShiroCue client B. Only sessions created by this script can
 * exist on the test service. Private random endpoints and command text are
 * excluded from the test report. No existing desktop connection is used. */
import { join, resolve } from 'node:path'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { WebSocket } from 'ws'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { Engine } from '../src/main/engine'
import { Store } from '../src/main/store'
import { findCodex } from '../src/main/rpc'
import { startService, desktopGateway } from '../src/main/linked-server'
import { TestPort } from './fixture'
import { TerminalIndex } from '../src/main/terminal-index'
import type { ExternalSelection } from '../src/common/types'

if (process.env.FLOW_CONFIRM_REAL_TASKS !== 'YES' || !process.env.FLOW_LIVE_DIR)
  throw Error('Set FLOW_CONFIRM_REAL_TASKS and FLOW_LIVE_DIR.')
const direct = process.env.FLOW_EXTERNAL_DIRECT === 'YES'
const dir = mkdtempSync(join(resolve(process.env.FLOW_LIVE_DIR), direct ? 'direct-' : 'external-'))
console.log('QA', dir)
const logs = join(dir, 'diagnostics')
mkdirSync(logs)
const service = await startService(findCodex(), dir)
let attached = 0
const index = new TerminalIndex()
const gate = await desktopGateway(service, () => attached++, index.add)
const summary: any = { verification: [], ownerEvents: [], timers: [], processes: [] }
const save = () => writeFileSync(join(dir, 'evidence.json'), JSON.stringify(summary, null, 2))
const log = (s: string) => {
  summary.verification.push(s)
  console.log(s)
  save()
}
const guard = async (fn: () => unknown, msg: string, ms = 90000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (fn()) return
    await delay(100)
  }
  throw Error(msg)
}
const ws = new WebSocket(gate.url, { perMessageDeflate: false })
ws.on('error', () => {})
let seq = 0
const pending = new Map<number, { ok: (val: any) => void; fail: () => void }>()
function rpc(method: string, params: any) {
  return new Promise<any>((resolve, reject) => {
    const id = ++seq
    const done = () => {
      clearTimeout(timer)
      pending.delete(id)
    }
    const fail = () => {
      done()
      reject(Error('owner RPC failed ' + method))
    }
    const timer = setTimeout(fail, 40000)
    pending.set(id, {
      ok: (v) => {
        done()
        resolve(v)
      },
      fail,
    })
    ws.send(JSON.stringify({ method, params, id }))
  })
}
ws.on('message', (value) => {
  const m = JSON.parse(String(value)),
    p = m.params
  if (m.method === 'turn/completed' || m.method === 'turn/started') {
    const ev = { type: m.method, thread: p.threadId, turn: p.turn.id, status: p.turn.status, at: Date.now() }
    summary.ownerEvents.push(ev)
    console.log('A', ev.type, ev.status, ev.turn.slice(-6))
    save()
  }
  if (m.method === 'item/completed' && p.item.type === 'commandExecution') {
    summary.ownerEvents.push({ type: 'command', thread: p.threadId, code: p.item.exitCode, at: Date.now() })
    save()
  }
  if (!m.method && m.id != null) {
    const c = pending.get(m.id)
    if (m.error) c?.fail()
    else c?.ok(m.result)
  }
})
async function rejects(url: string, origin?: string) {
  const other = new WebSocket(url, { origin, handshakeTimeout: 1500 })
  other.on('error', () => {})
  await assert.rejects(once(other, 'open'))
  other.terminate()
}
type Job = {
  name: string
  threadId: string
  turnId: string
  began: string
  done: string
  duration: number
  token: string
}
const own: Job[] = []
async function start(name: string, duration: number) {
  const cwd = join(dir, name)
  mkdirSync(cwd)
  const token = randomBytes(8).toString('hex')
  writeFileSync(
    join(cwd, 'probe.ps1'),
    [
      "$ErrorActionPreference = 'Stop'",
      "[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'started.txt'),[string]$PID+'|'+[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())",
      'Start-Sleep -Seconds ' + duration,
      "[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'finished.txt'),'" + token + "')",
      "Write-Output '" + token + "'",
    ].join('\r\n'),
  )
  const r = await rpc('thread/start', {
    cwd,
    sandbox: 'danger-full-access',
    approvalPolicy: 'on-request',
    ephemeral: false,
  })
  const threadId = r.thread.id
  const v = await rpc('turn/start', {
    threadId,
    cwd,
    sandboxPolicy: { type: 'dangerFullAccess' },
    input: [
      {
        type: 'text',
        text: '这是一次本机中断验收。仅运行一次 PowerShell 命令 & .\\probe.ps1 ，等待完成并只回复命令输出。脚本只在当前测试目录写开始和完成标记。不要读写其他文件，不要访问网络，不要执行其他命令。',
        text_elements: [],
      },
    ],
    effort: 'low',
  })
  const job = {
    name,
    threadId,
    turnId: v.turn.id,
    began: join(cwd, 'started.txt'),
    done: join(cwd, 'finished.txt'),
    duration,
    token,
  }
  own.push(job)
  return job
}
const outcome = (job: Job) =>
  summary.ownerEvents.find(
    (e: any) => e.thread === job.threadId && e.turn === job.turnId && e.type === 'turn/completed',
  )?.status
async function processEnded(j: Job) {
  const pid = Number(readFileSync(j.began, 'utf8').split('|')[0])
  const exists = () =>
    execFileSync(
      join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tasklist.exe'),
      ['/FI', 'PID eq ' + pid, '/FO', 'CSV', '/NH'],
      { windowsHide: true, encoding: 'utf8' },
    ).includes('"' + pid + '"')
  await guard(() => !exists(), 'PowerShell still running ' + j.name, 4500)
  log(j.name + ' PowerShell PID ' + pid + ' gone at ' + Date.now())
}
let flow: Engine | undefined
try {
  await once(ws, 'open')
  await rejects(service.url)
  await rejects(gate.url.split('/').slice(0, 3).join('/') + '/wrong')
  await rejects(gate.url, 'https://example.invalid')
  assert.equal(attached, 1)
  log('Local service refused anonymous WebSocket. Gateway refused a wrong path and browser origin.')
  await rpc('initialize', {
    clientInfo: { name: 'outside_probe', title: 'Independent Test Client', version: '1.0.0' },
    capabilities: { experimentalApi: false },
  })
  ws.send(JSON.stringify({ method: 'initialized' }))
  if (direct) {
    const job = await start('Direct-manual', 16)
    await guard(() => existsSync(job.began), 'Independent command did not start')
    log(
      'Original client started a new task before ShiroCue connected. No metadata link was shared with ShiroCue.',
    )
    const d = new Store(join(dir, 'flow.sqlite'))
    const app = (flow = new Engine(d, new TestPort()))
    await app.start()
    await app.action({ type: 'connectExternal', port: service.endpoint.port, token: service.endpoint.token })
    const x = app.snapshot().external
    assert.equal(x.linked, false)
    assert.equal(x.rows.length, 1)
    assert.equal(x.rows[0].turnId, job.turnId)
    assert.equal(x.rows[0].unassigned?.length, 1)
    const requested = Date.now()
    const id = await app.action({
      type: 'stopExternal',
      external: { owner: x.owner!, all: false, targets: [{ ...x.rows[0], terminals: x.rows[0].unassigned }] },
    })
    await guard(() => !!d.must('stop_plans', id!).externalResult?.entries.length, 'Manual no result', 15000)
    const p = d.must('stop_plans', id!)
    assert.equal(p.externalResult?.entries[0].terminated, 1)
    assert.equal(p.externalResult?.entries[0].status, 'interrupted')
    assert.equal(outcome(job), 'interrupted')
    await processEnded(job)
    summary.manual = { requested, processed: p.processedAt, confirmed: Date.now(), result: p.externalResult }
    log(
      'Direct local server connection stopped the selected external turn and the explicitly included terminal.',
    )
    assert.ok(!JSON.stringify(app.snapshot()).includes(service.endpoint.token))
    app.close()
    flow = undefined
    const [pid, t] = readFileSync(job.began, 'utf8').trim().split('|').map(Number)
    await delay(Math.max(1, t + job.duration * 1000 + 1800 - Date.now()))
    assert(!existsSync(job.done))
    summary.processes.push({ name: job.name, pid, start: t, turnStatus: outcome(job), completedCommand: false })
    log(
      'The independently launched PowerShell process did not write its completion marker after the expected end.',
    )
    summary.success = true
  } else {
    const [a, b] = await Promise.all([start('Independent-A', 22), start('Independent-B', 15)])
    await guard(() => [a, b].every((j) => existsSync(j.began)), 'Independent PowerShell start missing')
    assert.ok(!outcome(a) && !outcome(b))
    log('Two independent turns and both Windows PowerShell jobs started before ShiroCue was constructed.')
    const store = new Store(join(dir, 'flow.sqlite'))
    const f = (flow = new Engine(store, new TestPort(), {
      link: async () => ({ ...service.endpoint, owns: index.owns }),
    }))
    await f.start()
    await f.action({ type: 'launchLinked' })
    const peer = () => f.snapshot().external
    assert.equal(peer().rows.length, 2)
    assert.ok(peer().rows.every((r) => own.some((j) => j.threadId === r.threadId && j.turnId === r.turnId)))
    assert.equal(store.open().length, 0)
    log('ShiroCue attached as a second client and found both live executions. Its own queue is empty.')
    async function schedule(selection: ExternalSelection) {
      const when = Date.now() + 1600
      const id = await f.action({
        type: 'plan',
        data: { scope: 'selected', taskIds: [], external: selection, pause: false, cancelQueued: false, when },
      })
      const plan = () => store.must('stop_plans', id!)
      await guard(
        () => !!plan().externalResult && plan().externalResult!.state !== 'checking',
        'Deadline did not resolve',
        25000,
      )
      const p = plan()
      summary.timers.push({
        when,
        processed: p.processedAt,
        lateMs: p.processedAt! - when,
        status: p.status,
        scope: selection.all ? 'all' : 'selected',
        result: p.externalResult,
      })
      save()
      assert.ok(p.processedAt! >= when && p.processedAt! - when < 2000)
      assert.equal(p.externalResult?.state, 'confirmed')
      return p.externalResult!.entries
    }
    const entries = await schedule({
      owner: peer().owner!,
      targets: peer().rows.filter((t) => t.turnId === a.turnId),
      all: false,
    })
    assert.equal(entries.length, 1)
    assert.equal(entries[0].status, 'interrupted')
    assert.equal(entries[0].terminated, 1)
    await guard(() => outcome(a) === 'interrupted', 'owner A did not observe interruption', 8000)
    assert.ok(!outcome(b))
    await processEnded(a)
    log('Selected timer interrupted A only. Original owner verified interrupted and B continued.')
    await guard(() => outcome(b) === 'completed', 'unselected job B did not complete')
    assert.equal(readFileSync(b.done, 'utf8'), b.token)
    log('Unselected B completed and wrote its private control marker.')
    const [c, d] = await Promise.all([start('Independent-C', 21), start('Independent-D', 22)])
    await guard(() => [c, d].every((j) => existsSync(j.began)), 'All-scope batch did not start')
    assert.ok(!outcome(c) && !outcome(d))
    const all = await schedule({ owner: peer().owner!, targets: [], all: true })
    assert.deepEqual(all.map((v) => v.turnId).sort(), [c.turnId, d.turnId].sort())
    assert.ok(all.every((v) => v.status === 'interrupted'))
    assert.ok(all.every((v) => v.terminated === 1))
    await guard(
      () => [c, d].every((j) => outcome(j) === 'interrupted'),
      'owner did not confirm both interruptions',
      8000,
    )
    await processEnded(c)
    await processEnded(d)
    log('All-external timer discovered and interrupted C and D. Original owner confirmed both.')
    assert.equal(store.historyCount(), 0)
    f.close()
    flow = undefined
    await rpc('thread/loaded/list', { limit: 10 })
    log('Disconnecting ShiroCue left the independent client and service alive.')
    for (const j of own) {
      const [pid, t] = readFileSync(j.began, 'utf8').trim().split('|').map(Number)
      await delay(Math.max(1, t + j.duration * 1000 + 2000 - Date.now()))
      const finished = existsSync(j.done) && readFileSync(j.done, 'utf8') === j.token
      summary.processes.push({
        name: j.name,
        pid,
        start: t,
        turnStatus: outcome(j),
        completedCommand: finished,
      })
      console.log('PowerShell', j.name, pid, finished ? 'completed' : 'did not write completion')
    }
    save()
    assert.ok(summary.processes.every((r: any) => r.completedCommand === (r.turnStatus === 'completed')))
    log(
      'All three interrupted commands stopped before the marker. Only the control wrote its marker. No OS PID kill was used.',
    )
    summary.success = true
  }
} finally {
  flow?.close()
  for (const j of own)
    if (outcome(j))
      try {
        await rpc('thread/archive', { threadId: j.threadId })
      } catch {}
  save()
  ws.close()
  gate.close()
  service.stop()
}
