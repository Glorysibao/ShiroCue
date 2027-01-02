import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { type Endpoint, localEndpoint } from './local-client'
import { startService } from './linked-server'
import { findCodex } from './rpc'
import { requireThat } from './validate'
import { codexSetting } from './codex-environment'

type ManagedService = {
  endpoint: Endpoint
  server: { once(event: 'exit' | 'error', listener: () => void): unknown }
  stop(): void
}
type Options = {
  configured?: () => string | undefined
  find?: () => string
  start?: (exe: string, cwd: string) => Promise<ManagedService>
}

export class AutoCodex {
  private service?: ManagedService
  private starting?: Promise<Endpoint>
  private remembered?: Endpoint
  private closed = false
  constructor(private readonly cwd: string, private readonly options: Options = {}) {}

  get running() {
    return !!this.service
  }

  remember(endpoint: Endpoint) {
    this.remembered = endpoint
  }

  async endpoint(): Promise<Endpoint> {
    requireThat(!this.closed, '应用正在退出。')
    if (this.remembered) return this.remembered
    const configured = (this.options.configured ?? (() => codexSetting('CODEX_APP_SERVER_WS_URL')))()?.trim()
    if (configured) return localEndpoint(configured.replace(/^ws:\/\/localhost(?=:)/i, 'ws://127.0.0.1'))
    if (this.service) return this.managedEndpoint(this.service)
    if (!this.starting) this.starting = this.start().finally(() => { this.starting = undefined })
    return this.starting
  }

  private async start() {
    const executable = (this.options.find ?? findCodex)()
    const service = await (this.options.start ?? startService)(executable, this.cwd)
    if (this.closed) {
      service.stop()
      throw Error('应用正在退出。')
    }
    this.service = service
    const clear = () => { if (this.service === service) this.service = undefined }
    service.server.once('exit', clear)
    service.server.once('error', clear)
    return this.managedEndpoint(service)
  }

  private managedEndpoint(service: ManagedService): Endpoint {
    return {
      ...service.endpoint,
      label: '白铃启动的 Codex 服务',
      scheduleScope: 'managed:' + resolve(process.env.CODEX_HOME || resolve(homedir(), '.codex')).toLowerCase(),
    }
  }

  close() {
    this.closed = true
    this.remembered = undefined
    this.service?.stop()
    this.service = undefined
  }
}
