export type TerminalEvent = { threadId: string; turnId: string; itemId: string; processId: string }
const valid = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,120}$/.test(v)
export function isTerminalEvent(v: any): v is TerminalEvent {
  return v && [v.threadId, v.turnId, v.itemId, v.processId].every(valid)
}
// Only the server-to-owner item/started message proves which turn launched
// a running shell. Persisted turn items are often unavailable until it exits.
export function commandStarted(raw: Buffer): TerminalEvent | undefined {
  if (raw.length > 1024 * 1024 || !raw.includes('"item/started"')) return
  try {
    const msg = JSON.parse(raw.toString('utf8'))
    if (msg.method !== 'item/started' || msg.params?.item?.type !== 'commandExecution') return
    const { threadId, turnId, item } = msg.params
    const e = { threadId, turnId, itemId: item.id, processId: item.processId }
    if (isTerminalEvent(e)) return e
  } catch {}
}
export class TerminalIndex {
  private seen = new Set<string>()
  private key = (e: TerminalEvent) => [e.threadId, e.turnId, e.itemId, e.processId].join('/')
  add = (e: TerminalEvent) => {
    if (!isTerminalEvent(e)) return
    this.seen.add(this.key(e))
    if (this.seen.size > 4096) this.seen.delete(this.seen.values().next().value!)
  }
  owns = (e: TerminalEvent) => isTerminalEvent(e) && this.seen.has(this.key(e))
}
