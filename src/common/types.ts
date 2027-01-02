export type Theme = 'system' | 'light' | 'dark'
export type Sandbox = 'danger-full-access' | 'read-only' | 'workspace-write'
export const defaultAccess: Sandbox = 'danger-full-access'
export const accessNames: Record<Sandbox, string> = {
  'danger-full-access': '完全访问',
  'read-only': '只读',
  'workspace-write': '仅项目可写',
}
export type Trigger = 'manual' | 'available' | 'recovery'
export type State =
  | 'queued'
  | 'waiting'
  | 'preparing'
  | 'submitting'
  | 'running'
  | 'attention'
  | 'stopping'
  | 'uncertain'
  | 'completed'
  | 'failed'
  | 'stopped'
  | 'cancelled'
export type Origin = 'manual' | 'automatic' | 'retry' | 'resume'
export type Priority = 0 | 1 | 2
export type Failure = 'continue' | 'pause' | 'retry'
export type Effort = 'default' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh'
export type Prefs = {
  paused: boolean
  concurrency: number
  reserve: number
  theme: Theme
  launch: boolean
  notify: boolean
  waitMinutes: number
}
export const defaults: Prefs = {
  paused: false,
  concurrency: 1,
  reserve: 0,
  theme: 'system',
  launch: false,
  notify: true,
  waitMinutes: 15,
}
export type Workspace = { id: string; name: string; created: number }
export type Project = {
  id: string
  workspace: string
  name: string
  path: string
  notes: string
  paused: boolean
  priority: Priority
  sandbox: Sandbox
  model: string
  effort: Effort
  created: number
  lastClaim: number
}
export type ProjectDraft = Omit<Project, 'id' | 'created' | 'lastClaim'> & { id?: string }
export type PromptAttachment = { id: string; name: string; kind: 'image' | 'file' }
export type Task = {
  id: string
  project: string
  title: string
  prompt: string
  attachments?: PromptAttachment[]
  enabled: boolean
  trigger: Trigger
  repeat: boolean
  priority: Priority
  position: number
  session: 'new' | 'reuse'
  timeout: number
  failure: Failure
  revision: number
  threadId?: string
  armed: number
  created: number
  lastCycle: number
}
export type TaskDraft = Omit<
  Task,
  'id' | 'revision' | 'position' | 'threadId' | 'armed' | 'created' | 'lastCycle'
> & { id?: string }
export type Question = { id: string; question: string; options?: { label: string; description?: string }[] }
export type Request = {
  id: string
  kind: 'command' | 'file' | 'questions'
  title: string
  detail: string
  questions: Question[]
  time: number
}
export type StopCause = 'manual' | 'schedule' | 'timeout' | 'attention' | 'quit'
export type Run = {
  id: string
  taskId: string
  projectId: string
  task: Task
  project: Project
  state: State
  origin: Origin
  queuedAt: number
  readyAt: number
  startedAt?: number
  endedAt?: number
  reason: string
  threadId?: string
  turnId?: string
  attempt: number
  continuedFrom?: string
  stopCause?: StopCause
  stopAt?: number
  response: string
  changed: string[]
  requests: Request[]
  verification: 'none' | 'passed' | 'failed'
  accountKey?: string
  recoveryCycle?: number
  archivedAt?: number
  cancelledQueue?: { state: 'queued' | 'waiting'; reason: string }
  commands?: { count: number; failed: number; launchFailed: number; lastExit: number | null }
}
export type RunSummary = Omit<Run, 'task' | 'project' | 'requests' | 'response' | 'changed' | 'accountKey' | 'cancelledQueue'> & {
  title: string
  projectName: string
  workspace: string
  excerpt: string
  requestCount: number
}
export type Event = { time: number; message: string; kind: 'state' | 'output' | 'tool' | 'error' | 'stop' }
export type TerminalRef = { itemId: string; processId: string }
export type ExternalRef = {
  threadId: string
  turnId: string
  title: string
  startedAt?: number
  terminals?: TerminalRef[]
}
export type ExternalRow = ExternalRef & { source: string; cwd: string; unassigned?: TerminalRef[] }
export type ExternalSelection = { owner: string; all: boolean; targets: ExternalRef[] }
export type ExternalEntry = ExternalRef & {
  status: 'interrupted' | 'skipped' | 'unknown'
  note: string
  terminated?: number
  remaining?: number
  unverified?: boolean
}
export type ExternalResult = {
  state: 'checking' | 'confirmed' | 'partial' | 'unknown'
  message: string
  entries: ExternalEntry[]
}
export type ExternalState = {
  owner?: string
  label: string
  linked?: boolean
  connecting: boolean
  rows: ExternalRow[]
  candidates: ExternalRow[]
  notice: string
  checked: number
  scanned: number
  scanNote: string
}
export type Plan = {
  id: string
  scope: 'all' | 'selected'
  taskIds: string[]
  names: string[]
  when: number
  created: number
  cancelQueued: boolean
  pause: boolean
  status: 'pending' | 'fired' | 'cancelled'
  processedAt?: number
  interrupted: string[]
  cancelled: string[]
  held: number
  external?: ExternalSelection
  externalResult?: ExternalResult
  immediate?: boolean
  result?: { stopped: number; completed: number; unconfirmed: number; failed: number }
}
export type PlanDraft = Pick<Plan, 'scope' | 'taskIds' | 'when' | 'cancelQueued' | 'pause' | 'external'> & {
  id?: string
}
export type Limit = { remaining: number; minutes: number | null; reset: number | null }
export type Connection = 'loading' | 'available' | 'blocked' | 'checking' | 'unknown' | 'signedOut' | 'changed'
export type Quota = {
  state: Connection
  windows: Limit[]
  checked: number
  plan: string
  version: string
  note: string
  cycle: number
  nextCheck: number
  models: { id: string; efforts: string[] }[]
  userHint: string
}
export type SharedQuota = Pick<Quota, 'state' | 'windows' | 'checked' | 'plan' | 'version' | 'note' | 'userHint'> & {
  fromConnection: boolean
}
export const emptyQuota: Quota = {
  state: 'loading',
  windows: [],
  checked: 0,
  plan: '',
  version: '',
  note: '正在连接本机 Codex',
  cycle: 0,
  nextCheck: 0,
  models: [],
  userHint: '',
}
export type SharedScheduleStatus = 'waiting' | 'submitting' | 'submitted' | 'uncertain' | 'failed' | 'cancelled'
export type SharedSchedule = {
  id: string
  threadId: string
  title: string
  prompt: string
  when: number
  attachments?: PromptAttachment[]
  quotaRecovery?: boolean
  quotaBaseline?: { available: boolean; windows: Limit[] }
  quotaReady?: boolean
  archivedAt?: number
  status: SharedScheduleStatus
  backendKey: string
  accountKey: string
  cwd: string
  turnId?: string
}
export type SharedScheduleSummary = Omit<SharedSchedule, 'backendKey' | 'accountKey' | 'cwd' | 'quotaBaseline' | 'quotaReady'>
export type Snapshot = {
  sharedSchedules: SharedScheduleSummary[]
  external: ExternalState
  prefs: Prefs
  quota: Quota
  sharedQuota?: SharedQuota
  workspaces: Workspace[]
  projects: Project[]
  tasks: Task[]
  plans: Plan[]
  runs: RunSummary[]
  historyCount: number
  archivedHistoryCount: number
  paths: { database: string; cli: string }
  version: string
}
export type Language = 'zh-CN' | 'en'
export type TrayTarget =
  | { page: 'queue' | 'projects' | 'external' | 'settings' | 'history' }
  | { page: 'timers'; create?: boolean; all?: boolean; id?: string }
export type Action =
  | { type: 'language'; language: Language }
  | { type: 'agreement' }
  | { type: 'autoConnectCodex' }
  | { type: 'openExternalThread'; threadId: string }
  | { type: 'connectExternal'; port: number; address?: never; token?: string }
  | { type: 'connectExternal'; address: string; port?: never; token?: string }
  | { type: 'scheduleShared'; owner: string; threadId: string; when: number; prompt: string; quotaRecovery?: boolean; attachments?: PromptAttachment[] }
  | { type: 'editSharedSchedule'; id: string; prompt: string; attachments?: PromptAttachment[] }
  | { type: 'editRunPrompt'; id: string; prompt: string; attachments?: PromptAttachment[] }
  | { type: 'cancelSharedSchedule' | 'undoSharedSchedule' | 'archiveSharedSchedule' | 'restoreSharedSchedule'; id: string }
  | { type: 'cancelQueuedRun' | 'undoQueuedRun'; id: string }
  | { type: 'archiveRun'; id: string; value: boolean }
  | { type: 'stopExternal'; external: ExternalSelection }
  | { type: 'disconnectExternal' | 'refreshExternal' | 'scanExternal' | 'launchLinked' | 'launchTerminal' }
  | { type: 'refresh' | 'acceptAccount' | 'pickDir' | 'exit' }
  | { type: 'prefs'; data: Partial<Prefs> }
  | { type: 'workspace'; name: string; id?: string }
  | { type: 'project'; data: ProjectDraft }
  | { type: 'projectPause' | 'enabled'; id: string; value: boolean }
  | {
      type:
        | 'removeProject'
        | 'removeTask'
        | 'enqueue'
        | 'cancelPlan'
        | 'stop'
        | 'reconcile'
        | 'resolve'
        | 'resetThread'
      id: string
    }
  | { type: 'task'; data: TaskDraft; run?: boolean }
  | { type: 'move'; id: string; delta: 1 | -1 }
  | { type: 'order'; id: string; before: string }
  | { type: 'plan'; data: PlanDraft }
  | {
      type: 'respond'
      id: string
      request: string
      decision: 'accept' | 'decline' | 'answer'
      answers?: Record<string, string>
    }
  | { type: 'verify'; id: string; value: Run['verification'] }
export type Details = { run: Run; events: Event[] }
export type SharedPage<T> = { data: T[]; nextCursor?: string }
export type SharedSession = { id: string; cwd: string; title: string; updatedAt?: number; status: string }
export type SharedTurn = {
  id: string
  status: string
  startedAt?: number
  messages: { role: 'user' | 'assistant'; text: string }[]
}
export type FlowAPI = {
  sharedSessions: (owner: string, archived: boolean, cursor?: string) => Promise<SharedPage<SharedSession>>
  sharedTurns: (owner: string, thread: string, cursor?: string) => Promise<SharedPage<SharedTurn>>
  snapshot: () => Promise<Snapshot>
  action: (action: Action) => Promise<string | undefined>
  detail: (id: string) => Promise<Details>
  history: (offset: number, archived?: boolean) => Promise<RunSummary[]>
  pickAttachments: (remaining: number) => Promise<PromptAttachment[]>
  onChange: (cb: () => void) => () => void
  onTray: (cb: (target: TrayTarget) => void) => () => void
}
export const active: State[] = ['preparing', 'submitting', 'running', 'attention', 'stopping', 'uncertain']
export const waiting: State[] = ['queued', 'waiting']
export const openStates: State[] = [...active, ...waiting]
export function summarize(r: Run): RunSummary {
  const { task, project, requests, response, changed, accountKey, cancelledQueue, ...rest } = r
  return {
    ...rest,
    title: task.title,
    projectName: project.name,
    workspace: project.workspace,
    excerpt: response.slice(-150),
    requestCount: requests.length,
  }
}
export const names: Record<State, string> = {
  queued: '排队中',
  waiting: '等待额度',
  preparing: '连接会话',
  submitting: '正在提交',
  running: '运行中',
  attention: '需要处理',
  stopping: '正在停止',
  uncertain: '待核实',
  completed: '已完成',
  failed: '失败',
  stopped: '已停止',
  cancelled: '已取消',
}
export const causes: Record<StopCause, string> = {
  manual: '手动停止',
  schedule: '定时停止',
  timeout: '达到最长运行时间',
  attention: '等待回复超时',
  quit: '退出应用',
}
export const triggers: Record<Trigger, string> = {
  manual: '手动执行',
  available: '额度可用时',
  recovery: '下次额度恢复后',
}
export const origins: Record<Origin, string> = {
  manual: '手动',
  automatic: '自动',
  retry: '重试',
  resume: '续接',
}
export const priorities = ['低', '普通', '高']
