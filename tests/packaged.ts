/** Opt-in smoke test for the shipped Windows app. No desktop interaction, no login settings changed. */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { Store } from '../src/main/store'
import { Catalog } from '../src/main/catalog'
import { defaultAccess } from '../src/common/types'

if (process.platform !== 'win32' || process.env.FLOW_CONFIRM_REAL_TASKS !== 'YES' || !process.env.FLOW_LIVE_DIR)
  throw Error('Windows only. Set FLOW_LIVE_DIR and FLOW_CONFIRM_REAL_TASKS=YES for one real Codex turn.')
const source = resolve(process.env.FLOW_PACKAGE_DIR || 'release/ShiroCue')
const root = mkdtempSync(join(resolve(process.env.FLOW_LIVE_DIR), 'tray-'))
console.log('QA', root)
const app = join(root, 'ShiroCue'),
  home = join(app, 'FlowData'),
  path = join(root, '后台测试项目')
const exe = join(app, 'ShiroCue.exe')
const checksums: Record<string, string> = {}
for (const part of ['', 'locales', 'resources']) {
  mkdirSync(join(app, part), { recursive: true })
  for (const row of readdirSync(join(source, part), { withFileTypes: true })) {
    if (!row.isFile() || row.name.endsWith('.log')) continue
    const to = join(app, part, row.name)
    copyFileSync(join(source, part, row.name), to)
    if (/\.(?:exe|asar)$/.test(row.name))
      checksums[row.name] = createHash('sha256').update(readFileSync(to)).digest('hex')
  }
}
mkdirSync(path)
mkdirSync(home)
const seconds = 18
const begin = join(path, 'started.txt'),
  end = join(path, 'finished.txt')
writeFileSync(
  join(path, 'probe.ps1'),
  [
    "$ErrorActionPreference = 'Stop'",
    "[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'started.txt'),[string]$PID+'|'+[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())",
    'Start-Sleep -Seconds ' + seconds,
    "[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'finished.txt'),'complete')",
    "Write-Output 'end'",
  ].join('\r\n'),
)
const db = new Store(join(home, 'flow.sqlite'))
const cat = new Catalog(db)
db.set('prefs', { ...db.prefs, paused: false, launch: false, notify: false })
const project = cat.project({
  name: '托盘实测',
  workspace: 'local',
  path,
  priority: 1,
  notes: '',
  model: '',
  sandbox: defaultAccess,
  effort: 'low',
  paused: false,
})
const task = cat.task({
  project,
  title: '定时停止',
  prompt:
    '这是 ShiroCue 托盘定时停止验收。请仅执行一次 PowerShell 命令 & .\\probe.ps1 ，等待运行结束后，只回复它实际输出的一行内容。如调用失败请如实报告。脚本只在当前测试目录写开始和完成标记。不要打开或编辑文件，不要使用网络，不要运行其他命令。',
  trigger: 'available',
  repeat: false,
  priority: 1,
  enabled: true,
  timeout: 3,
  session: 'reuse',
  failure: 'continue',
})
assert.equal(db.open().length, 0)
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
for (const key of Object.keys(env)) {
  if (key.toLowerCase() === 'path')
    env[key] = env[key]
      ?.split(';')
      .filter((x) => !x.toLowerCase().includes('openai.codex_'))
      .join(';')
  if (key.startsWith('FLOW_')) delete env[key]
}
let spawnError: Error | undefined
const child = spawn(exe, ['--tray'], { cwd: app, windowsHide: true, stdio: 'ignore', env })
child.on('error', (error) => {
  spawnError = error
})
const launched = Date.now()
const run = () => [...db.open(), ...db.history()].find((x) => x.taskId === task)
const log = (id: string) => db.events(id).map((x) => x.message)
async function until(fn: () => boolean, ms = 90000) {
  const until = Date.now() + ms
  while (!fn()) {
    if (spawnError) throw spawnError
    if (child.exitCode !== null || child.signalCode !== null || Date.now() > until)
      throw Error(
        '无法完成托盘实测 ' +
          JSON.stringify([child.exitCode, run()?.state, run()?.reason, db.meta('quota')?.state]),
      )
    await delay(75)
  }
}
function alive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (e: any) {
    if (e.code === 'ESRCH') return false
    throw e
  }
}
try {
  await until(
    () =>
      (existsSync(begin) && readFileSync(begin, 'utf8').includes('|')) ||
      !!run()?.endedAt ||
      run()?.state === 'attention',
  )
  const started = run()!
  assert(existsSync(begin), '未检测到 PowerShell 启动标记 ' + started.reason)
  assert.equal(started.origin, 'automatic')
  assert.equal(started.state, 'running')
  assert.equal(started.project.sandbox, 'danger-full-access')
  assert(started.turnId)
  const [pid, start] = readFileSync(begin, 'utf8').split('|').map(Number)
  assert(start > launched && pid > 0 && alive(pid))
  console.log('Automatic task started by packaged app', pid, start)
  // Use the same transaction as the editor, after the real command has started.
  const planId = db.transaction(() =>
    cat.savePlan({
      scope: 'selected',
      taskIds: [task],
      when: Date.now() + 2400,
      cancelQueued: true,
      pause: true,
    }),
  )
  await until(() => !!run()?.endedAt || run()?.state === 'uncertain', 30000)
  const r = run()!,
    p = db.must('stop_plans', planId)
  assert.equal(r.state, 'stopped', r.reason)
  assert.equal(r.stopCause, 'schedule')
  assert(p.status === 'fired' && p.interrupted.includes(started.id))
  assert(start < p.when && p.when <= p.processedAt! && p.processedAt! <= r.endedAt!)
  assert(log(r.id).some((s) => s.includes('Windows 已确认本次运行的进程树已退出')))
  assert(log(r.id).some((s) => s.includes('Codex 已确认')))
  assert(!alive(pid))
  const info = {
    app: 'ShiroCue.exe --tray',
    checksums,
    version: db.meta('quota')?.version,
    launched,
    origin: r.origin,
    access: r.project.sandbox,
    state: r.state,
    pid,
    start,
    planned: p.when,
    trigger: p.processedAt,
    confirmed: r.endedAt,
    processStillRunning: alive(pid),
    expectedEnd: start + seconds * 1000,
  }
  console.log('Windows and Codex stop confirmed', info)
  await delay(Math.max(0, info.expectedEnd + 2000 - Date.now()))
  assert(!existsSync(end))
  assert.equal(db.open().length, 0)
  assert.equal(db.historyCount(), 1)
  const proof = {
    ...info,
    finished: existsSync(end),
    afterEndChecked: Date.now() > info.expectedEnd,
    checkedAt: Date.now(),
    log: db.events(r.id).filter((e) => e.kind === 'state' || e.kind === 'stop'),
  }
  writeFileSync(join(root, 'evidence.json'), JSON.stringify(proof, null, 2))
  console.log('PASS · Packaged tray scheduling and delayed marker check')
} finally {
  db.close()
  if (child.pid && child.exitCode === null && child.signalCode === null) {
    const gone = once(child, 'exit')
    child.kill()
    await gone
  }
}
