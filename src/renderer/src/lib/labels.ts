import type { AssistantState } from '@shared/assistant'

export const STATE_NAME: Record<AssistantState, string> = {
  standby: 'Standby',
  listening: 'Listening',
  thinking: 'Thinking',
  speaking: 'Speaking',
  muted: 'Muted',
  error: 'Error'
}
