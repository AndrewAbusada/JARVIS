import type { Turn } from '../voice/session'

/** Something the AI may ask the app to do. */
export interface Tool {
  name: string
  description: string
  /** A JSON schema. */
  parameters: { type: 'object'; properties: Record<string, object>; required: string[] }
}

/** The AI asked to use a tool. */
export interface ToolCall {
  name: string
  input: unknown
}

export interface ReplyRequest {
  apiKey: string
  model: string
  /** Only the tests set this. */
  baseURL?: string
  instructions: string
  history: Turn[]
  /** A picture (JPEG, base64) that goes with the last message. */
  image?: string
  tools: Tool[]
  signal: AbortSignal
}

/** The AI's own safety rules stopped the answer. */
export class Declined extends Error {}
