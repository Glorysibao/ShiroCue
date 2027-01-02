import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { AppServer, type Port } from '../src/main/rpc'

if (process.env.FLOW_CHECK_WINDOWS === '1') {
  test('Windows worker cleanup removes its live PowerShell command without waiting for the final line', async () => {
    mkdirSync(resolve('.tmp'), { recursive: true })
    const dir = mkdtempSync(resolve('.tmp/job-'))
    const core: Port = new AppServer(dir)
    const job: Port = core.createWorker?.() ?? core
    const marker = join(dir, 'begin.txt'),
      done = join(dir, 'end.txt')
    const exists = (pid: number) => {
      try {
        process.kill(pid, 0)
        return true
      } catch (e: any) {
        if (e.code === 'ESRCH') return false
        throw e
      }
    }
    try {
      await core.connect()
      await job.connect()
      writeFileSync(
        join(dir, 'leaf.ps1'),
        "$PID | Out-File begin.txt -Encoding ascii; Start-Sleep -Seconds 9; 'done' | Out-File end.txt",
      )
      const result = job
        .call('command/exec', {
          cwd: dir,
          command: [
            join(process.env.SystemRoot!, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            "Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -WindowStyle Hidden -ArgumentList @('-NoProfile','-NonInteractive','-File','leaf.ps1') -Wait",
          ],
          sandboxPolicy: { type: 'dangerFullAccess' },
          timeoutMs: 15000,
        })
        .catch((e) => e)
      const max = Date.now() + 8000
      while (!existsSync(marker) && Date.now() < max) await delay(80)
      assert(existsSync(marker), 'PowerShell did not start')
      const pid = Number(readFileSync(marker, 'ascii').trim())
      assert(pid > 0 && exists(pid))
      if (job.drain) assert.equal(await job.drain(), true)
      else job.close()
      await delay(400)
      assert.equal(exists(pid), false, 'PowerShell survived the stopped worker')
      assert.equal(existsSync(done), false)
      const account = await core.call('account/read', { refreshToken: false })
      assert.equal(typeof account.requiresOpenaiAuth, 'boolean', 'quota service remains connected')
      await result
    } finally {
      job.close()
      core.close()
    }
  })
}
