import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/settings'
import { Database, openDatabase } from '../../src/main/database'
import { cpuPercent } from '../../src/main/telemetry'

let folder: string
let path: string
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'jarvis-'))
  path = join(folder, 'jarvis.db')
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

describe('database', () => {
  it('starts empty with default settings', () => {
    const db = new Database(path)
    expect(db.loadSettings()).toEqual(DEFAULT_SETTINGS)
    expect(db.listConversations()).toEqual([])
    db.close()
  })
  it('keeps settings after reopening', () => {
    const first = new Database(path)
    first.saveSettings({ muted: true, outputVolume: 0.3 })
    first.saveSettings({ outputVolume: 0.4 })
    first.close()
    const second = new Database(path)
    expect(second.loadSettings()).toEqual({ ...DEFAULT_SETTINGS, muted: true, outputVolume: 0.4 })
    second.close()
  })
  it('stores, orders and deletes conversations with their messages', () => {
    const db = new Database(path)
    const a = db.startConversation('First', 1)
    const b = db.startConversation('Second', 2)
    db.addMessage(a, 'user', 'Hello', 3)
    db.addMessage(a, 'assistant', 'Hi', 4)
    expect(db.listConversations().map((c) => [c.title, c.messageCount])).toEqual([['First', 2], ['Second', 0]])
    expect(db.getMessages(a).map((m) => m.content)).toEqual(['Hello', 'Hi'])
    db.deleteConversation(a)
    expect(db.getMessages(a)).toEqual([])
    expect(db.listConversations().map((c) => c.id)).toEqual([b])
    db.clearHistory()
    expect(db.listConversations()).toEqual([])
    db.close()
  })
  it('moves a damaged file aside without deleting it', () => {
    writeFileSync(path, 'this is not a database, it is only some text that is long enough to be read as one')
    const { database, damagedCopy } = openDatabase(path)
    expect(database.loadSettings()).toEqual(DEFAULT_SETTINGS)
    expect(readFileSync(damagedCopy!, 'utf8')).toContain('this is not a database')
    database.close()
  })
  it('leaves data from a newer version alone', () => {
    const raw = new DatabaseSync(path)
    raw.exec('PRAGMA user_version = 99')
    raw.close()
    expect(() => openDatabase(path)).toThrow('newer version')
  })
})

describe('processor load', () => {
  it('compares two samples', () => {
    expect(cpuPercent({ idle: 100, total: 200 }, { idle: 125, total: 300 })).toBe(75)
    expect(cpuPercent({ idle: 100, total: 200 }, { idle: 100, total: 200 })).toBeNull()
  })
})
