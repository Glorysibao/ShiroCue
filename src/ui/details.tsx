import { useEffect, useState, type ReactNode } from 'react'
import {
  AlarmClock,
  CircleAlert,
  Clock3,
  MessageCircleQuestion,
  Play,
  Power,
  ShieldAlert,
  Terminal,
} from 'lucide-react'
import { type Details, type Prefs, type Request, type Run, origins } from '../common/types'
import { Button, Elapsed, Head, Input, ModalBox, Refresh, Status, StopBtn, Toggle, useSave } from './kit'
import { date, message, planName, time, useFlow, type Modal } from './context'
import { QuotaBadge } from './overview'
import { accessNames } from '../common/types'

export function Confirm({ m }: { m: Extract<Modal, { kind: 'confirm' }> }) {
  const { busy, close, save, error } = useSave()
  return (
    <ModalBox
      title={m.title}
      icon={m.danger ? ShieldAlert : CircleAlert}
      width={452}
      busy={busy}
      error={error}
      actions={
        <>
          <Button onClick={close}>取消</Button>
          <Button
            loading={busy}
            variant="contained"
            color={m.danger ? 'error' : 'primary'}
            onClick={() => save(m.action, m.success ?? '')}
          >
            {m.label}
          </Button>
        </>
      }
    >
      <p className="confirmText break">{m.body}</p>
    </ModalBox>
  )
}
function PendingRequest({ r, req }: { r: Run; req: Request }) {
  const { act } = useFlow()
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const reply = (decision: 'answer' | 'accept' | 'decline') =>
    act({ type: 'respond', id: r.id, request: req.id, decision, answers })
  return (
    <div className="pending stack">
      <strong className="row">
        <MessageCircleQuestion size={17} />
        {req.title}
      </strong>
      {req.detail && <pre>{req.detail}</pre>}
      {req.questions.map((q) => (
        <div key={q.id}>
          <Input
            label={q.question}
            value={answers[q.id] ?? ''}
            onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })}
          />
          <div className="presets">
            {q.options?.map((o) => (
              <button
                title={o.description}
                key={o.label}
                onClick={() => setAnswers({ ...answers, [q.id]: o.label })}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>
      ))}
      {req.kind === 'questions' ? (
        <div>
          <Button variant="contained" onClick={() => reply('answer')}>
            发送回复
          </Button>
        </div>
      ) : (
        <div className="row">
          <Button variant="outlined" onClick={() => reply('decline')}>
            拒绝
          </Button>
          <Button variant="contained" onClick={() => reply('accept')}>
            仅本次允许
          </Button>
        </div>
      )}
    </div>
  )
}
export function RunDetail({ id }: { id: string }) {
  const { s, act, open } = useFlow()
  const [data, setData] = useState<Details>(),
    [error, setError] = useState('')
  useEffect(() => {
    let canceled = false
    window.flow
      .detail(id)
      .then((res) => {
        if (!canceled) setData(res)
      })
      .catch((e) => {
        if (!canceled) setError(message(e))
      })
    return () => {
      canceled = true
    }
  }, [id, s])
  const r = data?.run
  const [tab, setTab] = useState(0)
  if (!r || !data)
    return (
      <ModalBox title="执行详情" error={error} actions={<Button onClick={() => open(null)}>关闭</Button>}>
        正在读取…
      </ModalBox>
    )
  const done = r.endedAt != null
  const tabs = ['输出', '执行日志', '提示词快照', '变更文件', '会话信息']
  return (
    <ModalBox
      title={r.task.title}
      sub={r.project.name + ' · ' + origins[r.origin] + '执行'}
      icon={Terminal}
      width={784}
      actions={
        <>
          {!done && r.state !== 'uncertain' && <StopBtn r={r} text />}
          {!done && !r.stopCause && (
            <Button
              startIcon={<AlarmClock size={16} />}
              onClick={() => open({ kind: 'timer', ids: [r.taskId] })}
            >
              定时停止
            </Button>
          )}
          {r.state === 'uncertain' && (
            <>
              <Button
                onClick={() =>
                  open({
                    kind: 'confirm',
                    title: '确认这次执行已经结束？',
                    body: '请先在 Codex 中核实。解除占用后项目可以继续执行，原记录会标为未确认，不会显示为已停止。',
                    action: { type: 'resolve', id: r.id },
                    label: '已核实，解除占用',
                    danger: true,
                  })
                }
              >
                手动核实
              </Button>
              <Button variant="contained" onClick={() => act({ type: 'reconcile', id: r.id })}>
                {r.stopCause ? '核实并重试停止' : '重新核实'}
              </Button>
            </>
          )}
          {done && s.tasks.some((t) => t.id === r.taskId) && (
            <Button
              startIcon={<Play size={15} />}
              disabled={s.runs.some((x) => x.taskId === r.taskId && !x.endedAt)}
              onClick={() => {
                act({ type: 'enqueue', id: r.taskId }, '使用当前任务配置重新入队')
                open(null)
              }}
            >
              再次运行
            </Button>
          )}
          <span className="grow" />
          <Button variant="outlined" onClick={() => open(null)}>
            关闭
          </Button>
        </>
      }
    >
      <div className="stack detail">
        <div className="row wrap">
          <Status state={r.state} />
          <span className="break grow">{r.reason}</span>
          <span className="row minor">
            <Clock3 size={15} />
            <Elapsed start={r.startedAt} end={r.endedAt} />
          </span>
        </div>
        {r.commands && (
          <div className={'row wrap ' + (r.commands.failed ? 'banner' : 'minor')}>
            <Terminal size={16} />
            <span className="grow">
              已结束 {r.commands.count} 条命令 · {r.commands.failed} 条异常 · 最近退出码{' '}
              {r.commands.lastExit ?? '未知'}
            </span>
            <button className="textBtn" onClick={() => setTab(1)}>
              查看日志
            </button>
          </div>
        )}
        {!r.stopCause && r.requests.map((req) => <PendingRequest key={req.id} req={req} r={r} />)}
        <div className="tabs" role="group" aria-label="执行详情内容">
          {tabs.map((t, i) => (
            <button key={t} aria-pressed={i === tab} onClick={() => setTab(i)}>
              {t}
              {i === 3 ? ' (' + r.changed.length + ')' : ''}
            </button>
          ))}
        </div>
        {tab === 0 && (
          <pre className="output">{r.response || (!done ? '等待 Codex 输出…' : '本次执行没有文本输出。')}</pre>
        )}
        {tab === 1 && (
          <div className="eventList">
            {data.events.map((e, i) => (
              <div key={i} className={'event event-' + e.kind}>
                <span>{time(e.time)}</span>
                <pre>{e.message}</pre>
              </div>
            ))}
          </div>
        )}
        {tab === 2 && <pre className="output">{r.task.prompt}</pre>}
        {tab === 3 && (
          <pre className="output">
            {r.changed.length
              ? r.changed.join('\n')
              : '未收到 Codex 确认的文件变更。命令产生的改动请在项目中另行核对。'}
          </pre>
        )}
        {tab === 4 && (
          <dl className="facts">
            <dt>项目目录</dt>
            <dd>{r.project.path}</dd>
            <dt>任务版本</dt>
            <dd>{r.task.revision}</dd>
            <dt>权限</dt>
            <dd>{accessNames[r.project.sandbox]}</dd>
            <dt>排队</dt>
            <dd>{date(r.queuedAt)}</dd>
            <dt>启动</dt>
            <dd>{r.startedAt ? date(r.startedAt) : '未启动'}</dd>
            {r.stopAt && (
              <>
                <dt>请求停止</dt>
                <dd>{date(r.stopAt)}</dd>
              </>
            )}
            <dt>结束</dt>
            <dd>{r.endedAt ? date(r.endedAt) : '未结束'}</dd>
            <dt>会话 ID</dt>
            <dd>{r.threadId || '未取得'}</dd>
            <dt>执行 ID</dt>
            <dd>{r.turnId || '未取得'}</dd>
          </dl>
        )}
        {done && (
          <div className="row verification">
            <div className="grow">
              <strong>项目验证</strong>
              <small>需自行核对项目或测试结果后标记。</small>
            </div>
            <select
              aria-label="项目验证结果"
              className="filterSelect"
              value={r.verification}
              onChange={(e) => act({ type: 'verify', id, value: e.target.value as Run['verification'] })}
            >
              <option value="none">未验证</option>
              <option value="passed">验证通过</option>
              <option value="failed">未通过</option>
            </select>
          </div>
        )}
      </div>
    </ModalBox>
  )
}
function Setting({ label, sub, children }: { label: string; sub?: string; children: ReactNode }) {
  return (
    <div className="setting row">
      <div className="grow">
        <strong>{label}</strong>
        {sub && <small className="break">{sub}</small>}
      </div>
      {children}
    </div>
  )
}
function NumberSetting({
  name,
  label,
  min,
  max,
  sub,
  unit,
}: {
  name: 'concurrency' | 'reserve' | 'waitMinutes'
  label: string
  min: number
  max: number
  sub: string
  unit: string
}) {
  const { s, send, toast } = useFlow(),
    [draft, setDraft] = useState<string>()
  async function commit() {
    if (draft == null) return
    try {
      const n = Number(draft)
      if (!draft.trim() || !Number.isInteger(n) || n < min || n > max)
        throw Error('请输入 ' + min + ' 到 ' + max + ' 的整数。')
      await send({ type: 'prefs', data: { [name]: n } })
      setDraft(undefined)
    } catch (e) {
      toast(message(e), true)
      setDraft(undefined)
    }
  }
  return (
    <Setting label={label} sub={sub}>
      <label className="row numberSetting">
        <input
          type="number"
          className="control"
          aria-label={label}
          min={min}
          max={max}
          value={draft ?? s.prefs[name]}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
        />
        {unit}
      </label>
    </Setting>
  )
}
export function SettingsPage() {
  const { s, act, open } = useFlow()
  const q = s.sharedQuota ?? s.quota,
    p = s.prefs
  const toggle = (key: 'notify' | 'launch' | 'paused', label: string, sub: string) => (
    <Setting label={label} sub={sub}>
      <Toggle
        checked={key === 'paused' ? !p[key] : p[key]}
        on={(v) => act({ type: 'prefs', data: { [key]: key === 'paused' ? !v : v } })}
        label={label}
      />
    </Setting>
  )
  return (
    <div className="pageStack settings">
      <section className="panel">
        <Head title="Codex 连接">
          <QuotaBadge />
          <Refresh />
        </Head>
        <dl className="facts">
          <dt>登录账户</dt>
          <dd>
            {q.userHint || '暂未确认'} · {planName(q.plan)}
          </dd>
          <dt>版本</dt>
          <dd>{q.version ? (s.sharedQuota ? 'Codex ' : 'Codex CLI ') + q.version : '未检测到'}</dd>
          <dt>执行程序</dt>
          <dd>{s.paths.cli || '请安装 Codex 桌面版，或将 codex.exe 加入 PATH。'}</dd>
          <dt>额度检查</dt>
          <dd>
            {q.note}
            {q.checked ? ' · ' + date(q.checked) : ''}
          </dd>
          {s.sharedQuota && <>
            <dt>额度来源</dt>
            <dd>本机 Codex 共享服务</dd>
            <dt>白铃本地执行</dt>
            <dd>{s.quota.note}</dd>
          </>}
          <dt>下次检查</dt>
          <dd>{s.quota.nextCheck ? date(s.quota.nextCheck) : '正在检查'}</dd>
        </dl>
        {q.state === 'changed' && (
          <div className="removeLine">
            <span>切换账户会暂停自动调度并解除原会话绑定。</span>
            <Button
              onClick={() =>
                open({
                  kind: 'confirm',
                  title: '使用当前登录账户？',
                  body: '原任务和记录会保留。切换后需要重新启用自动触发，后续任务会使用新的会话。',
                  label: '确认切换',
                  action: { type: 'acceptAccount' },
                })
              }
            >
              切换账户
            </Button>
          </div>
        )}
      </section>
      <section className="panel">
        <Head title="调度与额度" />
        {toggle('paused', '自动调度', '关闭后不再启动自动任务。当前执行、主动运行和停止计划不受影响。')}
        <NumberSetting
          name="concurrency"
          label="全局并发上限"
          sub="可设 1 至 4 项。每个项目始终只运行一项。"
          min={1}
          max={4}
          unit="项"
        />
        <NumberSetting
          name="reserve"
          label="保留额度"
          sub="任一窗口剩余比例不高于此值时，停止启动新任务。已运行的任务仍会消耗额度。"
          min={0}
          max={99}
          unit="%"
        />
        <NumberSetting
          name="waitMinutes"
          label="等待回复时限"
          sub="超时未处理授权或提问，将请求中断该任务。"
          min={1}
          max={1440}
          unit="分钟"
        />
      </section>
      <section className="panel">
        <Head title="外观与系统" />
        <Setting label="主题">
          <select
            className="filterSelect"
            value={p.theme}
            aria-label="主题"
            onChange={(e) => act({ type: 'prefs', data: { theme: e.target.value as Prefs['theme'] } })}
          >
            <option value="system">跟随系统</option>
            <option value="light">浅色</option>
            <option value="dark">深色</option>
          </select>
        </Setting>
        {toggle('launch', '登录 Windows 后启动', '登录时在系统托盘运行。移动程序目录后请重新设置。')}
        {toggle('notify', '桌面通知', '提醒你处理请求、查看结果和确认定时停止。')}
        <Setting label="数据位置" sub={s.paths.database}>
          <span className="minor">SQLite</span>
        </Setting>
        <Setting label="用户协议" sub="Glorysibao · CC BY-NC-ND 4.0">
          <Button onClick={() => act({ type: 'agreement' })}>查看协议</Button>
        </Setting>
        <Setting label={'白铃 ShiroCue ' + s.version} sub="关闭窗口后继续在托盘运行。退出后停止计时。">
          <Button color="error" startIcon={<Power size={16} />} onClick={() => act({ type: 'exit' })}>
            退出应用
          </Button>
        </Setting>
      </section>
    </div>
  )
}
