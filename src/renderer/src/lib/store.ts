import { create } from 'zustand'
import type { Snapshot, Telemetry, View } from '@shared/api'
import type { AssistantState } from '@shared/assistant'

interface Store {
  snapshot: Snapshot | null
  telemetry: Telemetry | null
  view: View
  /** A look being tried out in Settings. It never changes what JARVIS is really doing. */
  preview: AssistantState | null
  /** Goes up each time the shortcut is pressed, so the core can answer with a pulse. */
  activations: number
  setView(view: View): void
  setPreview(preview: AssistantState | null): void
}

export const useStore = create<Store>((set) => ({
  snapshot: null,
  telemetry: null,
  view: 'live',
  preview: null,
  activations: 0,
  setView: (view) => set({ view, preview: null }),
  setPreview: (preview) => set({ preview })
}))

export function connectStore(): void {
  const { jarvis } = window
  jarvis.onSnapshot((snapshot) => useStore.setState({ snapshot }))
  jarvis.onTelemetry((telemetry) => useStore.setState({ telemetry }))
  jarvis.onActivated(() => useStore.setState((s) => ({ activations: s.activations + 1, preview: null })))
  jarvis.onNavigate((view) => useStore.getState().setView(view))
  void jarvis.getSnapshot().then((snapshot) => useStore.setState({ snapshot }))
}
