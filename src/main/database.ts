import { existsSync, renameSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import type { Conversation, Message } from '@shared/api'
import type { LoggedAction, SavedCommand } from '@shared/actions'
import type { NewPlanItem, PlanItem } from '@shared/planner'
import type { Reminder } from '@shared/reminders'
import type { Memory } from '@shared/memory'
import { cleanSettings, DEFAULT_SETTINGS, type Settings } from '@shared/settings'

/** Each entry upgrades the database by one version. Never edit an entry that has shipped. */
const MIGRATIONS = [
  `
  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  ) STRICT;

  CREATE TABLE conversations (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE messages (
    id INTEGER PRIMARY KEY,
    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    created_at INTEGER NOT NULL
  ) STRICT;

  CREATE INDEX messages_by_conversation ON messages(conversation_id, id);
  `,
  `
  CREATE TABLE secrets (
    name TEXT PRIMARY KEY,
    encrypted BLOB NOT NULL
  ) STRICT;
  `,
  `
  CREATE TABLE memories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    content TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  ) STRICT;
  `,
  `
  CREATE TABLE actions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL,
    text TEXT NOT NULL,
    detail TEXT NOT NULL,
    outcome TEXT NOT NULL CHECK (outcome IN ('done', 'failed', 'declined', 'undone')),
    undo TEXT
  ) STRICT;

  CREATE TABLE commands (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    command TEXT NOT NULL
  ) STRICT;

  CREATE TABLE approved_apps (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL
  ) STRICT;
  `,
  `
  CREATE TABLE reminders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL,
    at INTEGER NOT NULL,
    repeat TEXT NOT NULL CHECK (repeat IN ('never', 'daily', 'weekdays', 'weekly'))
  ) STRICT;

  CREATE TABLE planner (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL,
    notes TEXT NOT NULL,
    time TEXT NOT NULL,
    days TEXT NOT NULL,
    date TEXT NOT NULL,
    done_on TEXT NOT NULL DEFAULT ''
  ) STRICT;
  `
]

/** Older actions are dropped, so the list never grows without end. */
const KEPT_ACTIONS = 300

export class Database {
  private readonly db: DatabaseSync

  constructor(path: string) {
    this.db = new DatabaseSync(path)
    try {
      this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON;')
      this.migrate()
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  private migrate(): void {
    const { user_version } = this.db.prepare('PRAGMA user_version').get() as { user_version: number }
    if (user_version > MIGRATIONS.length) {
      throw new Error('This data was saved by a newer version of JARVIS.')
    }
    for (let version = user_version; version < MIGRATIONS.length; version++) {
      this.db.exec(`BEGIN; ${MIGRATIONS[version]} PRAGMA user_version = ${version + 1}; COMMIT;`)
    }
  }

  loadSettings(): Settings {
    const rows = this.db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[]
    const stored: Record<string, unknown> = {}
    for (const { key, value } of rows) {
      try {
        stored[key] = JSON.parse(value)
      } catch {
        // An unreadable value falls back to its default.
      }
    }
    return { ...DEFAULT_SETTINGS, ...cleanSettings(stored) }
  }

  saveSettings(patch: Partial<Settings>): void {
    const save = this.db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value'
    )
    for (const [key, value] of Object.entries(patch)) save.run(key, JSON.stringify(value))
  }

  /** Only ever holds values that Windows has already encrypted. */
  saveSecret(name: string, encrypted: Uint8Array): void {
    this.db
      .prepare('INSERT INTO secrets (name, encrypted) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET encrypted = excluded.encrypted')
      .run(name, encrypted)
  }

  loadSecret(name: string): Uint8Array | null {
    const row = this.db.prepare('SELECT encrypted FROM secrets WHERE name = ?').get(name)
    return (row?.['encrypted'] as Uint8Array | undefined) ?? null
  }

  deleteSecret(name: string): void {
    this.db.prepare('DELETE FROM secrets WHERE name = ?').run(name)
  }

  startConversation(title: string, now = Date.now()): number {
    const { lastInsertRowid } = this.db
      .prepare('INSERT INTO conversations (title, started_at, updated_at) VALUES (?, ?, ?)')
      .run(title, now, now)
    return Number(lastInsertRowid)
  }

  addMessage(conversationId: number, role: Message['role'], content: string, now = Date.now()): number {
    const { lastInsertRowid } = this.db
      .prepare('INSERT INTO messages (conversation_id, role, content, created_at) VALUES (?, ?, ?, ?)')
      .run(conversationId, role, content, now)
    this.db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now, conversationId)
    return Number(lastInsertRowid)
  }

  listConversations(): Conversation[] {
    return this.db
      .prepare(
        `SELECT c.id, c.title, c.started_at AS startedAt, c.updated_at AS updatedAt, COUNT(m.id) AS messageCount
         FROM conversations c LEFT JOIN messages m ON m.conversation_id = c.id
         GROUP BY c.id ORDER BY c.updated_at DESC, c.id DESC`
      )
      .all() as unknown as Conversation[]
  }

  getMessages(conversationId: number): Message[] {
    return this.db
      .prepare(
        `SELECT id, conversation_id AS conversationId, role, content, created_at AS createdAt
         FROM messages WHERE conversation_id = ? ORDER BY id`
      )
      .all(conversationId) as unknown as Message[]
  }

  deleteConversation(id: number): void {
    this.db.prepare('DELETE FROM conversations WHERE id = ?').run(id)
    this.eraseTraces()
  }

  clearHistory(): void {
    this.db.exec('DELETE FROM conversations')
    this.eraseTraces()
  }

  listMemories(): Memory[] {
    return this.db
      .prepare('SELECT id, content, created_at AS createdAt, updated_at AS updatedAt FROM memories ORDER BY id')
      .all() as unknown as Memory[]
  }

  addMemory(content: string, now = Date.now()): void {
    this.db.prepare('INSERT INTO memories (content, created_at, updated_at) VALUES (?, ?, ?)').run(content, now, now)
  }

  /** False when that memory no longer exists. */
  updateMemory(id: number, content: string, now = Date.now()): boolean {
    const { changes } = this.db.prepare('UPDATE memories SET content = ?, updated_at = ? WHERE id = ?').run(content, now, id)
    this.eraseTraces()
    return Number(changes) > 0
  }

  deleteMemory(id: number): void {
    this.db.prepare('DELETE FROM memories WHERE id = ?').run(id)
    this.eraseTraces()
  }

  clearMemories(): void {
    this.db.exec('DELETE FROM memories')
    this.eraseTraces()
  }

  logAction(
    action: Pick<LoggedAction, 'text' | 'detail' | 'outcome'> & { undo: { from: string; to: string }[] | null },
    now = Date.now()
  ): void {
    this.db
      .prepare('INSERT INTO actions (at, text, detail, outcome, undo) VALUES (?, ?, ?, ?, ?)')
      .run(now, action.text, action.detail, action.outcome, action.undo && JSON.stringify(action.undo))
    this.db.prepare('DELETE FROM actions WHERE id <= (SELECT MAX(id) FROM actions) - ?').run(KEPT_ACTIONS)
  }

  /** Newest first. */
  listActions(): LoggedAction[] {
    const rows = this.db
      .prepare('SELECT id, at, text, detail, outcome, undo IS NOT NULL AS canUndo FROM actions ORDER BY id DESC LIMIT 100')
      .all() as unknown as (LoggedAction & { canUndo: number | boolean })[]
    return rows.map((row) => ({ ...row, canUndo: Boolean(row.canUndo) }))
  }

  movesOf(actionId: number): { from: string; to: string }[] | null {
    const row = this.db.prepare('SELECT undo FROM actions WHERE id = ?').get(actionId) as { undo: string | null } | undefined
    return row?.undo ? (JSON.parse(row.undo) as { from: string; to: string }[]) : null
  }

  /** The latest action that moved files and has not been undone. */
  lastMoves(): number | null {
    const row = this.db.prepare('SELECT MAX(id) AS id FROM actions WHERE undo IS NOT NULL').get() as { id: number | null }
    return row.id
  }

  markUndone(actionId: number): void {
    this.db.prepare("UPDATE actions SET undo = NULL, outcome = 'undone' WHERE id = ?").run(actionId)
  }

  clearActions(): void {
    this.db.exec('DELETE FROM actions')
    this.eraseTraces()
  }

  /** Soonest first. */
  listReminders(): Reminder[] {
    return this.db.prepare('SELECT id, text, at, repeat FROM reminders ORDER BY at, id').all() as unknown as Reminder[]
  }

  addReminder({ text, at, repeat }: Omit<Reminder, 'id'>): void {
    this.db.prepare('INSERT INTO reminders (text, at, repeat) VALUES (?, ?, ?)').run(text, Math.round(at), repeat)
  }

  moveReminder(id: number, at: number): void {
    this.db.prepare('UPDATE reminders SET at = ? WHERE id = ?').run(at, id)
  }

  deleteReminder(id: number): void {
    this.db.prepare('DELETE FROM reminders WHERE id = ?').run(id)
    this.eraseTraces()
  }

  listPlanItems(): PlanItem[] {
    const rows = this.db.prepare('SELECT id, text, notes, time, days, date, done_on AS doneOn FROM planner ORDER BY id').all() as unknown as (Omit<PlanItem, 'days'> & { days: string })[]
    return rows.map((row) => ({ ...row, days: JSON.parse(row.days) as number[] }))
  }

  addPlanItem({ text, notes, time, days, date }: NewPlanItem): void {
    this.db.prepare('INSERT INTO planner (text, notes, time, days, date) VALUES (?, ?, ?, ?, ?)').run(text, notes, time, JSON.stringify(days), date)
  }

  updatePlanItem(id: number, { text, notes, time, days, date }: NewPlanItem): void {
    this.db.prepare('UPDATE planner SET text = ?, notes = ?, time = ?, days = ?, date = ? WHERE id = ?').run(text, notes, time, JSON.stringify(days), date, id)
  }

  checkPlanItem(id: number, doneOn: string): void {
    this.db.prepare('UPDATE planner SET done_on = ? WHERE id = ?').run(doneOn, id)
  }

  deletePlanItem(id: number): void {
    this.db.prepare('DELETE FROM planner WHERE id = ?').run(id)
    this.eraseTraces()
  }

  /** Forget things planned for a single day that is long over. */
  dropOldPlans(before: string): void {
    this.db.prepare("DELETE FROM planner WHERE date <> '' AND date < ?").run(before)
  }

  listCommands(): SavedCommand[] {
    return this.db.prepare('SELECT id, name, command FROM commands ORDER BY name').all() as unknown as SavedCommand[]
  }

  addCommand(name: string, command: string): void {
    this.db.prepare('INSERT INTO commands (name, command) VALUES (?, ?)').run(name, command)
  }

  deleteCommand(id: number): void {
    this.db.prepare('DELETE FROM commands WHERE id = ?').run(id)
  }

  listApprovedApps(): { id: string; name: string }[] {
    return this.db.prepare('SELECT id, name FROM approved_apps ORDER BY name').all() as unknown as { id: string; name: string }[]
  }

  approveApp(id: string, name: string): void {
    this.db.prepare('INSERT INTO approved_apps (id, name) VALUES (?, ?) ON CONFLICT (id) DO NOTHING').run(id, name)
  }

  forgetApp(id: string): void {
    this.db.prepare('DELETE FROM approved_apps WHERE id = ?').run(id)
  }

  /** Recent changes also sit in a side file for a while. Empty it, so that deleted means gone. */
  private eraseTraces(): void {
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  }

  close(): void {
    this.db.close()
  }
}

const SQLITE_CORRUPT = 11
const SQLITE_NOTADB = 26

/**
 * Open the saved data. A damaged file is moved aside, never deleted, and a fresh one is started.
 * Other failures, such as a locked file, are passed on because the data itself may be fine.
 */
export function openDatabase(path: string): { database: Database; damagedCopy: string | null } {
  try {
    return { database: new Database(path), damagedCopy: null }
  } catch (error) {
    const code = (error as { errcode?: number }).errcode
    if ((code !== SQLITE_CORRUPT && code !== SQLITE_NOTADB) || !existsSync(path)) throw error
    const damagedCopy = `${path}.damaged-${Date.now()}`
    renameSync(path, damagedCopy)
    for (const suffix of ['-wal', '-shm']) {
      if (existsSync(path + suffix)) renameSync(path + suffix, damagedCopy + suffix)
    }
    return { database: new Database(path), damagedCopy }
  }
}
