import { DatabaseSync } from 'node:sqlite'
import type { Workspace, Project, Task, Run, Plan, Event, Prefs, Quota, Limit, SharedSchedule } from '../common/types'
import { defaults, openStates, active } from '../common/types'

type Rows = { workspaces: Workspace; projects: Project; tasks: Task; task_runs: Run; stop_plans: Plan; shared_schedules: SharedSchedule }
type Table = keyof Rows
const historyWhere = (archived: boolean) =>
  "ended IS NOT NULL AND state != 'cancelled' AND json_extract(data,'$.archivedAt') " +
  (archived ? 'IS NOT NULL' : 'IS NULL')
export interface LimitMemory {
  key: string
  windows: Limit[]
  available: boolean
  cycle: number
  checked: number
}
type Meta = {
  prefs: Prefs
  quota: Quota
  limits: LimitMemory
  account: string
  serial: number
  language: import('../common/types').Language
}
export class Store {
  db: DatabaseSync
  constructor(readonly file: string) {
    this.db = new DatabaseSync(file)
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA synchronous=FULL;
      PRAGMA busy_timeout=5000;
      PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS metadata(key TEXT PRIMARY KEY,data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS workspaces(id TEXT PRIMARY KEY,data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,data TEXT NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS project_dir ON projects(lower(json_extract(data,'$.path')));
      CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY,data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS task_runs(
        id TEXT PRIMARY KEY,data TEXT NOT NULL,
        task_id TEXT AS (json_extract(data,'$.taskId')) STORED,
        project_id TEXT AS (json_extract(data,'$.projectId')) STORED,
        state TEXT AS (json_extract(data,'$.state')) STORED,
        queued INTEGER AS (json_extract(data,'$.queuedAt')) STORED,
        ended INTEGER AS (json_extract(data,'$.endedAt')) STORED
      );
      CREATE INDEX IF NOT EXISTS run_queue ON task_runs(state,queued);
      CREATE INDEX IF NOT EXISTS run_history ON task_runs(ended DESC);
      CREATE UNIQUE INDEX IF NOT EXISTS one_open_run ON task_runs(task_id) WHERE state IN (${states(openStates)});
      CREATE UNIQUE INDEX IF NOT EXISTS project_lock ON task_runs(project_id) WHERE state IN (${states(active)});
      CREATE TABLE IF NOT EXISTS stop_plans(
        id TEXT PRIMARY KEY,data TEXT NOT NULL,
        status TEXT AS (json_extract(data,'$.status')) STORED,
        due INTEGER AS (json_extract(data,'$.when')) STORED
      );
      CREATE TABLE IF NOT EXISTS shared_schedules(id TEXT PRIMARY KEY,data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS stop_due ON stop_plans(status,due);
      CREATE TABLE IF NOT EXISTS run_events(seq INTEGER PRIMARY KEY,run_id TEXT NOT NULL,time INTEGER NOT NULL,kind TEXT NOT NULL,message TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS event_lookup ON run_events(run_id,seq);
      CREATE TABLE IF NOT EXISTS trigger_occurrences(key TEXT PRIMARY KEY,run_id TEXT NOT NULL,at INTEGER NOT NULL);
      PRAGMA user_version=1;
    `)
    if (!this.get('workspaces', 'local'))
      this.put('workspaces', { id: 'local', name: '我的工作区', created: Date.now() })
    if (!this.meta('prefs')) this.set('prefs', defaults)
  }
  transaction<T>(fn: () => T): T {
    if (this.db.isTransaction) return fn()
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    }
  }
  meta<K extends keyof Meta>(key: K): Meta[K] | undefined {
    const row = this.db.prepare('SELECT data FROM metadata WHERE key=?').get(key)
    return row ? JSON.parse(String(row.data)) : undefined
  }
  set<K extends keyof Meta>(key: K, data: Meta[K]) {
    this.db
      .prepare('INSERT INTO metadata VALUES (?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data')
      .run(key, JSON.stringify(data))
  }
  get prefs() {
    return { ...defaults, ...this.meta('prefs') }
  }
  get<K extends Table>(table: K, id: string): Rows[K] | undefined {
    const row = this.db.prepare(`SELECT data FROM ${table} WHERE id=?`).get(id)
    return row ? JSON.parse(String(row.data)) : undefined
  }
  must<K extends Table>(table: K, id: string): Rows[K] {
    const row = this.get(table, id)
    if (!row) throw Error('找不到这条记录，请刷新后重试。')
    return row
  }
  all<K extends Table>(table: K): Rows[K][] {
    return this.db
      .prepare(`SELECT data FROM ${table} ORDER BY rowid`)
      .all()
      .map((r) => JSON.parse(String(r.data)))
  }
  put<K extends Table>(table: K, row: Rows[K]) {
    this.db
      .prepare(`INSERT INTO ${table}(id,data) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data`)
      .run(row.id, JSON.stringify(row))
    return row
  }
  remove(table: 'tasks' | 'projects', id: string) {
    this.db.prepare(`DELETE FROM ${table} WHERE id=?`).run(id)
  }
  open(): Run[] {
    return this.db
      .prepare(`SELECT data FROM task_runs WHERE state IN (${states(openStates)}) ORDER BY queued,rowid`)
      .all()
      .map((r) => JSON.parse(String(r.data)))
  }
  history(offset = 0, archived = false): Run[] {
    return this.db
      .prepare(
        `SELECT data FROM task_runs WHERE ${historyWhere(archived)} ORDER BY ended DESC, rowid DESC LIMIT 80 OFFSET ?`,
      )
      .all(offset)
      .map((r) => JSON.parse(String(r.data)))
  }
  historyCount(archived = false) {
    return Number(this.db.prepare(`SELECT count(*) AS n FROM task_runs WHERE ${historyWhere(archived)}`).get()!.n)
  }
  due(now: number): Plan[] {
    return this.db
      .prepare("SELECT data FROM stop_plans WHERE status='pending' AND due<=? ORDER BY due,rowid")
      .all(now)
      .map((r) => JSON.parse(String(r.data)))
  }
  reserve(key: string, id: string, at: number) {
    return (
      this.db.prepare('INSERT OR IGNORE INTO trigger_occurrences VALUES (?,?,?)').run(key, id, at).changes === 1
    )
  }
  log(id: string, time: number, kind: Event['kind'], message: string) {
    this.db
      .prepare('INSERT INTO run_events(run_id,time,kind,message) VALUES (?,?,?,?)')
      .run(id, time, kind, message.slice(0, 16000))
  }
  events(id: string): Event[] {
    return this.db
      .prepare('SELECT time,kind,message FROM run_events WHERE run_id=? ORDER BY seq DESC LIMIT 600')
      .all(id)
      .reverse() as Event[]
  }
  close() {
    this.db.close()
  }
}
// Only the compile-time lists above are interpolated into SQL.
function states(values: string[]) {
  return values.map((v) => "'" + v + "'").join(',')
}
