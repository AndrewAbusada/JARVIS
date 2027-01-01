import type { Activity, AssistantError, AssistantFacts, AssistantState } from './assistant'
import type { EditableSettings, Settings } from './settings'

export interface Snapshot {
  version: string
  settings: Settings
  state: AssistantState
  facts: AssistantFacts
  /** False when another program already owns the shortcut. */
  shortcutActive: boolean
  /** Unsupported when running from source, because Windows would start the wrong program. */
  voice: VoiceStatus
  /** Whether the chosen model's service has a key. The key itself never leaves the desktop side. */
  hasApiKey: boolean
  micUse: MicUse
  startup: { supported: boolean; enabled: boolean }
}

export interface VoiceStatus {
  files: 'missing' | 'downloading' | 'ready'
  /** 0 to 1 while downloading. */
  progress: number
  /** Why the last download failed. */
  problem: string
  engine: 'off' | 'starting' | 'ready'
}

/** What the microphone is being used for right now. */
export type MicUse = 'off' | 'wake-word' | 'conversation' | 'test'

/** The conversation as it happens. */
export interface Live {
  messages: { id: string; role: Message['role']; content: string }[]
  /** What you are saying, before you finish. */
  hearing: string
  /** How long the last answer took, in milliseconds. Null before the first one. */
  timing: { ai: number; voice: number } | null
}

export interface SpokenChunk {
  turn: number
  index: number
  samples: Float32Array<ArrayBuffer>
  sampleRate: number
}

export interface Telemetry {
  /** Null until two samples exist to compare. */
  cpuPercent: number | null
  memoryUsed: number
  memoryTotal: number
  diskUsed: number | null
  diskTotal: number | null
}

export interface Conversation {
  id: number
  title: string
  startedAt: number
  updatedAt: number
  messageCount: number
}

export interface Message {
  id: number
  conversationId: number
  role: 'user' | 'assistant'
  content: string
  createdAt: number
}

export type Result = { ok: true } | { ok: false; error: string }
export type View = 'live' | 'history' | 'settings'

export const CHANNELS = {
  getSnapshot: 'app:get-snapshot',
  updateSettings: 'settings:update',
  setShortcut: 'settings:set-shortcut',
  setLaunchAtStartup: 'settings:set-launch-at-startup',
  setMuted: 'assistant:set-muted',
  setActivity: 'assistant:set-activity',
  reportError: 'assistant:report-error',
  clearError: 'assistant:clear-error',
  listConversations: 'history:list',
  getMessages: 'history:messages',
  deleteConversation: 'history:delete',
  clearHistory: 'history:clear',
  setApiKey: 'ai:set-key',
  removeApiKey: 'ai:remove-key',
  openKeyPage: 'ai:open-key-page',
  downloadVoice: 'voice:download',
  talk: 'voice:talk',
  stopTalking: 'voice:stop-talking',
  tryVoice: 'voice:try',
  newConversation: 'voice:new-conversation',
  getLive: 'voice:get-live',
  microphoneAudio: 'voice:microphone-audio',
  chunkStarted: 'voice:chunk-started',
  chunkEnded: 'voice:chunk-ended',
  live: 'event:live',
  play: 'event:play',
  silence: 'event:silence',
  duck: 'event:duck',
  cue: 'event:cue',
  snapshotChanged: 'event:snapshot',
  telemetry: 'event:telemetry',
  activated: 'event:activated',
  navigate: 'event:navigate'
} as const

type Unsubscribe = () => void

/** Everything the interface is allowed to ask of the desktop side. */
export interface JarvisApi {
  getSnapshot(): Promise<Snapshot>
  updateSettings(patch: Partial<EditableSettings>): Promise<void>
  setShortcut(accelerator: string): Promise<Result>
  setLaunchAtStartup(enabled: boolean): Promise<Result>
  setMuted(muted: boolean): Promise<void>
  setActivity(activity: Activity): Promise<void>
  reportError(error: AssistantError): Promise<void>
  clearError(): Promise<void>
  listConversations(): Promise<Conversation[]>
  getMessages(conversationId: number): Promise<Message[]>
  deleteConversation(conversationId: number): Promise<void>
  clearHistory(): Promise<void>
  /** Checks the key with the chosen model's service, then stores it encrypted. */
  setApiKey(key: string): Promise<Result>
  removeApiKey(): Promise<void>
  /** Open the page for creating a key, in the person's own browser. */
  openKeyPage(): Promise<void>
  downloadVoice(): Promise<void>
  /** Start listening now, without the wake word. */
  talk(): Promise<void>
  stopTalking(): Promise<void>
  tryVoice(): Promise<void>
  newConversation(): Promise<void>
  getLive(): Promise<Live>
  sendMicrophoneAudio(samples: Float32Array): void
  chunkStarted(turn: number, index: number): void
  chunkEnded(turn: number, index: number): void
  onLive(listener: (live: Live) => void): Unsubscribe
  onPlay(listener: (chunk: SpokenChunk) => void): Unsubscribe
  onSilence(listener: () => void): Unsubscribe
  onDuck(listener: (quiet: boolean) => void): Unsubscribe
  onCue(listener: () => void): Unsubscribe
  onSnapshot(listener: (snapshot: Snapshot) => void): Unsubscribe
  onTelemetry(listener: (telemetry: Telemetry) => void): Unsubscribe
  onActivated(listener: () => void): Unsubscribe
  onNavigate(listener: (view: View) => void): Unsubscribe
}
