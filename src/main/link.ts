import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { findCodex, findDesktopCodex } from './rpc'
import type { Endpoint } from './local-client'
import { requireThat } from './validate'
import { TerminalIndex, isTerminalEvent } from './terminal-index'

export function desktopExecutable(cli = findDesktopCodex() ?? '') {
  requireThat(
    /\\OpenAI\.Codex_[^\\]+\\app\\resources\\codex\.exe$/i.test(cli),
    '没有找到 Windows 版 Codex，请改用本机服务接入。',
  )
  const dir = dirname(dirname(cli))
  const desktop = ['ChatGPT.exe', 'Codex.exe'].map((s) => join(dir, s)).find((p) => existsSync(p))
  requireThat(desktop, '没有找到 Codex 桌面版。')
  return desktop
}
export function ensureDesktopClosed(desktop: string, helper: string) {
  const status = spawnSync(join(dirname(helper), 'ShiroCueConsole.exe'), ['--desktop-state', desktop], {
    windowsHide: true,
    timeout: 3500,
    stdio: 'ignore',
  }).status
  requireThat(status === 0 || status === 1, '无法确认桌面版状态，请检查联动组件。')
  requireThat(
    status === 0,
    'Codex 桌面版正在运行。请先保存工作并完全退出桌面版，然后从这里联动启动。现有会话未被更改。',
  )
}
// Keep the linked client independent of the lifetime of ShiroCue's Electron window.
export async function openLink(
  helper: string,
  target: 'desktop' | 'terminal',
  cwd: string,
): Promise<Endpoint> {
  const cli = findCodex()
  const desktop = target === 'desktop' ? desktopExecutable() : undefined
  if (desktop) ensureDesktopClosed(desktop, helper)
  requireThat(existsSync(helper), '联动组件缺失，请完整解压应用。')
  return new Promise<Endpoint>((resolve, reject) => {
    const proc = spawn(process.execPath, [helper], {
      cwd,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      detached: true,
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    })
    const index = new TerminalIndex()
    let done = false
    const finish = (value?: Endpoint, reason?: string) => {
      if (done) return
      done = true
      clearTimeout(timer)
      if (!value && proc.connected) proc.disconnect()
      proc.channel?.unref()
      proc.unref()
      if (value) resolve(value)
      else reject(Error(reason || '本机联动未能启动，请检查 Codex 版本后重试。'))
    }
    const timer = setTimeout(() => finish(undefined, '未收到联动连接，请确认客户端支持当前接入方式。'), 60000)
    proc.once('error', () => finish())
    proc.once('exit', () => finish())
    proc.on('message', (msg: any) => {
      if (isTerminalEvent(msg?.command)) {
        index.add(msg.command)
        return
      }
      if (typeof msg?.endpoint?.token === 'string' && Number.isInteger(msg.endpoint.port))
        finish({
          ...msg.endpoint,
          owns: index.owns,
          label: target === 'desktop' ? 'Codex 桌面版' : 'Codex 终端',
        })
      else finish(undefined, typeof msg?.error === 'string' ? msg.error : undefined)
    })
    proc.once('spawn', () =>
      proc.send({ cli, desktop, cwd }, (err) => {
        if (err) finish()
      }),
    )
  })
}
