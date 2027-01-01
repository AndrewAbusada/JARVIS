import { X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import type { Message } from '@shared/api'
import { sayWhen, type Reminder } from '@shared/reminders'
import { useStore } from '../lib/store'
import { PlanCard } from './ControlPanel'
import { MemoryCard } from './MemoryPanel'
import { SetupPanel } from './SetupPanel'

export function MessageList({
  messages
}: {
  messages: (Pick<Message, 'role' | 'content'> & { id: number | string })[]
}): React.JSX.Element {
  return (
    <ol className="messages">
      {messages.map((message) => (
        <li key={message.id} data-role={message.role}>
          <span>{message.role === 'user' ? 'You' : 'JARVIS'}</span>
          <p>{message.content}</p>
        </li>
      ))}
    </ol>
  )
}

/** Reminders and timers that are still to come. */
function ComingUp({ reminders }: { reminders: Reminder[] }): React.JSX.Element {
  return (
    <section className="coming-up" aria-labelledby="coming-up-title">
      <h3 id="coming-up-title">Coming up</h3>
      <ul className="chips">
        {reminders.map(({ id, text, at, repeat }) => (
          <li key={id}>
            {text || 'Timer'}, {sayWhen(at, Date.now())}
            {repeat !== 'never' && `, ${repeat}`}
            <button aria-label={`Cancel: ${text || 'Timer'}`} title="Cancel" onClick={() => window.jarvis.removeReminder(id)}>
              <X size={14} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** The conversation happening now. */
export function LivePanel(): React.JSX.Element {
  const live = useStore((s) => s.live)
  const ready = useStore((s) => s.snapshot?.voice.engine === 'ready' && s.snapshot.hasApiKey)
  const reminders = useStore((s) => s.snapshot?.reminders)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // Braces matter: this returns a promise, which React would mistake for a cleanup function.
    void end.current?.scrollIntoView({ block: 'end' })
  }, [live])

  const isEmpty = live.messages.length === 0 && !live.hearing
  return (
    <section className="sheet-body" aria-labelledby="live-title">
      <div className="sheet-heading">
        <h2 id="live-title">{ready ? 'Transcript' : 'Set up JARVIS'}</h2>
        {live.messages.length > 0 && (
          <button className="quiet" onClick={() => window.jarvis.newConversation()}>
            New conversation
          </button>
        )}
      </div>
      {reminders && reminders.length > 0 && <ComingUp reminders={reminders} />}
      {!ready && <SetupPanel />}
      {ready && isEmpty && <p className="empty">Nothing said yet. What you both say appears here as you talk.</p>}
      <MessageList messages={live.messages} />
      {live.hearing && (
        <p className="hearing">
          <span>You</span>
          {live.hearing}
        </p>
      )}
      {live.suggestion && <MemoryCard key={JSON.stringify(live.suggestion)} suggestion={live.suggestion} />}
      {live.plan && <PlanCard key={live.plan.id} plan={live.plan} />}
      <div ref={end} />
    </section>
  )
}
