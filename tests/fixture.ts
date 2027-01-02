import { resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { setImmediate as yieldTurn } from 'node:timers/promises'
import type { Port } from '../src/main/rpc'
import type { AttachmentStore } from '../src/main/attachments'
import { Store } from '../src/main/store'
import { Engine } from '../src/main/engine'
import type { TaskDraft, PlanDraft } from '../src/common/types'
import { mkdirSync } from 'node:fs'
export const settle = async () => {
  await yieldTurn()
  await yieldTurn()
}
export function latch<T>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void
  const promise = new Promise<T>((pass, fail) => {
    resolve = pass
    reject = fail
  })
  return { promise, resolve, reject }
}
// Only Codex itself is substituted. The SQLite database, clock comparisons,
// catalog, state transitions, validation and scheduling code are the app's.
export class TestPort implements Port {
  path = 'test'
  version = 'test'
  notice: Port['notice'] = () => {}
  request: Port['request'] = () => {}
  disconnected: Port['disconnected'] = () => {}
  calls: { method: string; params: any }[] = []
  handlers: Record<string, (args: any) => any> = {}
  userId = 'fixture'
  limits: any = {
    rateLimits: {
      primary: { usedPercent: 10, windowDurationMins: 300, resetsAt: 1900000000 },
      secondary: { usedPercent: 45, windowDurationMins: 10080, resetsAt: 1900010000 },
    },
  }
  async connect() {}
  async call(method: string, params?: any) {
    this.calls.push({ method, params })
    if (this.handlers[method]) return this.handlers[method](params)
    if (method === 'account/read')
      return { userId: this.userId, account: { type: 'chatgpt', planType: 'plus' } }
    if (method === 'account/rateLimits/read') return this.limits
    if (method === 'model/list') return { data: [] }
    if (method === 'thread/start' || method === 'thread/resume') return this.thread(params.threadId)
    if (method === 'turn/start') return { turn: { id: randomUUID(), status: 'inProgress' } }
    if (method === 'turn/interrupt') return {}
    throw Error('Unexpected call ' + method)
  }
  thread(threadId: string = randomUUID()) {
    return {
      thread: { id: threadId, status: { type: 'idle' } },
      sandbox: { type: 'readOnly' },
      approvalPolicy: 'on-request',
    }
  }
  count(method: string) {
    return this.calls.filter((c) => c.method === method).length
  }
  close() {}
}
export function fixture(file = ':memory:', attachments?: AttachmentStore) {
  const db = new Store(file)
  const port = new TestPort(),
    errors: string[] = []
  const time = { value: 1899990000000 }
  const engine = new Engine(db, port, { fail: (e) => errors.push(e) }, () => time.value, attachments)
  const cat = engine.catalog
  function project(label: string) {
    const path = resolve('.tmp/project-' + label)
    mkdirSync(path, { recursive: true })
    return cat.project({
      workspace: 'local',
      name: label,
      path,
      notes: '',
      sandbox: 'read-only',
      model: '',
      effort: 'default',
      priority: 1,
      paused: false,
    })
  }
  function task(pid: string, title: string, extra: Partial<TaskDraft> = {}) {
    return cat.task({
      project: pid,
      title,
      prompt: 'only ' + title,
      timeout: 0,
      trigger: 'manual',
      enabled: false,
      repeat: false,
      failure: 'continue',
      session: 'new',
      priority: 1,
      ...extra,
    })
  }
  const plan = (ids: string[] | null, after = 1000, extra: Partial<PlanDraft> = {}) =>
    cat.savePlan({
      scope: ids ? 'selected' : 'all',
      taskIds: ids ?? [],
      when: time.value + after,
      pause: true,
      cancelQueued: true,
      ...extra,
    })
  const run = (runId: string) => db.must('task_runs', runId)
  const emit = (id: string, method: string, data: any = {}) => {
    const r = run(id)
    port.notice(method, { threadId: r.threadId, turnId: r.turnId, ...data })
  }
  const finish = (id: string, status = 'completed', error?: any) =>
    emit(id, 'turn/completed', { turn: { id: run(id).turnId, status, error, items: [] } })
  const advance = async (ms: number) => {
    time.value += ms
    engine.tick()
    await settle()
  }
  const start = async () => {
    await engine.start(false)
    await settle()
  }
  return {
    engine,
    cat,
    db,
    port,
    errors,
    time,
    project,
    task,
    plan,
    run,
    emit,
    finish,
    advance,
    start,
    close: () => engine.close(),
  }
}
