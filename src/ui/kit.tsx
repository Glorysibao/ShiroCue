import { useState, type ReactNode, type MouseEvent, type InputHTMLAttributes } from 'react'
import {
  Button,
  IconButton,
  Tooltip,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Switch,
  Checkbox,
  Alert,
} from '@mui/material'
import {
  ArrowRight,
  CheckCircle2,
  ChevronsUpDown,
  CircleAlert,
  CircleSlash,
  Clock3,
  Folder,
  Hourglass,
  LoaderCircle,
  MessageCircleQuestion,
  Pause,
  Play,
  RefreshCw,
  Square,
  TimerOff,
  X,
  XCircle,
  type LucideIcon,
} from 'lucide-react'
import { names, type State, type Project, type Action, type RunSummary, type Plan } from '../common/types'
import { message, span, useFlow, useNow } from './context'

export { Button, Alert }
export function IconBtn({
  label,
  icon: Icon,
  onClick,
  disabled = false,
  danger = false,
  size = 18,
  className = '',
  pressed,
}: {
  label: string
  icon: LucideIcon
  onClick: (e: MouseEvent<HTMLButtonElement>) => void
  disabled?: boolean
  danger?: boolean
  size?: number
  className?: string
  pressed?: boolean
}) {
  const b = (
    <IconButton
      aria-label={label}
      aria-pressed={pressed}
      size="small"
      disabled={disabled}
      onClick={onClick}
      className={'iconBtn ' + (danger ? 'danger ' : '') + className}
    >
      <Icon size={size} />
    </IconButton>
  )
  return disabled ? (
    b
  ) : (
    <Tooltip title={label} enterDelay={480}>
      {b}
    </Tooltip>
  )
}
export function Toggle({
  checked,
  on,
  label,
  disabled,
}: {
  checked: boolean
  on: (v: boolean) => void
  label: string
  disabled?: boolean
}) {
  return (
    <Switch
      size="small"
      checked={checked}
      disabled={disabled}
      onChange={(e) => on(e.target.checked)}
      slotProps={{ input: { 'aria-label': label } }}
    />
  )
}
export function Tick({
  checked,
  indeterminate = false,
  on,
  label,
}: {
  checked: boolean
  indeterminate?: boolean
  on: (v: boolean) => void
  label: string
}) {
  return (
    <Checkbox
      size="small"
      checked={checked}
      indeterminate={indeterminate}
      onChange={(e) => on(e.target.checked)}
      slotProps={{ input: { 'aria-label': label } }}
    />
  )
}
export function Input({
  label,
  hint,
  error,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; error?: string }) {
  return (
    <label className="field">
      <span>{label}</span>
      <input {...props} aria-invalid={!!error} className={'control ' + (props.className ?? '')} />
      {error ? (
        <small role="alert" className="error">
          {error}
        </small>
      ) : (
        hint && <small>{hint}</small>
      )}
    </label>
  )
}
export function Select<T extends string | number>({
  label,
  value,
  on,
  items,
  disabled = false,
  hint,
}: {
  label: string
  value: T
  on: (v: T) => void
  items: readonly (readonly [T, string])[]
  disabled?: boolean
  hint?: string
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <div className="selectWrap">
        <select
          aria-label={label}
          className="control"
          value={value}
          disabled={disabled}
          onChange={(e) => {
            const v = items.find((x) => String(x[0]) === e.target.value)
            if (v) on(v[0])
          }}
        >
          {items.map(([key, title]) => (
            <option key={key} value={key}>
              {title}
            </option>
          ))}
        </select>
        <ChevronsUpDown size={16} />
      </div>
      {hint && <small>{hint}</small>}
    </label>
  )
}
export function Seg<T extends string>({
  label,
  value,
  on,
  items,
}: {
  label: string
  value: T
  on: (v: T) => void
  items: readonly (readonly [T, string, LucideIcon?])[]
}) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {items.map(([v, title, I]) => (
        <button key={v} type="button" aria-pressed={v === value} onClick={() => on(v)}>
          {I && <I size={16} />}
          {title}
        </button>
      ))}
    </div>
  )
}
export function ModalBox({
  title,
  sub,
  icon: Icon,
  children,
  actions,
  width = 528,
  error,
  busy = false,
  onClose,
}: {
  title: string
  sub?: string
  icon?: LucideIcon
  children: ReactNode
  actions: ReactNode
  width?: number
  error?: string
  busy?: boolean
  onClose?: () => void
}) {
  const { open } = useFlow()
  const close = () => {
    if (!busy) onClose ? onClose() : open(null)
  }
  return (
    <Dialog
      open
      maxWidth={false}
      onClose={(_, reason) => {
        if (reason === 'escapeKeyDown') close()
      }}
      aria-labelledby="modal-title"
      slotProps={{ paper: { className: 'modal', style: { width } } }}
    >
      <DialogTitle id="modal-title" className="modalTitle">
        <span className="titleIcon">{Icon && <Icon size={22} />}</span>
        <span className="grow">
          <strong>{title}</strong>
          {sub && <small>{sub}</small>}
        </span>
        <IconBtn label="关闭" icon={X} onClick={close} disabled={busy} />
      </DialogTitle>
      <DialogContent className="modalBody">{children}</DialogContent>
      {error && (
        <Alert severity="error" className="formError">
          {error}
        </Alert>
      )}
      <DialogActions className="modalActions">{actions}</DialogActions>
    </Dialog>
  )
}
export function useSave() {
  const { open, toast, send } = useFlow()
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const save = async (a: Action, msg: string, after?: (id: string) => void) => {
    if (busy) return
    setError('')
    setBusy(true)
    try {
      const result = await send(a)
      open(null)
      if (msg) toast(msg)
      if (after) after(result || '')
    } catch (e) {
      setError(message(e))
      setBusy(false)
    }
  }
  return { error, busy, save, setError, close: () => open(null) }
}
export function Empty({
  icon: I,
  title,
  sub,
  children,
  small = false,
}: {
  icon: LucideIcon
  title: string
  sub?: string
  children?: ReactNode
  small?: boolean
}) {
  return (
    <div className={'empty ' + (small ? 'small' : '')}>
      <div className="emptyIcon">
        <I size={small ? 22 : 28} />
      </div>
      <strong>{title}</strong>
      {sub && <p>{sub}</p>}
      {children}
    </div>
  )
}
export function Head({ title, count, children }: { title: string; count?: number; children?: ReactNode }) {
  return (
    <div className="sectionHead">
      <h2>{title}</h2>
      {count != null && <span className="count">{count}</span>}
      <span className="grow" />
      {children}
    </div>
  )
}
export function LinkBtn({ children, on }: { children: ReactNode; on: () => void }) {
  return (
    <button className="linkBtn" onClick={on}>
      {children}
      <ArrowRight size={15} />
    </button>
  )
}
const states: Record<State, [string, LucideIcon]> = {
  queued: ['muted', Clock3],
  waiting: ['amber', Hourglass],
  preparing: ['blue', LoaderCircle],
  submitting: ['blue', LoaderCircle],
  running: ['blue', Play],
  attention: ['amber', MessageCircleQuestion],
  stopping: ['amber', TimerOff],
  uncertain: ['amber', CircleAlert],
  completed: ['green', CheckCircle2],
  failed: ['red', XCircle],
  stopped: ['muted', Square],
  cancelled: ['muted', CircleSlash],
}
export function Badge({
  tone = 'muted',
  icon: I,
  children,
}: {
  tone?: string
  icon?: LucideIcon
  children: ReactNode
}) {
  return (
    <span className={'badge ' + tone}>
      {I && <I size={13} strokeWidth={2.15} />}
      {children}
    </span>
  )
}
export function Status({ state }: { state: State }) {
  const [tone, I] = states[state]
  return (
    <Badge tone={tone} icon={I}>
      {names[state]}
    </Badge>
  )
}
export function FolderMark({ p, small = false }: { p?: Pick<Project, 'id' | 'name'>; small?: boolean }) {
  const { s } = useFlow(),
    n = s.projects.findIndex((x) => x.id === p?.id)
  return (
    <span className={'folderMark path' + Math.max(0, n % 5) + (small ? ' mini' : '')}>
      <Folder size={small ? 16 : 20} strokeWidth={1.9} fill="currentColor" fillOpacity=".13" />
    </span>
  )
}
export function Elapsed({ start, end }: { start?: number; end?: number }) {
  const now = useNow(!!start && !end)
  return <span className="number">{start ? span((end ?? now) - start) : '—'}</span>
}
export function Countdown({ at, zero = '正在确认' }: { at: number; zero?: string }) {
  const now = useNow()
  return <span className="number">{now >= at ? zero : span(at - now + 999)}</span>
}
export function planLabel(p: Plan) {
  if (p.external) {
    const remote = p.external.all
      ? '全部外部任务'
      : p.external.targets.length === 1
        ? '外部 · ' + p.external.targets[0].title
        : p.external.targets.length + ' 项外部任务'
    return p.scope === 'all'
      ? '全部白铃任务和' + remote
      : p.taskIds.length
        ? p.taskIds.length + ' 项白铃任务和' + remote
        : remote
  }
  return p.scope === 'all' ? '全部任务' : p.names.length === 1 ? p.names[0] : p.names.length + ' 项指定任务'
}
export function planNames(p: Plan, s: ReturnType<typeof useFlow>['s']) {
  return p.taskIds
    .map((id, i) => {
      const t = s.tasks.find((x) => x.id === id),
        proj = s.projects.find((x) => x.id === t?.project)
      return t && proj ? proj.name + ' / ' + t.title : p.names[i]
    })
    .concat(p.external?.targets.map((t) => t.title) ?? [])
}
export function Refresh({ small = false }: { small?: boolean }) {
  const { send, toast } = useFlow(),
    [busy, setBusy] = useState(false)
  async function refresh() {
    setBusy(true)
    try {
      await send({ type: 'refresh' })
      toast('已重新检查 Codex 连接与额度')
    } catch (e) {
      toast(message(e), true)
    } finally {
      setBusy(false)
    }
  }
  return small ? (
    <IconBtn
      label="刷新额度"
      icon={RefreshCw}
      onClick={refresh}
      size={16}
      disabled={busy}
      className={busy ? 'spin' : ''}
    />
  ) : (
    <Button variant="outlined" startIcon={<RefreshCw size={16} />} onClick={refresh} loading={busy}>
      重新检测
    </Button>
  )
}
export function PauseButton() {
  const { s, act } = useFlow(),
    { paused } = s.prefs
  return (
    <Button
      variant={paused ? 'contained' : 'outlined'}
      startIcon={paused ? <Play size={16} /> : <Pause size={16} />}
      onClick={() =>
        act(
          { type: 'prefs', data: { paused: !paused } },
          paused ? '已恢复自动调度' : '已暂停自动调度，当前任务继续运行',
        )
      }
    >
      {paused ? '恢复自动调度' : '暂停自动调度'}
    </Button>
  )
}
export function StopBtn({
  r,
  text = false,
}: {
  r: Pick<RunSummary, 'id' | 'state' | 'stopCause'>
  text?: boolean
}) {
  const { act } = useFlow()
  const cancel = r.state === 'queued' || r.state === 'waiting'
  const label = cancel ? '取消排队' : '停止本次运行'
  const go = () => cancel
    ? act({ type: 'cancelQueuedRun', id: r.id }, '本次执行已取消', { type: 'undoQueuedRun', id: r.id })
    : act({ type: 'stop', id: r.id }, '已请求中断，等待 Codex 确认')
  if (r.stopCause || r.state === 'uncertain') return null
  return text ? (
    <Button color="error" variant="outlined" startIcon={<Square size={15} />} onClick={go}>
      {label}
    </Button>
  ) : (
    <IconBtn label={label} icon={cancel ? X : Square} danger onClick={go} size={16} />
  )
}
