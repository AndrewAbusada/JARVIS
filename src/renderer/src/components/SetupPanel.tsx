import { useId, useState } from 'react'
import { AI_SERVICES, MODELS, serviceFor, type AiService } from '@shared/settings'
import { useStore } from '../lib/store'

export function VoiceDownload(): React.JSX.Element | null {
  const voice = useStore((s) => s.snapshot?.voice)
  if (!voice) return null
  if (voice.files === 'downloading') {
    const percent = Math.floor(voice.progress * 100)
    return (
      <div className="key-form">
        <progress value={voice.progress} aria-label="Voice download" />
        <p className="note" role="status">
          {percent < 100 ? `Downloading, ${percent}%` : 'Unpacking'}. You can keep using your computer.
        </p>
      </div>
    )
  }
  return (
    <div className="setup-step">
      <p className="note">
        One download of about 620 MB. It lets JARVIS hear and speak on this computer, without sending sound anywhere.
      </p>
      {voice.problem && (
        <p className="note problem" role="alert">
          {voice.problem}
        </p>
      )}
      <button className="button" onClick={() => window.jarvis.downloadVoice()}>
        {voice.problem ? 'Try again' : 'Download voice files'}
      </button>
    </div>
  )
}

const KEY_NOTES: Record<AiService, string> = {
  gemini:
    "JARVIS thinks with Google's Gemini, through a free key from your own Google account. Google limits how many free questions you can ask, and you must be 18 or older. On the free plan, Google may use what you say to improve its products, and people there may read it. Don't tell it anything private.",
  claude:
    'JARVIS thinks with Claude, through a key from your own Claude developer account. That account is separate from a Claude subscription and charges for what you use.'
}

export function ModelRow({ model }: { model: string }): React.JSX.Element {
  const id = useId()
  return (
    <div className="stacked">
      <label htmlFor={id}>AI model</label>
      <select id={id} value={model} onChange={(event) => window.jarvis.updateSettings({ model: event.target.value })}>
        {MODELS.map((option) => (
          <option key={option.id} value={option.id}>
            {option.name}: {option.note}
          </option>
        ))}
      </select>
    </div>
  )
}

/** Give this the service as its key, so that switching never carries a half-typed key across. */
export function ApiKeyForm({ service }: { service: AiService }): React.JSX.Element {
  const [key, setKey] = useState('')
  const [checking, setChecking] = useState(false)
  const [problem, setProblem] = useState('')

  async function save(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    setChecking(true)
    setProblem('')
    const result = await window.jarvis.setApiKey(key)
    setChecking(false)
    if (!result.ok) setProblem(result.error)
  }

  return (
    <form className="key-form" onSubmit={save}>
      <p className="note">{KEY_NOTES[service]}</p>
      <button type="button" className="button" onClick={() => window.jarvis.openKeyPage()}>
        Get a key
      </button>
      <input
        type="password"
        aria-label={`${AI_SERVICES[service].name} API key`}
        placeholder={`Starts with ${AI_SERVICES[service].keyStart}`}
        autoComplete="off"
        spellCheck={false}
        value={key}
        onChange={(event) => setKey(event.target.value)}
      />
      {problem && (
        <p className="note problem" role="alert">
          {problem}
        </p>
      )}
      <button className="button" disabled={checking || !key.trim()}>
        {checking ? 'Checking key' : 'Save key'}
      </button>
    </form>
  )
}

/** The two things JARVIS needs before it can talk. */
export function SetupPanel(): React.JSX.Element | null {
  const snapshot = useStore((s) => s.snapshot)
  if (!snapshot) return null
  const { voice, hasApiKey, settings } = snapshot
  const service = serviceFor(settings.model)
  return (
    <ol className="setup">
      <li>
        <h3>1. Voice</h3>
        {voice.files === 'ready' ? (
          <p className="note">{voice.engine === 'ready' ? 'Ready.' : 'Downloaded. Starting up.'}</p>
        ) : (
          <VoiceDownload />
        )}
      </li>
      <li>
        <h3>2. Intelligence</h3>
        <ModelRow model={settings.model} />
        {hasApiKey ? (
          <p className="note">Your {AI_SERVICES[service].name} API key is saved, and encrypted by Windows.</p>
        ) : (
          <ApiKeyForm key={service} service={service} />
        )}
      </li>
    </ol>
  )
}
