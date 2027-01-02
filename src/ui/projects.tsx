import { SharedScheduleList } from './shared-schedule'
import { SharedSessions, SharedConnect } from './shared-sessions'
import { AttachmentField } from './attachments'
import { useState } from 'react'
import {
  AlarmClock,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronRight,
  FolderOpen,
  FolderPen,
  FolderPlus,
  GripVertical,
  Layers3,
  ListTodo,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCcw,
  Settings2,
  Shield,
  SquarePen,
  Trash2,
  Workflow,
} from 'lucide-react'
import {
  priorities,
  triggers,
  type Effort,
  type Project,
  type ProjectDraft,
  type TaskDraft,
} from '../common/types'
import {
  Badge,
  Button,
  Empty,
  FolderMark,
  Head,
  IconBtn,
  Input,
  ModalBox,
  Select,
  Status,
  Toggle,
  useSave,
} from './kit'
import { message, useFlow, type Modal, english } from './context'
import { Queue, Past } from './overview'
import { accessNames, defaultAccess } from '../common/types'

const levels = [
  [0, '低'],
  [1, '普通'],
  [2, '高'],
] as const
export function WorkspaceEditor({ workspaceId }: { workspaceId?: string }) {
  const { s, setWorkspace, nav } = useFlow(),
    old = s.workspaces.find((w) => w.id === workspaceId)
  const [name, setName] = useState(old?.name ?? '')
  const { busy, error, save, close } = useSave()
  return (
    <ModalBox
      title={old ? '重命名工作区' : '新建工作区'}
      width={440}
      icon={Layers3}
      busy={busy}
      error={error}
      actions={
        <>
          <Button onClick={close}>取消</Button>
          <Button
            variant="contained"
            loading={busy}
            onClick={() =>
              save({ type: 'workspace', name, id: old?.id }, '工作区已保存', (id) => {
                setWorkspace(id)
                nav('projects')
              })
            }
          >
            保存
          </Button>
        </>
      }
    >
      <Input
        label="工作区名称"
        placeholder="例如，个人开发"
        autoFocus
        maxLength={60}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
    </ModalBox>
  )
}
export function ProjectEditor({ old }: { old?: Project }) {
  const { s, workspace, nav, setWorkspace, send } = useFlow()
  const [v, set] = useState<ProjectDraft>(
    old ?? {
      name: '',
      path: '',
      notes: '',
      priority: 1,
      paused: false,
      workspace,
      model: '',
      effort: 'default',
      sandbox: defaultAccess,
    },
  )
  const change = (part: Partial<ProjectDraft>) => set((x) => ({ ...x, ...part }))
  const { busy, error, save, close, setError } = useSave()
  async function pick() {
    try {
      const path = await send({ type: 'pickDir' })
      if (path) change({ path, name: v.name || path.split(/[\\/]/).filter(Boolean).at(-1) || '' })
    } catch (e) {
      setError(message(e))
    }
  }
  const models = s.quota.models
  const options = [...new Set([...(v.model ? [v.model] : []), ...models.map((m) => m.id)])]
  const allowed = models.find((m) => m.id === v.model)?.efforts
  const effortNames: [[Effort, string], ...[Effort, string][]] = [
    ['default', '跟随模型'],
    ['minimal', '极低'],
    ['low', '低'],
    ['medium', '中'],
    ['high', '高'],
    ['xhigh', '极高'],
  ]
  return (
    <ModalBox
      title={old ? '编辑项目' : '添加项目'}
      width={640}
      icon={old ? FolderPen : FolderPlus}
      busy={busy}
      error={error}
      actions={
        <>
          <Button onClick={close}>取消</Button>
          <Button
            variant="contained"
            loading={busy}
            onClick={() =>
              save({ type: 'project', data: v }, old ? '项目已更新' : '已添加项目', (id) => {
                setWorkspace(v.workspace)
                nav('projects', id)
              })
            }
          >
            {old ? '保存修改' : '添加项目'}
          </Button>
        </>
      }
    >
      <div className="stack">
        <div className="row bottom">
          <Input
            label="项目目录"
            value={v.path}
            placeholder="选择或粘贴本机文件夹路径"
            onChange={(e) => change({ path: e.target.value })}
          />
          <Button variant="outlined" onClick={pick} startIcon={<FolderOpen size={16} />}>
            浏览
          </Button>
        </div>
        <div className="two">
          <Input
            label="项目名称"
            placeholder="例如，官网改版"
            maxLength={120}
            value={v.name}
            onChange={(e) => change({ name: e.target.value })}
          />
          <Select
            label="所属工作区"
            value={v.workspace}
            items={s.workspaces.map((w) => [w.id, w.name])}
            on={(workspace) => change({ workspace })}
          />
        </div>
        <div className="two">
          <Select
            label="执行权限"
            value={v.sandbox}
            items={[
              ['danger-full-access', '完全访问（默认）'],
              ['workspace-write', '仅项目可写'],
              ['read-only', '只读'],
            ]}
            on={(sandbox) => change({ sandbox })}
          />
          <Select
            label="项目优先级"
            value={v.priority}
            items={levels}
            on={(priority) => change({ priority })}
          />
        </div>
        <div className="two">
          <Select
            label="默认模型"
            value={v.model}
            items={[['', '跟随 Codex'], ...options.map((x) => [x, x] as const)]}
            on={(model) => change({ model, effort: 'default' })}
          />
          <Select
            label="推理强度"
            value={v.effort}
            items={effortNames.filter(([k]) => k === 'default' || allowed?.includes(k) || v.effort === k)}
            on={(effort) => change({ effort })}
            disabled={!v.model}
          />
        </div>
        <Input
          label="备注（选填）"
          maxLength={1000}
          value={v.notes}
          placeholder="项目用途或运行注意事项"
          onChange={(e) => change({ notes: e.target.value })}
        />
        <div className="callout">
          <Shield size={17} />
          {v.sandbox === 'danger-full-access'
            ? '完全访问允许任务以当前 Windows 用户的权限执行命令、联网和修改项目外的文件。请只添加可信项目。'
            : v.sandbox === 'read-only'
              ? '任务只读，不可修改文件。'
              : '允许任务在项目内修改文件。'}
        </div>
      </div>
    </ModalBox>
  )
}
const triggerOptions = [
  ['manual', '手动执行'],
  ['available', '额度可用时执行'],
  ['recovery', '下次额度恢复后执行'],
] as const
export function TaskEditor({ m }: { m: Extract<Modal, { kind: 'task' }> }) {
  const { s, nav } = useFlow(),
    p = s.projects.find((x) => x.id === m.project)!
  const [v, set] = useState<TaskDraft>(
    m.task ?? {
      project: p.id,
      title: '',
      prompt: '',
      enabled: false,
      priority: 1,
      timeout: 0,
      session: 'reuse',
      trigger: 'manual',
      repeat: false,
      failure: 'continue',
    },
  )
  const [mins, setMins] = useState(String(v.timeout))
  const [pickingAttachments, setPickingAttachments] = useState(false)
  const change = (part: Partial<TaskDraft>) => set((x) => ({ ...x, ...part }))
  const { busy, error, save, close, setError } = useSave()
  function submit(mode: 'draft' | 'enable' | 'run') {
    if (!mins.trim() || !/^\d+$/.test(mins)) return setError('最长运行时间请填写整数分钟，0 表示不限时。')
    const data = {
      ...v,
      timeout: Number(mins),
      enabled:
        mode === 'draft'
          ? false
          : mode === 'run'
            ? !!m.task?.enabled
            : mode === 'enable' && v.trigger !== 'manual',
    }
    void save(
      { type: 'task', data, run: mode === 'run' },
      mode === 'draft'
        ? '已保存草稿'
        : mode === 'run'
          ? '已加入执行队列'
          : data.enabled
            ? '已保存并启用自动触发'
            : '已保存任务',
      () => nav(mode === 'run' ? 'queue' : 'projects', p.id),
    )
  }
  const active = s.runs.some((r) => !r.endedAt && r.taskId === m.task?.id)
  const privacy = accessNames[p.sandbox]
  return (
    <ModalBox
      title={m.task ? '编辑任务' : '新建任务'}
      sub={p.name + '  /  ' + privacy}
      width={892}
      icon={SquarePen}
      busy={busy}
      error={error}
      actions={
        <>
          <Button onClick={close}>取消</Button>
          <span className="grow" />
          <Button disabled={busy || pickingAttachments} onClick={() => submit('draft')}>
            保存草稿
          </Button>
          <Button
            variant="outlined"
            startIcon={<Play size={15} />}
            disabled={active || busy || p.paused || pickingAttachments}
            onClick={() => submit('run')}
          >
            立即运行
          </Button>
          <Button variant="contained" loading={busy} disabled={pickingAttachments} onClick={() => submit('enable')}>
            {v.trigger === 'manual' ? '保存任务' : '保存并启用'}
          </Button>
        </>
      }
    >
      <div className="taskEditor">
        <div className="stack taskText">
          <Input
            label="任务名称"
            value={v.title}
            maxLength={120}
            autoFocus
            placeholder="例如，检查并修复测试失败"
            onChange={(e) => change({ title: e.target.value })}
          />
          <label className="field grow">
            <span className="row">
              提示词 <small className="push">{v.prompt.length.toLocaleString()} 字符</small>
            </span>
            <textarea
              className="control prompt"
              value={v.prompt}
              maxLength={100000}
              placeholder="写下要交给 Codex 的工作、范围和完成标准…"
              onChange={(e) => change({ prompt: e.target.value })}
            />
          </label>
          <AttachmentField
            value={v.attachments}
            onChange={(attachments) => change({ attachments })}
            onPickingChange={setPickingAttachments}
            disabled={busy}
          />
          <div className="summary">
            <Workflow size={18} />
            <div>
              {v.trigger === 'manual'
                ? '由你手动启动'
                : v.trigger === 'available'
                  ? '额度可用时自动入队'
                  : '等待下一次确认恢复后入队'}
              {v.trigger !== 'manual' && (v.repeat ? '，以后每次恢复执行一次' : '，仅执行一次')}。
              <small>
                {active
                  ? '已在队列的执行保留原提示词。'
                  : p.paused
                    ? '项目已暂停，恢复后才会启动任务。'
                    : '保存草稿会关闭自动触发。立即运行会先检查额度。'}
              </small>
            </div>
          </div>
        </div>
        <div className="stack taskConfig">
          <Select
            label="触发条件"
            value={v.trigger}
            items={triggerOptions}
            on={(trigger) => change({ trigger, repeat: trigger === 'manual' ? false : v.repeat })}
          />
          <Select
            label="执行频率"
            disabled={v.trigger === 'manual'}
            value={v.repeat ? 'repeat' : 'once'}
            items={[
              ['once', '仅一次'],
              ['repeat', '每次额度恢复一次'],
            ]}
            on={(v) => change({ repeat: v === 'repeat' })}
          />
          <Select
            label="会话方式"
            value={v.session}
            items={[
              ['reuse', '继续本任务的会话'],
              ['new', '每次新建会话'],
            ]}
            on={(session) => change({ session })}
          />
          <Select
            label="任务优先级"
            value={v.priority}
            items={levels}
            on={(priority) => change({ priority })}
          />
          <Input
            label="最长运行时间（分钟）"
            type="number"
            min={0}
            max={10080}
            value={mins}
            onChange={(e) => setMins(e.target.value)}
            hint="0 表示不限时"
          />
          <Select
            label="失败时"
            value={v.failure}
            items={[
              ['continue', '记录后继续下一项'],
              ['pause', '暂停该项目'],
              ['retry', '最多重试 2 次'],
            ]}
            on={(failure) => change({ failure })}
          />
        </div>
      </div>
    </ModalBox>
  )
}

export function AddProject({ outline = false }: { outline?: boolean }) {
  const { open } = useFlow()
  return (
    <Button
      variant={outline ? 'outlined' : 'contained'}
      startIcon={<FolderPlus size={17} />}
      onClick={() => open({ kind: 'project' })}
    >
      添加项目
    </Button>
  )
}
function NewTask({ p }: { p: Project }) {
  const { open } = useFlow()
  return (
    <Button
      variant="contained"
      startIcon={<Plus size={17} />}
      onClick={() => open({ kind: 'task', project: p.id })}
    >
      新建任务
    </Button>
  )
}
function ProjectList() {
  const { s, workspace, nav, open } = useFlow()
  const rows = s.projects.filter((p) => p.workspace === workspace)
  const name = s.workspaces.find((w) => w.id === workspace)?.name
  return (
    <section className="panel">
      <Head title={name ?? '项目'} count={rows.length}>
        <IconBtn
          label="重命名工作区"
          icon={Pencil}
          onClick={() => open({ kind: 'workspace', id: workspace })}
        />
      </Head>
      {rows.length ? (
        rows.map((p) => {
          const tasks = s.tasks.filter((t) => t.project === p.id),
            live = s.runs.filter((r) => r.projectId === p.id && !r.endedAt)
          return (
            <button className="projectLine row" key={p.id} onClick={() => nav('projects', p.id)}>
              <FolderMark p={p} />
              <span className="grow">
                <strong className="cut">{p.name}</strong>
                <small className="cut">{p.path}</small>
              </span>
              <span className="minor">{tasks.length} 项任务</span>
              {live.length ? (
                <Status state={live[0].state} />
              ) : p.paused ? (
                <Badge icon={Pause}>已暂停</Badge>
              ) : (
                <Badge tone="green" icon={Check}>
                  可调度
                </Badge>
              )}
              <ChevronRight size={18} />
            </button>
          )
        })
      ) : (
        <Empty icon={FolderPlus} title="添加一个项目" sub="指定本地目录后，就可以为它安排任务。">
          <AddProject />
        </Empty>
      )}
    </section>
  )
}
function TaskRows({ p }: { p: Project }) {
  const { s, act, open } = useFlow()
  const tasks = s.tasks.filter((t) => t.project === p.id)
  const [drag, setDrag] = useState<string>()
  if (!tasks.length)
    return (
      <Empty icon={ListTodo} title="这个项目还没有任务" sub="保存常用提示词，并选择何时运行。">
        <NewTask p={p} />
      </Empty>
    )
  return (
    <div className="taskRows">
      {tasks.map((t, i) => {
        const r = s.runs.find((r) => r.taskId === t.id && !r.endedAt)
        const timer = s.plans.find(
          (a) => a.status === 'pending' && (a.scope === 'all' || a.taskIds.includes(t.id)),
        )
        const edit = () => open({ kind: 'task', task: t, project: p.id })
        return (
          <div
            key={t.id}
            className={'taskLine ' + (drag === t.id ? 'drag' : '')}
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData('text/plain', t.id)
              setDrag(t.id)
            }}
            onDragEnd={() => setDrag(undefined)}
            onDragOver={(e) => {
              if (drag) e.preventDefault()
            }}
            onDrop={(e) => {
              e.preventDefault()
              if (drag) act({ type: 'order', id: drag, before: t.id })
              setDrag(undefined)
            }}
          >
            <div className="sort">
              <GripVertical size={16} />
              <div>
                <IconBtn
                  label="任务上移"
                  icon={ArrowUp}
                  size={13}
                  disabled={!i}
                  onClick={() => act({ type: 'move', id: t.id, delta: -1 })}
                />
                <IconBtn
                  label="任务下移"
                  icon={ArrowDown}
                  size={13}
                  disabled={i === tasks.length - 1}
                  onClick={() => act({ type: 'move', id: t.id, delta: 1 })}
                />
              </div>
            </div>
            <button className="taskTitle" onClick={edit}>
              <strong className="cut">{t.title}</strong>
              <small className="cut">{t.prompt}</small>
            </button>
            <div className="taskRule">
              {r ? <Status state={r.state} /> : <span>{triggers[t.trigger]}</span>}
              <small>
                {t.priority === 1 ? '' : priorities[t.priority] + '优先级 · '}
                {t.trigger === 'manual' ? '手动' : t.repeat ? '每次恢复' : '仅一次'}
              </small>
            </div>
            <div className="taskToggle">
              {t.trigger !== 'manual' && (
                <Toggle
                  label={'自动触发 ' + t.title}
                  checked={t.enabled}
                  on={(value) =>
                    act({ type: 'enabled', id: t.id, value }, value ? '已启用自动触发' : '已停用后续自动触发')
                  }
                />
              )}
            </div>
            <div className="taskActions">
              <IconBtn
                label={'立即运行 ' + t.title}
                icon={Play}
                size={16}
                disabled={!!r || p.paused}
                onClick={() => act({ type: 'enqueue', id: t.id }, '已加入执行队列')}
              />
              <IconBtn
                label={english ? 'Schedule a stop for ' + t.title : '为' + t.title + '定时停止'}
                icon={AlarmClock}
                className={timer ? 'brand' : ''}
                onClick={() => open({ kind: 'timer', ids: [t.id] })}
              />
              <IconBtn label={'编辑 ' + t.title} icon={Pencil} size={16} onClick={edit} />
              {t.threadId && (
                <IconBtn
                  label="下次使用新会话"
                  icon={RefreshCcw}
                  size={16}
                  disabled={!!r}
                  onClick={() =>
                    open({
                      kind: 'confirm',
                      title: '下次使用新会话？',
                      body: '保留原有历史，之后从新会话开始。',
                      label: '确认',
                      action: { type: 'resetThread', id: t.id },
                    })
                  }
                />
              )}
              <IconBtn
                label={'移除 ' + t.title}
                icon={Trash2}
                danger
                size={16}
                disabled={!!r}
                onClick={() =>
                  open({
                    kind: 'confirm',
                    title: '移除任务？',
                    body: '将移除「' + t.title + '」及其提示词。以往的执行记录仍然保留。',
                    label: '移除任务',
                    action: { type: 'removeTask', id: t.id },
                    danger: true,
                  })
                }
              />
            </div>
          </div>
        )
      })}
    </div>
  )
}
function ProjectConfig({ p }: { p: Project }) {
  const { open } = useFlow()
  return (
    <section className="panel projectConfig">
      <Head title="项目配置">
        <Button startIcon={<Pencil size={15} />} onClick={() => open({ kind: 'project', project: p })}>
          编辑项目
        </Button>
      </Head>
      <dl className="facts">
        <dt>目录</dt>
        <dd>{p.path}</dd>
        <dt>默认模型</dt>
        <dd>{p.model || '跟随 Codex'}</dd>
        <dt>权限</dt>
        <dd>{accessNames[p.sandbox]}</dd>
        <dt>优先级</dt>
        <dd>{priorities[p.priority]}</dd>
        <dt>备注</dt>
        <dd>{p.notes || '暂无备注'}</dd>
      </dl>
      <div className="removeLine">
        <span className="minor">只移除本地配置，保留项目文件和执行历史。</span>
        <Button
          color="error"
          onClick={() =>
            open({
              kind: 'confirm',
              title: '移除项目？',
              body: '将移除「' + p.name + '」及其任务配置。项目文件和执行历史会保留。',
              label: '移除项目',
              danger: true,
              action: { type: 'removeProject', id: p.id },
            })
          }
        >
          移除项目
        </Button>
      </div>
    </section>
  )
}
function ProjectsHome() {
  const { s } = useFlow()
  const [local, setLocal] = useState(false)
  const owner = !s.external.connecting && s.external.owner
  if (!owner) return <div className="pageStack"><div><SharedConnect /></div><SharedScheduleList /><ProjectList /></div>
  return (
    <div className="pageStack">
      <div className="tabs" role="group" aria-label="项目来源">
        <button aria-pressed={!local} onClick={() => setLocal(false)}>Codex 会话</button>
        <button aria-pressed={local} onClick={() => setLocal(true)}>白铃调度</button>
      </div>
      {local ? <ProjectList /> : <><SharedScheduleList /><SharedSessions key={owner} owner={owner} /></>}
    </div>
  )
}
export function Projects() {
  const { s, project, tab, setTab, act, open } = useFlow(),
    p = s.projects.find((p) => p.id === project)
  if (!p) return <ProjectsHome key={s.external.owner} />
  const count = s.tasks.filter((t) => t.project === p.id).length
  return (
    <div className="pageStack">
      <div>
        <div className="row projectHeading">
          <FolderMark p={p} />
          <div className="grow">
            <h2 className="cut">{p.name}</h2>
            <small className="cut">{p.path}</small>
          </div>
          <Button
            variant="outlined"
            startIcon={p.paused ? <Play size={15} /> : <Pause size={15} />}
            onClick={() =>
              act(
                { type: 'projectPause', id: p.id, value: !p.paused },
                p.paused ? '项目已恢复' : '不再领取新任务，当前任务会继续执行',
              )
            }
          >
            {p.paused ? '恢复项目' : '暂停项目'}
          </Button>
          <IconBtn label="编辑项目" icon={Settings2} onClick={() => open({ kind: 'project', project: p })} />
        </div>
        <div className="tabs" role="group" aria-label="项目内容">
          {['任务', '当前运行', '历史', '项目设置'].map((name, i) => (
            <button key={name} aria-pressed={tab === i} onClick={() => setTab(i)}>
              {name}
            </button>
          ))}
        </div>
      </div>
      {tab === 0 ? (
        <section className="panel">
          <Head title="任务列表" count={count}>
            {count > 0 && <NewTask p={p} />}
          </Head>
          <TaskRows p={p} />
        </section>
      ) : tab === 1 ? (
        <Queue project={p.id} />
      ) : tab === 2 ? (
        <Past project={p.id} />
      ) : (
        <ProjectConfig p={p} />
      )}
      {tab === 0 && !!count && (
        <p className="footHint">
          <GripVertical size={16} />
          拖动任务或用箭头调序。同优先级依次执行，同一项目最多运行一项。
        </p>
      )}
    </div>
  )
}
