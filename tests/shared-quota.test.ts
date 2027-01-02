import assert from 'node:assert/strict'
import { test } from 'node:test'
import { once } from 'node:events'
import { WebSocketServer } from 'ws'
import { Monitor } from '../src/main/monitor'
import { Store } from '../src/main/store'
import { LocalClient, localEndpoint } from '../src/main/local-client'
import { readSharedQuota } from '../src/main/shared-quota'
import { canStart } from '../src/main/quota'
import { TestPort } from './fixture'

test('shared quota reads the connected account, reports version and never replaces local dispatch state', async (t) => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0, path: '/full-endpoint' })
  await once(server, 'listening')
  t.after(() => server.close())
  const calls: string[] = []
  const port = new TestPort()
  const now = 1899990000000
  server.on('connection', (ws) => ws.on('message', (data) => {
    const { id, method } = JSON.parse(String(data))
    calls.push(method)
    if (!id) return
    const responses: Record<string, unknown> = {
      initialize: { userAgent: 'Codex Desktop/0.171.0-alpha.13 (Windows)' },
      'account/read': { account: { type: 'chatgpt', planType: 'team', email: 'hidden@example.test' } },
      'account/rateLimits/read': port.limits,
    }
    ws.send(JSON.stringify({ id, result: responses[method] }))
  }))
  const address = server.address()
  assert(address && typeof address !== 'string')
  const endpoint = localEndpoint('ws://127.0.0.1:' + address.port + '/full-endpoint')
  const client = await LocalClient.connect(endpoint, () => {})
  t.after(() => client.close())
  const db = new Store(':memory:')
  t.after(() => db.close())
  port.connect = async () => { throw Object.assign(Error('spawnSync WindowsApps\\codex.exe EPERM'), { code: 'EPERM' }) }
  let current = client as LocalClient | undefined
  const monitor = new Monitor(db, port, () => {}, () => now, () => readSharedQuota(() => current, () => now, () => undefined))
  t.after(() => monitor.close())
  await monitor.refresh()
  assert.deepEqual(calls, ['initialize', 'initialized', 'account/read', 'account/rateLimits/read'])
  assert.equal(monitor.sharedQuota?.version, '0.171.0-alpha.13')
  assert.equal(monitor.sharedQuota?.windows.length, 2)
  assert.equal(monitor.sharedQuota?.userHint, 'h•••@example.test')
  assert.equal(monitor.quota.state, 'unknown')
  assert.equal(canStart(monitor.quota, 0, now), false)
  assert.equal(db.meta('account'), undefined)
  assert.equal(db.meta('limits'), undefined)
  current = undefined
  const configuredQuota = await readSharedQuota(() => undefined, () => now, () => endpoint)
  assert.equal(configuredQuota?.fromConnection, false)
  assert.equal(configuredQuota?.windows.length, 2)
  await monitor.refresh()
  assert.equal(monitor.sharedQuota, undefined)
})
