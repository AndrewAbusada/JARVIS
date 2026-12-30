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
  startup: { supported: boolean; enabled: boolean }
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
  onSnapshot(listener: (snapshot: Snapshot) => void): Unsubscribe
  onTelemetry(listener: (telemetry: Telemetry) => void): Unsubscribe
  onActivated(listener: () => void): Unsubscribe
  onNavigate(listener: (view: View) => void): Unsubscribe
}
