import { levelsFor, type Level, type Power } from './actions'

export interface Settings {
  muted: boolean
  shortcut: string
  /** Closing the window keeps JARVIS running in the tray. */
  closeToTray: boolean
  alwaysOnTop: boolean
  /** Empty means the Windows default device. */
  inputDeviceId: string
  outputDeviceId: string
  /** 0 to 1. */
  outputVolume: number
  reducedMotion: boolean
  /** The note about the tray is only useful once. */
  trayTipShown: boolean
  /** Listen for "Hey Jarvis" whenever the microphone is not muted. */
  wakeWord: boolean
  showOnWake: boolean
  /** Send approved memories along with each question, and let JARVIS suggest new ones. */
  useMemory: boolean
  /** What JARVIS may do on the computer. */
  allowApps: string
  allowSites: string
  allowFiles: string
  allowInput: string
  allowScreen: string
  allowReminders: string
  allowPlanner: string
  allowLive: string
  allowSound: string
  allowCommands: string
  /** Stop waiting for "Hey Jarvis" while the laptop runs on its battery. */
  saveBattery: boolean
  model: string
  voice: string
  /** 1 is normal speed. */
  speechRate: number
}

/** The companies whose AI can answer. Each has its own account and key. */
export const AI_SERVICES = {
  gemini: { name: 'Gemini', company: 'Google', keyStart: 'AIza or AQ.', keyPage: 'https://aistudio.google.com/apikey' },
  claude: { name: 'Claude', company: 'Anthropic', keyStart: 'sk-ant-', keyPage: 'https://platform.claude.com/settings/keys' }
} as const
export type AiService = keyof typeof AI_SERVICES

export const MODELS = [
  { id: 'gemini-3.5-flash-lite', service: 'gemini', name: 'Gemini 3.5 Flash-Lite', note: 'Free, for everyday use' },
  { id: 'gemini-4-hydrogen', service: 'gemini', name: 'Gemini 4 Hydrogen', note: 'Free and smarter, but few questions a day' },
  { id: 'claude-opus-5-6', service: 'claude', name: 'Claude Opus 5.6', note: 'Paid, smartest' },
  { id: 'claude-sonnet-5-6', service: 'claude', name: 'Claude Sonnet 5.6', note: 'Paid, half the price of Opus' },
  { id: 'claude-haiku-5-5', service: 'claude', name: 'Claude Haiku 5.5', note: 'Paid, cheapest' }
] as const satisfies readonly { id: string; service: AiService; name: string; note: string }[]

export const serviceFor = (model: string): AiService => MODELS.find((option) => option.id === model)?.service ?? MODELS[0].service

/** British voices, by their number in the voice file. */
export const VOICES = [
  { id: 'george', name: 'George', speaker: 26 },
  { id: 'daniel', name: 'Daniel', speaker: 24 },
  { id: 'lewis', name: 'Lewis', speaker: 27 },
  { id: 'emma', name: 'Emma', speaker: 21 },
  { id: 'isabella', name: 'Isabella', speaker: 22 }
] as const

export const DEFAULT_SETTINGS: Settings = {
  muted: false,
  shortcut: 'Control+Alt+J',
  closeToTray: true,
  alwaysOnTop: false,
  inputDeviceId: '',
  outputDeviceId: '',
  outputVolume: 0.8,
  reducedMotion: false,
  trayTipShown: false,
  wakeWord: true,
  showOnWake: true,
  useMemory: true,
  allowApps: 'ask',
  allowSites: 'ask',
  allowFiles: 'ask',
  allowInput: 'ask',
  allowScreen: 'ask',
  allowReminders: 'allow',
  allowPlanner: 'allow',
  allowLive: 'allow',
  allowSound: 'allow',
  allowCommands: 'ask',
  saveBattery: false,
  model: MODELS[0].id,
  voice: VOICES[0].id,
  speechRate: 1
}

const RANGES: Partial<Record<keyof Settings, [number, number]>> = { outputVolume: [0, 1], speechRate: [0.75, 1.4] }
const CHOICES: Partial<Record<keyof Settings, readonly { id: string }[]>> = {
  model: MODELS,
  voice: VOICES,
  allowApps: levelsFor('apps'),
  allowSites: levelsFor('sites'),
  allowFiles: levelsFor('files'),
  allowInput: levelsFor('input'),
  allowScreen: levelsFor('screen'),
  allowReminders: levelsFor('reminders'),
  allowPlanner: levelsFor('planner'),
  allowLive: levelsFor('live'),
  allowSound: levelsFor('sound'),
  allowCommands: levelsFor('commands')
}

/** Where each permission is kept. */
export const POWER_SETTINGS = {
  apps: 'allowApps',
  sites: 'allowSites',
  files: 'allowFiles',
  input: 'allowInput',
  screen: 'allowScreen',
  reminders: 'allowReminders',
  planner: 'allowPlanner',
  live: 'allowLive',
  sound: 'allowSound',
  commands: 'allowCommands'
} as const satisfies Record<Power, keyof Settings>

export const levelOf = (settings: Settings, power: Power): Level => settings[POWER_SETTINGS[power]] as Level

/** Settings the interface may change directly. Mute and the shortcut have their own calls. */
export type EditableSettings = Omit<Settings, 'muted' | 'shortcut'>

/** Keep only known keys whose values have the right type and range. */
export function cleanSettings(input: unknown): Partial<Settings> {
  if (typeof input !== 'object' || input === null) return {}
  const clean: Record<string, unknown> = {}
  for (const [name, fallback] of Object.entries(DEFAULT_SETTINGS)) {
    const key = name as keyof Settings
    if (!Object.hasOwn(input, key)) continue
    const value = (input as Record<string, unknown>)[key]
    if (typeof value !== typeof fallback) continue
    if (typeof value === 'number') {
      const [low, high] = RANGES[key]!
      if (Number.isFinite(value)) clean[key] = Math.min(high, Math.max(low, value))
    } else if (CHOICES[key]) {
      if (CHOICES[key].some((choice) => choice.id === value)) clean[key] = value
    } else if (typeof value !== 'string' || value.length <= 512) {
      clean[key] = value
    }
  }
  return clean as Partial<Settings>
}
