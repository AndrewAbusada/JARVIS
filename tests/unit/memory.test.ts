import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkMemory, type Memory } from '@shared/memory'
import { memoryInstructions, readMemoryRequest } from '../../src/main/ai/memory'
import { Database } from '../../src/main/database'
import { isNo, isYes } from '../../src/main/voice/text'

const memory = (id: number, content: string): Memory => ({ id, content, createdAt: 1, updatedAt: 1 })
const known = [memory(3, 'You live in Phoenix.'), memory(7, 'You prefer metric units.')]

describe('memory', () => {
  it('turns requests into changes to ask about', () => {
    expect(readMemoryRequest({ action: 'add', text: ' You have  a dog. ' }, known)).toEqual({ kind: 'add', content: 'You have a dog.' })
    expect(readMemoryRequest({ action: 'replace', number: 3, text: 'You live in Tucson.' }, known)).toEqual({
      kind: 'replace', id: 3, before: 'You live in Phoenix.', content: 'You live in Tucson.'
    })
    expect(readMemoryRequest({ action: 'forget', number: 7 }, known)).toEqual({ kind: 'forget', id: 7, before: 'You prefer metric units.' })
  })
  it('answers in words when a request makes no sense', () => {
    expect(readMemoryRequest({ action: 'forget', number: 99 }, known)).toContain("don't have that")
    expect(readMemoryRequest({ action: 'add', text: 'you live in phoenix.' }, known)).toContain('already')
    for (const nonsense of [null, 'x', {}, { action: 'add', text: 5 }]) expect(typeof readMemoryRequest(nonsense, known)).toBe('string')
  })
  it('refuses secrets, but not ordinary words', () => {
    for (const secret of ['Your password is hunter2.', 'Your card is 4111 1111 1111 1111.', 'Your bank PIN is 1234.', 'Your SSN is 1.']) {
      expect(checkMemory(secret, []).ok, secret).toBe(false)
    }
    for (const fine of ['You collect pin badges.', 'You were born in 2007.', 'You run 10 miles a week.']) {
      expect(checkMemory(fine, []).ok, fine).toBe(true)
    }
  })
  it('shows the AI what was approved, and nothing when memory is off', () => {
    expect(memoryInstructions(known)).toContain('3. You live in Phoenix.')
    expect(memoryInstructions(null)).not.toContain('suggest_memory_change')
  })
  it('only takes a clear yes or no', () => {
    for (const yes of ['Yes.', 'Yeah, sure.', 'Yes, please.', 'Okay, save it.', 'Go ahead, Jarvis.', 'Yes, do that, thanks.']) expect(isYes(yes), yes).toBe(true)
    for (const no of ['No.', 'Nope.', "No, don't save that.", 'No thanks.']) expect(isNo(no), no).toBe(true)
    for (const neither of ['Yes, but what about Sydney?', 'No idea, what do you think?', 'Save it for later, what time is it?']) {
      expect(isYes(neither) || isNo(neither), neither).toBe(false)
    }
  })
  it('saves, changes and truly deletes', () => {
    const folder = mkdtempSync(join(tmpdir(), 'jarvis-memory-'))
    const db = new Database(join(folder, 'jarvis.db'))
    const onDisk = (): string => readdirSync(folder).map((name) => readFileSync(join(folder, name), 'latin1')).join('')
    db.addMemory('You like zebrafish.')
    db.addMemory('You like marmalade.')
    const [first, second] = db.listMemories()
    expect(onDisk()).toContain('zebrafish')
    expect(db.updateMemory(first!.id, 'You like tea.')).toBe(true)
    expect(db.updateMemory(99, 'Nobody')).toBe(false)
    db.deleteMemory(second!.id)
    expect(db.listMemories().map((m) => m.content)).toEqual(['You like tea.'])
    expect(onDisk()).not.toMatch(/zebrafish|marmalade/)
    db.clearMemories()
    db.addMemory('You like coffee.')
    // Numbers are never used twice, so an old suggestion can't touch a new memory.
    expect(db.listMemories()[0]!.id).toBe(3)
    db.close()
    rmSync(folder, { recursive: true, force: true })
  })
})
