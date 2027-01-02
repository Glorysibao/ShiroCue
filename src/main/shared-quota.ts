import type { SharedQuota } from '../common/types'
import { codexSetting } from './codex-environment'
import { LocalClient, localEndpoint } from './local-client'
import { evaluate } from './quota'

export function configuredCodexEndpoint() {
  const address = codexSetting('CODEX_APP_SERVER_WS_URL')
  if (address) return localEndpoint(address.replace(/^ws:\/\/localhost(?=:)/i, 'ws://127.0.0.1'))
}

export async function readSharedQuota(
  current: () => LocalClient | undefined,
  now = Date.now,
  configured = configuredCodexEndpoint,
): Promise<SharedQuota | undefined> {
  let temporary: LocalClient | undefined
  try {
    const connected = current()
    const endpoint = connected ? undefined : configured()
    if (endpoint) temporary = await LocalClient.connect(endpoint, () => {})
    const client = connected ?? temporary
    if (!client) return
    const [session, limits] = await Promise.all([
      client.call('account/read', { refreshToken: false }),
      client.call('account/rateLimits/read', undefined, 12000),
    ])
    if (connected !== current() || session?.account?.type !== 'chatgpt') return
    const checked = now()
    const q = evaluate(limits, checked)
    if (q.state !== 'unknown') {
      const { email, planType } = session.account
      return {
        ...q,
        checked,
        fromConnection: !!connected,
        version: client.version,
        plan: typeof planType === 'string' ? planType : 'ChatGPT',
        userHint: typeof email === 'string' ? email.slice(0, 1) + '•••@' + email.split('@').at(-1) : '已登录',
      }
    }
  } catch {
    // Keep the local diagnostic when the shared service cannot verify the quota.
  } finally {
    temporary?.close()
  }
}
