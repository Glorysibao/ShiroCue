import { createContext, useContext, useEffect, useState } from 'react'
import type { Action, FlowAPI, Plan, Project, Snapshot, Task, ExternalSelection, SharedSession } from '../common/types'
declare global {
  interface Window {
    flow: FlowAPI
  }
}
export type Page = 'overview' | 'projects' | 'queue' | 'external' | 'timers' | 'history' | 'settings'
export type Modal =
  | { kind: 'timer'; plan?: Plan; ids?: string[]; external?: ExternalSelection; all?: boolean }
  | { kind: 'connect' }
  | { kind: 'sharedSchedule'; owner: string; session: SharedSession }
  | { kind: 'editSharedSchedule'; id: string }
  | { kind: 'project'; project?: Project }
  | { kind: 'workspace'; id?: string }
  | { kind: 'task'; project: string; task?: Task }
  | { kind: 'detail'; id: string }
  | { kind: 'editRunPrompt'; id: string }
  | {
      kind: 'confirm'
      title: string
      body: string
      label: string
      action: Action
      success?: string
      danger?: boolean
    }
type Context = {
  s: Snapshot
  page: Page
  nav: (page: Page, project?: string, tab?: number) => void
  workspace: string
  setWorkspace: (id: string) => void
  project: string
  tab: number
  setTab: (i: number) => void
  open: (modal: Modal | null) => void
  // send propagates field validation errors to the editor. act shows a global message instead.
  send: (action: Action) => Promise<string | undefined>
  act: (action: Action, msg?: string, undo?: Action) => void
  toast: (msg: string, bad?: boolean) => void
}
export const Flow = createContext<Context | null>(null)
export function useFlow() {
  return useContext(Flow)!
}
export function useNow(active = true) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!active) return
    const id = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(id)
  }, [active])
  return now
}
export function message(e: unknown) {
  return String(e instanceof Error ? e.message : e)
    .replace(/^Error invoking remote method '[^']*':\s*/, '')
    .replace(/^Error:\s*/, '')
}
export const pad = (n: number) => String(n).padStart(2, '0')
export const english = typeof document !== 'undefined' && document.documentElement.lang === 'en'
export function time(t?: number | null, sec = true) {
  if (!t) return '—'
  const d = new Date(t)
  return pad(d.getHours()) + ':' + pad(d.getMinutes()) + (sec ? ':' + pad(d.getSeconds()) : '')
}
export function date(t?: number | null, sec = true) {
  if (!t) return '待确认'
  const d = new Date(t),
    n = new Date()
  if (english && d.toDateString() !== n.toDateString())
    return (
      d.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: d.getFullYear() !== n.getFullYear() ? 'numeric' : undefined,
      }) +
      ' ' +
      time(t, sec)
    )
  const prefix =
    d.toDateString() === n.toDateString()
      ? '今天 '
      : (d.getFullYear() !== n.getFullYear() ? d.getFullYear() + ' 年 ' : '') +
        (d.getMonth() + 1) +
        ' 月 ' +
        d.getDate() +
        ' 日 '
  return prefix + time(t, sec)
}
export function localInput(t: number) {
  const d = new Date(t)
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + time(t)
}
export function quotaDate(t: number) {
  if (english) return date(t, false)
  const d = new Date(t)
  if (d.toDateString() === new Date().toDateString()) return '今天 ' + time(t, false)
  const year = d.getFullYear() !== new Date().getFullYear() ? d.getFullYear() + '.' : ''
  return year + pad(d.getMonth() + 1) + '.' + pad(d.getDate()) + ' ' + time(t, false)
}
export function span(ms: number) {
  const n = Math.max(0, Math.floor(ms / 1000))
  return [
    n >= 86400 ? Math.floor(n / 86400) + ' 天 ' : '',
    pad(Math.floor(n / 3600) % 24),
    ':',
    pad(Math.floor(n / 60) % 60),
    ':',
    pad(n % 60),
  ].join('')
}
export function limitName(min: number | null, i = 0) {
  if (!min) return i ? '附加额度' : '账户额度'
  if (min === 10080) return '每周额度'
  if (english)
    return (
      (min % 1440 === 0 ? min / 1440 + '-day' : min % 60 === 0 ? min / 60 + '-hour' : min + '-minute') +
      ' quota'
    )
  return (min % 1440 === 0 ? min / 1440 + ' 天' : min % 60 === 0 ? min / 60 + ' 小时' : min + ' 分钟') + '额度'
}
export function planName(value: string) {
  return (
    (
      {
        plus: 'Plus',
        pro: 'Pro',
        prolite: 'Pro Lite',
        promax: 'Pro Max',
        free: 'Free',
        team: 'Team',
        enterprise: 'Enterprise',
        go: 'Go',
      } as Record<string, string>
    )[value] ||
    value ||
    'Codex'
  )
}
