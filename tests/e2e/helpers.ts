import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron, expect, type ElectronApplication, type Page } from '@playwright/test'

const SHOTS = 'test-results/screens'

/** One running copy of the app with its own empty data folder. */
export class Jarvis {
  readonly data = mkdtempSync(join(tmpdir(), 'jarvis-e2e-'))
  /** Everything the stand-in for Windows was asked to do. */
  readonly handsLog = join(this.data, 'hands.log')
  app!: ElectronApplication
  page!: Page

  async launch(options: { args?: string[]; hear?: string; voice?: boolean; ai?: string } = {}): Promise<void> {
    const linux = process.platform === 'linux' ? ['--no-sandbox'] : []
    const sound = options.hear ? [`--use-file-for-fake-audio-capture=${resolve('tests/fixtures', options.hear)}%noloop`] : []
    this.app = await _electron.launch({
      args: ['.', ...linux, '--use-fake-device-for-media-stream', ...sound, ...(options.args ?? [])],
      env: {
        ...(process.env as Record<string, string>),
        JARVIS_USER_DATA: this.data,
        JARVIS_VOICE_DIR: options.voice ? resolve('.voice-cache') : join(this.data, 'voice'),
        JARVIS_HANDS: JSON.stringify([process.execPath, resolve('tests/fixtures/fake-hands.mjs'), this.handsLog]),
        JARVIS_FOLDERS: join(this.data, 'home'),
        JARVIS_AI_URL: options.ai ?? 'http://127.0.0.1:9'
      }
    })
    this.page = await this.app.firstWindow()
    await expect(this.page.getByRole('heading', { name: 'JARVIS', exact: true })).toBeVisible()
    if (process.platform === 'linux') await this.standInForWindowsEncryption()
  }

  /** The test machine has no keyring. Windows uses the real thing. */
  private async standInForWindowsEncryption(): Promise<void> {
    await this.app.evaluate(({ safeStorage }) => {
      safeStorage.isAsyncEncryptionAvailable = async () => true
      safeStorage.encryptStringAsync = async (text) => Buffer.from([...Buffer.from(text)].map((byte) => byte ^ 90))
      safeStorage.decryptStringAsync = async (data) => ({
        result: Buffer.from([...data].map((byte) => byte ^ 90)).toString(),
        shouldReEncrypt: false
      })
    })
  }

  handsDid(what: string): Record<string, unknown>[] {
    if (!existsSync(this.handsLog)) return []
    const lines = readFileSync(this.handsLog, 'utf8').trim().split('\n')
    return lines.map((line) => JSON.parse(line) as Record<string, unknown>).filter((request) => request['do'] === what)
  }

  windowState(): Promise<{ visible: boolean; onTop: boolean }> {
    return this.app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0]!
      return { visible: window.isVisible(), onTop: window.isAlwaysOnTop() }
    })
  }

  state() {
    return this.page.locator('.state-name')
  }

  async shot(name: string): Promise<void> {
    mkdirSync(SHOTS, { recursive: true })
    await this.page.screenshot({ path: `${SHOTS}/${name}.png` })
  }

  async finish(): Promise<void> {
    await this.app?.close()
    rmSync(this.data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

export interface AskedAi {
  model: string
  /** What the AI was told about itself and its memory. */
  system: string
  messages: { role: string; content: string }[]
  /** The picture of the screen, if one was sent. */
  image?: string
  tools?: unknown
}

export const CLAUDE_KEY = 'sk-ant-test-0123456789'
export const GEMINI_KEY = 'AQ.test-0123456789'

/** Stands in for both AI services. It speaks their streaming formats and records what it was asked. */
export async function startFakeAi(replies: (string | { tool: string; input: object }[])[]): Promise<{ url: string; asked: AskedAi[]; server: Server }> {
  const asked: AskedAi[] = []
  const server = createServer(async (request, response) => {
    const gemini = request.url!.startsWith('/v1beta/')
    const allowed = gemini
      ? request.headers['x-goog-api-key'] === GEMINI_KEY
      : request.headers.authorization === `Bearer ${CLAUDE_KEY}`
    if (!allowed) {
      response.writeHead(401, { 'content-type': 'application/json' })
      response.end(
        gemini
          ? '{"error":{"code":401,"message":"API key not valid.","status":"UNAUTHENTICATED"}}'
          : '{"type":"error","error":{"type":"authentication_error","message":"invalid key"}}'
      )
      return
    }
    if (request.method === 'GET') {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(
        gemini
          ? '{"name":"models/gemini-3.5-flash-lite"}'
          : '{"type":"model","id":"claude-opus-5-6","display_name":"Claude","created_at":"2026-01-01T00:00:00Z"}'
      )
      return
    }
    let body = ''
    for await (const chunk of request) body += chunk
    const question = gemini ? readGeminiQuestion(request.url!, body) : readClaudeQuestion(body)
    asked.push(question)
    const reply = replies[asked.length - 1] ?? 'No more replies.'
    const words = typeof reply === 'string' ? reply.split(/(?<= )/) : []
    const tools = typeof reply === 'string' ? [] : reply
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    const pause = (): Promise<void> => new Promise((done) => setTimeout(done, 15))
    if (gemini) {
      for (const [index, text] of words.entries()) {
        const finish = index === words.length - 1 ? { finishReason: 'STOP' } : {}
        response.write(`data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text }] }, ...finish }] })}\r\n\r\n`)
        await pause()
      }
      if (tools.length) {
        const parts = tools.map(({ tool, input }) => ({ functionCall: { name: tool, args: input } }))
        response.write(`data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }] })}\r\n\r\n`)
      }
      response.end()
      return
    }
    const send = (type: string, data: object): boolean =>
      response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`)
    send('message_start', {
      message: {
        id: 'msg_1', type: 'message', role: 'assistant', model: question.model, content: [],
        stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 }
      }
    })
    send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } })
    for (const word of words) {
      send('content_block_delta', { index: 0, delta: { type: 'text_delta', text: word } })
      await pause()
    }
    send('content_block_stop', { index: 0 })
    tools.forEach(({ tool, input }, i) => {
      const index = i + 1
      send('content_block_start', { index, content_block: { type: 'tool_use', id: `toolu_${index}`, name: tool, input: {} } })
      send('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(input) } })
      send('content_block_stop', { index })
    })
    send('message_delta', { delta: { stop_reason: tools.length ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 9 } })
    send('message_stop', {})
    response.end()
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked, server }
}

function readClaudeQuestion(body: string): AskedAi {
  const question = JSON.parse(body) as AskedAi
  for (const message of question.messages) {
    if (typeof message.content === 'string') continue
    const parts = message.content as { type: string; text?: string; source?: { data: string } }[]
    question.image = parts.find(({ type }) => type === 'image')!.source!.data
    message.content = parts.find(({ type }) => type === 'text')!.text!
  }
  return question
}

function readGeminiQuestion(url: string, body: string): AskedAi {
  const { contents, systemInstruction, tools } = JSON.parse(body) as { tools?: unknown; systemInstruction: { parts: { text: string }[] }; contents: { role: string; parts: { text?: string; inlineData?: { mimeType: string; data: string } }[] }[] }
  const image = contents.at(-1)!.parts.find((part) => part.inlineData)?.inlineData!.data
  return {
    model: /models\/([^:]+):streamGenerateContent/.exec(url)![1]!,
    system: systemInstruction.parts[0]!.text,
    messages: contents.map(({ role, parts }) => ({ role, content: parts.map((part) => part.text ?? '').join('') })),
    ...(image ? { image } : {}),
    tools
  }
}
