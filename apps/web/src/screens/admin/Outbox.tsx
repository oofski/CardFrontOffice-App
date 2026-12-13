import { useQuery } from '@tanstack/react-query'
import { Card, CenterLoader, Empty, PageHead } from '@cfo/ui'
import { api } from '../../lib/api'
import { formatInstant } from '../../lib/format'

interface Message {
  to: string
  subject: string
  text: string
  sentAt: string
}

/** The dev mailbox: on staging (no real email yet), the invitations and links that would have been sent. */
export function AdminOutbox() {
  const q = useQuery({ queryKey: ['admin', 'outbox'], queryFn: () => api.get<{ kind: string; messages: Message[] }>('/api/admin/outbox'), refetchInterval: 10_000 })
  if (q.isLoading) return <CenterLoader />
  const messages = [...(q.data?.messages ?? [])].reverse()
  return (
    <div className="page wide">
      <PageHead title="Outbox" sub="Emails the app would have sent. Kept in memory: a restart empties it." />
      {!messages.length ? (
        <Card>
          <Empty title="No emails yet" />
        </Card>
      ) : (
        <div className="stack">
          {messages.map((m, i) => (
            <Card key={i} title={<div><h2>{m.subject}</h2><div className="muted small">to {m.to} · {formatInstant(m.sentAt)}</div></div>}>
              <pre className="json mail-text">{m.text}</pre>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}
