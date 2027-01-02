import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

type Setting = 'SHIRO_CODEX_PATH' | 'CODEX_APP_SERVER_WS_URL'

export function codexSetting(name: Setting) {
  const inherited = process.env[name]?.trim()
  if (inherited || process.platform !== 'win32') return inherited
  // A running Explorer or agent can still have the previous environment block.
  // Read this user's current settings without touching system or other users' values.
  try {
    return execFileSync(
      join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      [
        '-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
        "[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); [Environment]::GetEnvironmentVariable('" +
          name + "', 'User')",
      ],
      { encoding: 'utf8', windowsHide: true, timeout: 3000 },
    ).trim() || undefined
  } catch {
    return undefined
  }
}
