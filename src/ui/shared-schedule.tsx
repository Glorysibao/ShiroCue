import { useState } from 'react'
import { AlarmClock, Archive, ArchiveRestore, CalendarClock, Pencil, TimerReset, X } from 'lucide-react'
import type { PromptAttachment, SharedScheduleStatus, SharedScheduleSummary, SharedSession } from '../common/types'
import { AttachmentField } from './attachments'
import { date, localInput, useFlow } from './context'
import { Badge, Button, Empty, Head, IconBtn, Input, ModalBox, Seg, useSave } from './kit'
import './shared-schedule.css'

const labels: Record<SharedScheduleStatus, string> = {
  waiting: '等待提交',
  submitting: '正在提交',
  submitted: 'Codex 已接收',
  uncertain: '提交待核实',
  failed: '提交前检查失败',
  cancelled: '已取消',
}

function SharedPromptFields({ prompt, setPrompt, attachments, setAttachments, busy, setPicking }: {
  prompt: string
  setPrompt: (prompt: string) => void
  attachments: PromptAttachment[]
  setAttachments: (attachments: PromptAttachment[]) => void
  busy: boolean
  setPicking: (picking: boolean) => void
}) {
  return (
    <>
      <label className="field">
        <span>新的提示词</span>
        <textarea className="control" rows={5} value={prompt} maxLength={12000} autoFocus
          disabled={busy} onChange={(e) => setPrompt(e.target.value)} />
      </label>
      <AttachmentField value={attachments} onChange={setAttachments} disabled={busy} onPickingChange={setPicking} />
    </>
  )
}

export function SharedScheduleEditor({ owner, session }: { owner: string; session: SharedSession }) {
  const [prompt, setPrompt] = useState('')
  const [attachments, setAttachments] = useState<PromptAttachment[]>([])
  const [when, setWhen] = useState(() => localInput(Date.now() + 900000))
  const [trigger, setTrigger] = useState<'time' | 'quota'>('time')
  const { busy, error, save, close } = useSave()
  const [picking, setPicking] = useState(false)
  const quotaRecovery = trigger === 'quota'
  const whenMs = quotaRecovery ? 0 : new Date(when).getTime()
  return (
    <ModalBox
      title="定时继续 Codex 会话"
      icon={AlarmClock}
      error={error}
      busy={busy || picking}
      actions={<>
        <Button disabled={busy || picking} onClick={close}>取消</Button>
        <Button
          variant="contained"
          loading={busy}
          disabled={picking || !prompt.trim() || (!quotaRecovery && (!Number.isFinite(whenMs) || whenMs <= Date.now()))}
          onClick={() => void save({ type: 'scheduleShared', owner, threadId: session.id, prompt, when: whenMs, quotaRecovery, attachments }, '已保存 Codex 调度')}
        >保存调度</Button>
      </>}
    >
      <div className="stack">
        <strong>{session.title || '未命名会话'}</strong>
        <div className="stack scheduleControls">
          <Seg label="执行条件" value={trigger} on={(mode) => { if (!busy) setTrigger(mode) }}
            items={[['time', '指定时间', CalendarClock], ['quota', '额度恢复后', TimerReset]]} />
          {quotaRecovery ? (
            <p className="muted">确认当前共享账户的额度恢复后，在原会话提交。</p>
          ) : (
            <Input label="本地执行时间" className="scheduledAt" type="datetime-local" step={1}
              value={when} disabled={busy} onChange={(e) => setWhen(e.target.value)} />
          )}
        </div>
        <SharedPromptFields {...{ prompt, setPrompt, attachments, setAttachments, busy, setPicking }} />
        <p className="muted">连接断开、暂停调度或会话忙碌时，调度会等待条件恢复。</p>
      </div>
    </ModalBox>
  )
}

function EditWaitingSharedSchedule({ item }: { item: SharedScheduleSummary }) {
  const [prompt, setPrompt] = useState(item.prompt)
  const [attachments, setAttachments] = useState<PromptAttachment[]>(item.attachments ?? [])
  const { busy, error, save, close } = useSave()
  const [picking, setPicking] = useState(false)
  return (
    <ModalBox title="编辑调度提示词" sub={item.title} icon={Pencil} error={error} busy={busy || picking}
      actions={<>
        <Button disabled={busy || picking} onClick={close}>取消</Button>
        <Button variant="contained" loading={busy} disabled={picking || !prompt.trim() || item.status !== 'waiting'}
          onClick={() => void save({ type: 'editSharedSchedule', id: item.id, prompt, attachments }, '已更新调度提示词')}
        >保存</Button>
      </>}
    >
      <div className="stack">
        <SharedPromptFields {...{ prompt, setPrompt, attachments, setAttachments, busy, setPicking }} />
      </div>
    </ModalBox>
  )
}

export function SharedSchedulePromptEditor({ id }: { id: string }) {
  const { s, open } = useFlow()
  const item = s.sharedSchedules.find((row) => row.id === id)
  if (!item || item.status !== 'waiting') return (
    <ModalBox title="调度状态已变化" icon={AlarmClock} actions={<Button onClick={() => open(null)}>关闭</Button>}>
      <p>只能编辑尚未提交的调度。</p>
    </ModalBox>
  )
  return <EditWaitingSharedSchedule item={item} key={id} />
}

export function SharedScheduleList() {
  const { s, act, open } = useFlow()
  const [view, setView] = useState<'queue' | 'review' | 'archive'>('queue')
  if (!s.sharedSchedules.length) return null
  const queue = s.sharedSchedules.filter((row) =>
    !row.archivedAt && row.status === 'waiting',
  )
  const review = s.sharedSchedules.filter((row) =>
    !row.archivedAt && ['submitting', 'submitted', 'uncertain', 'failed'].includes(row.status),
  )
  const archive = s.sharedSchedules.filter((row) => row.archivedAt)
  const rows = { queue, review, archive }[view]
  return (
    <section className="panel sharedSessions">
      <Head title="Codex 调度" count={rows.length}>
        <div className="tabs" role="group" aria-label="Codex 调度视图">
          <button aria-pressed={view === 'queue'} onClick={() => setView('queue')}>队列</button>
          <button aria-pressed={view === 'review'} onClick={() => setView('review')}>执行与异常</button>
          <button aria-pressed={view === 'archive'} onClick={() => setView('archive')}>归档</button>
        </div>
      </Head>
      {!rows.length && <Empty small icon={AlarmClock} title="此视图暂无调度" />}
      {rows.map((item) => (
        <div className="sharedSession" key={item.id}>
          <div className="row sharedSessionRow">
            <span className="grow">
              <strong className="cut">{item.title}</strong>
              <small className="muted">{item.quotaRecovery ? '额度恢复后' : date(item.when, false)}</small>
              <small className="cut muted" title={item.prompt}>{item.prompt}</small>
            </span>
            <Badge tone={item.status === 'submitted' ? 'green' : undefined}>{labels[item.status]}</Badge>
            {item.status === 'waiting' && <>
              <IconBtn label="编辑调度提示词" icon={Pencil} onClick={() => open({ kind: 'editSharedSchedule', id: item.id })} />
              <IconBtn label="取消调度" icon={X} onClick={() => act({ type: 'cancelSharedSchedule', id: item.id }, '已取消调度', { type: 'undoSharedSchedule', id: item.id })} />
            </>}
            {item.archivedAt ? (
              <IconBtn label="恢复归档" icon={ArchiveRestore} onClick={() => act({ type: 'restoreSharedSchedule', id: item.id }, '已恢复调度记录')} />
            ) : (['submitted', 'failed', 'uncertain'].includes(item.status)) && (
              <IconBtn label="归档调度" icon={Archive} onClick={() => act({ type: 'archiveSharedSchedule', id: item.id }, '已归档调度')} />
            )}
          </div>
        </div>
      ))}
    </section>
  )
}
