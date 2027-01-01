import { create } from 'zustand'
import type { Live, Snapshot, Telemetry, View } from '@shared/api'
import type { AssistantState } from '@shared/assistant'
import { describeMicrophoneError, microphone, speaker } from './audio'

interface Store {
  snapshot: Snapshot | null
  telemetry: Telemetry | null
  live: Live
  view: View
  /** A look being tried out in Settings. It never changes what JARVIS is really doing. */
  preview: AssistantState | null
  /** Goes up each time JARVIS is called, so the core can answer with a pulse. */
  activations: number
  setView(view: View): void
  setPreview(preview: AssistantState | null): void
}

export const useStore = create<Store>((set) => ({
  snapshot: null,
  telemetry: null,
  live: { messages: [], hearing: '', timing: null, suggestion: null, plan: null },
  view: 'live',
  preview: null,
  activations: 0,
  setView: (view) => set({ view, preview: null }),
  setPreview: (preview) => set({ preview })
}))

export function connectStore(): void {
  const { jarvis } = window
  const pulse = (): void => useStore.setState((s) => ({ activations: s.activations + 1, preview: null }))
  const receive = (snapshot: Snapshot): void => {
    useStore.setState({ snapshot })
    const { settings, micUse } = snapshot
    microphone.use(micUse === 'off' ? null : settings.inputDeviceId)
    speaker.configure(settings.outputDeviceId, settings.outputVolume)
  }
  const speakerFailed = (error: unknown): void => {
    console.error('The speaker failed', error)
    void jarvis.reportError({
      source: 'audio-output',
      message: 'The speaker could not play. Choose another one in Settings.'
    })
  }

  microphone.onFailure = (error) =>
    void jarvis.reportError({ source: 'microphone', message: describeMicrophoneError(error) })
  jarvis.onSnapshot(receive)
  jarvis.onTelemetry((telemetry) => useStore.setState({ telemetry }))
  jarvis.onLive((live) => useStore.setState({ live }))
  jarvis.onActivated(pulse)
  jarvis.onNavigate((view) => useStore.getState().setView(view))
  jarvis.onPlay((chunk) => void speaker.speak(chunk).catch(speakerFailed))
  jarvis.onSilence(() => speaker.silence())
  jarvis.onDuck((quiet) => speaker.duck(quiet))
  jarvis.onCue(() => {
    pulse()
    void speaker.cue().catch(speakerFailed)
  })
  // A microphone that was unplugged may have come back.
  navigator.mediaDevices.addEventListener('devicechange', () => {
    const facts = useStore.getState().snapshot?.facts
    if (facts?.error?.source === 'microphone' && !facts.muted) void jarvis.clearError()
  })
  void jarvis.getSnapshot().then(receive)
  void jarvis.getLive().then((live) => useStore.setState({ live }))
}
