import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  createTheme,
  ThemeProvider,
  Snackbar,
  Alert,
  Button,
  Menu,
  MenuItem,
  CircularProgress,
  useMediaQuery,
} from '@mui/material'
import {
  Activity,
  AlarmClock,
  ArrowLeft,
  Cable,
  Check,
  ChevronRight,
  ChevronsUpDown,
  CirclePause,
  FolderKanban,
  FolderPlus,
  History,
  Layers,
  LayoutDashboard,
  Languages,
  ListOrdered,
  Plus,
  Settings,
  type LucideIcon,
} from 'lucide-react'
import type { Action, Snapshot } from '../common/types'
import { Flow, message, planName, useFlow, english, type Modal, type Page } from './context'
import { FolderMark, IconBtn, PauseButton } from './kit'
import { Notices, Overview, Past, Queue } from './overview'
import { AddProject, ProjectEditor, Projects, TaskEditor, WorkspaceEditor } from './projects'
import { TimerEditor, TimerPage } from './timers'
import { ExternalPage, ConnectEditor, ExternalTools } from './external'
import { SharedScheduleEditor, SharedSchedulePromptEditor } from './shared-schedule'
import { RunPromptEditor } from './run-prompt'
import { Confirm, RunDetail, SettingsPage } from './details'
import './style.css'

const destinations: [Page, string, LucideIcon][] = [
  ['overview', '总览', LayoutDashboard],
  ['projects', '项目与任务', FolderKanban],
  ['queue', '执行队列', ListOrdered],
  ['external', '外部任务', Cable],
  ['timers', '定时停止', AlarmClock],
  ['history', '运行历史', History],
  ['settings', '设置', Settings],
]
const font = '"Segoe UI Variable Text","Segoe UI","Microsoft YaHei UI","Microsoft YaHei",sans-serif'
function theme(dark: boolean) {
  return createTheme({
    palette: {
      mode: dark ? 'dark' : 'light',
      primary: { main: dark ? '#bdb6ff' : '#5545cf', contrastText: dark ? '#23155f' : '#fff' },
      error: { main: dark ? '#ffb2b0' : '#b72732' },
      text: { primary: dark ? '#edecf6' : '#202236', secondary: dark ? '#babace' : '#575b72' },
      background: { paper: dark ? '#222431' : '#fff', default: dark ? '#171822' : '#fafaff' },
    },
    typography: {
      fontFamily: font,
      button: { fontWeight: 600, textTransform: 'none', fontSize: 14, letterSpacing: 0, lineHeight: 1.4 },
    },
    shape: { borderRadius: 12 },
    components: {
      MuiButton: {
        defaultProps: { disableElevation: true },
        styleOverrides: {
          root: { borderRadius: 20, minHeight: 38, padding: '8px 17px', whiteSpace: 'nowrap', flexShrink: 0 },
          outlined: { borderColor: 'var(--outline)' },
          text: { paddingInline: 12 },
        },
      },
      MuiDialog: { styleOverrides: { paper: { borderRadius: 22, backgroundImage: 'none' } } },
      MuiTooltip: { styleOverrides: { tooltip: { fontSize: 12, padding: '6px 10px', borderRadius: 7 } } },
      MuiIconButton: { styleOverrides: { root: { color: 'var(--secondary)' } } },
      MuiSwitch: { styleOverrides: { root: { flexShrink: 0 } } },
      MuiMenu: {
        styleOverrides: {
          paper: { borderRadius: 14, boxShadow: '0 5px 26px #11133320', backgroundImage: 'none' },
        },
      },
    },
  })
}
function WorkspaceSelector() {
  const { s, workspace, setWorkspace, nav, open } = useFlow(),
    [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const current = s.workspaces.find((w) => w.id === workspace)
  return (
    <>
      <button
        className="workspace"
        onClick={(e) => setAnchor(e.currentTarget)}
        title={current?.name}
        aria-label="选择工作区"
        aria-haspopup="menu"
        aria-expanded={!!anchor}
      >
        <Layers size={19} />
        <span className="grow cut">{current?.name}</span>
        <ChevronsUpDown size={16} />
      </button>
      <Menu
        anchorEl={anchor}
        open={!!anchor}
        onClose={() => setAnchor(null)}
        slotProps={{ paper: { sx: { minWidth: 196, maxWidth: 300 } } }}
      >
        {s.workspaces.map((w) => (
          <MenuItem
            key={w.id}
            selected={workspace === w.id}
            onClick={() => {
              setWorkspace(w.id)
              setAnchor(null)
              nav('projects')
            }}
          >
            <span className="cut grow">{w.name}</span>
            {w.id === workspace && <Check size={16} />}
          </MenuItem>
        ))}
        <MenuItem
          onClick={() => {
            setAnchor(null)
            open({ kind: 'workspace' })
          }}
        >
          <Plus size={17} />
          &nbsp; 新建工作区
        </MenuItem>
      </Menu>
    </>
  )
}
function Side() {
  const { s, page, nav, project, open, workspace } = useFlow()
  const projects = s.projects.filter((p) => p.workspace === workspace)
  const counts = {
    queue: s.runs.filter((r) => !r.endedAt).length,
    external: s.external.rows.length,
    timers: s.plans.filter((p) => p.status === 'pending').length,
  }
  const label = planName(s.quota.plan),
    connected = ['checking', 'available', 'blocked'].includes(s.quota.state)
  const item = ([key, name, I]: (typeof destinations)[number]) => {
    const count = key === 'queue' || key === 'timers' || key === 'external' ? counts[key] : 0
    return (
      <button
        key={key}
        className="navBtn"
        aria-current={key === page ? 'page' : undefined}
        aria-label={name}
        title={name}
        onClick={() => nav(key)}
      >
        <I />
        <span className="grow">{name}</span>
        {count > 0 && <span className="navCount">{count}</span>}
      </button>
    )
  }
  return (
    <aside className="side">
      <WorkspaceSelector />
      <nav aria-label="应用导航">{destinations.slice(0, -1).map(item)}</nav>
      <div className="sideProjects">
        <div className="row">
          <span className="grow sideCaption">工作区项目</span>
          <IconBtn label="添加项目" icon={Plus} onClick={() => open({ kind: 'project' })} size={16} />
        </div>
        <div className="projectLinks">
          {projects.map((p) => (
            <button
              className="projectBtn"
              key={p.id}
              aria-current={project === p.id && page === 'projects' ? 'true' : undefined}
              onClick={() => nav('projects', p.id)}
            >
              <FolderMark p={p} small />
              <span className="grow cut">{p.name}</span>
              {p.paused ? (
                <CirclePause size={14} />
              ) : s.runs.some((r) => r.projectId === p.id && r.state === 'running') ? (
                <span className="dot" />
              ) : null}
            </button>
          ))}
          {!projects.length && (
            <button className="addLink" onClick={() => open({ kind: 'project' })}>
              <FolderPlus size={15} />
              添加项目
            </button>
          )}
        </div>
      </div>
      <div className="sideBottom">
        {item(destinations.at(-1)!)}
        <button
          className="connection"
          onClick={() => nav('settings')}
          aria-label="查看连接状态"
          title="查看连接状态"
        >
          <div className="avatar">
            <Activity size={19} />
            <span className={'dot ' + (connected ? 'ok' : 'warn')} />
          </div>
          <div className="grow">
            <strong className="cut">{s.quota.plan ? 'ChatGPT ' + label : 'Codex CLI'}</strong>
            <small>
              {connected ? 'Codex 已连接' : s.quota.state === 'loading' ? '正在连接' : '需要检查连接'}
            </small>
          </div>
          <ChevronRight size={14} />
        </button>
      </div>
    </aside>
  )
}
function Top() {
  const { s, page, open, project, nav } = useFlow()
  const nested = page === 'projects' && s.projects.some((p) => p.id === project)
  const title = destinations.find((t) => t[0] === page)![1]
  return (
    <div className="top">
      {nested && <IconBtn label="返回项目列表" icon={ArrowLeft} onClick={() => nav('projects')} />}
      <h1>{nested ? '项目详情' : title}</h1>
      <span className="grow" />
      {page === 'external' ? (
        <ExternalTools />
      ) : (
        page !== 'settings' && (
          <>
            {page === 'projects' && !nested ? (
              <AddProject />
            ) : (
              <Button
                className="timerBtn"
                variant={page === 'timers' ? 'contained' : 'text'}
                startIcon={page === 'timers' ? <Plus size={17} /> : <AlarmClock size={17} />}
                onClick={() => open({ kind: 'timer' })}
              >
                {page === 'timers' ? '新建计划' : '定时停止'}
              </Button>
            )}
            <PauseButton />
          </>
        )
      )}
    </div>
  )
}
function DialogRouter({ m }: { m: Modal }) {
  switch (m.kind) {
    case 'timer':
      return <TimerEditor m={m} />
    case 'connect':
      return <ConnectEditor />
    case 'sharedSchedule':
      return <SharedScheduleEditor owner={m.owner} session={m.session} />
    case 'editSharedSchedule':
      return <SharedSchedulePromptEditor id={m.id} />
    case 'project':
      return <ProjectEditor old={m.project} />
    case 'task':
      return <TaskEditor m={m} />
    case 'workspace':
      return <WorkspaceEditor workspaceId={m.id} />
    case 'detail':
      return <RunDetail id={m.id} />
    case 'editRunPrompt':
      return <RunPromptEditor id={m.id} />
    case 'confirm':
      return <Confirm m={m} />
  }
}
function View({ page }: { page: Page }) {
  switch (page) {
    case 'overview':
      return <Overview />
    case 'projects':
      return <Projects />
    case 'queue':
      return <Queue />
    case 'external':
      return <ExternalPage />
    case 'history':
      return <Past />
    case 'timers':
      return <TimerPage />
    case 'settings':
      return <SettingsPage />
  }
}
function App() {
  const [s, setSnapshot] = useState<Snapshot>(),
    [fatal, setFatal] = useState(''),
    [modal, setModal] = useState<Modal | null>(null)
  const [page, setPage] = useState<Page>(() => {
      const saved = sessionStorage.getItem('shirocue-return')
      sessionStorage.removeItem('shirocue-return')
      return destinations.find(([id]) => id === saved)?.[0] ?? 'overview'
    }),
    [workspace, setWorkspace] = useState('local'),
    [project, setProject] = useState(''),
    [tab, setTab] = useState(0)
  const [snack, setSnack] = useState<{ msg: string; bad: boolean; stamp: number; undo?: Action }>()
  const open = useCallback((next: Modal | null) => {
    if (next) setSnack(undefined)
    setModal(next)
  }, [])
  const seq = useRef(0),
    scroll = useRef<HTMLDivElement>(null)
  const toast = useCallback((msg: string, bad = false, undo?: Action) =>
    setSnack({ msg, bad, stamp: Date.now(), undo }), [])
  const refresh = useCallback(async () => {
    const n = ++seq.current
    try {
      const snap = await window.flow.snapshot()
      if (seq.current === n) {
        setSnapshot(snap)
        setFatal('')
      }
    } catch (e) {
      setFatal(message(e))
    }
  }, [])
  useEffect(() => {
    if (!window.flow) {
      setFatal('无法连接后台，请重新打开白铃。')
      return
    }
    void refresh()
    const off = window.flow.onChange(refresh)
    const online = () => {
      void window.flow.action({ type: 'refresh' }).catch((e) => toast(message(e), true))
    }
    window.addEventListener('online', online)
    return () => {
      off()
      window.removeEventListener('online', online)
    }
  }, [refresh])
  const send = useCallback(
    async (a: Action) => {
      const val = await window.flow.action(a)
      if (a.type !== 'exit' && a.type !== 'pickDir') await refresh()
      return val
    },
    [refresh],
  )
  const act = useCallback(
    (a: Action, msg?: string, undo?: Action) => {
      void send(a)
        .then(() => {
          if (msg) toast(msg, false, undo)
        })
        .catch((e) => toast(message(e), true))
    },
    [send, toast],
  )
  const nav = useCallback(
    (key: Page, pid = '', tab = 0) => {
      setPage(key)
      setProject(pid)
      setTab(tab)
      if (pid) {
        const p = s?.projects.find((p) => p.id === pid)
        if (p) setWorkspace(p.workspace)
      }
      scroll.current?.scrollTo(0, 0)
    },
    [s?.projects],
  )
  const dark = useMediaQuery('(prefers-color-scheme: dark)')
  const mui = useMemo(() => theme(dark), [dark])
  const trayHandler = useRef<Parameters<typeof window.flow.onTray>[0]>(() => {})
  trayHandler.current = (target) => {
    if (modal) {
      toast('请先完成或关闭当前对话框。', true)
      return
    }
    nav(target.page)
    if (target.page === 'timers' && target.create) {
      if (target.id && !s?.tasks.some((task) => task.id === target.id)) {
        toast('记录已变更，请刷新后重试。', true)
        return
      }
      open({ kind: 'timer', all: target.all, ids: target.id ? [target.id] : undefined })
    }
  }
  const ready = !!s
  useEffect(() => {
    if (ready) return window.flow.onTray((target) => trayHandler.current(target))
  }, [ready])
  function changeLanguage() {
    if (modal) return
    sessionStorage.setItem('shirocue-return', page)
    void window.flow.action({ type: 'language', language: english ? 'zh-CN' : 'en' }).catch((e) => {
      sessionStorage.removeItem('shirocue-return')
      toast(message(e), true)
    })
  }
  if (!s)
    return (
      <div className="loading">
        <img src="icon.png" width={66} />
        <h2>白铃 ShiroCue</h2>
        {fatal ? (
          <>
            <p role="alert">{fatal}</p>
            <Button onClick={refresh}>重新加载</Button>
          </>
        ) : (
          <CircularProgress size={24} />
        )}
      </div>
    )
  return (
    <ThemeProvider theme={mui}>
      <Flow.Provider
        value={{ s, nav, page, project, workspace, setWorkspace, tab, setTab, act, send, open, toast }}
      >
        <div className="shell">
          <header className="titlebar">
            <img src="mark.png" alt="" />
            <strong className="wordmark">{!english && <span>白铃</span>} ShiroCue</strong>
            <span className="grow" />
            {!!s.runs.filter((x) => x.state === 'running').length && (
              <span className="titleStatus">
                <Activity size={14} />
                {s.runs.filter((x) => x.state === 'running').length} 项运行中
              </span>
            )}
            <button
              type="button"
              className="languageSwitch"
              disabled={!!modal}
              onClick={changeLanguage}
              lang={english ? 'zh-CN' : 'en'}
              aria-label={english ? '简体中文' : 'English'}
              title={english ? '简体中文' : 'English'}
            >
              <Languages size={15} />
              {english ? '简体中文' : 'English'}
            </button>
          </header>
          <Side />
          <main ref={scroll}>
            <div className="content">
              <Top />
              {fatal && <Alert severity="error">{fatal}</Alert>}
              {page !== 'settings' && page !== 'external' && <Notices />}
              <View page={page} />
            </div>
          </main>
        </div>
        {modal && <DialogRouter key={modal.kind} m={modal} />}
        <Snackbar
          open={!!snack}
          key={snack?.stamp}
          message={snack?.msg}
          anchorOrigin={{ horizontal: 'center', vertical: modal || snack?.undo ? 'top' : 'bottom' }}
          autoHideDuration={snack?.undo ? 10000 : snack?.bad ? 5500 : 2800}
          onClose={(_, reason) => {
            if (reason !== 'clickaway') setSnack(undefined)
          }}
        >
          <Alert
            variant="filled"
            severity={snack?.bad ? 'error' : 'success'}
            onClose={() => setSnack(undefined)}
            action={snack?.undo && (
              <Button color="inherit" size="small" onClick={() => {
                const undo = snack.undo
                setSnack(undefined)
                if (undo) act(undo, '已撤销取消')
              }}>撤销</Button>
            )}
          >
            {snack?.msg}
          </Alert>
        </Snackbar>
      </Flow.Provider>
    </ThemeProvider>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
