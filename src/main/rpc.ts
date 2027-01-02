import { version, productName } from '../common/brand'
import { spawn, execFileSync, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join, delimiter, isAbsolute, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import { errorText } from './quota'
import { codexSetting } from './codex-environment'

export type Reply = (value: unknown, error?: boolean) => void
export interface Port {
  version: string
  path: string
  connect(): Promise<void>
  call(method: string, params?: unknown, timeout?: number): Promise<any>
  notice: (method: string, params: any) => void
  request: (method: string, params: any, respond: Reply) => void
  disconnected: (why: string) => void
  createWorker?(): Port
  drain?(): Promise<boolean>
  close(): void
}
export class RpcError extends Error {
  constructor(
    message: string,
    readonly code: number,
    readonly data?: any,
  ) {
    super(message)
  }
}
function regular(path: string) {
  try {
    return isAbsolute(path) && existsSync(path) && statSync(path).isFile()
  } catch {
    return false
  }
}
function pathCandidates() {
  return (process.env.PATH ?? '')
    .split(delimiter)
    .map((s) => join(s.replaceAll('"', ''), 'codex.exe'))
    .filter(regular)
}

// The desktop executable can be located even when its private CLI cannot be spawned.
export function findDesktopCodex() {
  const bundled = pathCandidates().find((p) => /OpenAI\.Codex_[^\\]+\\app\\resources\\codex\.exe$/i.test(p))
  if (bundled) return bundled
  if (process.platform === 'win32') {
    try {
      const ps = join(
        process.env.SystemRoot || 'C:\\Windows',
        'System32',
        'WindowsPowerShell',
        'v1.0',
        'powershell.exe',
      )
      const root = execFileSync(
        ps,
        [
          '-NoLogo',
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          '(Get-AppxPackage -Name OpenAI.Codex | Sort-Object Version -Descending | Select-Object -First 1).InstallLocation',
        ],
        { timeout: 5000, encoding: 'utf8', windowsHide: true },
      ).trim()
      const exe = join(root, 'app', 'resources', 'codex.exe')
      if (regular(exe)) return exe
    } catch {
      /* Try an installed CLI instead. */
    }
  }
}
function readCodexVersion(path: string) {
  const env = { ...process.env }
  delete env.CODEX_WINDOWS_REGISTERED_CORE
  const output = execFileSync(path, ['--version'], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 5000,
    env,
  }).trim()
  const version = /^codex-cli\s+(\S+)$/.exec(output)?.[1]
  if (!version) throw Error('Unexpected Codex CLI version output: ' + path)
  return version
}

export function selectCodex(candidates: Iterable<string>, probe = readCodexVersion) {
  const seen = new Set<string>()
  let lastError: unknown
  for (const path of candidates) {
    const key = path.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    try {
      return { path, version: probe(path) }
    } catch (error) {
      lastError = error
    }
  }
  if (lastError !== undefined) throw lastError
  throw Error('未找到 codex.exe。请安装 Codex 桌面版或将 Codex CLI 加入 PATH，再刷新连接。')
}

function desktopRuntimeCandidates() {
  if (!process.env.LOCALAPPDATA) return []
  const root = join(process.env.LOCALAPPDATA, 'OpenAI', 'Codex', 'bin')
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((dir) => dir.isDirectory() && /^[a-f0-9]{16,64}$/i.test(dir.name))
      .map((dir) => join(root, dir.name, 'codex.exe'))
      .flatMap((path) => {
        try {
          const stat = statSync(path)
          return stat.isFile() ? [{ path, updated: stat.mtimeMs }] : []
        } catch {
          return []
        }
      })
      .sort((a, b) => b.updated - a.updated)
      .map((file) => file.path)
  } catch {
    return []
  }
}

function* automaticCandidates() {
  yield* pathCandidates()
  yield* desktopRuntimeCandidates()
  const desktop = findDesktopCodex()
  if (desktop) yield desktop
}

function resolveCodex() {
  const configured = codexSetting('SHIRO_CODEX_PATH')
  if (!configured) return selectCodex(automaticCandidates())
  if (!regular(configured) || !/(?:^|[\\/])codex\.exe$/i.test(configured))
    throw Error('SHIRO_CODEX_PATH must be an absolute path to codex.exe: ' + configured)
  return selectCodex([configured])
}

export function findCodex() {
  return resolveCodex().path
}

export class AppServer implements Port {
  version = ''
  path = ''
  notice: Port['notice'] = () => {}
  request: Port['request'] = (_m, _p, reply) => reply('不支持的操作', true)
  disconnected: Port['disconnected'] = () => {}
  private child?: ChildProcessWithoutNullStreams
  private connecting?: Promise<void>
  private ready = false
  private seq = 0
  private calls = new Map<
    number,
    { ok: (result: any) => void; fail: (e: Error) => void; timer: NodeJS.Timeout }
  >()
  private drained?: Promise<boolean>
  private workerExit?: Promise<boolean>
  private closing = false
  private hostError = ''
  constructor(
    private readonly logDir: string,
    private readonly runner = resolve('dist/ShiroCueJob.exe'),
    private readonly worker = false,
  ) {}
  createWorker(): Port {
    const worker = new AppServer(this.logDir, this.runner, true)
    worker.path = this.path
    worker.version = this.version
    return worker
  }
  async connect() {
    if (this.ready) return
    if (!this.connecting)
      this.connecting = this.open().finally(() => {
        this.connecting = undefined
      })
    return this.connecting
  }
  private async open() {
    if (this.closing) throw Error('本次运行已关闭。')
    if (!this.path || !regular(this.path)) {
      const cli = resolveCodex()
      this.path = cli.path
      this.version = cli.version
    } else if (!this.version) {
      this.version = readCodexVersion(this.path)
    }
    // The registered desktop core has an in-process provisioning service.
    // This child runs independently with the project's own access policy.
    // Do not change the caller's environment, shell policy or Codex defaults.
    const env = { ...process.env }
    delete env.CODEX_WINDOWS_REGISTERED_CORE
    if (this.worker && !regular(this.runner)) throw Error('未找到 ShiroCueJob.exe，请完整解压程序。')
    const proc = spawn(
      this.worker ? this.runner : this.path,
      this.worker ? [this.path] : ['app-server', '--stdio'],
      {
        stdio: 'pipe',
        windowsHide: true,
        shell: false,
        cwd: this.logDir,
        env,
      },
    )
    this.child = proc
    if (this.worker)
      this.workerExit = new Promise<boolean>((done) => {
        proc.once('exit', (code) => done(code === 0))
        proc.once('error', () => done(false))
      })
    const lost = (message: string) => this.drop(proc, message)
    proc.once('exit', (code) => lost(this.hostError || 'Codex 服务已退出（' + code + '）'))
    proc.on('error', (e) => lost(errorText(e)))
    proc.stdin.on('error', (e) => lost(errorText(e)))
    proc.stdout.on('error', (e) => lost(errorText(e)))
    proc.stderr.on('data', (chunk) => {
      const fault = String(chunk).match(/^ShiroCueJob [a-z]+: [0-9]+/m)
      if (fault) this.hostError = '无法管理任务进程 · ' + fault[0]
    })
    const lines = createInterface({ input: proc.stdout, crlfDelay: Infinity })
    lines.on('line', (line) => {
      if (proc !== this.child) return
      let m: any
      try {
        m = JSON.parse(line)
      } catch {
        return
      }
      if (typeof m?.method === 'string') {
        if (m.id == null) {
          this.notice(m.method, m.params ?? {})
          return
        }
        const answer: Reply = (result, error = false) => {
          if (proc !== this.child || !proc.stdin.writable) return
          this.send(
            error ? { id: m.id, error: { code: -32601, message: String(result) } } : { id: m.id, result },
          )
        }
        this.request(m.method, m.params ?? {}, answer)
        return
      }
      const c = this.calls.get(m?.id)
      if (!c) return
      clearTimeout(c.timer)
      this.calls.delete(m.id)
      if (m.error) c.fail(new RpcError(errorText(m.error.message), m.error.code, m.error.data))
      else c.ok(m.result)
    })
    try {
      await this.call(
        'initialize',
        {
          clientInfo: { name: 'shirocue', title: productName, version },
          capabilities: { experimentalApi: false },
        },
        18000,
      )
      this.send({ method: 'initialized' })
      this.ready = true
    } catch (e) {
      this.drop(proc, 'Codex 协议初始化失败')
      throw e
    }
  }
  private send(data: unknown) {
    if (!this.child?.stdin.writable) throw Error('Codex 服务尚未连接。')
    this.child.stdin.write(JSON.stringify(data) + '\n')
  }
  call(method: string, params?: unknown, timeout = 30000) {
    return new Promise<any>((ok, fail) => {
      const id = ++this.seq
      const timer = setTimeout(() => {
        this.calls.delete(id)
        fail(Error(method + ' 响应超时'))
      }, timeout)
      this.calls.set(id, { ok, fail, timer })
      try {
        this.send({ id, method, params })
      } catch (err) {
        clearTimeout(timer)
        this.calls.delete(id)
        fail(err)
      }
    })
  }
  private drop(proc: ChildProcessWithoutNullStreams, reason: string, notify = true) {
    if (this.child !== proc) return
    this.ready = false
    this.child = undefined
    for (const c of this.calls.values()) {
      clearTimeout(c.timer)
      c.fail(Error(reason))
    }
    this.calls.clear()
    if (proc.stdin.writable) proc.stdin.end()
    const kill = setTimeout(
      () => {
        if (proc.exitCode == null && !proc.killed) proc.kill()
      },
      this.worker ? 6000 : 4000,
    )
    kill.unref()
    if (notify && !this.closing) this.disconnected(reason)
  }
  drain() {
    if (this.drained) return this.drained
    this.closing = true
    const proc = this.child
    if (proc) this.drop(proc, '本次执行已结束', false)
    this.drained = this.workerExit ?? Promise.resolve(!this.worker || !proc)
    return this.drained
  }
  close() {
    void this.drain()
  }
}
export function requestId() {
  return randomUUID()
}
