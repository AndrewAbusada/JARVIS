import { Pencil, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { LONGEST_MEMORY, type Memory, type MemoryChange } from '@shared/memory'
import type { Result } from '@shared/api'
import { AI_SERVICES, serviceFor } from '@shared/settings'
import { useStore } from '../lib/store'
import { ConfirmButton } from './ConfirmButton'
import { Toggle } from './SettingsPanel'

const CARD_TITLES: Record<MemoryChange['kind'], string> = {
  add: 'Remember this?',
  replace: 'Update this memory?',
  forget: 'Forget this?'
}

/** JARVIS asking before it changes anything. */
export function MemoryCard({ suggestion }: { suggestion: MemoryChange }): React.JSX.Element {
  const decide = (accepted: boolean): void => void window.jarvis.decideMemory(suggestion, accepted)
  const forgetting = suggestion.kind === 'forget'
  return (
    <div className="memory-card" role="group" aria-label={CARD_TITLES[suggestion.kind]}>
      <h3>{CARD_TITLES[suggestion.kind]}</h3>
      {suggestion.kind === 'replace' && <p className="old">{suggestion.before}</p>}
      <p>{forgetting ? suggestion.before : suggestion.content}</p>
      <div className="choices">
        <button className="button" onClick={() => decide(true)}>
          {forgetting ? 'Forget it' : 'Save'}
        </button>
        <button className="button" onClick={() => decide(false)}>
          {forgetting ? 'Keep it' : "Don't save"}
        </button>
      </div>
      <p className="note">You can also say yes or no after JARVIS asks.</p>
    </div>
  )
}

function MemoryForm(props: {
  label: string
  start?: string
  action: string
  onSave: (content: string) => Promise<Result>
  onDone?: () => void
}): React.JSX.Element {
  const [text, setText] = useState(props.start ?? '')
  const [problem, setProblem] = useState('')

  async function save(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    const result = await props.onSave(text)
    setProblem(result.ok ? '' : result.error)
    if (!result.ok) return
    setText('')
    props.onDone?.()
  }

  return (
    <form className="memory-form" onSubmit={save}>
      <textarea
        aria-label={props.label}
        placeholder="You prefer short answers."
        rows={2}
        maxLength={LONGEST_MEMORY}
        autoFocus={props.onDone !== undefined}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {problem && (
        <p className="note problem" role="alert">
          {problem}
        </p>
      )}
      <div className="choices">
        <button className="button" disabled={!text.trim()}>
          {props.action}
        </button>
        {props.onDone && (
          <button type="button" className="button" onClick={props.onDone}>
            Cancel
          </button>
        )}
      </div>
    </form>
  )
}

function MemoryRow({ memory }: { memory: Memory }): React.JSX.Element {
  const [editing, setEditing] = useState(false)
  if (editing) {
    return (
      <li>
        <MemoryForm
          label="Edit memory"
          start={memory.content}
          action="Save changes"
          onSave={(content) => window.jarvis.updateMemory(memory.id, content)}
          onDone={() => setEditing(false)}
        />
      </li>
    )
  }
  return (
    <li>
      <p>{memory.content}</p>
      <p className="note">
        {memory.updatedAt === memory.createdAt ? 'Saved' : 'Changed'}{' '}
        {new Date(memory.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
      </p>
      <div className="choices">
        <button className="button" aria-label={`Edit: ${memory.content}`} onClick={() => setEditing(true)}>
          <Pencil size={14} aria-hidden="true" /> Edit
        </button>
        <ConfirmButton
          label="Delete"
          confirm="Delete for good"
          icon={<Trash2 size={14} aria-hidden="true" />}
          onConfirm={() => window.jarvis.deleteMemory(memory.id)}
        />
      </div>
    </li>
  )
}

/** Everything JARVIS remembers, and full control over it. */
export function MemoryPanel(): React.JSX.Element | null {
  const snapshot = useStore((s) => s.snapshot)
  if (!snapshot) return null
  const { memories, settings } = snapshot
  const service = serviceFor(settings.model)
  return (
    <section className="sheet-body" aria-labelledby="memory-title">
      <h2 id="memory-title">Memory</h2>
      <Toggle
        label="Use memory"
        note="JARVIS keeps what you approve in mind, and may suggest something new to remember."
        checked={settings.useMemory}
        onChange={(useMemory) => void window.jarvis.updateSettings({ useMemory })}
      />
      <p className="note memory-privacy">
        Memories are saved on this computer. While memory is on, they are sent to {AI_SERVICES[service].name} with each question.
        {service === 'gemini' && ' On the free plan, Google may use them to improve its products and people there may read them, so save nothing private.'}
      </p>
      <MemoryForm label="New memory" action="Add" onSave={(content) => window.jarvis.addMemory(content)} />
      {memories.length === 0 ? (
        <p className="empty">Nothing saved yet. Tell JARVIS “Remember that…”, or type something above.</p>
      ) : (
        <>
          <ul className="memories">
            {memories.toReversed().map((memory) => (
              <MemoryRow key={memory.id} memory={memory} />
            ))}
          </ul>
          <ConfirmButton
            label="Clear memory"
            confirm="Forget everything for good"
            icon={<Trash2 size={15} aria-hidden="true" />}
            onConfirm={() => window.jarvis.clearMemories()}
          />
        </>
      )}
    </section>
  )
}
