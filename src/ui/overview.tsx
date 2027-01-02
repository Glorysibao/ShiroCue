import { useEffect, useState } from 'react'
import {
  Activity,
  AlarmClock,
  Archive,
  ArchiveRestore,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  CircleDashed,
  CirclePause,
  Clock3,
  FolderOpen,
  FolderPlus,
  History,
  Inbox,
  MessageCircleQuestion,
  Plus,
  Pencil,
  Search,
  ShieldCheck,
  Timer,
  TimerReset,
  Unplug,
  WifiOff,
  type LucideIcon,
} from 'lucide-react'
import { active, names, origins, waiting, type Quota, type RunSummary } from '../common/types'
import { date, limitName, quotaDate, time, useFlow, english } from './context'
import {
  Badge,
  Button,
  Countdown,
  Elapsed,
  Empty,
  FolderMark,
  Head,
  IconBtn,
  LinkBtn,
  Refresh,
  Status,
  StopBtn,
} from './kit'
import { NextStop } from './timers'

const connections: Record<Quota['state'], [string, string, LucideIcon]> = {
  available: ['额度可用', 'green', CheckCircle2],
  blocked: ['等待恢复', 'amber', Clock3],
  loading: ['正在连接', 'muted', CircleDashed],
  checking: ['正在确认', 'amber', TimerReset],
  unknown: ['状态未知', 'amber', WifiOff],
  signedOut: ['需要登录', 'red', Unplug],
  changed: ['账户已变更', 'amber', CircleAlert],
}
export function QuotaBadge() {
  const { s } = useFlow(),
    [title, tone, icon] = connections[(s.sharedQuota ?? s.quota).state]
  return (
    <Badge tone={tone} icon={icon}>
      {title}
    </Badge>
  )
}
function Gauge({ percent, index }: { percent: number; index: number }) {
  const value = Math.round(percent)
  return (
    <div className="gauge" aria-label={'剩余 ' + value + '%'} role="img">
      <svg viewBox="0 0 116 116" aria-hidden="true">
        <defs>
          <linearGradient id={'gauge' + index} x1="0" x2="1" y1=".8" y2="0">
            <stop stopColor="var(--gauge1)" />
            <stop offset="1" stopColor="var(--gauge2)" />
          </linearGradient>
        </defs>
        <circle cx="58" cy="58" r="49" stroke="var(--track)" fill="none" strokeWidth="9" />
        <circle
          cx="58"
          cy="58"
          r="49"
          fill="none"
          strokeWidth="9"
          pathLength="100"
          strokeLinecap="round"
          strokeDasharray={Math.max(0, percent) + ' 100'}
          stroke={percent === 0 ? 'none' : percent < 10 ? 'var(--amber)' : 'url(#gauge' + index + ')'}
          transform="rotate(-90 58 58)"
        />
        <circle
          cx="58"
          cy="58"
          r="38"
          fill="none"
          stroke="var(--tick)"
          strokeWidth="3"
          pathLength="100"
          strokeDasharray=".38 3.62"
        />
      </svg>
      <div>
        <b>
          {value}
          <em>%</em>
        </b>
        <small>剩余</small>
      </div>
    </div>
  )
}
function Weave() {
  return (
    <svg className="weave" viewBox="0 0 310 155" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="lines">
          <stop stopColor="currentColor" stopOpacity="0" />
          <stop offset=".56" stopColor="currentColor" stopOpacity=".54" />
          <stop offset="1" stopColor="currentColor" />
        </linearGradient>
      </defs>
      {Array.from({ length: 22 }, (_, i) => (
        <path
          key={i}
          d={
            'M -5 ' +
            (55 + i * 4.7) +
            ' C 80 ' +
            (20 + i * 8.3) +
            ' 140 ' +
            (231 - i * 6.1) +
            ' 220 ' +
            (92 - i * 2.4) +
            ' S 340 ' +
            (55 + i * 5) +
            ' 383 ' +
            (57 + i * 6)
          }
          stroke="url(#lines)"
          strokeWidth=".9"
          fill="none"
        />
      ))}
    </svg>
  )
}
export function QuotaPanel() {
  const { s } = useFlow(),
    q = s.sharedQuota ?? s.quota,
    stale = !['available', 'blocked', 'checking'].includes(q.state)
  return (
    <section className="panel quota">
      <Weave />
      <div className="row">
        <strong>{s.sharedQuota ? '共享服务额度' : '账户额度'}</strong>
        <QuotaBadge />
        <span className="grow" />
        <span className="minor">
          {q.checked ? (stale ? '上次读取 ' : '更新于 ') + time(q.checked, false) : ''}
        </span>
        <Refresh small />
      </div>
      {q.windows.length > 0 ? (
        <div className={'windows ' + (q.windows.length > 1 ? 'multi' : '')}>
          {q.windows.map((w, i) => (
            <div className="limit" key={i}>
              <Gauge percent={w.remaining} index={i} />
              <div className="limitInfo">
                <h3>{limitName(w.minutes, i)}</h3>
                <div className="reset">
                  {w.reset
                    ? '预计 ' + (q.windows.length > 1 ? quotaDate(w.reset) : date(w.reset, false)) + ' 恢复'
                    : '未提供恢复时间'}
                </div>
                {w.reset && (
                  <div className="until">
                    <Timer size={15} />
                    <Countdown at={w.reset} />
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="noLimit">
          <div className="emptyIcon">
            <Activity size={25} />
          </div>
          <div>
            <h3>{connections[q.state][0]}</h3>
            <p className="break">{q.note}</p>
          </div>
        </div>
      )}
    </section>
  )
}
function Intro() {
  const { s, open } = useFlow(),
    project = s.projects[0]
  return (
    <section className="panel intro">
      <div className="introArt" aria-hidden="true">
        <svg viewBox="0 0 220 152" fill="none">
          <ellipse cx="108" cy="134" rx="82" ry="9" fill="var(--brand)" opacity=".08" />
          <path
            d="M42 47Q42 37 52 37H91L105 50H165Q175 50 175 60V117Q175 129 163 129H54Q42 129 42 117Z"
            fill="var(--gauge1)"
          />
          <g transform="rotate(-7 110 85)">
            <rect x="61" y="23" width="100" height="99" rx="10" fill="var(--surface)" stroke="var(--line)" />
            <path
              d="M77 42H112M77 56H138M77 69H126"
              stroke="var(--gauge2)"
              opacity=".52"
              strokeWidth="5"
              strokeLinecap="round"
            />
          </g>
          <path
            d="M33 77Q31 66 42 66H159Q169 66 171 76L180 115Q182 129 167 129H55Q44 129 42 119Z"
            fill="var(--gauge2)"
          />
          <path
            d="M75 103L87 90L75 77M96 103H118"
            stroke="white"
            strokeWidth="5"
            strokeLinecap="round"
            strokeLinejoin="round"
            transform="translate(0 7)"
          />
          <circle cx="164" cy="105" r="26" fill="var(--surface)" stroke="var(--brand)" strokeWidth="4" />
          <path d="M164 90V105L173 111" stroke="var(--brand)" strokeWidth="4" strokeLinecap="round" />
          <path
            d="M38 14V28M31 21H45M190 48V58M185 53H195"
            stroke="var(--gauge2)"
            strokeWidth="3"
            strokeLinecap="round"
          />
        </svg>
      </div>
      <div>
        <h2>{project ? '给项目添加第一项任务' : '从一个本地项目开始'}</h2>
        <p>
          {project
            ? '写下要交给 Codex 的工作，选择手动运行或等额度恢复后执行。'
            : '添加项目目录，写好提示词。白铃会检查额度，按队列运行任务。'}
        </p>
        <Button
          variant="contained"
          startIcon={project ? <Plus size={17} /> : <FolderPlus size={17} />}
          onClick={() => (project ? open({ kind: 'task', project: project.id }) : open({ kind: 'project' }))}
        >
          {project ? '新建任务' : '添加项目'}
        </Button>
      </div>
    </section>
  )
}
function runReason(r: RunSummary, s: ReturnType<typeof useFlow>['s']) {
  if (r.state !== 'queued') return r.reason
  const p = s.projects.find((p) => p.id === r.projectId)
  if (p?.paused) return '项目已暂停'
  if (s.prefs.paused && r.origin !== 'manual') return '自动调度已暂停'
  if (s.quota.state !== 'available') return connections[s.quota.state][0]
  if (s.quota.windows.some((w) => w.remaining <= s.prefs.reserve)) return '已达到额度保留线'
  if (s.runs.some((x) => x.projectId === r.projectId && active.includes(x.state)))
    return '等待同一项目的任务结束'
  return r.reason
}
export function Runs({
  rows,
  history = false,
  archive = false,
  empty = true,
}: {
  rows: RunSummary[]
  history?: boolean
  archive?: boolean
  empty?: boolean
}) {
  const { s, open, act } = useFlow()
  if (!rows.length)
    return empty ? (
      <Empty
        small
        icon={history ? History : Inbox}
        title={history ? '暂无执行记录' : '队列里还没有任务'}
        sub={history ? '结束的任务会保留提示词和执行结果。' : '在项目中立即运行任务，或启用自动触发。'}
      />
    ) : null
  return (
    <div className="runs">
      {rows.map((r) => {
        const proj = s.projects.find((p) => p.id === r.projectId)
        const detail = () => open({ kind: 'detail', id: r.id })
        const info = runReason(r, s)
        return (
          <div className="runRow" key={r.id}>
            <button className="runTitle row" onClick={detail}>
              <FolderMark p={proj} />
              <span className="grow">
                <strong className="cut">{r.title}</strong>
                <small className="cut">
                  {r.projectName} · {origins[r.origin]}
                </small>
              </span>
            </button>
            <div className="stateCell">
              {r.state === 'completed' && !!r.commands?.failed ? (
                <Badge tone="amber" icon={CircleAlert}>
                  命令异常
                </Badge>
              ) : (
                <Status state={r.state} />
              )}
            </div>
            <div className="reason cut" title={info}>
              {history ? (
                <>
                  {date(r.endedAt)}
                  <small className="cut">{info}</small>
                </>
              ) : (
                info
              )}
            </div>
            <div className="timeCell">
              {r.startedAt ? <Elapsed start={r.startedAt} end={r.endedAt} /> : time(r.queuedAt)}
            </div>
            <div className="runActions">
              {!r.endedAt && (
                <>
                  {waiting.includes(r.state) && <IconBtn label="编辑排队提示词" icon={Pencil}
                    onClick={() => open({ kind: 'editRunPrompt', id: r.id })} />}
                  <IconBtn
                    label={english ? 'Schedule a stop for ' + r.title : '为' + r.title + '定时停止'}
                    icon={AlarmClock}
                    onClick={() => open({ kind: 'timer', ids: [r.taskId] })}
                  />
                  <StopBtn r={r} />
                </>
              )}
              {archive && <IconBtn
                label={r.archivedAt ? '从归档恢复' : '归档记录'}
                icon={r.archivedAt ? ArchiveRestore : Archive}
                onClick={() => act({ type: 'archiveRun', id: r.id, value: r.archivedAt == null },
                  r.archivedAt ? '已恢复记录' : '已归档记录')}
              />}
              {!waiting.includes(r.state) && <IconBtn label={'查看' + r.title + '的详情'} icon={ChevronRight} onClick={detail} />}
            </div>
          </div>
        )
      })}
    </div>
  )
}
export function Queue({ compact = false, project }: { compact?: boolean; project?: string }) {
  const { s, nav } = useFlow()
  const rows = s.runs.filter((r) => !project || r.projectId === project)
  const pending = rows.filter((r) => waiting.includes(r.state))
  const completed = rows.filter((r) => r.state === 'completed')
  if (compact)
    return (
      <section className="panel">
        <Head title="执行队列" count={pending.length}>
          <LinkBtn on={() => nav('queue')}>查看全部</LinkBtn>
        </Head>
        <Runs rows={pending.slice(0, 4)} />
      </section>
    )
  return (
    <div className="pageStack">
      <section className="panel">
        <Head title="等待执行" count={pending.length} />
        {pending.length ? <Runs rows={pending} /> : <Empty small icon={Inbox} title="暂无等待执行的任务" />}
      </section>
      <section className="panel">
        <Head title="最近完成" count={completed.length} />
        {completed.length ? <Runs rows={completed} history /> : <Empty small icon={History} title="暂无执行记录" />}
      </section>
      <p className="footHint">
        <ShieldCheck size={16} />
        手动运行也会检查额度和项目占用。暂停自动调度不会中断正在执行的任务。
      </p>
    </div>
  )
}
export function Past({ project, compact = false }: { project?: string; compact?: boolean }) {
  const { s, nav, toast } = useFlow()
  const [page, setPage] = useState<{ key: string; rows: RunSummary[] }>({ key: '', rows: [] }),
    [archived, setArchived] = useState(false),
    [search, setSearch] = useState(''),
    [filter, setFilter] = useState('all')
  const count = archived ? s.archivedHistoryCount : s.historyCount
  const known = archived ? [] : s.runs.filter((x) => x.endedAt)
  const historyKey = JSON.stringify([archived, s.archivedHistoryCount, s.historyCount, known.map((r) => r.id)])
  const more = page.key === historyKey ? page.rows : []
  const pool = [...known, ...more]
  useEffect(() => {
    if (!archived || compact) return
    let current = true
    void window.flow.history(0, true)
      .then((rows) => { if (current) setPage({ key: historyKey, rows }) })
      .catch(() => { if (current) toast('暂时无法读取更多记录', true) })
    return () => { current = false }
  }, [archived, compact, historyKey, toast])
  const rows = pool.filter(
    (r) =>
      (!project || r.projectId === project) &&
      (!search ||
        (r.projectName + ' ' + r.title + ' ' + r.reason).toLowerCase().includes(search.trim().toLowerCase())) &&
      (filter === 'all' || r.state === filter),
  )
  async function load() {
    try {
      const next = await window.flow.history(pool.length, archived)
      setPage({ key: historyKey, rows: [...more, ...next.filter((r) => !pool.some((x) => x.id === r.id))] })
    } catch {
      toast('暂时无法读取更多记录', true)
    }
  }
  return (
    <section className="panel">
      <Head
        title={compact ? '最近执行' : archived ? '已归档' : '执行记录'}
        count={compact ? undefined : project ? rows.length : count}
      >
        {compact ? (
          <LinkBtn on={() => nav('history')}>全部历史</LinkBtn>
        ) : (
          <div className="row filterRow">
            <Button onClick={() => setArchived(!archived)} aria-pressed={archived}
              startIcon={<Archive size={15} />}>{archived ? '返回历史' : '查看归档'}</Button>
            <label className="search">
              <Search size={15} />
              <input
                placeholder="搜索已加载记录"
                aria-label="搜索已加载记录"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <select
              className="filterSelect"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              aria-label="按结果筛选"
            >
              <option value="all">全部结果</option>
              {(['completed', 'stopped', 'failed'] as const).map((k) => (
                <option key={k} value={k}>
                  {names[k]}
                </option>
              ))}
            </select>
          </div>
        )}
      </Head>
      {rows.length ? (
        <Runs rows={compact ? rows.slice(0, 4) : rows} history archive={!compact} />
      ) : (
        <Empty
          small
          icon={History}
          title={search || filter !== 'all' ? '没有匹配的记录' : '暂无执行记录'}
          sub="每次执行的结果和变更文件会保留在这里。"
        />
      )}
      {!compact && pool.length < count && (!archived || page.key === historyKey) && (
        <div className="load">
          <Button onClick={load}>加载更多</Button>
        </div>
      )}
    </section>
  )
}
export function Notices() {
  const { s, open, nav } = useFlow(),
    q = s.quota
  const need = s.runs.filter((r) => r.state === 'attention' || r.state === 'uncertain')
  const reserve = q.state === 'available' && q.windows.some((w) => w.remaining <= s.prefs.reserve)
  const messages = []
  if (['signedOut', 'changed', 'unknown'].includes(q.state) || reserve)
    messages.push(
      <div className="banner" key="q">
        <CircleAlert size={18} />
        <span className="grow break">{reserve ? '剩余额度达到保留线，已暂停提交。' : q.note}</span>
        <button className="textBtn" onClick={() => nav('settings')}>
          查看设置
        </button>
      </div>,
    )
  if (need.length)
    messages.push(
      <div className="banner" key="n">
        <MessageCircleQuestion size={18} />
        <span className="grow cut">
          {need.length} 项任务需要处理 · {need[0].title}
        </span>
        <button className="textBtn" onClick={() => open({ kind: 'detail', id: need[0].id })}>
          立即查看
        </button>
      </div>,
    )
  if (s.prefs.paused)
    messages.push(
      <div className="banner info" key="p">
        <CirclePause size={18} />
        自动调度已暂停，正在执行的任务和定时停止计划不受影响。
      </div>,
    )
  return messages
}
export function Overview() {
  const { s, nav, open } = useFlow()
  const ready = s.tasks.length || s.runs.length
  const running = s.runs.filter((r) => active.includes(r.state))
  return (
    <div className="pageStack">
      <div className="overviewTop">
        <QuotaPanel />
        <NextStop />
      </div>
      {!ready ? (
        <Intro />
      ) : (
        <>
          {!!running.length && <section className="panel">
            <Head title="当前执行" count={running.length}>
              <span className="minor">全局并发上限 {s.prefs.concurrency}</span>
            </Head>
            <Runs rows={running} />
          </section>}
          <Queue compact />
          <section className="panel">
            <Head title="项目概况" count={s.projects.length}>
              <LinkBtn on={() => nav('projects')}>管理项目</LinkBtn>
            </Head>
            {s.projects.length ? (
              <div className="projectGrid">
                {s.projects.slice(0, 6).map((p) => {
                  const current = s.runs.find((r) => r.projectId === p.id && !r.endedAt)
                  const tasks = s.tasks.filter((t) => t.project === p.id)
                  return (
                    <button key={p.id} onClick={() => nav('projects', p.id)} className="projectPreview">
                      <FolderMark p={p} />
                      <span className="grow">
                        <strong className="cut">{p.name}</strong>
                        <small className="cut">
                          {tasks.length} 项任务 ·{' '}
                          {current
                            ? names[current.state]
                            : p.paused
                              ? '已暂停'
                              : tasks.some((t) => t.enabled && t.trigger !== 'manual')
                                ? '等待触发'
                                : '空闲'}
                        </small>
                      </span>
                      <ChevronRight size={16} />
                    </button>
                  )
                })}
              </div>
            ) : (
              <Empty small icon={FolderOpen} title="还没有项目">
                <Button onClick={() => open({ kind: 'project' })}>添加项目</Button>
              </Empty>
            )}
          </section>
          <Past compact />
        </>
      )}
      {!ready && !!s.plans.length && <Queue compact />}
    </div>
  )
}
