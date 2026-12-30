import { ArrowLeft, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import type { Conversation, Message } from '@shared/api'
import { ConfirmButton } from './ConfirmButton'
import { MessageList } from './LivePanel'

const when = (time: number): string =>
  new Date(time).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

export function HistoryPanel(): React.JSX.Element {
  const [conversations, setConversations] = useState<Conversation[] | null>(null)
  const [open, setOpen] = useState<{ conversation: Conversation; messages: Message[] } | null>(null)

  const refresh = useCallback(async () => setConversations(await window.jarvis.listConversations()), [])
  useEffect(() => void refresh(), [refresh])

  async function remove(id: number): Promise<void> {
    await window.jarvis.deleteConversation(id)
    setOpen(null)
    await refresh()
  }

  if (open) {
    const { conversation, messages } = open
    return (
      <section className="sheet-body" aria-labelledby="history-title">
        <button className="quiet" onClick={() => setOpen(null)}>
          <ArrowLeft size={15} aria-hidden="true" /> All conversations
        </button>
        <h2 id="history-title">{conversation.title}</h2>
        <p className="note">{when(conversation.startedAt)}</p>
        <MessageList messages={messages} />
        <ConfirmButton label="Delete conversation" confirm="Delete for good" onConfirm={() => remove(conversation.id)} />
      </section>
    )
  }

  return (
    <section className="sheet-body" aria-labelledby="history-title">
      <h2 id="history-title">History</h2>
      {conversations?.length === 0 && (
        <p className="empty">No conversations yet. Each one will be saved here, on this computer only.</p>
      )}
      {conversations && conversations.length > 0 && (
        <>
          <ul className="conversations">
            {conversations.map((conversation) => (
              <li key={conversation.id}>
                <button
                  onClick={async () =>
                    setOpen({ conversation, messages: await window.jarvis.getMessages(conversation.id) })
                  }
                >
                  <strong>{conversation.title}</strong>
                  <span>
                    {when(conversation.updatedAt)}, {conversation.messageCount}{' '}
                    {conversation.messageCount === 1 ? 'message' : 'messages'}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <ConfirmButton
            label="Delete all history"
            confirm="Delete everything for good"
            icon={<Trash2 size={15} aria-hidden="true" />}
            onConfirm={async () => {
              await window.jarvis.clearHistory()
              await refresh()
            }}
          />
        </>
      )}
    </section>
  )
}
