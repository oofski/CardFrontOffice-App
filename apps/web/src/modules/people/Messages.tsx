import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { MODULES } from '@cfo/entitlements'
import { PEOPLE_MESSAGE_MAX, PEOPLE_THREAD_TITLE_MAX } from '@cfo/domain'
import { Badge, Button, Card, CenterLoader, Empty, Field, Input, Modal, Notice, Textarea } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { formatInstant } from '../../lib/format'
import { usePermission } from '../../lib/session'
import { SubLink } from '../kit'
import { roleLabel, usePeopleApi, useStaff, type PeopleMe, type ThreadDetail, type ThreadSummary } from './data'

/**
 * TEAM MESSAGES. Everybody reads and replies to the conversations they are
 * in; starting one, messaging everyone and adding people need
 * messages.broadcast. Everything said is kept here.
 */
export function Messages({ me, threadId }: { me: PeopleMe; threadId: string | null }) {
  const { url, key, ws } = usePeopleApi()
  const canStart = usePermission('messages.broadcast')
  const navigate = useNavigate()
  const list = useQuery({ queryKey: key('messages'), queryFn: () => api.get<ThreadSummary[]>(url('/messages')), refetchInterval: 30_000 })
  const [query, setQuery] = useState('')
  const [starting, setStarting] = useState<'new' | 'everyone' | null>(null)
  const close = useCallback(() => setStarting(null), [])
  const open = useCallback(
    (id: string) => void navigate({ to: '/$orgSlug/$module/$', params: { orgSlug: ws.org.slug, module: MODULES.people.path, _splat: `messages/${id}` } }),
    [navigate, ws.org.slug]
  )
  const needle = query.trim().toLowerCase()
  const threads = useMemo(
    () => (list.data ?? []).filter((t) => !needle || t.displayTitle.toLowerCase().includes(needle) || (t.lastMessage ?? '').toLowerCase().includes(needle)),
    [list.data, needle]
  )

  return (
    <div className="pp-msgs" data-open={threadId ? 'thread' : 'list'}>
      <Card
        flush
        className="pp-msgs-list"
        title="Conversations"
      >
        {canStart ? (
          <div className="row wrap pp-pad-x pp-gap-top">
            <Button size="sm" variant="primary" onClick={() => setStarting('new')}>
              New conversation
            </Button>
            <Button size="sm" onClick={() => setStarting('everyone')}>
              Notify everyone
            </Button>
          </div>
        ) : null}
        <div className="pp-pad-x pp-gap-top">
          <Input value={query} placeholder="Search conversations…" aria-label="Search conversations" onChange={(e) => setQuery(e.target.value)} />
        </div>
        {list.isLoading ? (
          <CenterLoader />
        ) : list.isError ? (
          <div className="card-body">
            <Notice tone="error">{errorMessage(list.error)}</Notice>
          </div>
        ) : threads.length === 0 ? (
          needle ? (
            <Empty title="Nothing matches that" />
          ) : (
            <Empty title="No conversations yet">
              <p>{canStart ? 'Start one with the button above.' : 'You will see conversations here once somebody adds you to one.'}</p>
            </Empty>
          )
        ) : (
          <ul className="pp-threads">
            {threads.map((t) => (
              <li key={t.id}>
                <SubLink to={`messages/${t.id}`} className={`pp-thread${t.id === threadId ? ' is-on' : ''}`} data-testid="thread-link">
                  <span className="row between">
                    <b className="pp-thread-title">{t.displayTitle}</b>
                    {t.unread > 0 ? <Badge tone="brand">{t.unread}</Badge> : <span className="muted small nowrap">{t.lastMessageAt ? formatInstant(t.lastMessageAt, me.timeZone, { withYear: false }) : ''}</span>}
                  </span>
                  <span className="muted small pp-thread-last">{t.lastMessage ?? 'Nothing said yet.'}</span>
                </SubLink>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <div className="pp-msgs-thread">
        {threadId ? (
          <Thread me={me} threadId={threadId} canAdd={canStart} />
        ) : (
          <Card>
            <Empty title="Pick a conversation">
              <p>Everything said in it is kept here.</p>
            </Empty>
          </Card>
        )}
      </div>
      {starting === 'new' ? <NewThread me={me} onClose={close} onMade={(id) => { setStarting(null); open(id) }} /> : null}
      {starting === 'everyone' ? <NotifyEveryone onClose={close} onMade={(id) => { setStarting(null); open(id) }} /> : null}
    </div>
  )
}

function Thread({ me, threadId, canAdd }: { me: PeopleMe; threadId: string; canAdd: boolean }) {
  const { url, key, refresh, ws } = usePeopleApi()
  const navigate = useNavigate()
  const thread = useQuery({ queryKey: key('messages', threadId), queryFn: () => api.get<ThreadDetail>(url(`/messages/${threadId}`)), refetchInterval: 15_000 })
  const [text, setText] = useState('')
  const [adding, setAdding] = useState(false)
  const closeAdd = useCallback(() => setAdding(false), [])
  const marked = useRef('')
  const bottom = useRef<HTMLDivElement>(null)
  const count = thread.data?.messages.length ?? 0
  const loaded = !!thread.data
  const readUrl = url(`/messages/${threadId}/read`)
  // Mark it read when a conversation opens or a new message arrives, once each.
  useEffect(() => {
    if (!loaded) return
    const stamp = `${readUrl}:${count}`
    if (marked.current === stamp) return
    marked.current = stamp
    bottom.current?.scrollIntoView({ block: 'end' })
    void api.post(readUrl).then(() => refresh())
  }, [readUrl, count, loaded, refresh])
  const send = useMutation({
    mutationFn: () => api.post(url(`/messages/${threadId}/messages`), { body: text }),
    onSuccess: () => {
      setText('')
      void refresh()
    }
  })
  const leave = useMutation({
    mutationFn: () => api.post(url(`/messages/${threadId}/leave`)),
    onSuccess: () => {
      void refresh()
      void navigate({ to: '/$orgSlug/$module/$', params: { orgSlug: ws.org.slug, module: MODULES.people.path, _splat: 'messages' } })
    }
  })

  if (thread.isLoading) return <CenterLoader />
  if (thread.isError || !thread.data) {
    return (
      <Card>
        <SubLink to="messages" className="btn btn-ghost btn-sm pp-back">
          ‹ Conversations
        </SubLink>
        <Notice tone="error">{errorMessage(thread.error)}</Notice>
      </Card>
    )
  }
  const t = thread.data
  const others = t.participants.filter((p) => p.staffId !== me.me.id)

  return (
    <Card
      flush
      title={
        <div className="pp-thread-head">
          <SubLink to="messages" className="btn btn-ghost btn-sm pp-back pp-phone-only">
            ‹
          </SubLink>
          <div>
            <h2>{t.displayTitle}</h2>
            <span className="muted small">{t.kind === 'broadcast' ? `Everyone · ${t.participants.length} people` : others.map((p) => p.name).join(', ') || 'Just you'}</span>
          </div>
        </div>
      }
      actions={
        <>
          {canAdd ? (
            <Button size="sm" variant="ghost" onClick={() => setAdding(true)}>
              Add people
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="ghost"
            loading={leave.isPending}
            onClick={() => {
              if (window.confirm('Leave this conversation? It stays for everybody else.')) leave.mutate()
            }}
          >
            Leave
          </Button>
        </>
      }
    >
      <div className="pp-bubbles" data-testid="thread">
        {t.messages.length === 0 ? <p className="muted small">No messages yet.</p> : null}
        {t.messages.map((m) => (
          <div key={m.id} className="pp-bubble" data-mine={m.mine ? 'true' : 'false'}>
            <div className="pp-bubble-who muted small">
              {m.mine ? 'You' : m.authorName} · {formatInstant(m.createdAt, me.timeZone, { withYear: false })}
            </div>
            <div className="pp-bubble-body">{m.body}</div>
          </div>
        ))}
        <div ref={bottom} />
      </div>
      <form
        className="pp-compose"
        onSubmit={(e) => {
          e.preventDefault()
          if (text.trim()) send.mutate()
        }}
      >
        {send.isError ? <Notice tone="error">{errorMessage(send.error)}</Notice> : null}
        <Textarea
          rows={2}
          value={text}
          maxLength={PEOPLE_MESSAGE_MAX}
          placeholder="Write a message…"
          aria-label="Write a message"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              if (text.trim() && !send.isPending) send.mutate()
            }
          }}
        />
        <Button type="submit" variant="primary" loading={send.isPending} disabled={!text.trim()}>
          Send
        </Button>
      </form>
      {adding ? <AddPeople thread={t} onClose={closeAdd} onDone={() => { setAdding(false); void refresh() }} /> : null}
    </Card>
  )
}

/** Tick people from the team. */
function PeoplePicker({ exclude, chosen, setChosen }: { exclude: Set<string>; chosen: Set<string>; setChosen: (s: Set<string>) => void }) {
  const staff = useStaff()
  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()
  const list = (staff.data ?? []).filter((s) => s.current && !exclude.has(s.id) && (!needle || s.name.toLowerCase().includes(needle) || (s.title ?? '').toLowerCase().includes(needle)))
  return (
    <div className="stack tight">
      <Input value={query} placeholder="Name or title…" aria-label="Find people" onChange={(e) => setQuery(e.target.value)} />
      <div className="pp-pick">
        {staff.isLoading ? <CenterLoader /> : null}
        {list.length === 0 && !staff.isLoading ? <p className="muted small">Nobody matches that.</p> : null}
        {list.map((s) => (
          <label key={s.id} className="pp-pick-row">
            <input
              type="checkbox"
              checked={chosen.has(s.id)}
              onChange={(e) => {
                const next = new Set(chosen)
                if (e.target.checked) next.add(s.id)
                else next.delete(s.id)
                setChosen(next)
              }}
            />
            <span>
              {s.name} <span className="muted small">{s.title || roleLabel(s.role)}</span>
            </span>
          </label>
        ))}
      </div>
    </div>
  )
}

function NewThread({ me, onClose, onMade }: { me: PeopleMe; onClose: () => void; onMade: (id: string) => void }) {
  const { url, refresh } = usePeopleApi()
  const [chosen, setChosen] = useState<Set<string>>(() => new Set())
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const exclude = useMemo(() => new Set([me.me.id]), [me.me.id])
  const start = useMutation({
    mutationFn: () => api.post<ThreadSummary>(url('/messages'), { participantIds: [...chosen], title: title.trim() || null, body: body.trim() || null }),
    onSuccess: (t) => {
      void refresh()
      onMade(t.id)
    }
  })
  return (
    <Modal
      title="New conversation"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={start.isPending} disabled={chosen.size === 0} onClick={() => start.mutate()}>
            Start
          </Button>
        </>
      }
    >
      <div className="stack">
        {start.isError ? <Notice tone="error">{errorMessage(start.error)}</Notice> : null}
        <PeoplePicker exclude={exclude} chosen={chosen} setChosen={setChosen} />
        {chosen.size > 1 ? <Input value={title} maxLength={PEOPLE_THREAD_TITLE_MAX} placeholder="Name this conversation (optional)" aria-label="Name" onChange={(e) => setTitle(e.target.value)} /> : null}
        <Textarea rows={3} value={body} maxLength={PEOPLE_MESSAGE_MAX} placeholder="First message (optional)" aria-label="First message" onChange={(e) => setBody(e.target.value)} />
      </div>
    </Modal>
  )
}

function NotifyEveryone({ onClose, onMade }: { onClose: () => void; onMade: (id: string) => void }) {
  const { url, refresh } = usePeopleApi()
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const send = useMutation({
    mutationFn: () => api.post<ThreadSummary>(url('/messages/broadcast'), { title: title.trim() || null, body }),
    onSuccess: (t) => {
      void refresh()
      onMade(t.id)
    }
  })
  return (
    <Modal
      title="Notify everyone"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={send.isPending} disabled={!body.trim()} onClick={() => send.mutate()}>
            Send to everyone
          </Button>
        </>
      }
    >
      <div className="stack">
        {send.isError ? <Notice tone="error">{errorMessage(send.error)}</Notice> : null}
        <p className="muted small">One message to everybody on the team right now, as a new conversation they can all reply in.</p>
        <Field label="Subject" htmlFor="pp-notify-title">
          <Input id="pp-notify-title" value={title} maxLength={PEOPLE_THREAD_TITLE_MAX} placeholder="What is this about? (optional)" onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label="Message" htmlFor="pp-notify-body">
          <Textarea id="pp-notify-body" rows={4} value={body} maxLength={PEOPLE_MESSAGE_MAX} placeholder="Message" onChange={(e) => setBody(e.target.value)} />
        </Field>
      </div>
    </Modal>
  )
}

function AddPeople({ thread, onClose, onDone }: { thread: ThreadDetail; onClose: () => void; onDone: () => void }) {
  const { url } = usePeopleApi()
  const [chosen, setChosen] = useState<Set<string>>(() => new Set())
  const exclude = useMemo(() => new Set(thread.participants.map((p) => p.staffId)), [thread.participants])
  const add = useMutation({ mutationFn: () => api.post(url(`/messages/${thread.id}/people`), { staffIds: [...chosen] }), onSuccess: onDone })
  return (
    <Modal
      title="Add people"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={add.isPending} disabled={chosen.size === 0} onClick={() => add.mutate()}>
            Add
          </Button>
        </>
      }
    >
      <div className="stack">
        {add.isError ? <Notice tone="error">{errorMessage(add.error)}</Notice> : null}
        <PeoplePicker exclude={exclude} chosen={chosen} setChosen={setChosen} />
      </div>
    </Modal>
  )
}
