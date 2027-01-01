import type { Result } from './api'

/** The kinds of things JARVIS can do on the computer. Each has its own permission. */
export const POWERS = [
  { id: 'apps', name: 'Apps', note: 'Open and close programs. Closing always asks.' },
  { id: 'sites', name: 'Websites', note: 'Open web pages in your browser.' },
  { id: 'files', name: 'Files', note: 'Find, open, move and tidy files in your own folders. Moving always asks. JARVIS never deletes files.' },
  { id: 'input', name: 'Typing and clicking', note: 'In the window you were using. Always asks.' },
  { id: 'screen', name: 'Seeing your screen', note: 'One picture at a time goes to the AI, only after you say yes. Always asks.' },
  { id: 'reminders', name: 'Reminders and timers', note: 'JARVIS has to be running, in the tray is fine, to tell you on time.' },
  { id: 'planner', name: 'Daily planner', note: 'Add, check off and remove things when you ask. What is in it goes to the AI with each question.' },
  { id: 'live', name: 'Weather, news and scores', note: 'The place, topic or team you ask about goes to Open-Meteo, Google News or ESPN.' },
  { id: 'sound', name: 'Sound and lock', note: 'Volume, play, pause, skip, and locking the screen.' },
  { id: 'commands', name: 'Saved commands', note: 'Runs only commands you saved below. Always asks.' }
] as const
export type Power = (typeof POWERS)[number]['id']

export type Level = 'off' | 'ask' | 'allow'
export const LEVELS: { id: Level; name: string }[] = [
  { id: 'off', name: 'Off' },
  { id: 'ask', name: 'Ask first' },
  { id: 'allow', name: 'Allow' }
]
/** These can do too much to ever happen without asking. */
export const ALWAYS_ASK: readonly Power[] = ['input', 'screen', 'commands']
export const levelsFor = (power: Power): { id: Level; name: string }[] =>
  LEVELS.filter(({ id }) => id !== 'allow' || !ALWAYS_ASK.includes(power))

/** What JARVIS wants to do, waiting for an answer. The details stay on the desktop side. */
export interface Plan {
  id: number
  title: string
  steps: { text: string; detail: string }[]
  /** The steps are alternatives, and the person picks one. */
  choose: boolean
  /** Too important for a yes that might have been misheard. */
  clickOnly: boolean
  /** The app that could be opened without asking from now on. */
  remember: string
}
/** A number picks that step. */
export type PlanAnswer = 'yes' | 'no' | 'always' | number

/** Something JARVIS did, tried to do, or was told not to do. */
export interface LoggedAction {
  id: number
  at: number
  text: string
  detail: string
  outcome: 'done' | 'failed' | 'declined' | 'undone'
  canUndo: boolean
}

export interface SavedCommand {
  id: number
  name: string
  command: string
}

export interface ControlData {
  log: LoggedAction[]
  commands: SavedCommand[]
  approvedApps: { id: string; name: string }[]
}

export const MOST_COMMANDS = 30

export function checkCommand(name: string, command: string, others: SavedCommand[]): Result {
  if (!name || !command) return { ok: false, error: 'Fill in both the name and the command.' }
  if (name.length > 60 || command.length > 1000) return { ok: false, error: 'That is too long.' }
  if (others.some((other) => other.name.toLowerCase() === name.toLowerCase())) return { ok: false, error: 'You already have a command with that name.' }
  if (others.length >= MOST_COMMANDS) return { ok: false, error: 'You have saved the most commands possible. Delete one first.' }
  return { ok: true }
}
