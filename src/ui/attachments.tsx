import { useState } from 'react'
import { File, ImageIcon, Paperclip, X } from 'lucide-react'
import { maxPromptAttachments } from '../common/attachments'
import type { PromptAttachment } from '../common/types'
import { message } from './context'
import { Button, IconBtn } from './kit'

export function AttachmentField({ value = [], onChange, onPickingChange, disabled }: {
  value?: PromptAttachment[]
  onChange: (value: PromptAttachment[]) => void
  onPickingChange?: (value: boolean) => void
  disabled?: boolean
}) {
  const [picking, setPicking] = useState(false)
  const [error, setError] = useState('')
  const remaining = maxPromptAttachments - value.length
  async function pick() {
    setPicking(true)
    onPickingChange?.(true)
    setError('')
    try {
      const selected = await window.flow.pickAttachments(remaining)
      if (selected.length) onChange([...value, ...selected])
    } catch (e) {
      setError(message(e))
    } finally {
      setPicking(false)
      onPickingChange?.(false)
    }
  }
  return (
    <div className="attachmentField">
      {value.length > 0 && (
        <ul className="attachmentList" aria-label="提示词附件">
          {value.map(({ id, name, kind }) => {
            const Mark = kind === 'image' ? ImageIcon : File
            return (
              <li className="attachmentItem" key={id}>
                <Mark size={15} aria-hidden="true" />
                <span className="grow cut" title={name}>{name}</span>
                <IconBtn
                  label={'移除附件 ' + name}
                  icon={X}
                  size={15}
                  disabled={disabled || picking}
                  onClick={() => onChange(value.filter((item) => item.id !== id))}
                />
              </li>
            )
          })}
        </ul>
      )}
      <Button
        size="small"
        startIcon={<Paperclip size={15} />}
        loading={picking}
        disabled={disabled || remaining < 1}
        onClick={() => void pick()}
      >添加图片或附件</Button>
      {remaining < 1 && <small className="muted">已达到 8 个附件上限</small>}
      {error && <small className="attachmentError break" role="alert">{error}</small>}
    </div>
  )
}
