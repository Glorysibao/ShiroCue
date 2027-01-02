import { spawn } from 'node:child_process'
import { randomBytes, createHash } from 'node:crypto'
import { once } from 'node:events'
import { createServer as http } from 'node:http'
import { createServer } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { WebSocket, WebSocketServer } from 'ws'
import { LocalClient } from './local-client'
import { commandStarted, type TerminalEvent } from './terminal-index'

const addr = '127.0.0.1'
export function cleanEnvironment() {
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.CODEX_WINDOWS_REGISTERED_CORE
  delete env.CODEX_APP_SERVER_WS_URL
  delete env.CODEX_APP_SERVER_FORCE_CLI
  delete env.FLOW_LINK_TOKEN
  // A user-launched client has its own session and console. It must not
  // inherit a parent automation's tool pipe or assume it is noninteractive.
  for (const key of [
    'CODEX_CI',
    'CODEX_MCP_PARENT_PID',
    'CODEX_MCP_PARENT_BINDING',
    'CODEX_APP_TOOLS_PIPE_PATH',
    'CODEX_SESSION_ID',
    'CODEX_THREAD_ID',
    'CODEX_TOOL_CALL_ID',
    'CODEX_INTERNAL_ORIGINATOR_OVERRIDE',
  ])
    delete env[key]
  if (env.TERM === 'dumb') delete env.TERM
  return env
}
export async function startService(exe: string, cwd: string) {
  const reserve = createServer()
  reserve.listen(0, addr)
  await once(reserve, 'listening')
  const value = reserve.address()
  if (!value || typeof value === 'string') throw Error('无法分配本地端口。')
  const port = value.port
  const token = randomBytes(32).toString('base64url')
  const url = 'ws://' + addr + ':' + port
  const digest = createHash('sha256').update(token).digest('hex')
  reserve.close()
  await once(reserve, 'close')
  const server = spawn(
    exe,
    [
      'app-server',
      '--listen',
      url,
      '--ws-auth',
      'capability-token',
      '--ws-token-sha256',
      digest,
    ],
    { env: cleanEnvironment(), cwd, windowsHide: true, stdio: 'ignore' },
  )
  let closed = false
  server.once('error', () => {
    closed = true
  })
  server.once('exit', () => {
    closed = true
  })
  const endpoint = { port, token }
  const stop = () => {
    if (!closed && !server.killed) server.kill()
  }
  try {
    for (let i = 0; i < 65 && !closed; i++) {
      try {
        const probe = await LocalClient.connect(endpoint, () => {})
        probe.close()
        if (!closed) return { url, server, endpoint, stop }
      } catch {}
      await delay(120)
    }
    throw Error('本地 Codex 服务启动失败，请检查已安装的 CLI 是否支持 WebSocket 身份验证。')
  } catch (e) {
    stop()
    throw e
  }
}

// The desktop's WebSocket setting accepts a URL, not arbitrary headers.
// Use a private random path and decline all browser-originated upgrades.
// The capability token stays in the helper and never enters the desktop URL.
export async function desktopGateway(
  service: Awaited<ReturnType<typeof startService>>,
  attached: () => void,
  track?: (event: TerminalEvent) => void,
  terminal = false,
) {
  const path = '/' + randomBytes(32).toString('base64url')
  const gateway = http((_req, res) => {
    res.writeHead(404)
    res.end()
  })
  const relay = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 128 * 1024 * 1024 })
  const sockets = new Set<WebSocket>()
  let stopping = false
  gateway.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy())
    const allowed = terminal
      ? req.url === '/' && req.headers.authorization === 'Bearer ' + service.endpoint.token
      : req.url === path
    if (
      stopping ||
      req.socket.remoteAddress !== addr ||
      !allowed ||
      req.headers.origin !== undefined ||
      req.method !== 'GET' ||
      req.headers.host !== addr + ':' + (gateway.address() as { port: number }).port ||
      req.headers.upgrade?.toLowerCase() !== 'websocket'
    ) {
      socket.destroy()
      return
    }
    const upstream = new WebSocket(service.url, {
      headers: { Authorization: 'Bearer ' + service.endpoint.token },
      handshakeTimeout: 4000,
      perMessageDeflate: false,
      maxPayload: 128 * 1024 * 1024,
    })
    sockets.add(upstream)
    let downstream: WebSocket | undefined
    const end = () => {
      sockets.delete(upstream)
      if (upstream.readyState < 2) upstream.terminate()
      if (downstream && downstream.readyState < 2) downstream.terminate()
      if (!downstream && !socket.destroyed) socket.destroy()
    }
    upstream.on('error', end)
    upstream.on('close', end)
    socket.on('close', end)
    upstream.once('open', () => {
      if (stopping || socket.destroyed) {
        end()
        return
      }
      relay.handleUpgrade(req, socket, head, (client) => {
        downstream = client
        client.on('close', end)
        client.on('error', end)
        const pipe = (from: WebSocket, to: WebSocket) => {
          from.on('message', (bytes, binary) => {
            if (to.readyState !== WebSocket.OPEN) {
              end()
              return
            }
            if (track && from === upstream && !binary && Buffer.isBuffer(bytes)) {
              const event = commandStarted(bytes)
              if (event) track(event)
            }
            from.pause()
            to.send(bytes, { binary }, (err) => {
              if (err) end()
              else if (from.readyState === WebSocket.OPEN) from.resume()
            })
          })
        }
        pipe(upstream, client)
        pipe(client, upstream)
        attached()
      })
    })
  })
  gateway.listen(0, addr)
  await once(gateway, 'listening')
  const local = gateway.address()
  if (!local || typeof local === 'string') throw Error('本地连接不可用。')
  return {
    url: 'ws://' + addr + ':' + local.port + (terminal ? '' : path),
    close: () => {
      stopping = true
      gateway.close()
      gateway.closeAllConnections()
      for (const w of sockets) w.terminate()
      relay.close()
    },
  }
}
