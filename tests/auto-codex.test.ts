import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { AutoCodex } from '../src/main/auto-codex'

test('one-click uses an explicitly configured local endpoint without finding or spawning a CLI', async () => {
  const auto = new AutoCodex('.', {
    configured: () => 'ws://127.0.0.1:4518/private-path',
    find: () => assert.fail('must reuse the configured endpoint'),
  })
  assert.equal((await auto.endpoint()).address, 'ws://127.0.0.1:4518/private-path')
  auto.close()
})

test('a managed service is reused and closed only by its owner', async () => {
  const server = new EventEmitter()
  let starts = 0, stops = 0
  const auto = new AutoCodex('.', {
    configured: () => undefined,
    find: () => 'local-codex.exe',
    start: async () => {
      starts++
      return { server, endpoint: {port: 41515, token: 'temporary'}, stop: () => { stops++ } }
    },
  })
  const [a,b] = await Promise.all([auto.endpoint(),auto.endpoint()])
  assert.equal(starts,1)
  assert.deepEqual(a,b)
  assert(a.scheduleScope)
  assert(!a.scheduleScope.includes('temporary'))
  auto.close()
  assert.equal(stops,1)
  await assert.rejects(auto.endpoint())
})

test('invalid configured endpoints and a remembered manual endpoint do not spawn a different server', async () => {
  const auto = new AutoCodex('.', {
    configured: () => 'ws://example.invalid:4518/private-path',
    find: () => assert.fail('must not fall back to a different service'),
  })
  await assert.rejects(auto.endpoint())
  auto.remember({port:4518,token:'in-memory'})
  assert.deepEqual(await auto.endpoint(),{port:4518,token:'in-memory'})
  auto.close()
})
