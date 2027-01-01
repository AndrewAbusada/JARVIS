import { Declined, type ReplyRequest, type Tool, type ToolCall } from './request'

const ADDRESS = 'https://generativelanguage.googleapis.com'
const TIMEOUT_MS = 60_000
/** The least each model allows. Hydrogen refuses 'minimal'. */
const THINKING: Record<string, string> = { 'gemini-3.5-flash-lite': 'minimal', 'gemini-4-hydrogen': 'low' }

interface ErrorBody {
  code?: number
  message?: string
  details?: { reason?: string; violations?: { quotaId?: string }[] }[]
}

interface Part {
  text?: string
  thought?: boolean
  functionCall?: { name?: string; args?: unknown }
}

interface Piece {
  candidates?: { content?: { parts?: Part[] }; finishReason?: string }[]
  promptFeedback?: { blockReason?: string }
  error?: ErrorBody
}

export class GeminiError extends Error {
  constructor(
    readonly status: number,
    readonly body: ErrorBody
  ) {
    super(body.message ?? `Gemini answered with status ${status}.`)
  }
}

/** Gemini could not be reached at all, or stopped answering. */
class Unreachable extends Error {}

async function ask(url: string, apiKey: string, signal: AbortSignal, body?: object): Promise<Response> {
  let response: Response
  try {
    response = await fetch(url, {
      method: body ? 'POST' : 'GET',
      // Sent as a header so that the key never appears in a web address.
      headers: { 'x-goog-api-key': apiKey, ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal
    })
  } catch (error) {
    throw new Unreachable('Gemini could not be reached.', { cause: error })
  }
  if (!response.ok) {
    const answer = (await response.json().catch(() => ({}))) as Piece
    throw new GeminiError(response.status, answer.error ?? {})
  }
  return response
}

/** Ask about the model. This checks the key without using up any free questions. */
export async function checkGeminiKey(apiKey: string, model: string, baseURL = ADDRESS): Promise<void> {
  await ask(`${baseURL}/v1beta/models/${model}`, apiKey, AbortSignal.timeout(TIMEOUT_MS))
}

/** Gemini refuses an empty list of settings, so leave it out. */
const declare = ({ parameters, ...tool }: Tool): object => (Object.keys(parameters.properties).length ? { ...tool, parameters } : tool)

/** Try once more after a short hiccup, but only while nothing has been said or asked for yet. */
export async function* streamGemini(request: ReplyRequest): AsyncGenerator<string | ToolCall> {
  let started = false
  try {
    for await (const part of streamOnce(request)) {
      started = true
      yield part
    }
  } catch (error) {
    const passing = error instanceof Unreachable || (error instanceof GeminiError && error.status >= 500)
    if (started || !passing || request.signal.aborted) throw error
    await new Promise((resolve) => setTimeout(resolve, 500))
    if (request.signal.aborted) throw error
    yield* streamOnce(request)
  }
}

async function* streamOnce(request: ReplyRequest): AsyncGenerator<string | ToolCall> {
  const response = await ask(
    `${request.baseURL ?? ADDRESS}/v1beta/models/${request.model}:streamGenerateContent?alt=sse`,
    request.apiKey,
    AbortSignal.any([request.signal, AbortSignal.timeout(TIMEOUT_MS)]),
    {
      systemInstruction: { parts: [{ text: request.instructions }] },
      contents: request.history.map(({ role, content }, i) => ({
        role: role === 'assistant' ? 'model' : 'user',
        parts: [
          ...(request.image && i === request.history.length - 1 ? [{ inlineData: { mimeType: 'image/jpeg', data: request.image } }] : []),
          { text: content }
        ]
      })),
      ...(request.tools.length ? { tools: [{ functionDeclarations: request.tools.map(declare) }] } : {}),
      // Quick answers matter most in a spoken conversation.
      generationConfig: { maxOutputTokens: 8000, thinkingConfig: { thinkingLevel: THINKING[request.model] ?? 'low' } }
    }
  )
  let finished = ''
  for await (const data of readEvents(response)) {
    const piece = JSON.parse(data) as Piece
    if (piece.error) throw new GeminiError(piece.error.code ?? 500, piece.error)
    if (piece.promptFeedback?.blockReason) throw new Declined()
    const answer = piece.candidates?.[0]
    for (const part of answer?.content?.parts ?? []) {
      if (part.text && !part.thought) yield part.text
      if (part.functionCall?.name) yield { name: part.functionCall.name, input: part.functionCall.args }
    }
    finished = answer?.finishReason ?? finished
  }
  if (finished === '') throw new Unreachable('Gemini stopped part way through.')
  if (/CALL/.test(finished)) throw new Error('Gemini made a mistake. Please ask again.')
  if (!['STOP', 'MAX_TOKENS'].includes(finished)) throw new Declined()
}

/** Read the "data:" lines of an event stream. A line can arrive in several parts. */
async function* readEvents(response: Response): AsyncGenerator<string> {
  let waiting = ''
  const decoder = new TextDecoder()
  try {
    for await (const chunk of response.body!) {
      waiting += decoder.decode(chunk, { stream: true })
      const lines = waiting.split(/\r?\n/)
      waiting = lines.pop()!
      for (const line of lines) if (line.startsWith('data:')) yield line.slice(5)
    }
  } catch (error) {
    throw new Unreachable('The connection to Gemini was lost.', { cause: error })
  }
  if (waiting.startsWith('data:')) yield waiting.slice(5)
}

/** Null when the problem did not come from Gemini. */
export function explainGeminiError(error: unknown): string | null {
  if (error instanceof Unreachable) return 'JARVIS could not reach Gemini. Check your internet.'
  if (!(error instanceof GeminiError)) return null
  const { status, body } = error
  const details = body.details ?? []
  if (status === 401 || details.some((detail) => detail.reason === 'API_KEY_INVALID')) {
    return 'The AI key was not accepted. Check it in Settings.'
  }
  if (status === 403) return 'Google does not allow this key to use Gemini. Check the key in Google AI Studio.'
  if (status === 404) return 'This AI key cannot reach the chosen model. Try another in Settings.'
  if (status === 429) {
    const daily = details.some((detail) => detail.violations?.some(({ quotaId }) => quotaId?.includes('PerDay')))
    return daily
      ? "Today's free Gemini questions are used up. Pick another model in Settings, or try again tomorrow."
      : 'Gemini is getting questions too quickly, or the free limit was reached. Wait a minute and try again.'
  }
  if (status >= 500) return 'Gemini is having trouble. Try again shortly.'
  return null
}
