import Anthropic from '@anthropic-ai/sdk'
import { Declined, type ReplyRequest, type ToolCall } from './request'

function connect(apiKey: string, baseURL?: string): Anthropic {
  // Named explicitly, so keys or addresses set elsewhere on the computer are never picked up by accident.
  return new Anthropic({ apiKey, authToken: null, baseURL: baseURL ?? 'https://api.anthropic.com', timeout: 60_000 })
}

/** Ask the service about the model. This checks the key without costing anything. */
export async function checkClaudeKey(apiKey: string, model: string, baseURL?: string): Promise<void> {
  await connect(apiKey, baseURL).models.retrieve(model)
}

/** Send the conversation and pass the reply on as it is written. */
export async function* streamClaude(options: ReplyRequest): AsyncGenerator<string | ToolCall> {
  const stream = connect(options.apiKey, options.baseURL).beta.messages.stream(
    {
      model: options.model,
      max_tokens: 8000,
      system: options.instructions,
      // Quick answers matter most in a spoken conversation.
      output_config: { effort: 'low' },
      // If a safety check wrongly stops an ordinary question, another model may answer it instead.
      // The cheapest model does not support this.
      ...(options.model.includes('haiku')
        ? {}
        : { betas: ['server-side-fallback-2026-07-01' as const], fallbacks: 'default' as const }),
      ...(options.tools.length
        ? { tools: options.tools.map(({ name, description, parameters }) => ({ name, description, input_schema: parameters })) }
        : {}),
      messages: options.history.map(({ role, content }, i) => ({
        role,
        content:
          options.image && i === options.history.length - 1
            ? [
                { type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/jpeg' as const, data: options.image } },
                { type: 'text' as const, text: content }
              ]
            : content
      }))
    },
    { signal: options.signal }
  )
  for await (const event of stream) {
    if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') yield event.delta.text
  }
  const { stop_reason, content } = await stream.finalMessage()
  if (stop_reason === 'refusal') throw new Declined()
  // Cut short, a request could be missing its end.
  if (stop_reason !== 'tool_use') return
  for (const block of content) {
    if (block.type === 'tool_use') yield { name: block.name, input: block.input }
  }
}

/** Null when the problem did not come from Claude. */
export function explainClaudeError(error: unknown): string | null {
  if (error instanceof Anthropic.AuthenticationError) return 'The AI key was not accepted. Check it in Settings.'
  if (error instanceof Anthropic.PermissionDeniedError) return 'This AI key is not allowed to use the chosen model.'
  if (error instanceof Anthropic.NotFoundError) return 'This AI key cannot reach the chosen model. Try another in Settings.'
  if (error instanceof Anthropic.RateLimitError) return 'Too many requests to the AI service. Wait a minute and try again.'
  if (error instanceof Anthropic.BadRequestError && /credit balance/i.test(error.message)) {
    return 'The AI account has no credit left. Add some at platform.claude.com, under Billing.'
  }
  if (error instanceof Anthropic.APIConnectionError) return 'JARVIS could not reach the AI service. Check your internet.'
  if (error instanceof Anthropic.InternalServerError) return 'The AI service is having trouble. Try again shortly.'
  return null
}
