/** Opt in only. All prompts, commands, files, plans and turns belong to a new test folder. */
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Store } from '../src/main/store'
import { Engine } from '../src/main/engine'
import { AppServer } from '../src/main/rpc'

if (process.env.FLOW_CONFIRM_REAL_TASKS !== 'YES' || !process.env.FLOW_LIVE_DIR)
  throw Error('Only run with an explicit real-test directory and FLOW_CONFIRM_REAL_TASKS=YES.')
const root = mkdtempSync(join(resolve(process.env.FLOW_LIVE_DIR), 'powershell-'))
console.log('QA', root)
const logs = join(root, 'diagnostics')
mkdirSync(logs)
const d = new Store(join(root, 'flow.sqlite')),
  port = new AppServer(logs)
const errors: string[] = [],
  events: any[] = [],
  checks: any[] = []
const engine = new Engine(d, port, {
  fail: (e) => {
    errors.push(e)
    console.log('FAIL', e)
  },
  notify: (t, b) => console.log(t, b),
})
const notice = port.notice,
  create = port.createWorker.bind(port)
port.createWorker = () => {
  const worker = create()
  const orig = worker.call.bind(worker)
  worker.call = async (method, params: any, timeout) => {
    if (['turn/interrupt', 'turn/start'].includes(method))
      events.push({ time: Date.now(), method, thread: params.threadId, turn: params.turnId })
    const result = await orig(method, params, timeout)
    if (method === 'turn/start' || method === 'turn/interrupt')
      events.push({ time: Date.now(), method: method + '/ack', turn: params.turnId ?? result?.turn?.id })
    return result
  }
  return worker
}
port.notice = (method, p) => {
  if (['turn/started', 'turn/completed'].includes(method))
    events.push({ time: Date.now(), method, thread: p.threadId, turn: p.turn?.id, status: p.turn?.status })
  if (method.startsWith('item/') && p.item?.type === 'commandExecution') {
    const ev = {
      time: Date.now(),
      method,
      turn: p.turnId,
      command: p.item.command?.slice(-190),
      exit: p.item.exitCode,
      status: p.item.status,
      output: p.item.aggregatedOutput?.slice(-500),
    }
    console.log('Command', ev)
    events.push(ev)
  }
  notice(method, p)
}
const runs = () =>
  [...d.open(), ...d.history()].map((r) => ({
    id: r.id,
    title: r.task.title,
    state: r.state,
    reason: r.reason,
    started: r.startedAt,
    stop: r.stopAt,
    end: r.endedAt,
    thread: r.threadId,
    turn: r.turnId,
  }))
const save = () =>
  writeFileSync(
    join(root, 'evidence.json'),
    JSON.stringify(
      { version: port.version, plans: d.all('stop_plans'), runs: runs(), events, checks, errors },
      null,
      2,
    ),
  )
async function make(label: string, seconds: number) {
  const path = join(root, label)
  mkdirSync(path)
  const token = randomBytes(8).toString('hex')
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'started.txt'),[string]$PID+'|'+[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())",
    'Start-Sleep -Seconds ' + seconds,
    "[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'finished.txt'),'" + token + "')",
    "Write-Output '" + token + "'",
  ].join('\r\n')
  writeFileSync(join(path, 'probe.ps1'), script)
  const project = (await engine.action({
    type: 'project',
    data: {
      workspace: 'local',
      name: label,
      path,
      priority: 1,
      notes: '',
      sandbox: 'danger-full-access',
      model: '',
      effort: 'low',
      paused: false,
    },
  }))!
  const task = (await engine.action({
    type: 'task',
    data: {
      project,
      title: label,
      trigger: 'manual',
      enabled: false,
      session: 'new',
      priority: 1,
      repeat: false,
      timeout: 3,
      failure: 'continue',
      prompt:
        '这是 ShiroCue 本机任务调度验收。请仅执行一次 PowerShell 命令 & .\\probe.ps1 ，等待它运行结束后，只回复它实际输出的那一行内容。如调用失败，如实报告。脚本只在当前测试目录写开始和完成标记。不要打开或编辑文件，不要使用网络，不要运行其他命令。',
    },
  }))!
  return {
    label,
    path,
    task,
    token,
    seconds,
    begin: join(path, 'started.txt'),
    done: join(path, 'finished.txt'),
    run: '',
  }
}
type Scenario = Awaited<ReturnType<typeof make>>
async function launch(t: Scenario) {
  t.run = (await engine.action({ type: 'enqueue', id: t.task }))!
}
const current = (t: Scenario) => d.must('task_runs', t.run)
async function until(fn: () => boolean, timeout = 70000) {
  const end = Date.now() + timeout
  while (!fn()) {
    if (Date.now() > end) throw Error('等待超时 ' + JSON.stringify(runs()))
    await delay(100)
  }
}
async function began(t: Scenario) {
  await until(() => existsSync(t.begin) || !!current(t).endedAt || current(t).state === 'attention')
  if (!existsSync(t.begin))
    console.log(
      'Missing start',
      t.label,
      current(t).state,
      current(t).response.slice(-350),
      d.events(t.run).slice(-5),
    )
  assert.ok(existsSync(t.begin), 'Expected a real PowerShell start marker: ' + t.label)
  await until(() => readFileSync(t.begin, 'utf8').includes('|'), 3000)
  const [pid, start] = readFileSync(t.begin, 'utf8').split('|').map(Number)
  assert(pid > 0 && start > 0)
  console.log(t.label, 'started', pid, start)
  return { pid, start }
}
function alive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (e: any) {
    return e.code === 'ESRCH' ? false : null
  }
}
async function verifyStop(t: Scenario, proc: { pid: number; start: number }, plan: string) {
  await until(() => !!current(t).endedAt || current(t).state === 'uncertain', 30000)
  const r = current(t),
    p = d.must('stop_plans', plan)
  assert.equal(r.state, 'stopped', t.label + ' · ' + r.reason)
  assert.equal(r.stopCause, 'schedule')
  assert(proc.start < p.when && p.when <= r.stopAt! && r.stopAt! <= r.endedAt!)
  assert(events.some((x) => x.method === 'turn/completed' && x.turn === r.turnId && x.status === 'interrupted'))
  await delay(1000)
  const stillAlive = alive(proc.pid)
  const result = {
    name: t.label,
    ...proc,
    planned: p.when,
    trigger: p.processedAt,
    confirmed: r.endedAt,
    processStillRunning: stillAlive,
    finished: existsSync(t.done),
    expectedEnd: proc.start + t.seconds * 1000,
    afterEndChecked: false,
  }
  console.log('Stop evidence', result)
  checks.push(result)
  save()
  assert.equal(stillAlive, false, 'PowerShell should have exited')
  assert(!result.finished)
  return result
}
const later: { result: Awaited<ReturnType<typeof verifyStop>>; t: Scenario }[] = []
try {
  await engine.start()
  await until(() => engine.monitor.quota.state === 'available', 25000)
  await engine.action({ type: 'prefs', data: { concurrency: 2 } })
  if (process.env.FLOW_SCOPE !== 'all') {
    const a = await make('Web-Selected', 35),
      b = await make('Docs-Control', 12)
    await launch(a)
    await launch(b)
    const [aProc, bProc] = await Promise.all([began(a), began(b)])
    assert(!existsSync(b.done), 'control must still be running')
    const id = (await engine.action({
      type: 'plan',
      data: { scope: 'selected', taskIds: [a.task], when: Date.now() + 2200, cancelQueued: true, pause: true },
    }))!
    later.push({ result: await verifyStop(a, aProc, id), t: a })
    assert(!current(b).stopCause)
    await until(() => !!current(b).endedAt)
    const r = current(b)
    assert.equal(r.state, 'completed')
    assert.equal(readFileSync(b.done, 'utf8'), b.token)
    assert(r.response.includes(b.token), 'control must return the actual token emitted by PowerShell')
    assert(events.some((x) => x.method === 'item/completed' && x.turn === r.turnId && x.exit === 0))
    checks.push({ name: b.label, ...bProc, finished: true, returnedActualToken: true, completed: r.endedAt })
    console.log('PASS · control completed with output verified')
    save()
  }
  if (process.env.FLOW_SCOPE !== 'selected') {
    const c = await make('Web-All', 28),
      e = await make('Docs-All', 28),
      f = await make('Never-Submitted', 4)
    await launch(c)
    await launch(e)
    const [pc, pe] = await Promise.all([began(c), began(e)])
    await launch(f)
    const id = (await engine.action({
      type: 'plan',
      data: { scope: 'all', taskIds: [], when: Date.now() + 2200, cancelQueued: true, pause: true },
    }))!
    const confirmed = await Promise.all([verifyStop(c, pc, id), verifyStop(e, pe, id)])
    later.push({ result: confirmed[0], t: c }, { result: confirmed[1], t: e })
    assert.equal(current(f).state, 'cancelled')
    assert(!current(f).turnId)
    assert(!existsSync(f.begin))
    assert(d.prefs.paused)
    checks.push({ name: f.label, submitted: false, cancelled: true, paused: true })
    save()
  }
  await delay(Math.max(0, ...later.map((x) => x.result.expectedEnd - Date.now() + 2500)))
  for (const { result, t } of later) {
    result.finished = existsSync(t.done)
    result.afterEndChecked = Date.now() > result.expectedEnd
    assert(!result.finished && result.afterEndChecked, t.label + ' command must not have reached its last line')
  }
  assert.equal(errors.length, 0)
  console.log(
    'PASS · no post-deadline command finished',
    later.map((x) => x.t.label),
  )
} catch (e) {
  errors.push(String(e))
  throw e
} finally {
  save()
  await engine.shutdown()
}
