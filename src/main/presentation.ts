import type { Details, RunSummary, Snapshot, Language, ExternalRow } from '../common/types'
import translations from '../../locales/en.json'
const words: Record<string, string> = translations
export function preferredLanguage(saved: unknown, installed: string, systemLocale: string): Language {
  if (saved === 'en' || saved === 'zh-CN') return saved
  const selected = installed.trim()
  if (selected === 'en' || selected === 'zh-CN') return selected
  return /^zh\b/i.test(systemLocale) ? 'zh-CN' : 'en'
}
export function phrase(s: string) {
  return Object.hasOwn(words, s) ? words[s] : s
}
const escape = (s: string) => s.replace(/[.*+?^\${}()|[\]\\]/g, '\\$&')
const pattern = new RegExp(
  Object.keys(words)
    .filter((s) => s.length > 1)
    .sort((a, b) => b.length - a.length)
    .map(escape)
    .join('|'),
  'g',
)
const toolLabels = ['执行命令', '修改文件', '搜索资料', '调用工具', '正在分析', '正在回复', '文件变更']
// Only call for system-generated status fields. Never visit arbitrary strings in
// a database row: names, prompts, paths, tool arguments and responses are data.
export function systemEnglish(value: string): string {
  if (!value || !/[\u3400-\u9fff]/.test(value)) return value
  if (Object.hasOwn(words, value)) return words[value]
  const tool = toolLabels.find((label) => value.startsWith(label + ' · '))
  if (tool) return phrase(tool) + value.slice(tool.length)
  const prefixed = ['命令结束 · 退出码 ', '已拒绝未支持的请求 · ', '无法管理任务进程 · '].find((p) =>
    value.startsWith(p),
  )
  if (prefixed) return phrase(prefixed) + value.slice(prefixed.length)
  const known = value.match(/^Codex 服务已退出（(.+)）$/)
  if (known) return 'Codex service exited (' + known[1] + ')'
  return value.replace(pattern, phrase)
}
export function englishNotice(title: string, body: string) {
  const idx = body.indexOf(' · ')
  if (
    ['需要核实执行状态', '有命令执行异常', '任务已完成', '已确认停止', '任务未完成'].includes(title) &&
    idx >= 0
  )
    return body.slice(0, idx + 3) + systemEnglish(body.slice(idx + 3))
  if (
    ['任务等待额度', '命令需要授权', '文件修改需要授权', 'Codex 需要你的回复', '已加入执行队列'].includes(title)
  )
    return body
  return systemEnglish(body)
}
export function englishHistory(r: RunSummary): RunSummary {
  return { ...r, reason: systemEnglish(r.reason) }
}
const presentationRow = (row: ExternalRow) => ({ ...row, source: phrase(row.source) })
export function englishSnapshot(s: Snapshot): Snapshot {
  const ext = s.external
  return {
    ...s,
    quota: { ...s.quota, note: systemEnglish(s.quota.note), userHint: phrase(s.quota.userHint) },
    sharedQuota: s.sharedQuota && {
      ...s.sharedQuota, note: systemEnglish(s.sharedQuota.note), userHint: phrase(s.sharedQuota.userHint),
    },
    workspaces: s.workspaces.map((w) =>
      w.id === 'local' && w.name === '我的工作区' ? { ...w, name: phrase(w.name) } : w,
    ),
    runs: s.runs.map(englishHistory),
    external: {
      ...ext,
      notice: systemEnglish(ext.notice),
      label: phrase(ext.label),
      scanNote: systemEnglish(ext.scanNote),
      rows: ext.rows.map(presentationRow),
      candidates: ext.candidates.map(presentationRow),
    },
    plans: s.plans.map((p) =>
      !p.externalResult
        ? p
        : {
            ...p,
            externalResult: {
              ...p.externalResult,
              message: systemEnglish(p.externalResult.message),
              entries: p.externalResult.entries.map((e) => ({ ...e, note: systemEnglish(e.note) })),
            },
          },
    ),
  }
}
export function englishDetails(d: Details): Details {
  const r = d.run
  return {
    ...d,
    run: {
      ...r,
      reason: systemEnglish(r.reason),
      requests: r.requests.map((q) => ({
        ...q,
        title: phrase(q.title),
        detail: q.kind === 'file' && q.detail === '请核实项目文件修改范围。' ? phrase(q.detail) : q.detail,
      })),
    },
    events: d.events.map((e) => (e.kind === 'output' ? e : { ...e, message: systemEnglish(e.message) })),
  }
}
