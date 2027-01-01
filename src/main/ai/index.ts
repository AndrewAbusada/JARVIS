import type { AssistantError } from '@shared/assistant'
import type { Memory, MemoryChange } from '@shared/memory'
import { serviceFor, type AiService } from '@shared/settings'
import { checkClaudeKey, explainClaudeError, streamClaude } from './claude'
import { checkGeminiKey, explainGeminiError, streamGemini } from './gemini'
import { actionInstructions, type ActionRequest } from './actions'
import { MEMORY_TOOL, memoryInstructions, readMemoryRequest } from './memory'
import { Declined, type ReplyRequest, type Tool } from './request'

function instructions(now: Date, memories: Memory[] | null, actions: Tool[]): string {
  return `You are JARVIS, a personal assistant running as an app on the user's Windows computer. You are talking with them by voice: their words reach you through speech recognition, and your reply is read aloud.

Speak the way a sharp, calm, quietly witty aide would. Lead with the answer. One to three sentences is usually right; go longer only when asked for detail or when the task needs it. Keep the first sentence under about ten words, because you start talking once it is written. Write plain spoken sentences with no markdown, lists, headings, emoji or web addresses, and write things the way they are said. Don't repeat the question, announce what you are about to do, or end with an offer of more help.

Speech recognition makes mistakes, so work out what was most likely said. If a request could mean different things and the difference matters, ask one short question.

${actionInstructions(actions)}

${memoryInstructions(memories)}

The user's local date and time is ${now.toLocaleString('en-US', { dateStyle: 'full', timeStyle: 'short' })}.`
}

const KEY_SHAPES: Record<AiService, RegExp> = {
  claude: /^sk-ant-[\w-]{10,}$/,
  // Google is moving from keys that start with AIza to keys that start with AQ.
  gemini: /^(AIza|AQ\.)[\w.-]{10,}$/
}

export const looksLikeKey = (service: AiService, key: string): boolean => KEY_SHAPES[service].test(key)

/** Open the connection while the person is still talking, so the question does not have to wait for it. Sends nothing about them. */
export function warmUp(model: string, baseURL?: string): void {
  const address = baseURL ?? (serviceFor(model) === 'gemini' ? 'https://generativelanguage.googleapis.com' : 'https://api.anthropic.com')
  void fetch(address, { method: 'HEAD', signal: AbortSignal.timeout(5000) }).then(
    (response) => response.body?.cancel(),
    () => {}
  )
}

/** Ask the service about the model. This checks the key without costing anything. */
export function checkKey(apiKey: string, model: string, baseURL?: string): Promise<void> {
  return serviceFor(model) === 'gemini' ? checkGeminiKey(apiKey, model, baseURL) : checkClaudeKey(apiKey, model, baseURL)
}

/** Send the conversation and pass the reply on as it is written, with at most one suggested memory change and any actions. */
export async function* streamReply(
  options: Omit<ReplyRequest, 'instructions' | 'tools'> & { memories: Memory[] | null; actions: Tool[] }
): AsyncGenerator<string | MemoryChange | ActionRequest> {
  const { memories, actions, ...rest } = options
  const request = { ...rest, instructions: instructions(new Date(), memories, actions), tools: [...(memories ? [MEMORY_TOOL] : []), ...actions] }
  let suggested = false
  for await (const part of serviceFor(options.model) === 'gemini' ? streamGemini(request) : streamClaude(request)) {
    if (typeof part === 'string') yield part
    else if (part.name === MEMORY_TOOL.name) {
      if (!suggested && memories) yield readMemoryRequest(part.input, memories)
      suggested = true
    } else if (actions.some(({ name }) => name === part.name)) {
      yield { tool: part.name, input: typeof part.input === 'object' && part.input !== null ? (part.input as Record<string, unknown>) : {} }
    }
  }
}

export function describeAiError(error: unknown): AssistantError {
  return { source: 'ai', message: explain(error) }
}

function explain(error: unknown): string {
  if (error instanceof Declined) return 'The AI declined to answer that. Try asking another way.'
  const known = explainClaudeError(error) ?? explainGeminiError(error)
  return known ?? `The AI could not answer. ${error instanceof Error ? error.message.slice(0, 160) : ''}`.trim()
}
