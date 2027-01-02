import { DatabaseSync } from 'node:sqlite'
import { readdirSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, basename } from 'node:path'
import type { ExternalRow } from '../common/types'

// A writer lock can remain after a crash. These hints are never used for RPC,
// and none of this data is copied to ShiroCue's database.
export function detectExternal(root = process.env.CODEX_HOME || join(homedir(), '.codex')) {
  const items: ExternalRow[] = []
  const locks = join(root, 'thread-writer-locks'),
    history = join(root, 'thread_history_1.sqlite'),
    state = join(root, 'state_5.sqlite')
  let turns: DatabaseSync | undefined, threads: DatabaseSync | undefined
  try {
    if (![locks, history, state].every((x) => existsSync(x)))
      return { items, note: '本机未提供兼容的活动记录。仍可直接连接本机服务。' }
    const ids = readdirSync(locks)
      .filter((n) => /^[0-9a-f-]{36}\.lock$/i.test(n))
      .map((n) => n.slice(0, -5))
    turns = new DatabaseSync(history, { readOnly: true })
    threads = new DatabaseSync(state, { readOnly: true })
    const last = turns.prepare(
      'SELECT turn_id, status, started_at FROM thread_turns WHERE thread_id=? ORDER BY rollout_ordinal DESC LIMIT 1',
    )
    const info = threads.prepare(
      "SELECT substr(coalesce(nullif(name,''),title),1,90) AS label,cwd,originator FROM threads WHERE id=? AND archived=0",
    )
    for (const threadId of ids) {
      const s = last.get(threadId)
      if (s?.status !== 'inProgress' || !s.turn_id) continue
      const item = info.get(threadId)
      if (!item) continue
      const cwd = String(item.cwd || '')
      items.push({
        threadId,
        turnId: String(s.turn_id),
        title: String(item.label || basename(cwd) || '未命名会话').replace(/\s+/g, ' '),
        cwd,
        source: String(item.originator || 'Codex'),
        startedAt: Number(s.started_at || 0) * 1000,
      })
    }
    return { items: items.sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0)), note: '' }
  } catch {
    return { items: [], note: '暂时无法读取本机活动记录，请稍后刷新。已连接的服务不受影响。' }
  } finally {
    turns?.close()
    threads?.close()
  }
}
