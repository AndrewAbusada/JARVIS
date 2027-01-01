import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Live } from '@shared/api'
import type { Plan } from '@shared/actions'
import type { ActionRequest } from '../../src/main/ai/actions'
import type { Prepared } from '../../src/main/hands'
import type { MemoryChange } from '@shared/memory'
import { installVoiceFiles, voiceFilesReady } from '../../src/main/voice/files'
import { VoiceSession, type Turn } from '../../src/main/voice/session'
import { isEcho, isGoodbye, patienceFor, SentenceSplitter, speakable, withoutWakePhrase } from '../../src/main/voice/text'
import { SpeechTracker } from '../../src/main/voice/tracker'

describe('spoken text', () => {
  it('splits a streamed reply into sentences without losing any of it', () => {
    const text = 'Dr. Smith paid $3.50 at example.com. Then he left! Was it late? Yes'
    const splitter = new SentenceSplitter()
    const pieces = [...text].flatMap((letter) => splitter.push(letter)).concat(splitter.flush())
    expect(pieces.map((p) => p.trim())).toEqual(['Dr. Smith paid $3.50 at example.com.', 'Then he left!', 'Was it late?', 'Yes'])
    expect(pieces.join('')).toBe(text)
  })
  it('starts early at a comma, but only for the first piece', () => {
    const splitter = new SentenceSplitter()
    expect(splitter.push('The meeting you asked about, ')).toEqual(['The meeting you asked about, '])
    expect(splitter.push('which had been moved to later, ')).toEqual([])
  })
  it('leaves out what should not be read aloud', () => {
    expect(speakable('**Bold** and [a page](https://x.com)\n- item `code`')).toBe('Bold and a page item code')
  })
  it('removes the wake phrase', () => {
    expect(withoutWakePhrase('Hey Jarvis, what time is it?')).toBe('what time is it?')
    expect(withoutWakePhrase('Hey, Jarvis.')).toBe('')
    expect(withoutWakePhrase('Hey there, how are you?')).toBe('Hey there, how are you?')
  })
  it('knows a goodbye from a request', () => {
    for (const yes of ['Stop.', 'Never mind.', "That's all, thanks".replace(', thanks', ''), 'Thank you, Jarvis.', 'Goodbye!']) {
      expect(isGoodbye(yes), yes).toBe(true)
    }
    for (const no of ['Stop at the shop on the way?', 'Thank you letter ideas', 'Cancel culture, explain it']) {
      expect(isGoodbye(no), no).toBe(false)
    }
  })
  it('recognises its own voice', () => {
    expect(isEcho('capital is Canberra', 'The capital is Canberra.')).toBe(true)
    expect(isEcho('wait, tell me a joke', 'The capital is Canberra.')).toBe(false)
  })
})

describe('speech tracker', () => {
  const frame = (value: number): Float32Array => new Float32Array(1600).fill(value)
  it('keeps the first syllables, drops long silence, and ends after a pause', () => {
    const tracker = new SpeechTracker()
    for (let i = 0; i < 40; i++) expect(tracker.push(frame(0), false)).toBeNull()
    expect(tracker.push(frame(0.5), true)).toBe('started')
    for (let i = 0; i < 7; i++) expect(tracker.push(frame(0), false)).toBeNull()
    expect(tracker.push(frame(0), false)).toBe('ended')
    expect(tracker.sound().length / 16000).toBeCloseTo(0.25 + 0.1 + 0.25, 1)
    tracker.reset()
    expect(tracker.active).toBe(false)
  })
  it('ends a sentence that never pauses', () => {
    const tracker = new SpeechTracker()
    let ended = false
    for (let i = 0; i < 500 && !ended; i++) ended = tracker.push(frame(0.5), true) === 'ended'
    expect(ended).toBe(true)
  })
  it('ends although quieter people keep talking, and does not start because of them', () => {
    const tracker = new SpeechTracker()
    for (let i = 0; i < 10; i++) tracker.push(frame(0.5), true)
    let waited = 0
    while (tracker.push(frame(0.03), true) !== 'ended' && waited < 50) waited++
    expect(waited).toBeLessThan(15)
    tracker.learn()
    tracker.reset()
    for (let i = 0; i < 50; i++) expect(tracker.push(frame(0.03), true)).toBeNull()
    expect(tracker.push(frame(0.4), true)).toBe('started')
  })
  it('waits longer when a sentence sounds unfinished', () => {
    expect(patienceFor('What time is it?')).toBeLessThan(patienceFor('What time'))
    expect(patienceFor('What time')).toBeLessThan(patienceFor('What time is it in, um,'))
  })
})

describe('conversation', () => {
  let log: string[]
  let saved: string[]
  let live: Live
  let asked: Turn[][]
  let session: VoiceSession
  let reply: (signal: AbortSignal) => AsyncIterable<string | MemoryChange | ActionRequest>
  let changes: MemoryChange[]
  let prepared: Prepared = { say: '' }
  let time: number
  const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0)
  const ask = async (text: string): Promise<void> => {
    session.hear({ type: 'wake' })
    session.hear({ type: 'utterance', text, overlapped: false })
    await settle()
  }

  beforeEach(() => {
    vi.useFakeTimers()
    log = []
    saved = []
    asked = []
    changes = []
    time = 1_000_000
    reply = async function* () {
      yield 'It is Canberra. '
      yield 'Not Sydney.'
    }
    let conversations = 0
    session = new VoiceSession(
      {
        setEars: (mode) => log.push(`ears:${mode}`),
        say: (turn, index, text) => log.push(`say:${turn}.${index}:${text}`),
        silence: () => log.push('silence'),
        duck: (quiet) => log.push(`duck:${quiet}`),
        cue: () => log.push('cue'),
        changeMemory: (change) => changes.push(change),
        prepare: async () => prepared,
        question: () => 'Should I open Spotify?',
        decline: (id, said) => log.push(`decline:${id}:${said}`),
        carryOut: async (id, answer) => {
          log.push(`do:${id}:${answer}`)
          return 'Opening Spotify.'
        },
        reply: (history, signal) => {
          asked.push(history)
          return reply(signal)
        },
        describeError: (error) => ({ source: 'ai', message: (error as Error).message }),
        startConversation: (title) => {
          log.push(`start:${title}`)
          return ++conversations
        },
        saveMessage: (id, role, content) => saved.push(`${id} ${role}: ${content}`),
        onActivity: (activity) => log.push(activity),
        onError: (error) => log.push(`error:${error.message}`),
        onLive: (value) => (live = structuredClone(value))
      },
      () => time
    )
    session.configure(true, true)
  })
  afterEach(() => vi.useRealTimers())

  it('goes from wake word to answer, then listens again, then rests', async () => {
    await ask('Hey Jarvis, what is the capital of Australia?')
    expect(log).toContain('start:What is the capital of Australia?')
    expect(log.filter((l) => l.startsWith('say'))).toEqual(['say:1.0:It is Canberra.', 'say:1.1:Not Sydney.'])
    session.chunkStarted(1, 0)
    expect(log.at(-1)).toBe('speaking')
    session.chunkEnded(1, 0)
    expect(saved).toHaveLength(1)
    session.chunkStarted(1, 1)
    session.chunkEnded(1, 1)
    expect(saved).toEqual(['1 user: What is the capital of Australia?', '1 assistant: It is Canberra. Not Sydney.'])
    expect(log.at(-1)).toBe('listening')
    await vi.advanceTimersByTimeAsync(8000)
    expect(log.at(-1)).toBe('idle')
    expect(log.at(-2)).toBe('ears:wake')
  })
  it('sends earlier messages with a follow-up, and starts fresh after a long gap', async () => {
    await ask('First question')
    session.chunkStarted(1, 1)
    session.chunkEnded(1, 1)
    session.hear({ type: 'utterance', text: 'And the second?', overlapped: false })
    await settle()
    expect(asked[1]!.map((m) => m.role)).toEqual(['user', 'assistant', 'user'])
    session.stop()
    time += 11 * 60 * 1000
    await ask('Much later')
    expect(asked[2]).toEqual([{ role: 'user', content: 'Much later' }])
  })
  it('keeps waiting when only the wake phrase was said', async () => {
    await ask('Hey Jarvis.')
    expect(asked).toHaveLength(0)
    expect(log.at(-1)).toBe('listening')
  })
  it('does not let background noise keep it listening', async () => {
    session.talk()
    for (let i = 0; i < 5; i++) {
      await vi.advanceTimersByTimeAsync(2000)
      time += 2000
      session.hear({ type: 'speech-started' })
      session.hear({ type: 'utterance', text: '', overlapped: false })
    }
    expect(log.at(-1)).toBe('idle')
  })
  it('hears a follow-up that began before JARVIS finished, but not its own last words', async () => {
    await ask('What is the capital of Australia?')
    session.chunkStarted(1, 0)
    session.chunkEnded(1, 0)
    session.chunkStarted(1, 1)
    session.chunkEnded(1, 1)
    session.hear({ type: 'utterance', text: 'Not Sydney.', overlapped: true })
    await settle()
    expect(asked).toHaveLength(1)
    session.hear({ type: 'utterance', text: 'Why not?', overlapped: true })
    await settle()
    expect(asked).toHaveLength(2)
    expect(live.timing).not.toBeNull()
  })
  it('keeps a sentence that ended just as it started listening', async () => {
    reply = async function* () {
      yield 'Canberra was planned by an architect. It is a quiet city.'
    }
    await ask('What is the capital of Australia?')
    session.chunkStarted(1, 0)
    session.hear({ type: 'interruption', text: 'Wait tell me about', finished: false })
    // Sent before the listening program knew that the reply was over.
    session.hear({ type: 'interruption', text: 'Wait, tell me about winter.', finished: true })
    await settle()
    expect(asked).toHaveLength(2)
    expect(asked[1]!.at(-1)!.content).toBe('Wait, tell me about winter.')
  })
  it('does not mistake its own last words for a question after a button press', async () => {
    reply = async function* () {
      yield 'Canberra was planned by an architect. It is a quiet city.'
    }
    await ask('What is the capital of Australia?')
    session.chunkStarted(1, 0)
    session.talk()
    session.hear({ type: 'interruption', text: 'Canberra was planned by an', finished: true })
    await settle()
    expect(asked).toHaveLength(1)
  })
  it('changes memory only after a yes', async () => {
    const suggestion: MemoryChange = { kind: 'add', content: 'You have a dog.' }
    reply = async function* () {
      yield 'Lovely.'
      yield suggestion
    }
    const say = async (text: string): Promise<void> => {
      session.hear({ type: 'wake' })
      session.hear({ type: 'utterance', text, overlapped: false })
      await settle()
    }
    await say('I have a dog')
    expect(live.messages.at(-1)!.content).toBe('Lovely. Should I remember this? You have a dog.')
    expect(live.suggestion).toEqual(suggestion)
    await say('No, thanks.')
    expect(live.suggestion).toBeNull()
    expect(changes).toEqual([])
    await say('I have a dog')
    await say('Yes, please.')
    expect(changes).toEqual([suggestion])
    // The answers were handled here, without the AI.
    expect(asked).toHaveLength(2)
    expect(live.messages.at(-1)!.content).toBe("Done. I'll remember that.")
    // A later yes means something else.
    await say('I have a dog')
    reply = async function* () {
      yield 'Rex.'
    }
    await say('What should I call it?')
    await say('Yes')
    expect(changes).toHaveLength(1)
    expect(asked).toHaveLength(5)
  })
  describe('acting on the computer', () => {
    const plan: Plan = { id: 4, title: 'Open Spotify?', steps: [{ text: 'Open Spotify', detail: '' }], choose: false, clickOnly: false, remember: 'Spotify' }
    const acted = (): string[] => log.filter((line) => /^(?:do|decline):/.test(line))
    const say = async (text: string): Promise<void> => {
      session.hear({ type: 'wake' })
      session.hear({ type: 'utterance', text, overlapped: false })
      await settle()
    }
    beforeEach(() => {
      prepared = { plan }
      reply = async function* () {
        yield { tool: 'open_app', input: { name: 'Spotify' } }
      }
    })
    it('says a reminder when free, and a yes after it does not approve an older plan', async () => {
      expect(session.announce('Reminder: Call Mom.')).toBe(true)
      await settle()
      expect(live.messages.at(-1)!.content).toBe('Reminder: Call Mom.')
      expect(log).toContain('start:Reminder')
      await say('Open Spotify')
      expect(session.announce('Reminder: Stretch.')).toBe(false)
      session.stop()
      expect(live.plan).toEqual(plan)
      expect(session.announce('Reminder: Stretch.')).toBe(true)
      await settle()
      await say('Yes.')
      expect(acted().filter((entry) => entry.startsWith('do:'))).toEqual([])
    })
    it('asks, then acts on a yes', async () => {
      await say('Open Spotify')
      expect(live.messages.at(-1)!.content).toBe('Should I open Spotify?')
      expect(live.plan).toEqual(plan)
      expect(acted()).toEqual([])
      await say('Yes.')
      expect(acted()).toEqual(['do:4:yes'])
      expect(live.plan).toBeNull()
      expect(live.messages.at(-1)!.content).toBe('Opening Spotify.')
      expect(asked).toHaveLength(1)
    })
    it('a no means no, and a yes after another question does not count', async () => {
      await say('Open Spotify')
      await say('No thanks')
      await say('Open Spotify')
      reply = async function* () {
        yield 'It is three.'
      }
      await say('What time is it?')
      await say('Yes')
      expect(acted()).toEqual(['decline:4:true'])
      // It can still be clicked for a while.
      expect(live.plan).toEqual(plan)
      await vi.advanceTimersByTimeAsync(2 * 60 * 1000)
      expect(live.plan).toBeNull()
      expect(acted()).toEqual(['decline:4:true', 'decline:4:false'])
    })
    it('a click approves only the plan on screen, and only once', async () => {
      await say('Open Spotify')
      session.decidePlan(3, 'yes')
      session.decidePlan(4, 'always')
      session.decidePlan(4, 'yes')
      await settle()
      expect(acted()).toEqual(['do:4:always'])
      expect(live.messages.at(-1)!.content).toBe('Opening Spotify.')
    })
    it('a spoken yes is not enough for important things, and old plans expire', async () => {
      prepared = { plan: { ...plan, clickOnly: true } }
      await say('Buy it')
      await say('Yes')
      expect(acted()).toEqual([])
      expect(live.messages.at(-1)!.content).toContain('click')
      time += 3 * 60 * 1000
      session.decidePlan(4, 'yes')
      await settle()
      expect(acted()).toEqual(['decline:4:false'])
    })
    it('lets you pick from a list by voice', async () => {
      prepared = { plan: { ...plan, choose: true, steps: [plan.steps[0]!, plan.steps[0]!] } }
      await say('Open my essay')
      await say('Yes')
      expect(acted()).toEqual([])
      await say('The second one')
      expect(acted()).toEqual(['do:4:1'])
    })
    it('acts straight away when that is allowed', async () => {
      prepared = { run: plan }
      await say('Open Spotify')
      expect(acted()).toEqual(['do:4:yes'])
      expect(live.plan).toBeNull()
    })
  })
  it('a click settles the suggestion on screen, but never a different one', async () => {
    const suggestion: MemoryChange = { kind: 'forget', id: 1, before: 'You have a dog.' }
    reply = async function* () {
      yield suggestion
    }
    await ask('Forget my dog')
    session.decide({ ...suggestion, id: 2 }, true)
    expect(changes).toEqual([])
    session.decide(suggestion, true)
    session.decide(suggestion, true)
    expect(changes).toEqual([suggestion])
  })
  it('stops for an interruption and saves only what was spoken', async () => {
    let signal: AbortSignal | undefined
    reply = async function* (given) {
      signal = given
      yield 'One is done. Two is not. '
      await new Promise(() => {})
    }
    await ask('Count for me')
    session.chunkStarted(1, 0)
    session.hear({ type: 'interruption', text: 'actually tell me a joke', finished: false })
    expect(signal!.aborted).toBe(true)
    expect(log).toContain('silence')
    expect(saved.at(-1)).toBe('1 assistant: One is done.')
    expect(live.hearing).toBe('actually tell me a joke')
    session.hear({ type: 'utterance', text: 'Actually tell me a joke.', overlapped: false })
    await settle()
    expect(asked[1]!.at(-1)!.content).toBe('Actually tell me a joke.')
  })
  it('does not interrupt itself, and gets loud again afterwards', async () => {
    await ask('Capital of Australia')
    session.chunkStarted(1, 0)
    session.hear({ type: 'interruption', text: 'It is Canberra', finished: false })
    session.hear({ type: 'interruption', text: 'It is Canberra', finished: true })
    expect(log.slice(-2)).toEqual(['duck:true', 'duck:false'])
    expect(log).not.toContain('silence')
  })
  it('"stop" ends a reply without asking the AI', async () => {
    await ask('Long story please')
    session.chunkStarted(1, 0)
    session.hear({ type: 'interruption', text: 'Stop.', finished: true })
    expect(asked).toHaveLength(1)
    expect(log.at(-1)).toBe('idle')
  })
  it('ignores sound that arrives late from a stopped reply', async () => {
    await ask('A question')
    session.stop()
    const before = saved.length
    session.chunkStarted(1, 0)
    session.chunkEnded(1, 1)
    expect(saved).toHaveLength(before)
    expect(live.messages.map((m) => m.role)).toEqual(['user'])
  })
  it('reports a failed answer and goes back to standby', async () => {
    reply = async function* () {
      throw new Error('no internet')
    }
    await ask('Hello there')
    expect(log.at(-1)).toBe('error:no internet')
    expect(log).toContain('idle')
  })
  it('muting stops listening but lets JARVIS finish speaking', async () => {
    await ask('A question')
    session.chunkStarted(1, 0)
    session.configure(false, true)
    expect(log.at(-1)).toBe('ears:off')
    expect(log).not.toContain('silence')
    session.chunkEnded(1, 1)
    expect(log.at(-1)).toBe('idle')
    expect(saved).toHaveLength(2)
  })
  it('does not add to a deleted conversation', async () => {
    await ask('A question')
    session.forget(1)
    expect(live.messages).toEqual([])
    await ask('Another')
    expect(saved.at(-1)).toBe('2 user: Another')
  })
})

describe('voice files', () => {
  let folder: string
  beforeEach(() => (folder = mkdtempSync(join(tmpdir(), 'jarvis-voice-'))))
  afterEach(() => rmSync(folder, { recursive: true, force: true }))

  function makeFile() {
    mkdirSync(join(folder, 'src/pack'), { recursive: true })
    writeFileSync(join(folder, 'src/pack/model.txt'), 'model')
    const archive = join(folder, 'src/pack.tar.bz2')
    const tar = process.platform === 'win32' ? 'C:\\Windows\\System32\\tar.exe' : 'tar'
    execFileSync(tar, ['-cjf', archive, '-C', join(folder, 'src'), 'pack'])
    const data = readFileSync(archive)
    const sha256 = createHash('sha256').update(data).digest('hex')
    return { file: { name: 'pack', url: 'https://x/pack.tar.bz2', sha256, bytes: data.length }, data }
  }

  it('downloads, checks and unpacks, and does not download twice', async () => {
    const { file, data } = makeFile()
    const fetcher = vi.fn(async () => new Response(data))
    const target = join(folder, 'voice')
    const progress: number[] = []
    await installVoiceFiles(target, (p) => progress.push(p), fetcher, [file])
    expect(readFileSync(join(target, 'pack/model.txt'), 'utf8')).toBe('model')
    expect(progress.at(-1)).toBe(1)
    expect(voiceFilesReady(target, [file])).toBe(true)
    await installVoiceFiles(target, () => {}, fetcher, [file])
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('refuses a file that was changed', async () => {
    const { file, data } = makeFile()
    const target = join(folder, 'voice')
    await expect(
      installVoiceFiles(target, () => {}, async () => new Response(data), [{ ...file, sha256: 'wrong' }])
    ).rejects.toThrow('damaged')
    expect(existsSync(join(target, 'pack'))).toBe(false)
  })
})
