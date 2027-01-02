import type { MenuItemConstructorOptions as Item } from 'electron'
import { openStates, waiting, names, type Snapshot, type TrayTarget, type Action } from '../common/types'
import { phrase } from './presentation'
type FromMenu = {
  open: (destination?: TrayTarget) => void
  exit: () => void
  act: (action: Action) => void
  run: (id: string, revision: number, projectId: string, folder: string) => void
}
export function menuName(value: string) {
  const text = value.replace(/[\x00-\x1f\x7f]/g, ' ').trim()
  const short = Array.from(text)
  return (short.length > 46 ? short.slice(0, 45).join('') + '…' : text).replaceAll('&', '&&')
}
function grouped(items: Item[], next: string): Item[] {
  const result = items.slice(0, 16)
  if (items.length > 16) result.push({ label: next, submenu: grouped(items.slice(16), next) })
  return result
}
export function trayItems(s: Snapshot, en: boolean, commands: FromMenu): Item[] {
  const t = (s: string) => (en ? phrase(s) : s)
  const open = s.runs.filter((r) => openStates.includes(r.state))
  const byTask = new Map(open.map((r) => [r.taskId, r]))
  const waitingCount = open.filter((r) => waiting.includes(r.state)).length
  const byProject = new Map(s.projects.map((p) => [p.id, p]))
  const projectNames = s.projects.map((p) => p.name)
  const list = s.projects.map((p): Item => {
    const label = menuName(
      (projectNames.indexOf(p.name) !== projectNames.lastIndexOf(p.name)
        ? (s.workspaces.find((w) => w.id === p.workspace)?.name ?? '') + ' / '
        : '') + p.name,
    )
    const tasks = s.tasks
      .filter((x) => x.project === p.id)
      .map((task): Item => {
        const current = byTask.get(task.id)
        return {
          label: menuName(task.title) + (current ? ' · ' + t(names[current.state]) : ''),
          enabled: !current && !p.paused,
          click: () => commands.run(task.id, task.revision, p.id, p.path),
        }
      })
    return {
      label: label + (p.paused ? ' · ' + t('已暂停') : ''),
      enabled: !p.paused && tasks.some((x) => x.enabled),
      submenu: tasks.length
        ? grouped(tasks, t('更多任务'))
        : [{ label: t('这个项目还没有任务'), enabled: false }],
    }
  })
  const soon = s.plans.filter((p) => p.status === 'pending').sort((a, b) => a.when - b.when)
  const stopItems: Item[] = [
    { label: t('新建定时停止') + '…', click: () => commands.open({ page: 'timers', create: true }) },
    {
      label: t('定时停止全部白铃任务') + '…',
      click: () => commands.open({ page: 'timers', create: true, all: true }),
    },
    { label: t('管理停止计划') + ' (' + soon.length + ')', click: () => commands.open({ page: 'timers' }) },
  ]
  if (soon[0])
    stopItems.push({
      label: t('下一次停止') + ' · ' + new Date(soon[0].when).toLocaleString(en ? 'en-US' : 'zh-CN'),
      enabled: false,
    })
  if (open.length)
    stopItems.push(
      { type: 'separator' },
      {
        label: t('指定任务'),
        submenu: grouped(
          open.map((r) => ({
            label: menuName((byProject.get(r.projectId)?.name || r.projectName) + ' / ' + r.title),
            click: () => commands.open({ page: 'timers', create: true, id: r.taskId }),
          })),
          t('更多任务'),
        ),
      },
    )
  const quick: Item[] = [
    { label: t('项目与任务'), click: () => commands.open({ page: 'projects' }) },
    { label: t('执行队列') + ' (' + waitingCount + ')', click: () => commands.open({ page: 'queue' }) },
  ]
  if (list.length)
    quick.push(
      { type: 'separator' },
      { label: t('选择任务立即入队'), enabled: false },
      ...grouped(list, t('更多项目')),
    )
  return [
    { label: t('打开 ') + (en ? 'ShiroCue' : '白铃 ShiroCue'), click: () => commands.open() },
    { type: 'separator' },
    { label: t('任务调度'), submenu: quick },
    { label: t('定时停止'), submenu: stopItems },
    {
      label: t('外部任务') + ' (' + s.external.rows.length + ')',
      click: () => commands.open({ page: 'external' }),
    },
    { label: t('运行历史'), click: () => commands.open({ page: 'history' }) },
    { type: 'separator' },
    { label: t('刷新额度'), click: () => commands.act({ type: 'refresh' }) },
    {
      label: t(s.prefs.paused ? '恢复自动调度' : '暂停自动调度'),
      click: () => commands.act({ type: 'prefs', data: { paused: !s.prefs.paused } }),
    },
    { type: 'separator' },
    { label: t('设置'), click: () => commands.open({ page: 'settings' }) },
    { label: t('退出应用'), click: commands.exit },
  ]
}
