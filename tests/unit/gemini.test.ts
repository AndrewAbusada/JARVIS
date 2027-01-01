import { createServer, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import type { MemoryChange } from '@shared/memory'
import { actionTools } from '../../src/main/ai/actions'
import { checkKey, describeAiError, looksLikeKey, streamReply } from '../../src/main/ai'
import type { Turn } from '../../src/main/voice/session'

let server: Server | undefined
afterEach(() => {
  server?.closeAllConnections()
  server?.close()
  server = undefined
})

/** Start a stand-in for Gemini and ask it something. */
async function ask(
  answer: (response: ServerResponse) => void,
  history: Turn[] = [{ role: 'user', content: 'Hello' }]
): Promise<{ text: string; problem: string; url: string; headers: Record<string, unknown>; body: any; changes: MemoryChange[] }> {
  const got = { text: '', problem: '', url: '', headers: {} as Record<string, unknown>, body: undefined as any, changes: [] as MemoryChange[] }
  server = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    Object.assign(got, { url: request.url, headers: request.headers, body: JSON.parse(body) })
    answer(response)
  })
  await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done))
  const baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const signal = new AbortController().signal
  try {
    for await (const text of streamReply({ apiKey: 'AQ.key', model: 'gemini-3.5-flash-lite', baseURL, history, signal, memories: [], actions: [] })) {
      if (typeof text === 'string') got.text += text
      else if ('kind' in text) got.changes.push(text)
    }
  } catch (error) {
    got.problem = describeAiError(error).message
  }
  return got
}

const event = (piece: object): string => `data: ${JSON.stringify(piece)}\r\n\r\n`
const says = (text: string, finishReason?: string): string => event({ candidates: [{ content: { parts: [{ text }] }, finishReason }] })
const refuses = (status: number, error: object) => (response: ServerResponse) => {
  response.writeHead(status, { 'content-type': 'application/json' })
  response.end(JSON.stringify({ error: { code: status, ...error } }))
}

describe('Gemini', () => {
  it('sends the conversation in the form Google expects, with the key kept out of the address', async () => {
    const got = await ask((response) => response.end(says('Hi.', 'STOP')), [
      { role: 'user', content: 'One' },
      { role: 'assistant', content: 'Two' },
      { role: 'user', content: 'Three' }
    ])
    expect(got.text).toBe('Hi.')
    expect(got.url).toBe('/v1beta/models/gemini-3.5-flash-lite:streamGenerateContent?alt=sse')
    expect(got.headers['x-goog-api-key']).toBe('AQ.key')
    expect(got.body.contents.map((turn: any) => [turn.role, turn.parts[0].text])).toEqual([['user', 'One'], ['model', 'Two'], ['user', 'Three']])
    expect(got.body.systemInstruction.parts[0].text).toContain('You are JARVIS')
  })
  it('puts together text that arrives cut in awkward places, and leaves out private thinking', async () => {
    const thinking = event({ candidates: [{ content: { parts: [{ text: 'Hmm', thought: true }] } }] })
    const bytes = Buffer.from(thinking + says('Café ') + says('☕ time.', 'STOP'))
    const got = await ask(async (response) => {
      for (let i = 0; i < bytes.length; i += 7) {
        response.write(bytes.subarray(i, i + 7))
        await new Promise((done) => setTimeout(done, 1))
      }
      response.end()
    })
    expect(got).toMatchObject({ text: 'Café ☕ time.', problem: '' })
  })
  it('passes on a memory suggestion', async () => {
    const functionCall = { name: 'suggest_memory_change', args: { action: 'add', text: 'You have a dog.' } }
    const got = await ask((response) =>
      response.end(says('Lovely.') + event({ candidates: [{ content: { parts: [{ functionCall }] }, finishReason: 'STOP' }] }))
    )
    expect(got).toMatchObject({ text: 'Lovely.', problem: '', changes: [{ kind: 'add', content: 'You have a dog.' }] })
    expect(got.body.tools[0].functionDeclarations[0].name).toBe('suggest_memory_change')
  })
  it('passes on actions, but only ones that were offered', async () => {
    const call = (name: string, args: object): object => ({ functionCall: { name, args } })
    const parts = [call('open_app', { name: 'Spotify' }), call('format_disk', {}), call('undo_move', {})]
    const server = createServer((request, response) => {
      request.resume().on('end', () => response.end(event({ candidates: [{ content: { parts }, finishReason: 'STOP' }] })))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const got: unknown[] = []
    const history = [{ role: 'user' as const, content: 'Hi' }]
    const signal = new AbortController().signal
    for await (const part of streamReply({ apiKey: 'k', model: 'gemini-3.5-flash-lite', baseURL, history, signal, memories: null, actions: actionTools(['apps', 'files'], []) })) got.push(part)
    server.close()
    expect(got).toEqual([{ tool: 'open_app', input: { name: 'Spotify' } }, { tool: 'undo_move', input: {} }])
  })
  it('tries again after a hiccup, but never after it began to answer', async () => {
    let tries = 0
    const got = await ask((response) => {
      if (++tries === 1) response.writeHead(503).end('{}')
      else response.end(says('Hello.') + event({ candidates: [{ finishReason: 'STOP' }] }))
    })
    expect(got).toMatchObject({ text: 'Hello.', problem: '' })
    server!.close()
    tries = 0
    const cut = await ask((response) => {
      tries++
      response.end(says('Hel'))
    })
    expect(cut.text).toBe('Hel')
    expect(cut.problem).toContain('could not reach')
    expect(tries).toBe(1)
  })
  it('explains problems in plain words', async () => {
    const quota = (quotaId: string): object => ({ details: [{ violations: [{ quotaId }] }] })
    const cases: [(response: ServerResponse) => void, string][] = [
      [refuses(400, { details: [{ reason: 'API_KEY_INVALID' }] }), 'was not accepted'],
      [refuses(401, {}), 'was not accepted'],
      [refuses(429, quota('GenerateRequestsPerDayPerProjectPerModel-FreeTier')), 'free Gemini questions are used up'],
      [refuses(429, quota('GenerateRequestsPerMinutePerProjectPerModel-FreeTier')), 'Wait a minute'],
      [refuses(503, {}), 'having trouble'],
      [(response) => response.end(event({ error: { code: 503 } })), 'having trouble'],
      [(response) => response.end(event({ promptFeedback: { blockReason: 'SAFETY' } })), 'declined'],
      [(response) => response.end(says('', 'SAFETY')), 'declined'],
      [(response) => response.end(says('Half an')), 'could not reach'],
      [(response) => response.destroy(), 'could not reach']
    ]
    for (const [answer, words] of cases) {
      expect((await ask(answer)).problem).toContain(words)
      server!.close()
    }
  })
  it('knows both kinds of Google key, and does not mix up services', () => {
    expect(looksLikeKey('gemini', 'AIzaSyA0123456789')).toBe(true)
    expect(looksLikeKey('gemini', 'AQ.Ab8RN6-0123456789')).toBe(true)
    expect(looksLikeKey('gemini', 'sk-ant-0123456789')).toBe(false)
    expect(looksLikeKey('claude', 'AIzaSyA0123456789')).toBe(false)
  })
  it('says when it cannot be reached while checking a key', async () => {
    const problem = await checkKey('AQ.key', 'gemini-3.5-flash-lite', 'http://127.0.0.1:9').catch((error) => describeAiError(error).message)
    expect(problem).toContain('could not reach Gemini')
  })
})
