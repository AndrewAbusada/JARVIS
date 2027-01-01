import { execFile } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { ControlData, Level, Plan, PlanAnswer, Power } from '@shared/actions'
import { checkPlanItem, DAY_NAMES, dateKey, readPlanItem, sayDays, sayTime, type NewPlanItem, type PlanItem } from '@shared/planner'
import { MOST_REMINDERS, REPEATS, sayDuration, sayWhen, type Reminder } from '@shared/reminders'
import type { ActionRequest } from '../ai/actions'
import type { Database } from '../database'
import { describeTidy, findFiles, FOLDERS, moveFiles, planTidy, undoMoves, whereIs, type FolderName, type Folders, type Move } from './files'
import { Problem, type Helper, type OpenWindow } from './helper'
import { isConsequential, isSensitive, isSensitiveWindow, matchApp, readKeys, readSite, showsSecrets } from './policy'

interface App {
  id: string
  name: string
}

interface Step {
  power: Power
  /** Completes "Should I ...?" and is read aloud. It never holds names found on this computer, because the AI sees what was said. */
  ask: string
  /** Shown on the card and in the activity list, and never sent anywhere. */
  text: string
  detail?: string
  /** Ask even when this kind of action is allowed. */
  always?: boolean
  clickOnly?: boolean
  app?: App
  /** Does it. Returns what to say, and moves that can be undone. */
  run(signal: AbortSignal): Promise<{ say: string; detail?: string; undo?: Move[]; failed?: boolean }>
}

/** A reason not to act, in words for the person. */
class Refusal extends Error {}

export type Prepared = { say: string } | { plan: Plan } | { run: Plan }

export interface HandsParts {
  /** Null when this computer is not running Windows. */
  helper: Pick<Helper, 'ask' | 'close'> | null
  folders: Folders
  database: Pick<Database, 'logAction' | 'markUndone' | 'lastMoves' | 'movesOf' | 'listCommands' | 'listApprovedApps' | 'approveApp'>
  level(power: Power): Level
  openSite(url: string): Promise<void>
  /** Returns a problem, or an empty text. */
  openPath(path: string): Promise<string>
  /** Choose the screen the person is using now. What it returns takes one picture, has the AI answer, and throws a problem in words. */
  lookAtScreen(): { company: string; look(question: string, signal: AbortSignal): Promise<string> }
  reminders: { list(): Reminder[]; add(reminder: Omit<Reminder, 'id'>): void; remove(id: number): void }
  planner: { list(): PlanItem[]; add(item: NewPlanItem): void; remove(id: number): void; check(id: number, doneOn: string): void }
  /** Look something up and have the AI answer from it. Throws a problem in words. */
  lookUp(what: 'weather' | 'news' | 'scores', details: { about: string; league: string }, question: string, signal: AbortSignal): Promise<string>
  changed(): void
}

const MOST_STEPS = 6
const MOST_CHOICES = 5
const LONGEST_TEXT = 4000
const COMMAND_MS = 60_000

const PROBLEMS: Record<string, string> = {
  canceled: 'Stopped.',
  slow: 'Windows took too long to answer, so I stopped.',
  'window-gone': 'That window is no longer open.',
  'not-in-front': "I couldn't bring that window to the front.",
  interrupted: 'Another window came up, so I stopped typing.',
  administrator: 'That program runs as administrator, and Windows keeps me out of it.',
  'password-box': "That's a password box. I leave those to you.",
  blocked: 'Windows blocked that.',
  'not-found': "I couldn't find that in the window in front.",
  several: "There's more than one of those, so I'm not sure which you mean.",
  changed: 'The window changed, so I left it alone.',
  covered: 'Something is covering it, so I left it alone.',
  'no-app': "I couldn't open that program."
}
const explain = (error: unknown): string =>
  error instanceof Refusal ? error.message : ((error instanceof Problem && PROBLEMS[error.code]) || 'That did not work.')

const sleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const stop = (): void => {
      clearTimeout(timer)
      reject(new Problem('canceled'))
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop)
      resolve()
    }, ms)
    if (signal.aborted) stop()
    else signal.addEventListener('abort', stop, { once: true })
  })

const join2 = (parts: string[]): string => (parts.length < 2 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`)
const words = (value: unknown, longest = 200): string => (typeof value === 'string' ? value.trim().slice(0, longest) : '')
const folderName = (value: unknown): FolderName | null => FOLDERS.find((name) => name === value) ?? null

/** Turns what the AI asks for into checked steps, asks the person where needed, and carries them out. */
export class Hands {
  private count = 0
  private pending: { plan: Plan; steps: Step[] } | null = null
  private apps: { list: App[]; at: number } | null = null

  constructor(private readonly parts: HandsParts) {}

  /** The kinds of action the AI may ask for right now. */
  get powers(): Power[] {
    const possible: Power[] = this.parts.helper ? ['apps', 'sites', 'files', 'input', 'screen', 'reminders', 'planner', 'live', 'sound', 'commands'] : ['sites', 'files', 'screen', 'reminders', 'planner', 'live']
    return possible.filter((power) => this.parts.level(power) !== 'off')
  }

  async prepare(requests: ActionRequest[], signal: AbortSignal): Promise<Prepared> {
    this.pending = null
    if (requests.length > MOST_STEPS) return { say: "That's too many steps at once. Let's do it in smaller parts." }
    const steps: Step[] = []
    let choices: Step[] | null = null
    try {
      for (const request of requests) {
        const found = await this.read(request, steps.length > 0, signal)
        if (found.length > 1 && requests.length > 1) throw new Refusal("I found several files that fit. Ask me for the file by itself, and you can pick.")
        if (found.length > 1) choices = found
        else steps.push(found[0]!)
      }
    } catch (error) {
      if (!(error instanceof Refusal || error instanceof Problem)) console.error('An action could not be prepared', error)
      return { say: explain(error) }
    }
    const all = choices ?? steps
    const approved = this.parts.database.listApprovedApps()
    const asks = all.some((step) => step.always || (this.parts.level(step.power) !== 'allow' && !approved.some((app) => app.id === step.app?.id)))
    const plan: Plan = {
      id: ++this.count,
      title: choices
        ? `Which one should I ${choices[0]!.ask.replace(/ (?:it|this).*/, '')}?`
        : all.length > 1
          ? 'Should I do these?'
          : `${all[0]!.text}?`,
      steps: all.map(({ text, detail }) => ({ text, detail: detail ?? '' })),
      choose: choices !== null,
      clickOnly: all.some((step) => step.clickOnly),
      remember: all.length === 1 && all[0]!.app && !all[0]!.always ? all[0]!.app.name : ''
    }
    this.pending = { plan, steps: all }
    return choices || asks ? { plan } : { run: plan }
  }

  /** What JARVIS says when it asks. */
  question(plan: Plan): string {
    const steps = this.pending?.plan.id === plan.id ? this.pending.steps : []
    if (plan.choose) return `I found ${plan.steps.length === MOST_CHOICES ? 'a few' : plan.steps.length}. They're on your screen. Which one?`
    return `Should I ${join2(steps.map(({ ask }) => ask))}?${plan.clickOnly ? ' Please click to confirm this one.' : ''}`
  }

  /** The person said no, or moved on to something else. */
  decline(id: number, said: boolean): void {
    if (this.pending?.plan.id !== id) return
    const { steps, plan } = this.pending
    this.pending = null
    if (!said) return
    for (const step of plan.choose ? [] : steps) this.log(step, 'declined')
    this.parts.changed()
  }

  /** Do what was approved, one step at a time, and stop at the first problem. Returns what to say. */
  async carryOut(id: number, answer: Exclude<PlanAnswer, 'no'>, signal: AbortSignal): Promise<string> {
    if (this.pending?.plan.id !== id) return 'That has expired. Ask me again.'
    const { plan, steps } = this.pending
    this.pending = null
    const chosen = plan.choose ? steps.slice(Number(answer), Number(answer) + 1) : steps
    if (answer === 'always' && plan.remember) this.parts.database.approveApp(steps[0]!.app!.id, steps[0]!.app!.name)
    const said: string[] = []
    for (const [i, step] of chosen.entries()) {
      try {
        if (signal.aborted) throw new Problem('canceled')
        const { say, detail, undo, failed } = await step.run(signal)
        this.log(step, failed ? 'failed' : 'done', detail, undo)
        said.push(say)
        if (failed) break
      } catch (error) {
        if (!(error instanceof Problem || error instanceof Refusal)) console.error('An action failed', error)
        const reason = explain(error)
        this.log(step, 'failed', error instanceof Problem && error.detail ? `${reason} ${error.detail}` : reason)
        said.push(i > 0 ? `I did the first ${i === 1 ? 'step' : `${i} steps`}. ${reason}` : reason)
        this.parts.changed()
        return said.at(-1)!
      }
    }
    this.parts.changed()
    if (said.length === 1) return said[0]!
    // These are answers, which must not get lost.
    const answers = said.filter((_, i) => ['screen', 'live', 'reminders', 'planner'].includes(chosen[i]!.power))
    return answers.length ? answers.join(' ') : 'All done.'
  }

  async undo(logId: number): Promise<string> {
    const moves = this.parts.database.movesOf(logId)
    if (!moves) return "There's nothing to put back."
    const { failed } = await undoMoves(moves)
    this.parts.database.markUndone(logId)
    this.parts.changed()
    return failed === 0 ? "They're back where they were." : `I put back all but ${failed}. ${failed === 1 ? 'That one was' : 'Those were'} moved or deleted since.`
  }

  /** Get the list of programs early, because Windows takes a moment to make it. */
  warmUp(): void {
    if (this.parts.helper && this.parts.level('apps') !== 'off') void this.listApps().catch(() => {})
  }

  close(): void {
    this.parts.helper?.close()
  }

  private log(step: Step, outcome: 'done' | 'failed' | 'declined', detail = step.detail ?? '', undo?: Move[]): void {
    this.parts.database.logAction({ text: step.text, detail: detail.slice(0, 600), outcome, undo: undo?.length ? undo : null })
  }

  private get helper(): NonNullable<HandsParts['helper']> {
    if (!this.parts.helper) throw new Refusal('I can only do that on Windows.')
    return this.parts.helper
  }

  private async listApps(): Promise<App[]> {
    // Newly installed programs show up within a few minutes.
    if (!this.apps || Date.now() - this.apps.at > 5 * 60_000) this.apps = { list: await this.helper.ask<App[]>('apps'), at: Date.now() }
    return this.apps.list
  }

  /** Check one request. Several steps means the person has to pick one. */
  private async read({ tool, input }: ActionRequest, hasEarlierStep: boolean, signal: AbortSignal): Promise<Step[]> {
    const need = (power: Power): void => {
      if (!this.powers.includes(power)) throw new Refusal('That is turned off. You can change it in the Control tab.')
    }
    switch (tool) {
      case 'open_app':
        need('apps')
        return [await this.openApp(words(input['name']))]
      case 'close_app':
        need('apps')
        return [await this.closeApp(words(input['name']))]
      case 'open_website': {
        need('sites')
        const url = readSite(words(input['url'], 2001))
        if (!url) throw new Refusal("That doesn't look like a safe web address.")
        const site = new URL(url).hostname.replace(/^www\./, '')
        return [{
          power: 'sites', ask: `open ${site}`, text: `Open ${site}`, detail: url,
          run: async () => {
            await this.parts.openSite(url)
            return { say: `Opening ${site}.` }
          }
        }]
      }
      case 'open_file':
        need('files')
        return (await this.find(input, signal)).slice(0, MOST_CHOICES).map((path) => this.openFile(path))
      case 'move_file':
        need('files')
        return this.moveFile(input, signal)
      case 'tidy_folder':
        need('files')
        return [await this.tidy(folderName(input['folder']))]
      case 'undo_move': {
        need('files')
        const last = this.parts.database.lastMoves()
        if (last === null) throw new Refusal("I haven't moved anything that I can put back.")
        return [{ power: 'files', always: true, ask: 'put those files back', text: 'Put the moved files back', run: async () => ({ say: await this.undo(last) }) }]
      }
      case 'type_text': {
        need('input')
        const typed = typeof input['text'] === 'string' ? input['text'].replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n\t]/gu, '') : ''
        if (!typed.trim()) throw new Refusal("I'm not sure what to type.")
        if (typed.length > LONGEST_TEXT) throw new Refusal("That's too long for me to type in one go.")
        return [await this.inWindow(hasEarlierStep, signal, 'type this', 'Type', typed, async (window, runSignal) => {
          await this.helper.ask('type', { window, text: typed }, runSignal, 20_000 + typed.length * 40)
          return 'Typed.'
        })]
      }
      case 'press_keys': {
        need('input')
        const keys = readKeys(words(input['keys']))
        if (!keys) throw new Refusal("That's not a key combination I'm allowed to use.")
        const name = keys.map((key) => key[0]!.toUpperCase() + key.slice(1)).join(' + ')
        return [await this.inWindow(hasEarlierStep, signal, `press ${name.replaceAll(' + ', ' ')}`, `Press ${name}`, '', async (window, runSignal) => {
          await this.helper.ask('press', { window, keys }, runSignal)
          return 'Done.'
        })]
      }
      case 'click':
        need('input')
        return [await this.click(words(input['name']), hasEarlierStep, signal)]
      case 'look_at_screen':
        need('screen')
        // What is on screen after other steps can't be known when the person is asked.
        if (hasEarlierStep) throw new Refusal('Ask me to look once the screen shows what you mean.')
        return [await this.look(words(input['question'], 1000) || 'What is on my screen?')]
      case 'get_weather':
        need('live')
        return [this.lookUp('weather', words(input['place']), '', words(input['question'], 1000))]
      case 'get_news':
        need('live')
        return [this.lookUp('news', words(input['topic']), '', words(input['question'], 1000))]
      case 'get_scores':
        need('live')
        return [this.lookUp('scores', words(input['team']), words(input['league']), words(input['question'], 1000))]
      case 'set_reminder':
        need('reminders')
        return [this.remind(input)]
      case 'add_to_planner':
        need('planner')
        return [this.planAhead(Array.isArray(input['items']) ? input['items'] : [])]
      case 'check_off_planner': {
        need('planner')
        const items = this.planned(input['numbers'])
        return [{
          power: 'planner', ask: 'check that off', text: `Check off ${join2(items.map((item) => item.text))}`,
          run: async () => {
            for (const { id } of items) this.parts.planner.check(id, dateKey(new Date()))
            return { say: items.length === 1 ? 'Nice. Checked off.' : 'Nice. Checked them off.' }
          }
        }]
      }
      case 'remove_from_planner': {
        need('planner')
        const items = this.planned(input['numbers'])
        const several = items.length > 1
        return [{
          power: 'planner', always: several, ask: several ? `remove ${items.length} things from your planner` : 'remove that from your planner',
          text: several ? `Remove ${items.length} things from your planner` : `Remove ${items[0]!.text} from your planner`,
          detail: items.map((item) => item.text).join('\n'),
          run: async () => {
            for (const { id } of items) this.parts.planner.remove(id)
            return { say: several ? 'Removed them.' : 'Removed it.' }
          }
        }]
      }
      case 'cancel_reminder': {
        need('reminders')
        const reminder = this.parts.reminders.list().find(({ id }) => id === Number(input['number']))
        if (!reminder) throw new Refusal("I couldn't find that reminder.")
        const what = reminder.text ? 'that reminder' : 'the timer'
        return [{
          power: 'reminders', ask: `cancel ${what}`, text: `Cancel ${reminder.text ? `“${reminder.text}”` : 'a timer'}`,
          run: async () => (this.parts.reminders.remove(reminder.id), { say: `Okay, I canceled ${what}.` })
        }]
      }
      case 'sound_or_lock':
        need('sound')
        return [this.sound(words(input['action']), Number(input['percent']))]
      case 'run_saved_command': {
        need('commands')
        const name = words(input['name']).toLowerCase()
        const saved = this.parts.database.listCommands().find((command) => command.name.toLowerCase() === name)
        if (!saved) throw new Refusal("You haven't saved a command with that name.")
        return [{
          power: 'commands', always: true, clickOnly: true, ask: `run ${saved.name}`, text: `Run “${saved.name}”`, detail: saved.command,
          run: (runSignal) => runCommand(saved.command, runSignal)
        }]
      }
      default:
        throw new Refusal("I can't do that yet.")
    }
  }

  private async openApp(wanted: string): Promise<Step> {
    const app = matchApp(wanted, await this.listApps())
    if (!app) throw new Refusal(`I couldn't find ${wanted || 'that program'} on this computer.`)
    return {
      power: 'apps', app, always: isSensitive(app.name), ask: `open ${wanted}`, text: `Open ${app.name}`,
      run: async (signal) => {
        await this.helper.ask('open', { app: app.id }, signal)
        return { say: `Opening ${wanted}.` }
      }
    }
  }

  private async closeApp(wanted: string): Promise<Step> {
    const open = await this.helper.ask<OpenWindow[]>('windows')
    const match = matchApp(wanted, open.map((window) => ({ name: window.app, window })))
    const titled = match ? null : matchApp(wanted, open.map((window) => ({ name: window.title, window })))
    const windows = match ? open.filter(({ app }) => app === match.name) : titled ? [titled.window] : []
    if (windows.length === 0) throw new Refusal(`${wanted || 'That program'} isn't open.`)
    return {
      power: 'apps', always: true, ask: `close ${wanted}`, text: `Close ${windows[0]!.app}`,
      detail: windows.map(({ title }) => title).join('\n'),
      run: async (signal) => {
        for (const { handle } of windows) await this.helper.ask('close', { window: handle }, signal)
        for (let check = 0; check < 8; check++) {
          await sleep(300, signal)
          const left = await Promise.all(windows.map(({ handle }) => this.helper.ask<boolean>('isOpen', { window: handle }, signal)))
          if (!left.includes(true)) return { say: `Closed ${wanted}.` }
        }
        return { say: `${wanted} is still open. It may be asking you to save something.`, failed: true }
      }
    }
  }

  private async find(input: Record<string, unknown>, signal: AbortSignal): Promise<string[]> {
    const query = { words: words(input['words']), kind: words(input['kind']) || 'any', folder: folderName(input['look_in']) }
    if (!query.words && query.kind === 'any' && !query.folder) throw new Refusal('What is the file called?')
    const found = await findFiles(this.parts.folders, query, signal)
    if (found.length === 0) throw new Refusal("I couldn't find a file like that in your folders.")
    return found
  }

  private openFile(path: string): Step {
    return {
      power: 'files', ask: 'open it', text: `Open ${basename(path)}`, detail: whereIs(path, this.parts.folders),
      run: async () => {
        const problem = await this.parts.openPath(path)
        return problem ? { say: "Windows couldn't open it.", detail: problem, failed: true } : { say: 'Opening it.' }
      }
    }
  }

  private async moveFile(input: Record<string, unknown>, signal: AbortSignal): Promise<Step[]> {
    const to = folderName(input['to'])
    const root = to && this.parts.folders[to]
    if (!root) throw new Refusal('Which folder should it go to?')
    // Only one plain folder name, so that it can't lead anywhere else.
    const subfolder = words(input['subfolder'], 80).replace(/[<>:"/\\|?*\p{Cc}]+/gu, ' ').replace(/^[. ]+|[. ]+$/g, '')
    const folder = subfolder ? join(root, subfolder) : root
    const place = subfolder ? `${to} › ${subfolder}` : to
    const found = (await this.find(input, signal)).filter((path) => join(folder, basename(path)) !== path && !folder.startsWith(path))
    if (found.length === 0) throw new Refusal("It's already there.")
    return found.slice(0, MOST_CHOICES).map((path) => ({
      power: 'files', always: true, ask: `move it to ${to}`, text: `Move ${basename(path)}`,
      detail: `${whereIs(path, this.parts.folders)} → ${place}`,
      run: async (runSignal) => {
        const { moved } = await moveFiles([{ from: path, to: join(folder, basename(path)) }], runSignal)
        return moved.length ? { say: 'Moved.', undo: moved } : { say: "I couldn't move it. It may be open in another program.", failed: true }
      }
    }))
  }

  private async tidy(name: FolderName | null): Promise<Step> {
    const folder = name && this.parts.folders[name]
    if (!folder) throw new Refusal('Which folder should I tidy?')
    const moves = await planTidy(folder)
    if (moves.length === 0) throw new Refusal(`There's nothing loose to sort in ${name}.`)
    const files = moves.length === 1 ? '1 file' : `${moves.length} files`
    return {
      power: 'files', always: true, ask: `sort ${files} in ${name} into folders`, text: `Sort ${files} in ${name} into folders`,
      detail: describeTidy(moves),
      run: async (signal) => {
        const { moved, failed } = await moveFiles(moves, signal)
        const say = failed ? `I moved ${moved.length}, but ${failed} would not move. They may be open.` : `Done. ${name} is tidy. Say "undo that" if you want it back.`
        return { say, undo: moved, detail: describeTidy(moved), failed: failed > 0 }
      }
    }
  }

  /** The window the person was using before JARVIS. */
  private async target(): Promise<OpenWindow> {
    const window = (await this.helper.ask<OpenWindow[]>('windows')).find(({ minimized }) => !minimized)
    if (!window) throw new Refusal("There's no window open for that.")
    if (isSensitiveWindow(window)) throw new Refusal("I don't type or click in that program, to keep you safe.")
    return window
  }

  private async inWindow(
    hasEarlierStep: boolean,
    signal: AbortSignal,
    ask: string,
    text: string,
    detail: string,
    act: (window: number, signal: AbortSignal) => Promise<string>
  ): Promise<Step> {
    // After "open Notepad", the window does not exist yet.
    const window = hasEarlierStep ? null : await this.target()
    signal.throwIfAborted()
    return {
      power: 'input', always: true, ask, text: window ? `${text} in ${window.app}` : text, detail,
      run: async (runSignal) => {
        const target = window ?? (await this.settled(runSignal))
        return { say: await act(target.handle, runSignal) }
      }
    }
  }

  /** Wait for a newly opened window to come up and stay in front. */
  private async settled(signal: AbortSignal): Promise<OpenWindow> {
    let last = 0
    let steady = 0
    for (let check = 0; check < 24; check++) {
      await sleep(400, signal)
      const front = (await this.helper.ask<OpenWindow[]>('windows', {}, signal)).find(({ minimized }) => !minimized)
      steady = front && front.handle === last ? steady + 1 : 0
      last = front?.handle ?? 0
      if (steady >= 4) break
    }
    return this.target()
  }

  private async click(name: string, hasEarlierStep: boolean, signal: AbortSignal): Promise<Step> {
    if (!name) throw new Refusal('What should I click?')
    const look = (window: OpenWindow, lookSignal: AbortSignal): Promise<{ token: number; name: string }> =>
      this.helper.ask('find', { window: window.handle, name }, lookSignal)
    const window = hasEarlierStep ? null : await this.target()
    const thing = window && (await look(window, signal))
    return {
      power: 'input', always: true, clickOnly: isConsequential(name) || (thing !== null && isConsequential(thing.name)),
      ask: `click ${name}`, text: `Click “${thing?.name ?? name}”${window ? ` in ${window.app}` : ''}`,
      run: async (runSignal) => {
        const target = window ?? (await this.settled(runSignal))
        const found = thing ?? (await look(target, runSignal))
        if (!thing && isConsequential(found.name) && !isConsequential(name)) throw new Refusal('That button does something important, so please ask me for it by itself.')
        await this.helper.ask('click', { window: target.handle, token: found.token }, runSignal)
        return { say: 'Done.' }
      }
    }
  }

  private remind(input: Record<string, unknown>): Step {
    const what = words(input['text'])
    const now = Date.now()
    const seconds = Number(input['in_seconds'])
    const isSpan = Number.isFinite(seconds) && seconds > 0
    const clock = words(input['at'])
    const at = isSpan ? now + seconds * 1000 : /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?$/.test(clock) ? new Date(clock).getTime() : NaN
    if (!Number.isFinite(at)) throw new Refusal('When should I remind you?')
    if (at <= now) throw new Refusal('That time has already passed. When should I remind you?')
    if (at > now + 2 * 366 * 24 * 60 * 60_000) throw new Refusal("That's too far away for me to keep track of.")
    if (this.parts.reminders.list().length >= MOST_REMINDERS) throw new Refusal('You have as many reminders as I can keep. Cancel one first.')
    const repeat = REPEATS.find((one) => one === input['repeat']) ?? 'never'
    const when = { never: sayWhen(at, now), daily: `every day, starting ${sayWhen(at, now)}`, weekdays: `every weekday, starting ${sayWhen(at, now)}`, weekly: `every week, starting ${sayWhen(at, now)}` }[repeat]
    const isTimer = !what && isSpan
    const span = isSpan ? sayDuration(seconds) : ''
    return {
      power: 'reminders', ask: isTimer ? `set a timer for ${span}` : `remind you ${when}`,
      text: isTimer ? `Set a timer for ${span}` : `Remind you: ${what || 'time is up'}`, detail: when,
      run: async () => {
        // A timer starts when it is set, not when it was asked for.
        this.parts.reminders.add({ text: what, at: isSpan ? Date.now() + seconds * 1000 : at, repeat })
        return { say: isTimer ? `Okay, ${span}, starting now.` : `Okay, I'll remind you ${isSpan && seconds < 3600 && repeat === 'never' ? `in ${span}` : when}.` }
      }
    }
  }

  private planned(numbers: unknown): PlanItem[] {
    const wanted = Array.isArray(numbers) ? numbers.map(Number) : []
    const items = this.parts.planner.list().filter(({ id }) => wanted.includes(id))
    if (items.length === 0) throw new Refusal("I couldn't find that in your planner.")
    return items
  }

  private planAhead(inputs: unknown[]): Step {
    const items = inputs.slice(0, 20).map((input) => {
      const raw = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>
      const days = Array.isArray(raw['days']) ? raw['days'].map((day) => DAY_NAMES.findIndex((name) => name === day)) : []
      return readPlanItem({ ...raw, days })
    })
    if (items.length === 0) throw new Refusal('What should I put in your planner?')
    const already = this.parts.planner.list().length
    for (const [i, item] of items.entries()) {
      const check = checkPlanItem(item, already + i)
      if (!check.ok) throw new Refusal(check.error)
      if (item.date && item.date < dateKey(new Date())) throw new Refusal('That day has already passed.')
    }
    const things = items.length === 1 ? 'that' : `${items.length} things`
    return {
      power: 'planner', ask: `add ${things} to your planner`, text: items.length === 1 ? `Add ${items[0]!.text} to your planner` : `Add ${items.length} things to your planner`,
      detail: items.map(({ text, time, days, date }) => `${text}, ${days.length ? sayDays(days) : date}${time ? ` at ${sayTime(time)}` : ''}`).join('\n'),
      run: async () => {
        for (const item of items) this.parts.planner.add(item)
        return { say: items.length === 1 ? "Done. It's in your planner." : `Done. I put ${items.length} things in your planner.` }
      }
    }
  }

  private lookUp(what: 'weather' | 'news' | 'scores', about: string, league: string, question: string): Step {
    return {
      power: 'live', ask: `look up the ${what}`, text: `Look up the ${what}`, detail: [league, about].filter(Boolean).join(', '),
      run: (signal) => this.reply(() => this.parts.lookUp(what, { about, league }, question || `What is the latest ${what}?`, signal), signal)
    }
  }

  /** Say what the AI answers, or why it couldn't. */
  private async reply(answer: () => Promise<string>, signal: AbortSignal): Promise<{ say: string; failed?: boolean }> {
    try {
      return { say: await answer() }
    } catch (error) {
      if (signal.aborted) throw new Problem('canceled')
      return { say: error instanceof Error ? error.message : 'That did not work.', failed: true }
    }
  }

  private async look(question: string): Promise<Step> {
    await this.refuseSecrets()
    const { company, look } = this.parts.lookAtScreen()
    return {
      power: 'screen', always: true, ask: 'look at your screen', text: 'Look at your screen',
      detail: `One picture of this whole screen goes to ${company}. ${company === 'Google' ? 'On its free plan, people there may see it, so close anything private first. ' : ''}JARVIS does not keep the picture.`,
      run: async (signal) => {
        // One may have been opened since the question.
        await this.refuseSecrets()
        return { ...(await this.reply(() => look(question, signal), signal)), detail: question }
      }
    }
  }

  private async refuseSecrets(): Promise<void> {
    if (!this.parts.helper) return
    const open = await this.helper.ask<OpenWindow[]>('windows')
    if (open.some((window) => !window.minimized && showsSecrets(window))) throw new Refusal('A password manager is open. Close it or minimize it first, and ask me again.')
  }

  private sound(action: string, percent: number): Step {
    // Each press of a volume key is two percent.
    const times = Math.round(Math.min(100, Math.max(2, percent || 10)) / 2)
    const KEYS: Record<string, [text: string, key: string, times: number]> = {
      louder: ['turn the volume up', 'up', times],
      quieter: ['turn the volume down', 'down', times],
      mute_or_unmute: ['mute or unmute the sound', 'mute', 1],
      play_or_pause: ['play or pause', 'play', 1],
      next: ['skip to the next one', 'next', 1],
      previous: ['go back to the previous one', 'previous', 1]
    }
    if (action === 'lock_screen') {
      return { power: 'sound', ask: 'lock the screen', text: 'Lock the screen', run: async () => (await this.helper.ask('lock'), { say: 'Locked.' }) }
    }
    const known = KEYS[action]
    if (!known) throw new Refusal("I can't do that yet.")
    const [ask, key, presses] = known
    return {
      power: 'sound', ask, text: ask[0]!.toUpperCase() + ask.slice(1),
      run: async () => (await this.helper.ask('media', { key, times: presses }), { say: 'Done.' })
    }
  }
}

/** Run a command the person wrote and approved, without a window. */
function runCommand(command: string, signal: AbortSignal): Promise<{ say: string; detail: string; failed?: boolean }> {
  const [program, args] =
    process.platform === 'win32' ? ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command]] : ['/bin/sh', ['-c', command]]
  return new Promise((resolve, reject) => {
    execFile(program as string, args as string[], { timeout: COMMAND_MS, windowsHide: true, signal }, (error, stdout, stderr) => {
      if (signal.aborted) return reject(new Problem('canceled'))
      const output = `${stdout}\n${stderr}`.trim()
      if (error) resolve({ say: 'The command reported a problem. The details are in the Control tab.', detail: output || error.message, failed: true })
      else resolve({ say: 'Done.', detail: output || command })
    })
  })
}

export function controlData(database: Pick<Database, 'listActions' | 'listCommands' | 'listApprovedApps'>): ControlData {
  return { log: database.listActions(), commands: database.listCommands(), approvedApps: database.listApprovedApps() }
}

/** Folders that really exist on this computer. */
export async function realFolders(get: (name: FolderName) => string): Promise<Folders> {
  const folders: Folders = {}
  for (const name of FOLDERS) {
    try {
      const path = get(name)
      if ((await stat(path)).isDirectory()) folders[name] = path
    } catch {
      // Not every computer has all of them.
    }
  }
  return folders
}
