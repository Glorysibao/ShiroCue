import { useEffect, useState } from 'react'
import { Pencil } from 'lucide-react'
import type { PromptAttachment } from '../common/types'
import { AttachmentField } from './attachments'
import { message } from './context'
import { Button, ModalBox, useSave } from './kit'

export function RunPromptEditor({ id }: { id: string }) {
  const [prompt, setPrompt] = useState('')
  const [attachments, setAttachments] = useState<PromptAttachment[]>([])
  const [loaded, setLoaded] = useState(false)
  const [picking, setPicking] = useState(false)
  const { busy, error, setError, save, close } = useSave()
  useEffect(() => {
    let current = true
    void window.flow.detail(id).then(({ run }) => {
      if (!current) return
      if (run.state !== 'queued' && run.state !== 'waiting') {
        setError('只能编辑尚未派发的任务。')
        return
      }
      setPrompt(run.task.prompt)
      setAttachments(run.task.attachments ?? [])
      setLoaded(true)
    }).catch((e) => { if (current) setError(message(e)) })
    return () => { current = false }
  }, [id, setError])
  return (
    <ModalBox
      title="编辑排队提示词"
      icon={Pencil}
      error={error}
      busy={busy}
      actions={<>
        <Button disabled={busy} onClick={close}>取消</Button>
        <Button variant="contained" loading={busy} disabled={!loaded || picking || !prompt.trim()}
          onClick={() => void save({ type: 'editRunPrompt', id, prompt, attachments }, '已更新排队提示词')}>保存</Button>
      </>}
    >
      <div className="stack">
        <label className="field">
          <span>提示词</span>
          <textarea className="control" rows={6} value={prompt} disabled={!loaded || busy}
            onChange={(e) => setPrompt(e.target.value)} maxLength={12000} />
        </label>
        <AttachmentField value={attachments} onChange={setAttachments} disabled={!loaded || busy} onPickingChange={setPicking} />
      </div>
    </ModalBox>
  )
}
