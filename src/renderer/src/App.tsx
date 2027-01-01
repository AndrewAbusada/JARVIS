import { Mic, MicOff, Square, X } from 'lucide-react'
import type { MicUse } from '@shared/api'
import { shortcutKeys } from '@shared/shortcut'
import { ControlPanel } from './components/ControlPanel'
import { Core } from './components/Core'
import { HistoryPanel } from './components/HistoryPanel'
import { LivePanel } from './components/LivePanel'
import { MemoryPanel } from './components/MemoryPanel'
import { Planner } from './components/Planner'
import { SettingsPanel } from './components/SettingsPanel'
import { SystemReadout } from './components/SystemReadout'
import { TitleBar } from './components/TitleBar'
import { STATE_NAME } from './lib/labels'
import { useStore } from './lib/store'

const MIC_STATUS: Record<MicUse, string> = {
  off: 'Microphone not in use',
  'wake-word': 'Microphone waiting for “Hey Jarvis”',
  conversation: 'Microphone on',
  test: 'Microphone on for a test'
}

const PANELS = { live: LivePanel, history: HistoryPanel, memory: MemoryPanel, control: ControlPanel, settings: SettingsPanel }

export function App(): React.JSX.Element | null {
  const { snapshot, view, preview, activations, setPreview } = useStore()

  if (!snapshot) return null
  const { facts, settings, shortcutActive, micUse, voice, hasApiKey, savingBattery, control } = snapshot
  const { muted } = facts
  const waitingForWake = settings.wakeWord && !savingBattery
  const lastDone = control.log.find((action) => action.outcome === 'done')?.id ?? 0
  const ready = voice.engine === 'ready' && hasApiKey
  const state = preview ?? snapshot.state
  const Panel = PANELS[view]

  let detail: React.ReactNode
  if (preview) detail = 'Preview only'
  else if (facts.error) detail = facts.error.message
  else if (micUse === 'test') detail = 'Testing the microphone'
  else if (facts.activity === 'listening') detail = 'Go ahead'
  else if (facts.activity === 'thinking') detail = 'Working on it'
  else if (facts.activity === 'speaking') detail = 'Talk over JARVIS to interrupt'
  else if (muted) detail = 'JARVIS cannot use the microphone'
  else if (voice.engine === 'starting') detail = 'Waking up the voice engine'
  else if (!ready) detail = 'Finish setting up to start talking'
  else {
    detail = (
      <>
        {savingBattery && settings.wakeWord && 'Saving battery. '}
        {waitingForWake && 'Say “Hey Jarvis”'}
        {waitingForWake && shortcutActive && ', or press '}
        {!waitingForWake && (shortcutActive ? 'Press ' : 'Use the Talk button')}
        {shortcutActive && shortcutKeys(settings.shortcut).map((key) => <kbd key={key}>{key}</kbd>)}
      </>
    )
  }

  return (
    <div className="app" data-state={state} data-view={view} data-calm={settings.reducedMotion || undefined}>
      <TitleBar />
      <main>
        <aside className="side" aria-label="Your day and this computer">
          <SystemReadout />
          <Planner />
        </aside>
        <div className="stage">
          <Core state={state} isPreview={preview !== null} calm={settings.reducedMotion} activations={activations} lastDone={lastDone} />
          <div className="status">
            <p className="state-name" role="status">
              {STATE_NAME[state]}
            </p>
            <p className="state-detail">{detail}</p>
            <p className="mic-status" data-use={muted ? 'muted' : micUse}>
              {muted ? 'Microphone muted' : MIC_STATUS[micUse]}
            </p>
            <div className="status-actions">
              {ready && !preview && facts.activity === 'idle' && !muted && (
                <button className="mic primary" onClick={() => window.jarvis.talk()}>
                  Talk
                </button>
              )}
              {!preview && micUse !== 'test' && facts.activity !== 'idle' && (
                <button className="mic primary" onClick={() => window.jarvis.stopTalking()}>
                  <Square size={14} fill="currentColor" aria-hidden="true" /> Stop
                </button>
              )}
              <button className="mic" aria-pressed={muted} onClick={() => window.jarvis.setMuted(!muted)}>
                {muted ? <MicOff size={20} aria-hidden="true" /> : <Mic size={20} aria-hidden="true" />}
                {muted ? 'Unmute microphone' : 'Mute microphone'}
              </button>
              {preview && (
                <button className="button" onClick={() => setPreview(null)}>
                  End preview
                </button>
              )}
              {!preview && facts.error && (
                <button className="button" onClick={() => window.jarvis.clearError()}>
                  <X size={15} aria-hidden="true" /> Dismiss
                </button>
              )}
            </div>
          </div>
        </div>
        <aside className="sheet">
          <Panel key={view} />
        </aside>
      </main>
    </div>
  )
}
