import { Mic, MicOff, X } from 'lucide-react'
import { useEffect } from 'react'
import { shortcutKeys } from '@shared/shortcut'
import { Core } from './components/Core'
import { HistoryPanel } from './components/HistoryPanel'
import { LivePanel } from './components/LivePanel'
import { SettingsPanel } from './components/SettingsPanel'
import { SystemReadout } from './components/SystemReadout'
import { TitleBar } from './components/TitleBar'
import { stopAudio } from './lib/audio'
import { STATE_NAME } from './lib/labels'
import { useStore } from './lib/store'

const PANELS = { live: LivePanel, history: HistoryPanel, settings: SettingsPanel }

export function App(): React.JSX.Element | null {
  const { snapshot, view, preview, activations, setPreview } = useStore()

  const micInUse = snapshot?.facts.activity === 'listening'
  const muted = snapshot?.facts.muted ?? false
  // Muting from the tray must also let go of the microphone here.
  useEffect(() => {
    if (muted && snapshot?.facts.activity !== 'speaking') stopAudio()
  }, [muted, snapshot?.facts.activity])

  if (!snapshot) return null
  const { facts, settings, shortcutActive } = snapshot
  const state = preview ?? snapshot.state
  const Panel = PANELS[view]

  let detail: React.ReactNode
  if (preview) detail = 'Preview only'
  else if (facts.error) detail = facts.error.message
  else if (micInUse) detail = 'Testing the microphone'
  else if (facts.activity === 'speaking') detail = 'Playing a test sound'
  else if (muted) detail = 'JARVIS cannot use the microphone'
  else if (shortcutActive) {
    detail = (
      <>
        Open from anywhere with{' '}
        {shortcutKeys(settings.shortcut).map((key) => (
          <kbd key={key}>{key}</kbd>
        ))}
      </>
    )
  }

  return (
    <div className="app" data-state={state} data-view={view} data-calm={settings.reducedMotion || undefined}>
      <TitleBar />
      <main>
        <div className="stage">
          <Core state={state} isPreview={preview !== null} calm={settings.reducedMotion} activations={activations} />
          <SystemReadout />
          <div className="status">
            <p className="state-name" role="status">
              {STATE_NAME[state]}
            </p>
            <p className="state-detail">{detail}</p>
            <p className="mic-status" data-use={muted ? 'muted' : micInUse ? 'on' : 'off'}>
              {muted ? 'Microphone muted' : micInUse ? 'Microphone in use' : 'Microphone not in use'}
            </p>
            <div className="status-actions">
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
