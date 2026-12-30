import { useEffect, useRef, useState } from 'react'
import type { Message } from '@shared/api'

export function MessageList({ messages }: { messages: Message[] }): React.JSX.Element {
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

/** The conversation happening now. Phase 2 supplies the messages. */
export function LivePanel(): React.JSX.Element {
  const [messages] = useState<Message[]>([])
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // Braces matter: this returns a promise, which React would mistake for a cleanup function.
    void end.current?.scrollIntoView({ block: 'end' })
  }, [messages])
  return (
    <section className="sheet-body" aria-labelledby="live-title">
      <h2 id="live-title">Transcript</h2>
      {messages.length === 0 ? (
        <p className="empty">
          Nothing said yet. JARVIS can’t hear or answer until voice is added in Phase 2. What you both say will then appear
          here as you talk.
        </p>
      ) : (
        <MessageList messages={messages} />
      )}
      <div ref={end} />
    </section>
  )
}
