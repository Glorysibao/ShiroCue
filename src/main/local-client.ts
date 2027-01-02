import { version, productName } from '../common/brand'
import { WebSocket } from 'ws'
import { requireThat, num } from './validate'
import type { TerminalEvent } from './terminal-index'

// This client connects only to the chosen local server. It does not respond
// to approval requests from other clients.
export type Endpoint = {
  port: number
  address?: string
  token?: string
  label?: string
  scheduleScope?: string
  owns?: (event: TerminalEvent) => boolean
}
export function localEndpoint(address: unknown, token?: string): Endpoint & { address: string } {
  const match =
    typeof address === 'string' &&
    address.length <= 4096 &&
    /^ws:\/\/127\.0\.0\.1:(\d{1,5})(?:[/?][^\s#\\\x00-\x1f\x7f]*)?$/.exec(address)
  requireThat(match && match[0] === address && +match[1] >= 1 && +match[1] <= 65535, '请输入带端口的 ws://127.0.0.1 地址。')
  return { port: +match[1], address: match[0], token }
}

export class LocalClient {
  version = ''
  private ws: WebSocket
  private seq = 0
  private pending = new Map<number, { ok: (value: any) => void; fail: () => void }>()
  private ended = false
  private constructor(
    { port, address, token }: Endpoint,
    private readonly lost: () => void,
  ) {
    num(port, 1, 65535, '端口')
    requireThat(
      !token || (typeof token === 'string' && /^[\x21-\x7e]{1,2048}$/.test(token)),
      '访问令牌格式不正确。',
    )
    this.ws = new WebSocket(address ? localEndpoint(address).address : 'ws://127.0.0.1:' + port, {
      headers: token ? { Authorization: 'Bearer ' + token } : {},
      perMessageDeflate: false,
      followRedirects: false,
      handshakeTimeout: 3500,
      maxPayload: 16 * 1024 * 1024,
    })
    this.ws.on('error', () => this.end())
    this.ws.on('close', () => this.end())
    this.ws.on('message', (data) => {
      try {
        const packet = JSON.parse(String(data))
        if (!packet || packet.method || typeof packet.id !== 'number') return
        const p = this.pending.get(packet.id)
        if (packet.error) p?.fail()
        else p?.ok(packet.result)
      } catch {
        this.close()
      }
    })
  }
  static async connect(endpoint: Endpoint, lost: () => void) {
    const client = new LocalClient(endpoint, lost)
    try {
      await new Promise<void>((resolve, reject) => {
        client.ws.once('open', () => resolve())
        client.ws.once('error', () => reject(Error('连接失败')))
        client.ws.once('close', () => reject(Error('连接已关闭')))
      })
      const info = await client.call('initialize', {
        clientInfo: { name: 'shirocue_monitor', title: productName, version },
        capabilities: { experimentalApi: true },
      })
      if (!info?.userAgent) throw Error()
      if (typeof info.userAgent === 'string') {
        client.version = /\/(\d+\.\d+\.\d+(?:[-+][\w.+-]+)?)(?=\s|$)/.exec(info.userAgent)?.[1] ?? ''
      }
      client.ws.send(JSON.stringify({ method: 'initialized' }))
      return client
    } catch {
      client.close()
      throw Error('未能接入本机 Codex 服务。请检查连接地址、访问令牌和服务状态。')
    }
  }
  call(method: string, params: unknown, timeout = 4500): Promise<any> {
    if (this.ended || this.ws.readyState !== WebSocket.OPEN) return Promise.reject(Error('本机服务已断开。'))
    const id = ++this.seq
    return new Promise((resolve, reject) => {
      const done = () => {
        clearTimeout(timer)
        this.pending.delete(id)
      }
      const fail = () => {
        done()
        reject(Error('本机 Codex 服务未能完成请求。'))
      }
      const timer = setTimeout(fail, timeout)
      this.pending.set(id, {
        ok: (r) => {
          done()
          resolve(r)
        },
        fail,
      })
      try {
        this.ws.send(JSON.stringify({ id, method, params }), (err) => {
          if (err) fail()
        })
      } catch {
        fail()
      }
    })
  }
  private end() {
    if (this.ended) return
    this.ended = true
    for (const p of this.pending.values()) p.fail()
    this.lost()
  }
  close() {
    this.end()
    if (this.ws.readyState !== WebSocket.CLOSED) this.ws.terminate()
  }
}
