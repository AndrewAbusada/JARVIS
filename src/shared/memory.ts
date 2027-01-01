import type { Result } from './api'

/** Something the person approved JARVIS to remember. */
export interface Memory {
  id: number
  content: string
  createdAt: number
  updatedAt: number
}

/** A change JARVIS would like to make. Nothing happens until the person says yes. */
export type MemoryChange =
  | { kind: 'add'; content: string }
  | { kind: 'replace'; id: number; before: string; content: string }
  | { kind: 'forget'; id: number; before: string }

export const LONGEST_MEMORY = 300
export const MOST_MEMORIES = 200

export const tidy = (text: string): string => text.replace(/\s+/g, ' ').trim()

const SECRET =
  /\b(?:pass(?:word|code|phrase)s?|pin (?:code|number)|(?:my|your|bank|card|phone) pin|social security|ssn|cvv|cvc|api key|secret key)\b|sk-ant-|AIza|(?:\d[ -]?){12,}/i

/** Whether this can be saved, and why not. Memories are sent to the AI, so secrets are refused. */
export function checkMemory(content: string, others: Memory[]): Result {
  if (!content) return { ok: false, error: 'There is nothing to save.' }
  if (content.length > LONGEST_MEMORY) return { ok: false, error: `Keep it under ${LONGEST_MEMORY} characters.` }
  if (SECRET.test(content)) return { ok: false, error: "I don't save passwords, codes or card numbers." }
  if (others.some((memory) => memory.content.toLowerCase() === content.toLowerCase())) {
    return { ok: false, error: 'I already remember that.' }
  }
  return { ok: true }
}

/** How JARVIS asks before changing anything. */
export function approvalQuestion(change: MemoryChange): string {
  if (change.kind === 'add') return `Should I remember this? ${change.content}`
  if (change.kind === 'replace') return `Should I update what I remember to this? ${change.content}`
  return `Should I forget this? ${change.before}`
}
