import Anthropic from '@anthropic-ai/sdk'
import type { AssistantError } from '@shared/assistant'
import type { Turn } from './voice/session'

function instructions(now: Date): string {
  return `You are JARVIS, a personal assistant running as an app on the user's Windows computer. You are talking with them by voice: their words reach you through speech recognition, and your reply is read aloud.

Speak the way a sharp, calm, quietly witty aide would. Lead with the answer. One to three sentences is usually right; go longer only when asked for detail or when the task needs it. Write plain spoken sentences with no markdown, lists, headings, emoji or web addresses, and write things the way they are said. Don't repeat the question, announce what you are about to do, or end with an offer of more help.

Speech recognition makes mistakes, so work out what was most likely said. If a request could mean different things and the difference matters, ask one short question.

Right now you can only talk. You cannot open apps, see the screen, read files, browse the web, get live information such as weather or news, set reminders, or remember earlier conversations. If asked for one of these, say so briefly and help in the way you can. Never claim to have done something you did not do.

The user's local date and time is ${now.toLocaleString('en-US', { dateStyle: 'full', timeStyle: 'short' })}.`
}

class Declined extends Error {}

function connect(apiKey: string, baseURL?: string): Anthropic {
  // Named explicitly, so keys or addresses set elsewhere on the computer are never picked up by accident.
  return new Anthropic({ apiKey, authToken: null, baseURL: baseURL ?? 'https://api.anthropic.com', timeout: 60_000 })
}

/** Ask the service about the model. This checks the key without costing anything. */
export async function checkKey(apiKey: string, model: string, baseURL?: string): Promise<void> {
  await connect(apiKey, baseURL).models.retrieve(model)
}

/** Send the conversation and pass the reply on as it is written. */
export async function* streamReply(
  options: { apiKey: string; model: string; baseURL?: string; history: Turn[]; signal: AbortSignal }
): AsyncGenerator<string> {
  const stream = connect(options.apiKey, options.baseURL).beta.messages.stream(
    {
      model: options.model,
      max_tokens: 8000,
      system: instructions(new Date()),
      // Quick answers matter most in a spoken conversation.
      output_config: { effort: 'low' },
      // If a safety check wrongly stops an ordinary question, another model may answer it instead.
      // The cheapest model does not support this.
      ...(options.model.includes('haiku')
        ? {}
        : { betas: ['server-side-fallback-2026-07-01' as const], fallbacks: 'default' as const }),
      messages: options.history
    },
    { signal: options.signal }
  )
  for await (const event of stream) {
    if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') yield event.delta.text
  }
  const { stop_reason } = await stream.finalMessage()
  if (stop_reason === 'refusal') throw new Declined()
}

export function describeAiError(error: unknown): AssistantError {
  return { source: 'ai', message: explain(error) }
}

function explain(error: unknown): string {
  if (error instanceof Declined) return 'The AI declined to answer that. Try asking another way.'
  if (error instanceof Anthropic.AuthenticationError) return 'The AI key was not accepted. Check it in Settings.'
  if (error instanceof Anthropic.PermissionDeniedError) return 'This AI key is not allowed to use the chosen model.'
  if (error instanceof Anthropic.NotFoundError) return 'This AI key cannot reach the chosen model. Try another in Settings.'
  if (error instanceof Anthropic.RateLimitError) return 'Too many requests to the AI service. Wait a minute and try again.'
  if (error instanceof Anthropic.BadRequestError && /credit balance/i.test(error.message)) {
    return 'The AI account has no credit left. Add some at platform.claude.com, under Billing.'
  }
  if (error instanceof Anthropic.APIConnectionError) return 'JARVIS could not reach the AI service. Check your internet.'
  if (error instanceof Anthropic.InternalServerError) return 'The AI service is having trouble. Try again shortly.'
  return `The AI could not answer. ${error instanceof Error ? error.message.slice(0, 160) : ''}`.trim()
}
