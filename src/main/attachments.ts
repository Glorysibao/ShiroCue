import { randomUUID } from 'node:crypto'
import { constants, lstatSync, readdirSync } from 'node:fs'
import { copyFile, mkdir, realpath, rmdir, stat, unlink } from 'node:fs/promises'
import { basename, extname, isAbsolute, join } from 'node:path'
import { maxPromptAttachments } from '../common/attachments'
import type { PromptAttachment } from '../common/types'
import { requireThat } from './validate'

const imageExtensions = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp'])
const maxBytes = 20 * 1024 * 1024
const recordId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const kindFor = (name: string) => imageExtensions.has(extname(name).toLowerCase()) ? 'image' : 'file'
const missing = '附件副本不存在或无法读取，请重新添加。'
type TextInput = { type: 'text'; text: string; text_elements: [] }
type ImageInput = { type: 'localImage'; path: string }
export const textPrompt = (text: string): TextInput => ({ type: 'text', text, text_elements: [] })

export class AttachmentStore {
  constructor(private readonly directory: string) {}

  async import(paths: string[], remaining = maxPromptAttachments): Promise<PromptAttachment[]> {
    requireThat(
      Number.isInteger(remaining) && remaining >= 1 && remaining <= maxPromptAttachments && paths.length <= remaining,
      '提示词最多可添加 8 个附件。',
    )
    if (!paths.length) return []
    await mkdir(this.directory, { recursive: true })
    const files: { folder: string; target: string; ref: PromptAttachment }[] = []
    try {
      for (const selected of paths) {
        requireThat(isAbsolute(selected) && !selected.startsWith('\\\\'), '请选择本机文件。')
        const source = await realpath(selected)
        requireThat(!source.startsWith('\\\\'), '请选择本机文件。')
        const info = await stat(source)
        requireThat(info.isFile() && info.size <= maxBytes, '请选择单个不超过 20 MB 的文件。')
        const id = randomUUID()
        const name = basename(selected)
        const folder = join(this.directory, id)
        const target = join(folder, name)
        await mkdir(folder)
        files.push({ folder, target, ref: { id, name, kind: kindFor(name) } })
        await copyFile(source, target, constants.COPYFILE_EXCL)
      }
      return files.map(({ ref }) => ref)
    } catch (e) {
      await Promise.all(files.map(async ({ folder, target }) => {
        await unlink(target).catch(() => {})
        await rmdir(folder).catch(() => {})
      }))
      throw e
    }
  }

  private resolve(value: unknown) {
    if (value === undefined) return undefined
    requireThat(Array.isArray(value) && value.length <= maxPromptAttachments, '提示词最多可添加 8 个附件。')
    const seen = new Set<string>()
    return value.map((entry: Partial<PromptAttachment> | null) => {
      const id = entry?.id
      requireThat(typeof id === 'string' && recordId.test(id) && !seen.has(id), '无效的附件编号。')
      seen.add(id)
      try {
        const folder = join(this.directory, id)
        requireThat(lstatSync(folder).isDirectory(), missing)
        const [name, extra] = readdirSync(folder)
        requireThat(name && !extra && name === entry?.name && kindFor(name) === entry?.kind, missing)
        const path = join(folder, name)
        const info = lstatSync(path)
        requireThat(info.isFile() && info.size <= maxBytes, missing)
        return { ref: { id, name, kind: kindFor(name) } satisfies PromptAttachment, path }
      } catch {
        throw Error(missing)
      }
    })
  }

  validate(value: unknown): PromptAttachment[] | undefined {
    return this.resolve(value)?.map(({ ref }) => ref)
  }

  input(prompt: string, attachments?: PromptAttachment[]): [TextInput, ...ImageInput[]] {
    const copies = this.resolve(attachments) ?? []
    const files = copies.filter(({ ref }) => ref.kind === 'file')
    const text = files.length
      ? prompt + '\n\n请按需读取以下随提示词附加的本机文件：\n' +
        files.map(({ path }) => '- ' + JSON.stringify(path)).join('\n')
      : prompt
    return [textPrompt(text), ...copies.filter(({ ref }) => ref.kind === 'image')
      .map(({ path }): ImageInput => ({ type: 'localImage', path }))]
  }
}
