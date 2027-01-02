import { useState } from 'react'
import {
  AlarmClock,
  AlarmClockCheck,
  CalendarClock,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock3,
  FileClock,
  Layers3,
  ListChecks,
  Pencil,
  Plus,
  Search,
  Timer,
  TimerOff,
  X,
} from 'lucide-react'
import type { Plan } from '../common/types'
import {
  Badge,
  Button,
  Countdown,
  Empty,
  Head,
  IconBtn,
  ModalBox,
  Seg,
  Tick,
  planLabel,
  planNames,
  useSave,
} from './kit'
import { date, localInput, time, useFlow, useNow, type Modal, english } from './context'

export function TimerEditor({ m }: { m: Extract<Modal, { kind: 'timer' }> }) {
  const { s } = useFlow(),
    old = m.plan
  const preset = m.external ?? old?.external
  const onlyExternal = !!preset && (!old || (old.scope === 'selected' && old.taskIds.length === 0))
  const [includeExternal, setIncludeExternal] = useState(!!preset)
  const [owner] = useState(preset?.owner || s.external.owner)
  const same = owner && s.external.owner === owner
  const { busy, save, close, error, setError } = useSave()
  const [scope, setScope] = useState<'all' | 'selected'>(
    onlyExternal
      ? 'selected'
      : (old?.scope ?? (m.all ? 'all' : m.ids?.length || s.tasks.length ? 'selected' : 'all')),
  )
  const [ids, setIds] = useState<string[]>(old?.taskIds ?? m.ids ?? [])
  const [mode, setMode] = useState<'at' | 'after'>('at')
  const [when, setWhen] = useState(() =>
    localInput(old?.when ?? Math.ceil((Date.now() + 1800000) / 60000) * 60000),
  )
  const [dur, setDur] = useState(['0', '30', '0']),
    [query, setQuery] = useState('')
  const [cancelQueued, setCancel] = useState(old?.cancelQueued ?? true),
    [pause, setPause] = useState(old?.pause ?? true)
  const now = useNow()
  const length = (Number(dur[0]) * 3600 + Number(dur[1]) * 60 + Number(dur[2])) * 1000
  const at = mode === 'at' ? new Date(when).getTime() : now + length
  const options = s.projects.flatMap((p) =>
    s.tasks
      .filter((t) => t.project === p.id)
      .map((t) => ({ p, t, w: s.workspaces.find((w) => w.id === p.workspace)?.name })),
  )
  const visible = options.filter((x) =>
    (x.w + ' ' + x.p.name + ' ' + x.t.title).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  )
  const hits = visible.filter((x) => ids.includes(x.t.id)).length
  const remote = onlyExternal
    ? preset
    : scope === 'all' && includeExternal && owner
      ? { owner, all: true, targets: [] }
      : undefined
  const remoteText = remote?.all ? '全部外部任务' : (remote?.targets.length || 0) + ' 项外部任务'
  const extraTerminals = remote?.targets.reduce((n, t) => n + (t.terminals?.length || 0), 0) ?? 0
  function toggle(taskIds: string[], on: boolean) {
    setIds((prev) => (on ? [...new Set([...prev, ...taskIds])] : prev.filter((x) => !taskIds.includes(x))))
  }
  function submit() {
    if (scope === 'selected' && !ids.length && !remote) return setError('请至少勾选一项任务。')
    if (remote && !same) return setError('原连接已失效，请在外部任务页重新选择。')
    if (
      mode === 'after' &&
      (!dur.every((v, i) => /^\d+$/.test(v) && Number(v) < (i ? 60 : 10000)) || length < 1000)
    )
      return setError('倒计时至少 1 秒，分钟和秒应在 0 到 59 之间。')
    const target = mode === 'after' ? Date.now() + length : at
    if (!Number.isFinite(target) || target <= Date.now()) return setError('停止时间需要晚于现在。')
    void save(
      {
        type: 'plan',
        data: {
          id: old?.id,
          scope,
          external: remote,
          taskIds: scope === 'selected' ? ids : [],
          when: target,
          cancelQueued,
          pause,
        },
      },
      (old ? '已改到 ' : '已设定 ') + date(target) + (english ? '' : ' 停止'),
    )
  }
  return (
    <ModalBox
      title={old ? '修改定时停止' : '新建定时停止'}
      icon={AlarmClock}
      width={618}
      error={error}
      busy={busy}
      actions={
        <>
          <Button onClick={close} disabled={busy}>
            取消
          </Button>
          <Button loading={busy} variant="contained" onClick={submit} startIcon={<Check size={17} />}>
            {old ? '保存修改' : '设定停止'}
          </Button>
        </>
      }
    >
      <div className="stack timerEditor">
        {onlyExternal && remote ? (
          <div className="field">
            <span>停止范围 · {remoteText}</span>
            <div className="callout">
              <Layers3 size={18} />
              <div className="grow">
                <strong>{same ? s.external.label : '原连接已失效'}</strong>
                {remote.all ? (
                  <div>停止到点时在此连接上运行的任务，包含之后加入的任务。白铃队列保持不变。</div>
                ) : (
                  <>
                    <div className="extTaskNames">
                      {remote.targets.map((t) => (
                        <div key={t.threadId}>
                          {t.title} · {t.turnId.slice(-8)}
                        </div>
                      ))}
                    </div>
                    <div>
                      只停止所选轮次，保留后来发起的执行。
                      {extraTerminals > 0 ? '另含手动勾选的 ' + extraTerminals + ' 个终端。' : ''}
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        ) : (
          <>
            <div className="field">
              <span>停止范围</span>
              <Seg
                label="停止范围"
                value={scope}
                on={setScope}
                items={[
                  ['selected', '指定任务', ListChecks],
                  ['all', '全部任务', Layers3],
                ]}
              />
            </div>
            {scope === 'all' ? (
              <div className="callout">
                <Layers3 size={18} />
                <span>
                  覆盖所有工作区，到点时也会停止新加入的白铃任务。
                  {!owner ? (english ? ' ' : '') + '外部任务需先接入。' : ''}
                </span>
              </div>
            ) : (
              <div className="chooser">
                <div className="chooserHead">
                  <Tick
                    label="选择当前列表"
                    checked={!!visible.length && hits === visible.length}
                    indeterminate={!!hits && hits < visible.length}
                    on={(v) =>
                      toggle(
                        visible.map((x) => x.t.id),
                        v,
                      )
                    }
                  />
                  <Search size={15} />
                  <input
                    placeholder="搜索项目或任务"
                    aria-label="搜索项目或任务"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  <small>已选 {ids.length} 项</small>
                </div>
                <div className="chooserList">
                  {visible.map(({ p, t, w }) => (
                    <label className="taskPick" key={t.id}>
                      <Tick
                        label={p.name + ' / ' + t.title}
                        checked={ids.includes(t.id)}
                        on={(v) => toggle([t.id], v)}
                      />
                      <span className="grow cut">{t.title}</span>
                      <small className="cut">
                        {s.workspaces.length > 1 ? w + ' / ' : ''}
                        {p.name}
                      </small>
                    </label>
                  ))}
                  {!visible.length && (
                    <p>{s.tasks.length ? '没有找到匹配的任务' : '先在项目中添加任务，或选择全部任务'}</p>
                  )}
                </div>
              </div>
            )}
            {scope === 'all' && owner && (
              <div className="checkRows">
                <label>
                  <Tick label="同时停止全部外部任务" checked={includeExternal} on={setIncludeExternal} />
                  同时停止全部外部任务 · {same ? s.external.label : '原连接已失效'}
                </label>
              </div>
            )}
          </>
        )}
        <div className="field">
          <span>停止时间</span>
          <Seg
            label="时间方式"
            value={mode}
            on={setMode}
            items={[
              ['at', '指定时间', CalendarDays],
              ['after', '倒计时', Timer],
            ]}
          />
        </div>
        {mode === 'at' ? (
          <div className="dateLine">
            <input
              type="datetime-local"
              aria-label="本地停止时间"
              step="1"
              className="control"
              value={when}
              onChange={(e) => setWhen(e.target.value)}
            />
            <span className="muted">本机时间</span>
          </div>
        ) : (
          <div className="durationFields">
            {['小时', '分钟', '秒'].map((unit, i) => (
              <label key={i}>
                <input
                  aria-label={unit}
                  className="control"
                  type="number"
                  min={0}
                  max={i ? 59 : 9999}
                  value={dur[i]}
                  onChange={(e) => setDur(dur.map((v, j) => (i === j ? e.target.value : v)))}
                />
                {unit}
              </label>
            ))}
          </div>
        )}
        <div className="presets">
          {[15, 30, 60, 120].map((n) => (
            <button
              key={n}
              onClick={() => {
                if (mode === 'at') setWhen(localInput(Date.now() + n * 60000))
                else setDur([String(Math.floor(n / 60)), String(n % 60), '0'])
              }}
            >
              {n < 60 ? n + ' 分钟' : n / 60 + ' 小时'}后
            </button>
          ))}
        </div>
        {!onlyExternal && (
          <div className="checkRows">
            <label>
              <Tick label="取消排队和等待额度的任务" checked={cancelQueued} on={setCancel} />
              同时取消排队和等待额度的任务
            </label>
            <label>
              <Tick label="暂停后续自动调度" checked={pause} on={setPause} />
              {scope === 'all' ? '暂停全部自动调度，直到手动恢复' : '停用所选任务的后续自动触发'}
            </label>
          </div>
        )}
        <div className="summary">
          <Clock3 size={17} />
          <div>
            <strong>{at > now ? date(at) : '请选择未来的时间'}</strong> ·{' '}
            {onlyExternal
              ? remoteText
              : scope === 'all'
                ? remote
                  ? '全部白铃任务和外部任务'
                  : '全部白铃任务'
                : ids.length + ' 项任务'}
            <small>
              {remote
                ? '关窗后仍会计时。请保留原连接，完全退出白铃后外部计划会失效。未绑定的终端可能继续运行。'
                : '仅执行一次。关闭窗口后仍会计时，休眠或退出期间错过的计划会在恢复时处理。'}
            </small>
          </div>
        </div>
      </div>
    </ModalBox>
  )
}

export function NextStop() {
  const { s, open, nav } = useFlow()
  const plans = s.plans.filter((p) => p.status === 'pending'),
    next = plans[0]
  return (
    <section className="panel nextStop">
      <div className="row">
        <span className="tileIcon">
          <AlarmClock size={19} />
        </span>
        <strong>下一次停止</strong>
        <span className="grow" />
        <IconBtn label="管理停止计划" icon={ChevronRight} onClick={() => nav('timers')} />
      </div>
      {next ? (
        <>
          <div className="display">
            <Countdown at={next.when} zero="正在触发" />
          </div>
          <div className="cut" title={planLabel(next)}>
            {planLabel(next)}
          </div>
          <div className="row minor">
            <span>{date(next.when)}</span>
            <span className="grow" />
            <button className="textBtn" onClick={() => open({ kind: 'timer', plan: next })}>
              修改
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="noTimer">暂无计划</div>
          <p>可按时停止指定任务或全部任务</p>
          <button className="textBtn" onClick={() => open({ kind: 'timer' })}>
            <Plus size={16} />
            设置定时停止
          </button>
        </>
      )}
    </section>
  )
}
function PlanRow({ p }: { p: Plan }) {
  const { s, open } = useFlow(),
    names = planNames(p, s)
  const pending = p.status === 'pending',
    result = p.result
  const label = p.external
    ? planLabel(p)
    : p.scope === 'all'
      ? '全部白铃任务'
      : names.length === 1
        ? names[0]
        : names.length + ' 项指定任务'
  const onlyExternal = p.external && p.scope === 'selected' && !p.taskIds.length
  const lost = pending && p.external && p.external.owner !== s.external.owner
  const details = onlyExternal
    ? [p.immediate ? '手动停止' : p.external!.all ? '到点时检查所有已接入的执行' : '仅本轮执行']
    : [
        p.cancelQueued ? '取消等待任务' : '保留等待任务',
        p.pause ? (p.scope === 'all' ? '暂停自动调度' : '停用自动触发') : '保留自动调度',
      ]
  const facts =
    result && !onlyExternal
      ? [
          result.stopped + ' 项已停止',
          p.cancelled.length + ' 项已取消',
          result.completed ? result.completed + ' 项先完成' : '',
          result.unconfirmed ? result.unconfirmed + ' 项待确认' : '',
          result.failed ? result.failed + ' 项失败' : '',
          p.pause && p.held ? (p.scope === 'all' ? '已暂停自动调度' : '已停用 ' + p.held + ' 项自动触发') : '',
        ].filter(Boolean)
      : []
  return (
    <div className="planRow">
      <div className="planIcon">
        {pending ? (
          <CalendarClock size={23} />
        ) : p.status === 'fired' ? (
          <AlarmClockCheck size={22} />
        ) : (
          <TimerOff size={22} />
        )}
      </div>
      <div className="grow">
        <div className="row wrap">
          <strong>{label}</strong>
          {pending ? (
            <Badge tone="blue" icon={Clock3}>
              {lost ? '外部连接已失效' : '待触发'}
            </Badge>
          ) : p.status === 'fired' ? (
            <Badge
              tone={
                result?.unconfirmed || (p.externalResult && p.externalResult.state !== 'confirmed')
                  ? 'amber'
                  : 'green'
              }
              icon={CheckCircle2}
            >
              {p.externalResult?.state === 'checking'
                ? '正在核实'
                : p.externalResult?.state === 'unknown'
                  ? '未确认'
                  : p.externalResult?.state === 'partial'
                    ? '部分待核实'
                    : '已触发'}
            </Badge>
          ) : (
            <Badge icon={X}>已撤销</Badge>
          )}
        </div>
        {names.length > 1 && <div className="minor break">{names.join('、')}</div>}
        <div className="minor">
          {date(p.when)} · {details.join(' · ')}
        </div>
        {!pending && (!onlyExternal || p.status === 'cancelled') && (
          <div className="minor break">
            {p.status === 'fired'
              ? date(p.processedAt) + ' 触发 · ' + facts.join(' · ')
              : date(p.processedAt) + ' 撤销'}
          </div>
        )}
        {p.externalResult && (
          <div className="minor break">
            {p.externalResult.message}
            {!!p.externalResult.entries.length && (
              <details className="extDetails">
                <summary>外部执行明细 · {p.externalResult.entries.length} 项</summary>
                {p.externalResult.entries.map((e) => (
                  <div key={e.threadId}>
                    {e.title} · {e.turnId.slice(-8)} · {e.note}
                  </div>
                ))}
              </details>
            )}
          </div>
        )}
        {p.status === 'fired' && p.interrupted.length > 0 && (
          <div className="row wrap planDetails">
            {p.interrupted.map((id, i) => (
              <button className="textBtn" key={id} onClick={() => open({ kind: 'detail', id })}>
                {s.runs.find((r) => r.id === id)?.title || '执行记录 ' + (i + 1)}
                <ChevronRight size={14} />
              </button>
            ))}
          </div>
        )}
      </div>
      {pending && (
        <>
          <div className="remain">
            <Countdown at={p.when} zero="正在触发" />
            <small>距停止</small>
          </div>
          <div className="row tight">
            <IconBtn label="修改停止计划" icon={Pencil} onClick={() => open({ kind: 'timer', plan: p })} />
            <IconBtn
              label="撤销停止计划"
              icon={X}
              danger
              onClick={() =>
                open({
                  kind: 'confirm',
                  title: '撤销停止计划？',
                  body: date(p.when) + ' 将不再停止「' + label + '」，其他计划和任务保持不变。',
                  label: '撤销计划',
                  action: { type: 'cancelPlan', id: p.id },
                  success: '已撤销停止计划',
                })
              }
            />
          </div>
        </>
      )}
    </div>
  )
}
export function TimerPage() {
  const { s, open } = useFlow(),
    now = useNow()
  const pending = s.plans.filter((p) => p.status === 'pending'),
    past = s.plans.filter((p) => p.status !== 'pending').sort((a, b) => b.processedAt! - a.processedAt!)
  return (
    <div className="pageStack">
      <section className="panel">
        <Head title="待触发" count={pending.length}>
          <div className="localClock">
            <Clock3 size={15} />
            本机时间 {time(now)}
          </div>
        </Head>
        {pending.map((p) => (
          <PlanRow key={p.id} p={p} />
        ))}
        {!pending.length && (
          <Empty
            icon={AlarmClock}
            title="还没有定时停止计划"
            sub="选择一个或多个任务，也可以一次停止所有工作区的任务。"
          >
            <Button variant="contained" startIcon={<Plus size={17} />} onClick={() => open({ kind: 'timer' })}>
              新建计划
            </Button>
          </Empty>
        )}
      </section>
      {!!past.length && (
        <section className="panel">
          <Head title="计划记录" count={past.length} />
          {past.map((p) => (
            <PlanRow key={p.id} p={p} />
          ))}
        </section>
      )}
      <p className="footHint">
        <FileClock size={17} />
        关窗后在托盘继续计时。外部任务需要保持原连接，可在“外部任务”页选择指定执行。
      </p>
    </div>
  )
}
