import type { Turn } from '../voice/session'

/** The AI asked to use the memory tool. */
export interface ToolCall {
  input: unknown
}

export interface ReplyRequest {
  apiKey: string
  model: string
  /** Only the tests set this. */
  baseURL?: string
  instructions: string
  history: Turn[]
  /** Whether the AI may suggest changes to memory. */
  useMemory: boolean
  signal: AbortSignal
}

/** The AI's own safety rules stopped the answer. */
export class Declined extends Error {}
