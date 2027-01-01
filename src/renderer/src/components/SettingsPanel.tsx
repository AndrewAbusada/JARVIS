import { useEffect, useId, useState, type ReactNode } from 'react'
import { ASSISTANT_STATES } from '@shared/assistant'
import { AI_SERVICES, serviceFor, VOICES, type EditableSettings } from '@shared/settings'
import { shortcutKeys, toAccelerator } from '@shared/shortcut'
import { speaker } from '../lib/audio'
import { STATE_NAME } from '../lib/labels'
import { useStore } from '../lib/store'
import { ApiKeyForm, ModelRow, VoiceDownload } from './SetupPanel'

export function Toggle(props: {
  label: string
  note?: string
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
}): React.JSX.Element {
  const id = useId()
  return (
    <div className="row">
      <div>
        <label htmlFor={id}>{props.label}</label>
        {props.note && <p className="note">{props.note}</p>}
      </div>
      <input
        id={id}
        type="checkbox"
        role="switch"
        checked={props.checked}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.target.checked)}
      />
    </div>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }): React.JSX.Element {
  return (
    <fieldset>
      <legend>{title}</legend>
      {children}
    </fieldset>
  )
}

function ShortcutRow({ accelerator, active }: { accelerator: string; active: boolean }): React.JSX.Element {
  const [recording, setRecording] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!recording) return
    const onKey = async (event: KeyboardEvent): Promise<void> => {
      event.preventDefault()
      event.stopPropagation()
      if (event.code === 'Escape') return setRecording(false)
      const chosen = toAccelerator(event)
      if (!chosen) return
      setRecording(false)
      const result = await window.jarvis.setShortcut(chosen)
      setError(result.ok ? '' : result.error)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [recording])

  const problem = error || (active ? '' : 'Another program is using this shortcut, so it does nothing right now.')
  return (
    <div className="row">
      <div>
        <span id="shortcut-label">Shortcut to open JARVIS</span>
        <p className="note" role="status">
          {recording
            ? 'Press the new keys together, such as Ctrl + Alt + Space. Esc cancels.'
            : problem || 'Works from any program.'}
        </p>
      </div>
      <button
        className="button keys"
        aria-describedby="shortcut-label"
        aria-pressed={recording}
        onClick={() => {
          setError('')
          setRecording(!recording)
        }}
        onBlur={() => setRecording(false)}
      >
        {recording ? 'Press keys' : shortcutKeys(accelerator).map((key) => <kbd key={key}>{key}</kbd>)}
      </button>
    </div>
  )
}

function useAudioDevices(): { inputs: MediaDeviceInfo[]; outputs: MediaDeviceInfo[] } {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  useEffect(() => {
    const load = (): void => void navigator.mediaDevices.enumerateDevices().then(setDevices)
    load()
    navigator.mediaDevices.addEventListener('devicechange', load)
    return () => navigator.mediaDevices.removeEventListener('devicechange', load)
  }, [])
  // "default" and "communications" repeat a real device that is already listed.
  const real = devices.filter((d) => d.deviceId && !['default', 'communications'].includes(d.deviceId))
  return {
    inputs: real.filter((d) => d.kind === 'audioinput'),
    outputs: real.filter((d) => d.kind === 'audiooutput')
  }
}

function DeviceRow(props: {
  label: string
  value: string
  devices: MediaDeviceInfo[]
  onChange: (id: string) => void
}): React.JSX.Element {
  const id = useId()
  const missing = props.value !== '' && !props.devices.some((d) => d.deviceId === props.value)
  return (
    <div className="row">
      <label htmlFor={id}>{props.label}</label>
      <select id={id} value={props.value} onChange={(event) => props.onChange(event.target.value)}>
        <option value="">Windows default</option>
        {missing && <option value={props.value}>Not connected</option>}
        {props.devices.map((device, i) => (
          <option key={device.deviceId} value={device.deviceId}>
            {device.label || `Device ${i + 1}`}
          </option>
        ))}
      </select>
    </div>
  )
}

export function SettingsPanel(): React.JSX.Element | null {
  const snapshot = useStore((s) => s.snapshot)
  const preview = useStore((s) => s.preview)
  const timing = useStore((s) => s.live.timing)
  const setPreview = useStore((s) => s.setPreview)
  const { inputs, outputs } = useAudioDevices()
  const [startupError, setStartupError] = useState('')

  // Leaving Settings always lets go of the microphone.
  useEffect(
    () => () => {
      speaker.silence()
      void window.jarvis.setActivity('idle')
    },
    []
  )

  if (!snapshot) return null
  const { settings, facts, startup, shortcutActive, version, voice, hasApiKey, micUse } = snapshot
  const update = (patch: Partial<EditableSettings>): void => void window.jarvis.updateSettings(patch)
  const testing = micUse === 'test'
  const service = serviceFor(settings.model)

  async function toggleMicTest(): Promise<void> {
    setPreview(null)
    await window.jarvis.clearError()
    await window.jarvis.setActivity(testing ? 'idle' : 'listening')
  }

  async function testSpeaker(): Promise<void> {
    setPreview(null)
    await window.jarvis.setActivity('speaking')
    try {
      await speaker.chime()
      await window.jarvis.setActivity('idle')
    } catch {
      speaker.silence()
      await window.jarvis.reportError({
        source: 'audio-output',
        message: 'The speaker could not play. Choose another one in Settings.'
      })
    }
  }

  return (
    <section className="sheet-body wide" aria-labelledby="settings-title">
      <h2 id="settings-title">Settings</h2>

      <Group title="Window">
        <ShortcutRow accelerator={settings.shortcut} active={shortcutActive} />
        <Toggle
          label="Start with Windows"
          note={
            startupError ||
            (startup.supported ? 'Starts quietly in the tray when you sign in.' : 'Available in the installed Windows app.')
          }
          checked={startup.enabled}
          disabled={!startup.supported}
          onChange={async (enabled) => {
            const result = await window.jarvis.setLaunchAtStartup(enabled)
            setStartupError(result.ok ? '' : result.error)
          }}
        />
        <Toggle
          label="Keep running when closed"
          note="The close button hides JARVIS in the tray instead of quitting."
          checked={settings.closeToTray}
          onChange={(closeToTray) => update({ closeToTray })}
        />
        <Toggle
          label="Stay on top of other windows"
          checked={settings.alwaysOnTop}
          onChange={(alwaysOnTop) => update({ alwaysOnTop })}
        />
      </Group>

      <Group title="Intelligence">
        <ModelRow model={settings.model} />
        <div className="stacked">
          <span>{AI_SERVICES[service].name} API key</span>
          {hasApiKey ? (
            <div className="saved-key">
              <p className="note">Saved, and encrypted by Windows.</p>
              <button className="button" onClick={() => window.jarvis.removeApiKey()}>
                Remove key
              </button>
            </div>
          ) : (
            <ApiKeyForm key={service} service={service} />
          )}
        </div>
      </Group>

      <Group title="Voice">
        {voice.files !== 'ready' && (
          <div className="stacked">
            <span>Voice files</span>
            <VoiceDownload />
          </div>
        )}
        <Toggle
          label="Listen for “Hey Jarvis”"
          note="The microphone stays on, and sound never leaves this computer. When this is off, use the shortcut or the Talk button."
          checked={settings.wakeWord}
          onChange={(wakeWord) => update({ wakeWord })}
        />
        <Toggle
          label="Save battery"
          note="When the laptop is unplugged, stop listening for “Hey Jarvis”. The shortcut and the Talk button still work."
          checked={settings.saveBattery}
          onChange={(saveBattery) => update({ saveBattery })}
        />
        <Toggle
          label="Show the window when called"
          checked={settings.showOnWake}
          onChange={(showOnWake) => update({ showOnWake })}
        />
        <div className="row">
          <label htmlFor="voice">Voice</label>
          <select id="voice" value={settings.voice} onChange={(event) => update({ voice: event.target.value })}>
            {VOICES.map((option) => (
              <option key={option.id} value={option.id}>
                {option.name}
              </option>
            ))}
          </select>
        </div>
        <div className="row">
          <label htmlFor="rate">Speaking speed</label>
          <div className="volume">
            <input
              id="rate"
              type="range"
              min={75}
              max={140}
              step={5}
              value={Math.round(settings.speechRate * 100)}
              onChange={(event) => update({ speechRate: Number(event.target.value) / 100 })}
            />
            <output htmlFor="rate">{Math.round(settings.speechRate * 100)}%</output>
          </div>
        </div>
        <div className="row">
          <span>Hear this voice</span>
          <button
            className="button"
            disabled={voice.engine !== 'ready' || facts.activity !== 'idle'}
            onClick={() => window.jarvis.tryVoice()}
          >
            Play a sample
          </button>
        </div>
        {timing && (
          <div className="row">
            <span>Time to the last answer</span>
            <span>
              {AI_SERVICES[service].name} {(timing.ai / 1000).toFixed(1)} s, voice {(timing.voice / 1000).toFixed(1)} s
            </span>
          </div>
        )}
      </Group>

      <Group title="Sound">
        <DeviceRow
          label="Microphone"
          value={settings.inputDeviceId}
          devices={inputs}
          onChange={(inputDeviceId) => update({ inputDeviceId })}
        />
        <div className="row">
          <div>
            <span>Microphone test</span>
            <p className="note">
              {facts.muted
                ? 'Unmute the microphone to test it.'
                : 'Speak and watch the core move. Nothing is recorded or sent.'}
            </p>
          </div>
          <button className="button" disabled={facts.muted || (facts.activity !== 'idle' && !testing)} onClick={toggleMicTest}>
            {testing ? 'Stop test' : 'Test microphone'}
          </button>
        </div>
        <DeviceRow
          label="Speaker"
          value={settings.outputDeviceId}
          devices={outputs}
          onChange={(outputDeviceId) => update({ outputDeviceId })}
        />
        <div className="row">
          <label htmlFor="volume">JARVIS volume</label>
          <div className="volume">
            <input
              id="volume"
              type="range"
              min={0}
              max={100}
              value={Math.round(settings.outputVolume * 100)}
              onChange={(event) => update({ outputVolume: Number(event.target.value) / 100 })}
            />
            <output htmlFor="volume">{Math.round(settings.outputVolume * 100)}%</output>
          </div>
        </div>
        <div className="row">
          <span>Speaker test</span>
          <button className="button" disabled={facts.activity !== 'idle'} onClick={testSpeaker}>
            Play a chime
          </button>
        </div>
      </Group>

      <Group title="Appearance">
        <Toggle
          label="Calmer motion"
          note="Slows the animation and turns off transitions."
          checked={settings.reducedMotion}
          onChange={(reducedMotion) => update({ reducedMotion })}
        />
        <div className="stacked">
          <span id="preview-label">Preview the six states</span>
          <p className="note">This only changes the picture. JARVIS is not really doing these things.</p>
          <div className="choices" role="group" aria-labelledby="preview-label">
            {ASSISTANT_STATES.map((state) => (
              <button
                key={state}
                className="button"
                aria-pressed={preview === state}
                onClick={() => setPreview(preview === state ? null : state)}
              >
                {STATE_NAME[state]}
              </button>
            ))}
          </div>
        </div>
      </Group>

      <p className="note">JARVIS {version}. Settings, history and sound stay on this computer. The words of a conversation go to{' '}
        {AI_SERVICES[service].name}, made by {AI_SERVICES[service].company}, to get an answer.</p>
    </section>
  )
}
