import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { startService, desktopGateway, cleanEnvironment } from './linked-server'

function tell(msg: unknown) {
  if (process.connected && process.send)
    try {
      process.send(msg as any, () => {})
    } catch {}
}
async function main({ cli, desktop, cwd }: { cli: string; desktop?: string; cwd: string }) {
  const service = await startService(cli, cwd)
  let ready = false,
    finished = false
  let timer: NodeJS.Timeout
  let gate: Awaited<ReturnType<typeof desktopGateway>> | undefined
  const end = (msg: string) => {
    if (finished) return
    finished = true
    clearTimeout(timer)
    if (!ready) tell({ error: msg })
    gate?.close()
    service.stop()
    if (process.connected) process.disconnect()
  }
  try {
    gate = await desktopGateway(
      service,
      () => {
        if (!ready && !finished) {
          ready = true
          clearTimeout(timer)
          tell({ endpoint: service.endpoint })
        }
      },
      (command) => tell({ command }),
      !desktop,
    )
    const env = cleanEnvironment()
    if (desktop) env.CODEX_APP_SERVER_WS_URL = gate.url
    else env.FLOW_LINK_TOKEN = service.endpoint.token
    // Only runs following the user's explicit launch action. An interactive
    // CLI gets a separate console. Service and bridge processes stay hidden.
    const args = desktop ? [] : [cli, new URL(gate.url).port]
    const owner = spawn(desktop || join(__dirname, 'ShiroCueConsole.exe'), args, {
      env,
      cwd,
      windowsHide: !desktop,
      stdio: 'ignore',
    })
    owner.once('error', () => end('无法启动 Codex 客户端。'))
    owner.once('exit', () => end('客户端在接入前已关闭。请检查版本或已打开的实例。'))
    owner.unref()
    service.server.once('exit', () => end('本机 Codex 服务已退出。'))
    timer = setTimeout(() => end('客户端未使用共享连接，请检查是否已有桌面版在运行，或改用联动终端。'), 45000)
    // Disconnecting the ShiroCue UI must not destroy the user's other client.
    process.once('disconnect', () => {
      if (!ready) end('连接已取消。')
    })
  } catch {
    end('无法建立本机连接，请检查 Codex 版本。')
  }
}
process.once('message', (msg: any) => {
  void main(msg).catch(() => {
    tell({ error: '启动本机服务失败，请检查 Codex CLI 和工作目录。' })
    if (process.connected) process.disconnect()
  })
})
