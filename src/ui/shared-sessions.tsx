import { useCallback, useEffect, useState } from 'react'
import { AlarmClock, History, Plug, RefreshCw, Square } from 'lucide-react'
import type { SharedPage, SharedSession, SharedTurn } from '../common/types'
import { date, message, useFlow } from './context'
import { Badge, Button, Head } from './kit'

const turnLabels: Record<string, string> = {
  inProgress: '运行中',
  completed: '已完成',
  interrupted: '已中断',
  failed: '失败',
}
const sessionLabels: Record<string, string> = {
  active: '待核实',
  idle: '空闲',
  notLoaded: '历史会话',
  systemError: '会话异常',
}
const merge = <T extends { id: string }>(a: T[], b: T[]) =>
  [...new Map([...a, ...b].map((entry) => [entry.id, entry])).values()]

function usePages<T extends { id: string }>(request: (cursor?: string) => Promise<SharedPage<T>>) {
  const [pages, setPages] = useState<SharedPage<T>>({ data: [] })
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    void request().then(
      (page) => { if (active) setPages(page) },
      (e) => { if (active) setError(message(e)) },
    ).finally(() => { if (active) setBusy(false) })
    return () => { active = false }
  }, [request])
  async function more() {
    setBusy(true)
    setError('')
    try {
      const page = await request(pages.nextCursor)
      setPages({ data: merge(pages.data, page.data), nextCursor: page.nextCursor })
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  return { pages, busy, error, more }
}

function HistoryPages({ owner, id }: { owner: string; id: string }) {
  const request = useCallback((cursor?: string) => window.flow.sharedTurns(owner, id, cursor), [owner, id])
  const { pages, busy, error, more } = usePages<SharedTurn>(request)
  return (
    <div className="sharedHistory stack">
      {error && <p role="alert">{error}</p>}
      {!busy && !error && !pages.data.length && <p className="muted">此会话暂无执行记录。</p>}
      {pages.data.map((turn) => (
        <details key={turn.id} className="sharedTurn">
          <summary>
            <span>{turnLabels[turn.status] || '待核实'}</span>
            {turn.startedAt && <small className="muted">{date(turn.startedAt, false)}</small>}
          </summary>
          {!turn.messages.length && <p className="muted">此轮暂无文本记录。</p>}
          {turn.messages.map((entry, i) => (
            <div className="sharedMessage" key={i}>
              <strong>{entry.role === 'user' ? '提示词' : 'Codex 回复'}</strong>
              <pre>{entry.text}</pre>
            </div>
          ))}
        </details>
      ))}
      {busy && <p className="muted" role="status">正在读取历史…</p>}
      {pages.nextCursor && <Button onClick={() => void more()} loading={busy}>查看更早的执行</Button>}
    </div>
  )
}

function SessionPages({ owner, archived }: { owner: string; archived: boolean }) {
  const { s, open } = useFlow()
  const request = useCallback((cursor?: string) => window.flow.sharedSessions(owner, archived, cursor), [owner, archived])
  const { pages, busy, error, more } = usePages<SharedSession>(request)
  const [selected, setSelected] = useState<string>()
  const rows = new Map(s.external.rows.map((r) => [r.threadId, r]))
  const extra = archived ? [] : s.external.rows.filter((row) => !pages.data.some((session) => session.id === row.threadId))
  const timeline = [
    ...pages.data,
    ...extra.map((r): SharedSession => ({ id: r.threadId, cwd: r.cwd, title: r.title, status: 'active' })),
  ].map((session) => ({
    ...session,
    updatedAt: Math.max(session.updatedAt ?? 0, rows.get(session.id)?.startedAt ?? 0) || undefined,
  })).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
  function stop(id: string) {
    const row = rows.get(id)
    if (!row) return
    open({
      kind: 'confirm',
      title: '立即停止这次执行？',
      body: '只中断选中的执行，保留会话和历史。',
      label: '确认停止',
      action: { type: 'stopExternal', external: {
        owner, all: false, targets: [{ threadId: row.threadId, turnId: row.turnId, title: row.title }],
      } },
      success: '已发起停止，正在核对结果',
      danger: true,
    })
  }
  return (
    <>
      {error && <p className="sharedHint" role="alert">{error}</p>}
      {!busy && !error && !timeline.length && <p className="sharedHint muted">没有可显示的 Codex 会话。</p>}
      {timeline.map((session) => (
        <div className="sharedSession" key={session.id}>
          <div className="row sharedSessionRow">
            <span className="grow">
              <strong className="cut">{session.title || '未命名会话'}</strong>
              {session.updatedAt && <small className="muted">{date(session.updatedAt, false)}</small>}
              {session.cwd && <small className="cut muted" title={session.cwd}>{session.cwd}</small>}
            </span>
            <Badge tone={rows.has(session.id) ? 'green' : undefined}>
              {rows.has(session.id) ? '运行中' : archived ? '已归档' : sessionLabels[session.status] || '待核实'}
            </Badge>
            <Button startIcon={<History size={15} />} onClick={() => setSelected(selected === session.id ? undefined : session.id)}>
              {selected === session.id ? '收起历史' : '查看历史'}
            </Button>
            {!archived && !s.external.linked && <Button startIcon={<AlarmClock size={15} />} onClick={() => open({ kind: 'sharedSchedule', owner, session })}>定时继续</Button>}
            {rows.has(session.id) && <Button color="error" startIcon={<Square size={14} />} onClick={() => stop(session.id)}>停止</Button>}
          </div>
          {selected === session.id && <HistoryPages key={session.id + '/' + (rows.get(session.id)?.turnId ?? '')} owner={owner} id={session.id} />}
        </div>
      ))}
      {busy && <p className="sharedHint muted" role="status">正在读取 Codex 会话…</p>}
      {pages.nextCursor && <div className="sharedHint"><Button loading={busy} onClick={() => void more()}>加载更多会话</Button></div>}
    </>
  )
}

export function SharedSessions({ owner }: { owner: string }) {
  const [archived, setArchived] = useState(false)
  const [revision, refresh] = useState(0)
  const { act } = useFlow()
  return (
    <section className="panel sharedSessions">
      <Head title="Codex 会话">
        <Button startIcon={<RefreshCw size={15} />} onClick={() => { refresh(revision + 1); act({ type: 'refreshExternal' }) }}>刷新</Button>
      </Head>
      <div className="tabs sharedTabs" role="group" aria-label="会话范围">
        <button aria-pressed={!archived} onClick={() => setArchived(false)}>会话</button>
        <button aria-pressed={archived} onClick={() => setArchived(true)}>已归档</button>
      </div>
      <SessionPages key={owner + '/' + archived + '/' + revision} owner={owner} archived={archived} />
    </section>
  )
}

export function AutoConnectButton() {
  const { s, act } = useFlow()
  return <Button variant="contained" startIcon={<Plug size={16} />} loading={s.external.connecting} onClick={() => act({ type: 'autoConnectCodex' }, 'Codex 已接入')}>一键接入</Button>
}

export function SharedConnect() {
  const { s, open } = useFlow()
  return (
    <div className="row">
      <AutoConnectButton />
      <Button variant="outlined" disabled={s.external.connecting} onClick={() => open({ kind: 'connect' })}>接入 Codex 服务</Button>
    </div>
  )
}
