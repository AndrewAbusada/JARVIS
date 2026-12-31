import type { Turn } from '../voice/session'

export interface ReplyRequest {
  apiKey: string
  model: string
  /** Only the tests set this. */
  baseURL?: string
  instructions: string
  history: Turn[]
  signal: AbortSignal
}

/** The AI's own safety rules stopped the answer. */
export class Declined extends Error {}
