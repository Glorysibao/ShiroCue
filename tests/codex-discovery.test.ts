import assert from 'node:assert/strict'
import { test } from 'node:test'
import { selectCodex } from '../src/main/rpc'

const store = 'C:\\Program Files\\WindowsApps\\OpenAI.Codex_1\\app\\resources\\codex.exe'
const local = 'L:\\Codex\\resources\\codex.exe'

test('CLI discovery skips a candidate that cannot start and returns the probed version', () => {
  const attempts: string[] = []
  const resolved = selectCodex([store, store, local], (path) => {
    attempts.push(path)
    if (path === store) throw Object.assign(new Error('spawnSync EPERM'), { code: 'EPERM' })
    return '0.171.0-alpha.13'
  })
  assert.deepEqual(attempts, [store, local])
  assert.deepEqual(resolved, { path: local, version: '0.171.0-alpha.13' })
})

test('CLI discovery preserves the launch error when no candidate runs', () => {
  assert.throws(
    () => selectCodex([store], () => { throw Error('spawnSync EPERM') }),
    /spawnSync EPERM/,
  )
})
