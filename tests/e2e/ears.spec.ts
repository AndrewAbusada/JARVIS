import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import type { FromEars, ToEars } from '../../src/main/voice/protocol'

const RATE = 16000
const FRAME = 512
const load = createRequire(resolve('package.json'))
const { readWave } = load('sherpa-onnx-node') as { readWave(path: string): { samples: Float32Array } }
const clip = (name: string): Float32Array => readWave(resolve('tests/fixtures', name)).samples
const loudness = (x: Float32Array): number => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length)

const port = new EventEmitter() as EventEmitter & { postMessage(event: FromEars): void }
let told: FromEars[] = []
port.postMessage = (event) => told.push(event)
const send = (data: ToEars): boolean => port.emit('message', { data })

test.beforeAll(() => {
  // Run the real listening program here, without the rest of the app.
  Object.assign(process, { parentPort: port })
  load(resolve('out/main/ears.js'))
  send({ type: 'start', folder: resolve('.voice-cache') })
})

/** Say something one second in, then wait. Returns what was heard, and how long after the last word. */
function hear(words: Float32Array, background?: Float32Array): { text: string; delay: number } {
  const sound = new Float32Array(10 * RATE)
  if (background) {
    // About a seventh as loud as the person, like a television across the room.
    const gain = (loudness(words) / loudness(background)) * 0.14
    sound.forEach((_, i) => (sound[i] = background[i % background.length]! * gain))
  }
  words.forEach((value, i) => (sound[RATE + i]! += value))
  const end = RATE + words.findLastIndex((value) => Math.abs(value) > 0.01)
  told = []
  for (let at = 0; at + FRAME <= sound.length; at += FRAME) {
    send({ type: 'audio', samples: sound.slice(at, at + FRAME) })
    const heard = told.find((event) => event.type === 'utterance')
    if (heard) return { text: heard.text, delay: (at + FRAME - end) / RATE }
  }
  return { text: 'JARVIS never noticed that the person stopped', delay: Infinity }
}

test('understands short questions, and notices quickly when you stop', () => {
  for (const [name, words] of [['short-question.wav', 'tell me more'], ['follow-up.wav', 'what about the one in new zealand']] as const) {
    send({ type: 'mode', mode: 'off', keep: false })
    send({ type: 'mode', mode: 'listen', keep: false })
    const { text, delay } = hear(clip(name))
    expect(text.toLowerCase()).toContain(words)
    expect(delay).toBeLessThan(1.1)
  }
})

test('leaves out quieter voices in the room', () => {
  send({ type: 'mode', mode: 'off', keep: false })
  send({ type: 'mode', mode: 'listen', keep: false })
  hear(clip('follow-up.wav'))
  const { text, delay } = hear(clip('follow-up.wav'), clip('other-people.wav'))
  expect(text.toLowerCase()).toContain('what about the one in new zealand')
  expect(text.toLowerCase()).not.toContain('milk')
  expect(delay).toBeLessThan(1.6)
})

test('keeps the start of a question asked while JARVIS is finishing', () => {
  send({ type: 'mode', mode: 'guard', keep: false })
  const words = clip('follow-up.wav')
  const sound = new Float32Array(5 * RATE)
  sound.set(words, RATE)
  told = []
  for (let at = 0; at + FRAME <= sound.length; at += FRAME) {
    if (at === FRAME * 50) send({ type: 'mode', mode: 'listen', keep: true })
    send({ type: 'audio', samples: sound.slice(at, at + FRAME) })
  }
  const heard = told.find((event) => event.type === 'utterance')
  expect(heard).toMatchObject({ overlapped: true })
  expect(heard!.text.toLowerCase()).toContain('what about the one in new zealand')
})
