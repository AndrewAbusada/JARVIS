/** The six things JARVIS can be doing, as shown by the interface. */
export const ASSISTANT_STATES = ['standby', 'listening', 'thinking', 'speaking', 'muted', 'error'] as const
export type AssistantState = (typeof ASSISTANT_STATES)[number]

/** What JARVIS is actively doing. Mute and errors are tracked separately. */
export const ACTIVITIES = ['idle', 'listening', 'thinking', 'speaking'] as const
export type Activity = (typeof ACTIVITIES)[number]

export interface AssistantError {
  /** Which part failed, so that the same part can clear its own error. */
  source: 'shortcut' | 'storage' | 'microphone' | 'audio-output' | 'voice' | 'ai'
  message: string
}

export interface AssistantFacts {
  activity: Activity
  muted: boolean
  error: AssistantError | null
}

/**
 * Pick the one state to show.
 * Mute only concerns the microphone, so JARVIS can still think and speak while muted.
 */
export function deriveState({ activity, muted, error }: AssistantFacts): AssistantState {
  if (error) return 'error'
  if (activity === 'thinking' || activity === 'speaking') return activity
  if (muted) return 'muted'
  return activity === 'listening' ? 'listening' : 'standby'
}

/** Apply a change, keeping the rule that a muted microphone is never listening. */
export function applyFacts(facts: AssistantFacts, change: Partial<AssistantFacts>): AssistantFacts {
  const next = { ...facts, ...change }
  if (next.muted && next.activity === 'listening') next.activity = 'idle'
  return next
}
