import { useEffect, useState } from 'react'
import {
  AlarmClock,
  ArrowUpRight,
  Cable,
  CheckCircle2,
  ChevronRight,
  Clock3,
  Info,
  Monitor,
  RefreshCw,
  ScanLine,
  Square,
  Terminal,
  Unplug,
  Wifi,
} from 'lucide-react'
import type { ExternalRow, ExternalSelection, TerminalRef } from '../common/types'
import { date, message, time, useFlow, english } from './context'
import { Alert, Badge, Button, Elapsed, Empty, Head, Input, ModalBox, Tick, useSave } from './kit'
import { AutoConnectButton } from './shared-sessions'
import './external.css'

const rowKey = (row: ExternalRow) => row.threadId + '/' + row.turnId
export function ExternalTools() {
  const { s, open, send, toast } = useFlow(),
    x = s.external
  const [busy, setBusy] = useState(false)
  async function refresh() {
    setBusy(true)
    try {
      await send({ type: 'refreshExternal' })
      await send({ type: 'scanExternal' })
    } catch (e) {
      toast(message(e), true)
    } finally {
      setBusy(false)
    }
  }
  const plans = s.plans.filter(
    (p) => p.status === 'pending' && p.external?.owner === x.owner && p.external,
  ).length
  return (
    <>
      <Button startIcon={<RefreshCw size={16} />} loading={busy} disabled={x.connecting} onClick={refresh}>
        刷新
      </Button>
      {x.owner && !x.connecting ? (
        <Button
          variant="outlined"
          startIcon={<Unplug size={16} />}
          onClick={() =>
            open({
              kind: 'confirm',
              title: '断开外部连接？',
              body:
                (plans ? '还有 ' + plans + ' 条计划依赖本次连接，断开后无法停止其中的外部任务。' : '') +
                '已打开的客户端会继续运行，白铃任务不受影响。',
              action: { type: 'disconnectExternal' },
              label: '断开连接',
              success: '已断开外部连接',
              danger: !!plans,
            })
          }
        >
          断开连接
        </Button>
      ) : (
        <>
          <AutoConnectButton />
          <Button variant="outlined" disabled={x.connecting} onClick={() => open({ kind: 'connect' })}>接入服务</Button>
        </>
      )}
    </>
  )
}
export function ConnectEditor() {
  const { busy, save, close, error, setError } = useSave()
  const [address, setAddress] = useState(''),
    [token, setToken] = useState('')
  function connect() {
    const value = address.trim()
    const accessToken = token.trim() || undefined
    if (/^\d{1,5}$/.test(value) && +value >= 1 && +value <= 65535)
      void save({ type: 'connectExternal', port: +value, token: accessToken }, '已接入本机 Codex 服务')
    else if (value.startsWith('ws://'))
      void save({ type: 'connectExternal', address: value, token: accessToken }, '已接入本机 Codex 服务')
    else setError('请输入 1 到 65535 之间的端口，或完整的本机 WebSocket 地址。')
  }
  return (
    <ModalBox
      title="接入已有服务"
      icon={Cable}
      error={error}
      busy={busy}
      actions={
        <>
          <Button onClick={close} disabled={busy}>
            取消
          </Button>
          <Button onClick={connect} variant="contained" loading={busy}>
            连接
          </Button>
        </>
      }
    >
      <div className="stack">
        <p className="muted">输入本机端口，或粘贴完整的 ws://127.0.0.1 地址。地址中的路径仅用于本次连接。</p>
        <Input
          label="本机端口或 WebSocket 地址"
          placeholder="端口如 4500，或粘贴完整地址"
          type={/[^0-9]/.test(address.trim()) ? 'password' : 'text'}
          autoComplete="off"
          maxLength={4096}
          value={address}
          autoFocus
          onChange={(e) => setAddress(e.target.value)}
        />
        <Input
          label="服务访问令牌（可选）"
          type="password"
          placeholder="仅限本地服务配置的令牌"
          autoComplete="off"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          hint="仅本次连接使用。请勿填写账号密码或 OpenAI API 密钥。"
        />
        <div className="callout">
          <Info size={17} />
          <span>平时直接打开 Codex 没有端口时，可从“外部任务”页联动启动。接入不会迁移原有会话。</span>
        </div>
      </div>
    </ModalBox>
  )
}
function LaunchOptions() {
  const { s, open } = useFlow()
  const choose = (desktop: boolean) =>
    open({
      kind: 'confirm',
      title: desktop ? '联动启动 Codex 桌面版？' : '打开联动终端？',
      body: desktop
        ? '请先完全退出 Codex 桌面版。此功能需要桌面版支持共享服务，启动成功并确认接入后，你可以在桌面版手动发起任务。只影响本次启动。'
        : '选择工作目录后，在新终端里直接给 Codex 发任务。联动终端默认完全访问，命令可以联网并读写项目以外的文件。白铃会显示运行状态并提供停止按钮。',
      label: desktop ? '联动启动' : '选择目录',
      action: { type: desktop ? 'launchLinked' : 'launchTerminal' },
      success: '已接入外部客户端',
    })
  return (
    <section className="panel extStart">
      <div className="row">
        <span className="extSpot">
          <Cable size={23} />
        </span>
        <div className="grow">
          <h2>接入手动发起的任务</h2>
          <p>在 Codex 里发起任务，回到这里选择要立即或定时停止的执行。</p>
        </div>
      </div>
      <div className="extModes">
        <button onClick={() => choose(false)} disabled={s.external.connecting}>
          <Terminal size={21} />
          <div className="grow">
            <strong>联动终端</strong>
            <p>选择项目文件夹后打开 Codex CLI</p>
          </div>
          <ChevronRight size={17} />
        </button>
        <button onClick={() => choose(true)} disabled={s.external.connecting}>
          <Monitor size={21} />
          <div className="grow">
            <strong>
              联动桌面版 <span>试用</span>
            </strong>
            <p>需先完全退出 Codex 桌面版</p>
          </div>
          <ChevronRight size={17} />
        </button>
      </div>
      <div className="row wrap minor">
        已有本机服务？
        <button className="textBtn" disabled={s.external.connecting} onClick={() => open({ kind: 'connect' })}>
          用端口接入 <ArrowUpRight size={15} />
        </button>
      </div>
    </section>
  )
}

function LiveRows() {
  const { s, open } = useFlow(),
    x = s.external
  const [checked, select] = useState<string[]>([])
  const [extras, setExtras] = useState<Record<string, TerminalRef[]>>({})
  const rows = x.rows,
    chosen = rows.filter((r) => checked.includes(rowKey(r)))
  function target(list: ExternalRow[], all = false): ExternalSelection {
    return {
      owner: x.owner!,
      all,
      targets: list.map((r) => ({
        threadId: r.threadId,
        turnId: r.turnId,
        title: r.title,
        startedAt: r.startedAt,
        terminals: extras[rowKey(r)]?.filter((p) =>
          r.unassigned?.some((v) => v.itemId === p.itemId && v.processId === p.processId),
        ),
      })),
    }
  }
  function manual(list: ExternalRow[]) {
    const external = target(list)
    const num = external.targets.reduce((a, t) => a + (t.terminals?.length || 0), 0)
    open({
      kind: 'confirm',
      title: english
        ? list.length === 1
          ? 'Stop this run now?'
          : 'Stop ' + list.length + ' external tasks now?'
        : '立即停止' + (list.length === 1 ? '这次执行' : list.length + ' 项外部任务') + '？',
      body:
        list
          .slice(0, 3)
          .map((t) => '「' + t.title + '」')
          .join('、') +
        (list.length > 3 ? '等' : '') +
        '。只中断选中的执行，保留会话和后续任务。' +
        (x.linked ? '会结束能确认属于本轮的终端。' : '') +
        (num ? '还会结束手动勾选的 ' + num + ' 个终端。' : '') +
        '未确认归属的其他命令可能继续运行。',
      label: '确认停止',
      action: { type: 'stopExternal', external },
      success: '已发起停止，正在核对结果',
      danger: true,
    })
  }
  const timer = (items: ExternalRow[], all = false) => open({ kind: 'timer', external: target(items, all) })
  return (
    <>
      <section className="panel extStatus">
        <span className="extSpot">
          <Wifi size={20} />
        </span>
        <div className="grow">
          <div className="row wrap">
            <strong>{x.label}</strong>
            <Badge tone="green" icon={CheckCircle2}>
              已接入
            </Badge>
          </div>
          <p>
            {x.linked ? '中断时会尝试一并结束本轮启动的终端。' : '服务直连模式下，额外终端需手动勾选。'}{' '}
            最近检查 {time(x.checked)}
          </p>
        </div>
        <Button variant="outlined" startIcon={<AlarmClock size={16} />} onClick={() => timer([], true)}>
          定时停止全部外部任务
        </Button>
      </section>
      <section className="panel">
        <Head title="可控制" count={rows.length}>
          <span className="minor">每 4 秒更新</span>
        </Head>
        {!!rows.length && (
          <div className="extToolbar row wrap">
            <label className="row tight">
              <Tick
                checked={chosen.length === rows.length}
                indeterminate={chosen.length > 0 && chosen.length < rows.length}
                label="全选外部任务"
                on={(v) => select(v ? rows.map(rowKey) : [])}
              />
              已选 {chosen.length} 项
            </label>
            <span className="grow" />
            <Button
              startIcon={<AlarmClock size={16} />}
              disabled={!chosen.length}
              onClick={() => timer(chosen)}
            >
              定时停止所选
            </Button>
            <Button
              color="error"
              startIcon={<Square size={14} />}
              disabled={!chosen.length}
              onClick={() => manual(chosen)}
            >
              立即停止所选
            </Button>
          </div>
        )}
        {rows.map((r) => {
          const key = rowKey(r),
            selected = checked.includes(key)
          const tasks = s.plans.filter(
            (p) =>
              p.status === 'pending' &&
              p.external?.owner === x.owner &&
              p.external &&
              (p.external.all ||
                p.external.targets.some((v) => v.turnId === r.turnId && v.threadId === r.threadId)),
          )
          return (
            <div key={key} className="extLine">
              <Tick
                label={'选择 ' + r.title}
                checked={selected}
                on={(v) => select(v ? [...checked, key] : checked.filter((k) => key !== k))}
              />
              <div className="grow">
                <div className="row">
                  <strong className="cut" title={r.title}>
                    {r.title}
                  </strong>
                  <Badge tone="green">运行中</Badge>
                </div>
                <div className="minor cut" title={r.cwd}>
                  {r.source} · {r.cwd || '本机'} · {r.turnId.slice(-8)}
                </div>
                <div className="row wrap minor">
                  <Elapsed start={r.startedAt} />
                  {tasks[0] && (
                    <span className="extDue">
                      <Clock3 size={13} />
                      {date(tasks[0].when)} 停止
                    </span>
                  )}
                </div>
                {!!r.unassigned?.length && (
                  <div className="extTerminals">
                    <div>以下终端可能来自本会话的其他轮次。只勾选也要结束的终端。</div>
                    {r.unassigned.map((proc) => {
                      const picked = extras[key] ?? []
                      return (
                        <label className="row tight" key={proc.itemId}>
                          <Tick
                            label={'同时结束终端 ' + proc.processId}
                            checked={picked.some(
                              (v) => v.itemId === proc.itemId && v.processId === proc.processId,
                            )}
                            on={(v) =>
                              setExtras({
                                ...extras,
                                [key]: v ? [...picked, proc] : picked.filter((p) => p.itemId !== proc.itemId),
                              })
                            }
                          />
                          终端 #{proc.processId} · 命令 {proc.itemId.slice(-8)}
                        </label>
                      )
                    })}
                  </div>
                )}
              </div>
              <div className="row extActions">
                <Button onClick={() => timer([r])}>定时停止</Button>
                <Button color="error" variant="outlined" onClick={() => manual([r])}>
                  停止
                </Button>
              </div>
            </div>
          )
        })}
        {!rows.length && (
          <Empty
            small
            icon={Terminal}
            title="当前没有可控制的执行"
            sub="在已接入的客户端中发起任务后，这里会自动更新。"
          />
        )}
      </section>
    </>
  )
}
export function ExternalPage() {
  const { s, nav, act } = useFlow(),
    x = s.external
  useEffect(() => {
    act({ type: 'scanExternal' })
  }, [act])
  const recent = s.plans
    .filter((p) => p.external && p.status === 'fired')
    .sort((a, b) => (b.processedAt || 0) - (a.processedAt || 0))[0]
  const pending = s.plans.filter((p) => p.external && p.status === 'pending')
  return (
    <div className="pageStack">
      {x.notice && <Alert severity="warning">{x.notice}</Alert>}
      {x.owner && !x.connecting ? <LiveRows key={x.owner} /> : <LaunchOptions />}
      {(pending.length > 0 || recent) && (
        <section className="panel extReview">
          <Head title="停止记录">
            <button className="textBtn" onClick={() => nav('timers')}>
              查看全部 <ChevronRight size={16} />
            </button>
          </Head>
          {pending.length > 0 && (
            <div className="minor">
              {pending.length} 条计划待触发 · 最近一次 {date(pending[0].when)}{' '}
              {pending.some((p) => p.external?.owner !== x.owner) && ' · 部分计划已失去原连接'}
            </div>
          )}
          {recent && (
            <div className="row wrap">
              <Badge
                tone={
                  recent.externalResult?.state === 'confirmed'
                    ? 'green'
                    : recent.externalResult?.state === 'checking'
                      ? 'blue'
                      : 'amber'
                }
              >
                {date(recent.processedAt)}
              </Badge>
              <span>{recent.externalResult?.message}</span>
            </div>
          )}
        </section>
      )}
      <section className="panel extHints">
        <Head title="未接入的会话" count={x.candidates.length}>
          <span className="minor">{x.scanned ? '检测于 ' + time(x.scanned) : '正在检测'}</span>
        </Head>
        <p>根据本机活动记录列出，可能包含已结束的执行。独立启动的客户端需要在原窗口停止任务。</p>
        {x.scanNote && <div className="minor">{x.scanNote}</div>}
        {x.candidates.map((r) => (
          <div key={rowKey(r)} className="extHint row">
            <span className="tileIcon">
              <Monitor size={17} />
            </span>
            <div className="grow">
              <strong className="cut" title={r.title}>
                {r.title}
              </strong>
              <div className="minor cut" title={r.cwd}>
                {r.source} · {date(r.startedAt)} · {r.cwd}
              </div>
            </div>
            <Badge>仅查看</Badge>
            <Button
              size="small"
              endIcon={<ArrowUpRight size={15} />}
              onClick={() => act({ type: 'openExternalThread', threadId: r.threadId })}
            >
              在 Codex 打开
            </Button>
          </div>
        ))}
        {!x.candidates.length && !x.scanNote && (
          <div className="extHint row minor">
            <ScanLine size={16} />
            没有检测到其他活动会话
          </div>
        )}
      </section>
      <div className="footHint">
        <Info size={16} />
        <span>
          关窗后可在托盘继续计时。断开连接或彻底退出白铃后，旧计划不会自动控制新连接。退出白铃
          不会关闭已打开的外部客户端。
        </span>
      </div>
    </div>
  )
}
