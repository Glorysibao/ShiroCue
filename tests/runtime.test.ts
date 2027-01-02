import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { AppServer } from '../src/main/rpc'

// An opt-in command/exec probe. It never sends a model prompt or changes global settings.
if (process.env.FLOW_CHECK_WINDOWS === '1') {
  test('Windows CLI starts PowerShell under the ShiroCue full-access default without altering the caller environment', async () => {
    const original = process.env.CODEX_WINDOWS_REGISTERED_CORE
    mkdirSync(resolve('.tmp'), { recursive: true })
    const cwd = mkdtempSync(resolve('.tmp/shell-'))
    const client = new AppServer(cwd)
    try {
      await client.connect()
      const result = await client
        .call(
          'command/exec',
          {
            cwd,
            command: [
              join(process.env.SystemRoot!, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
              '-NoProfile',
              '-NonInteractive',
              '-Command',
              'Write-Output FLOW_LOCAL_READY',
            ],
            sandboxPolicy: { type: 'dangerFullAccess' },
            timeoutMs: 12000,
          },
          18000,
        )
        .catch((e) => ({ exitCode: null, stderr: e.message }))
      assert.equal(result.exitCode, 0, result.stderr)
      assert.equal(result.stdout.trim(), 'FLOW_LOCAL_READY')
      assert.equal(process.env.CODEX_WINDOWS_REGISTERED_CORE, original)
    } finally {
      client.close()
    }
  })
}
