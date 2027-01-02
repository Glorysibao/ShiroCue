import { statSync, realpathSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import type { ProjectDraft, TaskDraft, PlanDraft, Prefs } from '../common/types'
import { defaultAccess } from '../common/types'
export function requireThat(value: unknown, message: string): asserts value {
  if (!value) throw Error(message)
}
export function field(value: unknown, label: string, max = 120, empty = false) {
  requireThat(
    typeof value === 'string' && !value.includes('\0') && value.trim().length <= max && (empty || value.trim()),
    label + '不能为空或超过 ' + max + ' 个字符。',
  )
  return value.trim()
}
export function flag(value: unknown) {
  requireThat(typeof value === 'boolean', '无效的开关值。')
  return value
}
export function num(value: unknown, min: number, max: number, label: string) {
  requireThat(
    typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max,
    label + '应在 ' + min + ' 至 ' + max + ' 之间。',
  )
  return value
}
export function choice<T extends string | number>(value: T, list: readonly T[]) {
  requireThat(list.includes(value), '选项已失效，请重新选择。')
  return value
}
export function id(value: unknown) {
  requireThat(typeof value === 'string' && /^[a-z0-9_-]{1,80}$/i.test(value), '无效的记录编号。')
  return value
}
export function dirPath(value: string) {
  const dir = field(value, '项目目录', 2048)
  requireThat(isAbsolute(dir) && !/^\\\\/.test(dir), '请选择本机的绝对目录。')
  try {
    const path = realpathSync.native(resolve(dir))
    requireThat(statSync(path).isDirectory(), '请选择文件夹。')
    return path
  } catch {
    throw Error('项目目录不存在或暂时无法访问，请检查目录。')
  }
}
export function checkProject(d: ProjectDraft) {
  return {
    name: field(d.name, '项目名称'),
    workspace: id(d.workspace),
    path: dirPath(d.path),
    notes: field(d.notes, '备注', 1000, true),
    paused: flag(d.paused),
    priority: choice(d.priority, [0, 1, 2] as const),
    sandbox: choice(d.sandbox ?? defaultAccess, [
      'danger-full-access',
      'read-only',
      'workspace-write',
    ] as const),
    model: field(d.model, '模型名称', 120, true),
    effort: choice(d.effort, ['default', 'minimal', 'low', 'medium', 'high', 'xhigh'] as const),
  }
}
export function checkTask(d: TaskDraft) {
  return {
    project: id(d.project),
    title: field(d.title, '任务名称'),
    prompt: field(d.prompt, '提示词', 100000),
    enabled: flag(d.enabled),
    trigger: choice(d.trigger, ['manual', 'available', 'recovery'] as const),
    repeat: flag(d.repeat) && d.trigger !== 'manual',
    priority: choice(d.priority, [0, 1, 2] as const),
    session: choice(d.session, ['new', 'reuse'] as const),
    timeout: num(d.timeout, 0, 10080, '最长运行分钟数'),
    failure: choice(d.failure, ['continue', 'pause', 'retry'] as const),
  }
}
export function checkPlan(d: PlanDraft, now: number) {
  const scope = choice(d.scope, ['all', 'selected'] as const)
  requireThat(Array.isArray(d.taskIds), '请选择任务。')
  const taskIds = scope === 'all' ? [] : Array.from(new Set(d.taskIds.map(id)))
  const external = d.external
  if (external) {
    id(external.owner)
    requireThat(
      Array.isArray(external.targets) &&
        (flag(external.all) ? external.targets.length === 0 : external.targets.length > 0),
      '请选择外部任务。',
    )
    for (const t of external.targets) {
      id(t.threadId)
      id(t.turnId)
    }
  }
  requireThat(scope === 'all' || taskIds.length > 0 || external, '请至少选择一个任务。')
  requireThat(
    Number.isSafeInteger(d.when) && d.when > now && d.when < 8640000000000000,
    '请选择未来的停止时间。',
  )
  const local = scope === 'all' || taskIds.length > 0
  return {
    scope,
    taskIds,
    external,
    when: d.when,
    cancelQueued: local && flag(d.cancelQueued),
    pause: local && flag(d.pause),
  }
}
export function checkPrefs(p: Prefs): Prefs {
  return {
    paused: flag(p.paused),
    notify: flag(p.notify),
    launch: flag(p.launch),
    concurrency: num(p.concurrency, 1, 4, '全局并发数'),
    reserve: num(p.reserve, 0, 99, '保留比例'),
    waitMinutes: num(p.waitMinutes, 1, 1440, '等待回复分钟数'),
    theme: choice(p.theme, ['system', 'light', 'dark'] as const),
  }
}
