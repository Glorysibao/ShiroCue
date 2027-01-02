import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { desktopExecutable, ensureDesktopClosed, openLink } from '../src/main/link'
import { LocalClient } from '../src/main/local-client'
import { Engine } from '../src/main/engine'
import { Store } from '../src/main/store'
import { TestPort } from './fixture'
import { readFileSync } from 'node:fs'
if (process.platform !== 'win32' || !process.env.FLOW_LIVE_DIR)
  throw Error('Set FLOW_LIVE_DIR to a scratch directory on Windows.')
const dir = mkdtempSync(join(resolve(process.env.FLOW_LIVE_DIR), 'cli-link-'))
console.log('QA', dir)
const exe = resolve('.tmp/TestConsole.exe')
assert(existsSync(exe), 'Build the test-only pseudoconsole with scripts/build-host.ps1 -Probe')
const entry = join(dir, 'ShiroCueLink.cjs')
copyFileSync(exe, join(dir, 'ShiroCueConsole.exe'))
copyFileSync('release/ShiroCue/resources/ShiroCueLink.cjs', entry)
const logs = join(dir, 'logs')
mkdirSync(logs)
let desktopGuard = 'not running'
try {
  ensureDesktopClosed(desktopExecutable(), entry)
} catch (e: any) {
  if (/正在运行/.test(e.message)) desktopGuard = 'refused already running desktop'
  else throw e
}
console.log('Desktop guard:', desktopGuard)
const real = process.env.FLOW_CONFIRM_REAL_TASKS === 'YES' && process.env.FLOW_CLI_PROMPT === 'YES'
const probe = join(dir, 'started.txt')
if (real) {
  writeFileSync(join(dir, 'qa.task'), '')
  writeFileSync(
    join(dir, 'probe.ps1'),
    [
      "[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'started.txt'),[string]$PID+'|'+[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())",
      'Start-Sleep -Seconds 19',
      "[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'finished.txt'),'done')",
      "Write-Output 'finished'",
    ].join('\r\n'),
  )
}
let proof: unknown
let closed = false
try {
  const endpoint = await openLink(entry, 'terminal', dir)
  const client = await LocalClient.connect(endpoint, () => {
    closed = true
  })
  const list = await client.call('thread/loaded/list', { limit: 10 })
  assert.ok(Array.isArray(list.data))
  await delay(2200)
  assert(!closed)
  console.log(
    'Authenticated actual Codex CLI attached through ShiroCueLink, second client can query loaded turns.',
  )
  if (real) {
    const end = Date.now() + 42000
    while (!closed && !existsSync(probe) && Date.now() < end) await delay(140)
    assert(existsSync(probe), 'CLI did not start its marker script')
    const [pid, startedAt] = readFileSync(probe, 'utf8').split('|').map(Number)
    console.log('CLI independently started Windows command', pid)
    const db = new Store(':memory:')
    const app = new Engine(db, new TestPort(), { link: async () => endpoint })
    try {
      await app.start()
      await app.action({ type: 'launchTerminal' })
      const { owner, rows } = app.snapshot().external
      assert.equal(rows.length, 1)
      assert.equal(rows[0].unassigned?.length, 0)
      assert.equal(db.open().length, 0)
      const due = Date.now() + 1400
      const planId = await app.action({
        type: 'plan',
        data: {
          scope: 'selected',
          taskIds: [],
          when: due,
          external: { owner: owner!, all: false, targets: rows },
          cancelQueued: false,
          pause: false,
        },
      })
      let plan = db.must('stop_plans', planId!)
      while (!closed && !plan.externalResult?.entries?.length && Date.now() < due + 12000) {
        await delay(120)
        plan = db.must('stop_plans', planId!)
      }
      const result = plan.externalResult?.entries[0]
      assert.equal(result?.status, 'interrupted')
      assert.equal(result?.terminated, 1)
      await delay(850)
      let alive = true
      try {
        process.kill(pid, 0)
      } catch (e: any) {
        if (e.code === 'ESRCH') alive = false
        else throw e
      }
      assert(!alive && Date.now() < startedAt + 19000)
      proof = {
        pid,
        startedAt,
        due,
        triggered: plan.processedAt,
        lateMs: plan.processedAt! - due,
        exitConfirmed: Date.now(),
        status: result?.status,
        terminated: result?.terminated,
      }
      console.log('Timer confirmed CLI turn and process exit', proof)
      await delay(Math.max(1, startedAt + 21000 - Date.now()))
      assert(!existsSync(join(dir, 'finished.txt')))
    } finally {
      app.close()
    }
  }
  writeFileSync(join(dir, 'qa.close'), '')
  for (let i = 0; i < 120 && !closed; i++) await delay(100)
  assert(closed, 'The helper should release its private server after CLI exit')
  writeFileSync(
    join(dir, 'evidence.json'),
    JSON.stringify(
      {
        desktopGuard,
        actualCli: true,
        authenticated: true,
        secondClient: true,
        released: closed,
        proof,
        noFinishMarker: real ? !existsSync(join(dir, 'finished.txt')) : undefined,
      },
      null,
      2,
    ),
  )
  console.log('Test-only CLI closed, server and helper released')
} finally {
  writeFileSync(join(dir, 'qa.close'), '')
}
