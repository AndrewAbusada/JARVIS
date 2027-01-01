import type { Live, Message } from '@shared/api'
import type { Activity, AssistantError } from '@shared/assistant'
import type { Plan, PlanAnswer } from '@shared/actions'
import { approvalQuestion, type MemoryChange } from '@shared/memory'
import type { ActionRequest } from '../ai/actions'
import type { Prepared } from '../hands'
import type { EarsMode, FromEars } from './protocol'
import { hasWords, isEcho, isGoodbye, isNo, isYes, pickedFrom, SentenceSplitter, speakable, withoutWakePhrase } from './text'

/** How long JARVIS waits for you to speak before going back to standby. */
const LISTEN_MS = 8000
/** After this long without talking, the next question starts a new conversation. */
const CONVERSATION_MS = 10 * 60 * 1000
/** A plan left on screen is out of date after this long. */
const PLAN_MS = 2 * 60 * 1000
/** How much of the conversation the AI sees. */
const REMEMBERED_MESSAGES = 40

export type Turn = Pick<Message, 'role' | 'content'>

export interface SessionParts {
  setEars(mode: EarsMode, keep: boolean): void
  say(turn: number, index: number, text: string): void
  /** Stop making and playing speech. */
  silence(): void
  /** Lower JARVIS's voice while checking whether someone is talking over it. */
  duck(quiet: boolean): void
  /** A short sound that says "I'm listening". */
  cue(): void
  reply(history: Turn[], signal: AbortSignal): AsyncIterable<string | MemoryChange | ActionRequest>
  /** Only ever called after the person said yes. */
  changeMemory(change: MemoryChange): void
  /** Check what the AI wants to do, and whether the person has to be asked. */
  prepare(requests: ActionRequest[], signal: AbortSignal): Promise<Prepared>
  question(plan: Plan): string
  decline(id: number, said: boolean): void
  /** Only ever called for plans that were approved or are allowed. Returns what to say. */
  carryOut(id: number, answer: Exclude<PlanAnswer, 'no'>, signal: AbortSignal): Promise<string>
  describeError(error: unknown): AssistantError
  startConversation(title: string): number
  saveMessage(conversationId: number, role: Message['role'], content: string): void
  onActivity(activity: Activity): void
  onError(error: AssistantError): void
  onLive(live: Live): void
}

interface Reply {
  turn: number
  stop: AbortController
  /** Pieces of the reply in the order they are spoken. */
  pieces: string[]
  started: number
  ended: number
  complete: boolean
  /** False when the AI was not needed. */
  timed: boolean
  askedAt: number
  /** When the first words were ready to be spoken. */
  repliedAt: number
}

/** Runs the conversation: waiting, listening, thinking, speaking, and being interrupted. */
export class VoiceSession {
  private phase: 'waiting' | 'listening' | 'replying' = 'waiting'
  private hasMicrophone = false
  private wakeWord = true
  private timer: NodeJS.Timeout | null = null
  private current: Reply | null = null
  private turns = 0
  private conversationId: number | null = null
  private lastTalk = 0
  private history: (Turn & { id: string })[] = []
  private hearing = ''
  private messages = 0
  /** When to stop waiting for a question, however much noise there is. */
  private deadline = 0
  /** The end of the reply that just finished, which the microphone may still pick up. */
  private justSaid = ''
  private timing: Live['timing'] = null
  private suggestion: MemoryChange | null = null
  private plan: Plan | null = null
  private planMadeAt = 0
  private planTimer: NodeJS.Timeout | undefined
  /** What JARVIS just asked about, so the next words may be the answer. */
  private asked: 'memory' | 'plan' | null = null

  constructor(
    private readonly parts: SessionParts,
    private readonly now = Date.now
  ) {}

  /** Called when the microphone becomes available or goes away, and when the wake word is switched. */
  configure(hasMicrophone: boolean, wakeWord: boolean): void {
    if (hasMicrophone === this.hasMicrophone && wakeWord === this.wakeWord) return
    const regained = hasMicrophone && !this.hasMicrophone
    this.hasMicrophone = hasMicrophone
    this.wakeWord = wakeWord
    if (this.phase === 'replying') {
      if (!hasMicrophone) this.parts.setEars('off', false)
      else if (regained) this.parts.setEars('guard', false)
    } else if (this.phase === 'waiting' || !hasMicrophone) {
      this.wait()
    }
  }

  get live(): Live {
    return { messages: this.history, hearing: this.hearing, timing: this.timing, suggestion: this.suggestion, plan: this.plan }
  }

  /** Start listening because of the shortcut or the button. */
  talk(): void {
    if (!this.hasMicrophone) return
    this.interrupt()
    this.listen(false)
    this.parts.cue()
  }

  /** Say something nobody asked for, such as a reminder. False when JARVIS is busy, so try again later. */
  announce(text: string): boolean {
    if (this.phase !== 'waiting') return false
    // A "yes" after this is about the reminder, not about an older question.
    this.asked = null
    void this.answer(null, text, 'Reminder')
    return true
  }

  /** Stop whatever is happening and go back to standby. */
  stop(): void {
    this.interrupt()
    this.wait()
  }

  newConversation(): void {
    this.stop()
    this.conversationId = null
    this.history = []
    this.dropPlan(false)
    this.drop()
  }

  /** Settle the suggestion on screen with a click. */
  decide(suggestion: MemoryChange, accepted: boolean): void {
    // It may have been answered, or replaced by another one, a moment ago.
    if (JSON.stringify(suggestion) !== JSON.stringify(this.suggestion)) return
    this.settle(accepted)
  }

  /** Answer the plan on screen with a click. */
  decidePlan(id: number, answer: PlanAnswer): void {
    const plan = this.plan
    if (!plan || plan.id !== id) return
    if (answer === 'no') {
      this.interrupt()
      this.dropPlan(true)
      if (this.phase === 'replying') this.wait()
      return
    }
    if (plan.choose ? typeof answer !== 'number' || !plan.steps[answer] : typeof answer === 'number') return
    this.interrupt()
    this.carryOut(plan, answer, null)
  }

  private carryOut(plan: Plan, answer: Exclude<PlanAnswer, 'no'>, request: string | null): void {
    const expired = this.now() - this.planMadeAt > PLAN_MS
    if (expired) this.dropPlan(false)
    this.plan = null
    this.asked = null
    void this.answer(request, expired ? 'That was a while ago, so please ask me again.' : (signal) => this.parts.carryOut(plan.id, answer, signal))
  }

  /** Take back what JARVIS wanted to do. */
  private dropPlan(said: boolean): void {
    if (this.plan) this.parts.decline(this.plan.id, said)
    this.plan = null
    if (this.asked === 'plan') this.asked = null
    this.publish()
  }

  /** Withdraw the suggestion without changing anything. */
  drop(): void {
    this.suggestion = null
    if (this.asked === 'memory') this.asked = null
    this.publish()
  }

  private settle(accepted: boolean): string {
    const change = this.suggestion!
    if (accepted) this.parts.changeMemory(change)
    this.drop()
    if (!accepted) return change.kind === 'forget' ? "Okay, I'll keep it." : "Okay, I won't save it."
    return change.kind === 'forget' ? "Done. I've forgotten it." : "Done. I'll remember that."
  }

  /** The conversation was deleted from history, so do not add to it. */
  forget(conversationId: number | 'all'): void {
    if (this.conversationId !== null && (conversationId === 'all' || conversationId === this.conversationId)) {
      this.newConversation()
    }
  }

  hear(event: FromEars): void {
    if (!this.hasMicrophone) return
    switch (event.type) {
      case 'wake':
        this.interrupt()
        this.listen(true)
        this.parts.cue()
        break
      case 'speech-started':
        if (this.phase === 'listening') this.clearTimer()
        break
      case 'partial':
        if (this.phase !== 'listening') break
        this.clearTimer()
        this.hearing = withoutWakePhrase(event.text)
        this.publish()
        break
      case 'utterance':
        if (this.phase === 'listening') this.heard(event.overlapped && isEcho(event.text, this.justSaid) ? '' : event.text)
        break
      case 'interruption':
        // The sentence can end just as we start listening. It is then the question, not an interruption.
        if (this.phase !== 'listening') this.consider(event.text, event.finished)
        else if (event.finished) this.heard(isEcho(event.text, this.justSaid) ? '' : event.text)
        break
    }
  }

  chunkStarted(turn: number, index: number): void {
    if (this.current?.turn !== turn) return
    if (index === 0 && this.current.timed) this.timing = { ai: this.current.repliedAt - this.current.askedAt, voice: this.now() - this.current.repliedAt }
    this.current.started = Math.max(this.current.started, index + 1)
    this.parts.onActivity('speaking')
  }

  chunkEnded(turn: number, index: number): void {
    if (this.current?.turn !== turn) return
    this.current.ended = Math.max(this.current.ended, index + 1)
    this.finishIfDone(this.current)
  }

  private heard(text: string): void {
    this.hearing = ''
    const words = withoutWakePhrase(text)
    const request = words.charAt(0).toUpperCase() + words.slice(1)
    const { asked, plan } = this
    if (hasWords(request)) this.asked = null
    if (!hasWords(request)) {
      // Only the wake phrase, or a noise. Keep waiting for the question, but never longer because of noise.
      this.listen(false, hasWords(text))
    } else if (asked === 'plan' && plan && this.answersPlan(plan, request)) {
      // Dealt with.
    } else if (asked === 'memory' && this.suggestion && (isYes(request) || isNo(request))) {
      void this.answer(request, this.settle(isYes(request)))
    } else if (isGoodbye(request)) {
      this.wait()
    } else {
      // A later "yes" could mean anything, but the card stays for a click: this may only have been the TV.
      void this.answer(request)
    }
    this.publish()
  }

  /** Whether these words settle the plan JARVIS just asked about. */
  private answersPlan(plan: Plan, request: string): boolean {
    const picked = plan.choose ? pickedFrom(request, plan.steps.length) : null
    if (picked !== null) this.carryOut(plan, picked, request)
    else if (isNo(request)) {
      this.dropPlan(true)
      void this.answer(request, "Okay, I won't.")
    } else if (!isYes(request)) return false
    else if (plan.choose || plan.clickOnly) {
      void this.answer(request, plan.choose ? 'Which one? You can say first, second, and so on, or click it.' : 'That one needs a click on the card, to be safe.')
      this.asked = 'plan'
    } else this.carryOut(plan, 'yes', request)
    return true
  }

  /** Decide whether a sound during a reply is a person, or JARVIS's own voice coming back. */
  private consider(text: string, finished: boolean): void {
    if (this.phase !== 'replying' || !this.current) return
    const spoken = this.current.pieces.slice(0, this.current.started + 1).join(' ')
    if (!hasWords(text) || isEcho(text, spoken)) {
      this.parts.duck(!finished && hasWords(text))
      return
    }
    this.interrupt()
    // Already known to be a person, even if they use some of the same words.
    this.justSaid = ''
    if (finished) {
      this.phase = 'listening'
      this.heard(text)
    } else {
      this.listen(true)
      this.clearTimer()
      this.hearing = withoutWakePhrase(text)
      this.publish()
    }
  }

  private listen(keepSound: boolean, fresh = true): void {
    if (!this.hasMicrophone) return this.wait()
    if (fresh) this.deadline = this.now() + LISTEN_MS
    const left = this.deadline - this.now()
    if (left <= 0) return this.wait()
    this.phase = 'listening'
    this.parts.setEars('listen', keepSound)
    this.parts.onActivity('listening')
    this.clearTimer()
    this.timer = setTimeout(() => this.wait(), left)
  }

  private wait(): void {
    this.clearTimer()
    this.phase = 'waiting'
    this.hearing = ''
    this.parts.setEars(this.hasMicrophone && this.wakeWord ? 'wake' : 'off', false)
    this.parts.onActivity('idle')
    this.publish()
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  /** Answer with the AI, or with words that are already decided. */
  private async answer(request: string | null, decided?: string | ((signal: AbortSignal) => Promise<string>), title = 'Approved on screen'): Promise<void> {
    this.clearTimer()
    this.phase = 'replying'
    if (this.conversationId !== null && this.now() - this.lastTalk > CONVERSATION_MS) {
      this.conversationId = null
      this.history = []
      this.suggestion = null
    }
    this.conversationId ??= this.parts.startConversation(titleFrom(request ?? title))
    this.lastTalk = this.now()
    // A click has no words.
    if (request !== null) {
      this.add('user', request)
      this.parts.saveMessage(this.conversationId, 'user', request)
    }
    this.parts.setEars(this.hasMicrophone ? 'guard' : 'off', false)
    this.parts.onActivity('thinking')

    const reply: Reply = {
      turn: ++this.turns,
      stop: new AbortController(),
      pieces: [],
      started: 0,
      ended: 0,
      complete: false,
      timed: decided === undefined,
      askedAt: this.now(),
      repliedAt: 0
    }
    this.current = reply
    const past = this.history.slice(-REMEMBERED_MESSAGES)
    // A conversation sent to the AI has to begin with something the person said.
    while (past[0]?.role === 'assistant') past.shift()
    const splitter = new SentenceSplitter()
    const speak = (pieces: string[]): void => {
      for (const piece of pieces) {
        const words = speakable(piece)
        const index = reply.pieces.length
        // Joined to the piece before, so that nothing is lost from the saved text.
        if (!hasWords(words) && index > 0) reply.pieces[index - 1] += piece
        else if (hasWords(words)) {
          if (index === 0) reply.repliedAt = this.now()
          reply.pieces.push(piece)
          this.parts.say(reply.turn, index, words)
        }
      }
    }

    try {
      let shown: { content: string } | null = null
      const write = (text: string): void => {
        shown ??= this.add('assistant', '')
        shown.content += text
        this.publish()
        speak(splitter.push(text))
      }
      const source = decided
        ? [typeof decided === 'string' ? decided : await decided(reply.stop.signal)]
        : this.parts.reply(takingTurns(past), reply.stop.signal)
      let suggestion: MemoryChange | null = null
      const requests: ActionRequest[] = []
      for await (const part of source) {
        if (this.current !== reply) return
        if (typeof part === 'string') write(part)
        else if ('tool' in part) requests.push(part)
        else suggestion = part
      }
      if (this.current !== reply) return
      const add = (text: string): void => write(`${shown === null ? '' : ' '}${text}`)
      if (requests.length > 0) {
        // Only the newest request can be approved.
        this.dropPlan(false)
        const prepared = await this.parts.prepare(requests, reply.stop.signal)
        if (this.current !== reply) return
        if ('say' in prepared) add(prepared.say)
        else if ('run' in prepared) {
          const said = await this.parts.carryOut(prepared.run.id, 'yes', reply.stop.signal)
          if (this.current !== reply) return
          add(said)
        } else {
          this.plan = prepared.plan
          this.planMadeAt = this.now()
          clearTimeout(this.planTimer)
          this.planTimer = setTimeout(() => this.plan === prepared.plan && this.dropPlan(false), PLAN_MS)
          this.asked = 'plan'
          add(this.parts.question(prepared.plan))
        }
      }
      if (suggestion) {
        this.suggestion = suggestion
        // One question at a time. This one can still be answered with a click.
        if (this.plan === null) {
          this.asked = 'memory'
          add(approvalQuestion(suggestion))
        }
      }
      speak(splitter.flush())
      if (reply.pieces.length === 0) throw new Error('The AI sent an empty reply.')
      reply.complete = true
      this.finishIfDone(reply)
    } catch (error) {
      if (this.current !== reply) return
      this.interrupt()
      this.wait()
      this.parts.onError(this.parts.describeError(error))
    }
  }

  private finishIfDone(reply: Reply): void {
    if (!reply.complete || reply.ended < reply.pieces.length) return
    this.current = null
    this.justSaid = reply.pieces.slice(-2).join('')
    this.keepReply(reply.pieces.join(''))
    // You may already be asking the next question.
    this.listen(true)
  }

  /** Stop a reply part way. Only what was actually spoken is kept. */
  private interrupt(): void {
    const reply = this.current
    if (!reply) return
    this.current = null
    reply.stop.abort()
    this.parts.silence()
    this.parts.duck(false)
    this.justSaid = reply.pieces.slice(0, reply.started + 1).slice(-2).join('')
    const spoken = reply.pieces.slice(0, reply.started).join('')
    const last = this.history.at(-1)
    if (last?.role !== 'assistant') return
    if (spoken.trim()) this.keepReply(spoken)
    else this.history = this.history.slice(0, -1)
    this.publish()
  }

  private keepReply(text: string): void {
    const content = text.trim()
    const last = this.history.at(-1)
    if (last?.role === 'assistant') last.content = content
    this.lastTalk = this.now()
    if (this.conversationId !== null) this.parts.saveMessage(this.conversationId, 'assistant', content)
    this.publish()
  }

  private add(role: Message['role'], content: string): { content: string } {
    const message = { id: `live-${++this.messages}`, role, content }
    this.history = [...this.history, message]
    this.publish()
    return message
  }

  private publish(): void {
    this.parts.onLive(this.live)
  }
}

/** The AI expects both sides to take turns, but a click or an interruption can leave two in a row. */
function takingTurns(messages: Turn[]): Turn[] {
  const turns: Turn[] = []
  for (const { role, content } of messages) {
    const last = turns.at(-1)
    if (last?.role === role) last.content += `\n${content}`
    else turns.push({ role, content })
  }
  return turns
}

function titleFrom(request: string): string {
  const title = request.replace(/\s+/g, ' ')
  return title.length <= 60 ? title : `${title.slice(0, 57).trimEnd()}...`
}
