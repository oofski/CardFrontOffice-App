import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ACTIVITY_KIND_LABELS, ACTIVITY_KINDS, CLIENT_STAGE_LABELS, CLIENT_STAGES, formatCents, parseMoneyToCents, type ActivityKind } from '@cfo/domain'
import { Badge, Button, Card, CenterLoader, Checkbox, Empty, Field, Input, Notice, Select, Textarea } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { formatDay, formatInstant } from '../../lib/format'

interface Contact {
  id: string
  name: string
  title: string | null
  email: string | null
  phone: string | null
  isPrimary: boolean
}

export interface Task {
  id: string
  title: string
  dueDate: string | null
  assigneeId: string | null
  assigneeName: string | null
  doneAt: string | null
  overdue: boolean
  dueToday: boolean
}

type TimelineEntry =
  | { type: 'activity'; id: string; kind: ActivityKind; body: string; authorName: string | null; createdAt: string }
  | { type: 'event'; id: string; action: string; userName: string | null; impersonatorName: string | null; createdAt: string }

interface Crm {
  today: string
  profile: { stage: string; ownerUserId: string | null; monthlyPriceCents: number | null; tags: string[] }
  contacts: Contact[]
  tasks: Task[]
  timeline: TimelineEntry[]
}

export interface Staff {
  id: string
  name: string
  email: string
}

export function useStaff() {
  return useQuery({ queryKey: ['admin', 'staff'], queryFn: () => api.get<Staff[]>('/api/admin/staff'), staleTime: 300_000 })
}

/** What an audit action means, in words, for the client's timeline. */
const EVENT_WORDS: Record<string, string> = {
  'workspace.create': 'Workspace created',
  'admin.workspace.create': 'Workspace created by Card Front Office',
  'admin.workspace.update': 'Plan or account details changed',
  'admin.override.create': 'Feature switch added',
  'admin.override.revoke': 'Feature switch ended',
  'invitation.create': 'Someone was invited',
  'invitation.accept': 'An invitation was accepted',
  'invitation.cancel': 'An invitation was cancelled',
  'member.role.update': 'Someone’s role changed',
  'member.remove': 'Someone was removed',
  'support.start': 'Support visit started',
  'support.end': 'Support visit ended',
  'workspace.update': 'Workspace details changed',
  'workspace.logo.update': 'Logo uploaded',
  'workspace.logo.remove': 'Logo removed',
  'workspace.support_access.update': 'Support access setting changed',
  'note.create': 'A note was added',
  'note.update': 'A note was edited',
  'note.delete': 'A note was deleted'
}
const eventWords = (action: string) => EVENT_WORDS[action] ?? action.replace(/[._]/g, ' ')

/**
 * The Overview tab of a client's page in the console: the relationship
 * (stage, who looks after them, what they pay), follow-ups, contacts and the
 * timeline. Staff only; the client never sees any of it.
 */
export function ClientOverview({ orgId }: { orgId: string }) {
  const qc = useQueryClient()
  const key = ['admin', 'crm', orgId]
  const q = useQuery({ queryKey: key, queryFn: () => api.get<Crm>(`/api/admin/workspaces/${orgId}/crm`) })
  const staff = useStaff()
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin'] })

  // Relationship
  const [stage, setStage] = useState('onboarding')
  const [owner, setOwner] = useState('')
  const [price, setPrice] = useState('')
  const [tags, setTags] = useState('')
  useEffect(() => {
    if (!q.data) return
    const p = q.data.profile
    setStage(p.stage)
    setOwner(p.ownerUserId ?? '')
    setPrice(p.monthlyPriceCents === null ? '' : (p.monthlyPriceCents / 100).toFixed(2))
    setTags(p.tags.join(', '))
  }, [q.data])
  const parsedPrice = price.trim() === '' ? null : parseMoneyToCents(price)
  const priceCents = parsedPrice !== null && parsedPrice < 0 ? null : parsedPrice
  const saveProfile = useMutation({
    mutationFn: () =>
      api.patch(`/api/admin/workspaces/${orgId}/profile`, {
        stage,
        ownerUserId: owner || null,
        monthlyPriceCents: priceCents,
        tags: tags.split(',').map((x) => x.trim()).filter(Boolean)
      }),
    onSuccess: refresh
  })

  // Follow-ups
  const [taskTitle, setTaskTitle] = useState('')
  const [taskDue, setTaskDue] = useState('')
  const addTask = useMutation({
    mutationFn: () => api.post('/api/admin/tasks', { orgId, title: taskTitle, dueDate: taskDue || null }),
    onSuccess: () => {
      setTaskTitle('')
      setTaskDue('')
      void refresh()
    }
  })
  const toggleTask = useMutation({ mutationFn: (t: Task) => api.patch(`/api/admin/tasks/${t.id}`, { done: !t.doneAt }), onSuccess: refresh })

  // Contacts
  const [cName, setCName] = useState('')
  const [cTitle, setCTitle] = useState('')
  const [cEmail, setCEmail] = useState('')
  const [cPhone, setCPhone] = useState('')
  const [cPrimary, setCPrimary] = useState(false)
  const addContact = useMutation({
    mutationFn: () => api.post(`/api/admin/workspaces/${orgId}/contacts`, { name: cName, title: cTitle, email: cEmail, phone: cPhone, isPrimary: cPrimary }),
    onSuccess: () => {
      setCName('')
      setCTitle('')
      setCEmail('')
      setCPhone('')
      setCPrimary(false)
      void refresh()
    }
  })
  const removeContact = useMutation({ mutationFn: (id: string) => api.del(`/api/admin/workspaces/${orgId}/contacts/${id}`), onSuccess: refresh })

  // Timeline
  const [kind, setKind] = useState<ActivityKind>('note')
  const [body, setBody] = useState('')
  const addNote = useMutation({
    mutationFn: () => api.post(`/api/admin/workspaces/${orgId}/activities`, { kind, body }),
    onSuccess: () => {
      setBody('')
      void refresh()
    }
  })

  if (q.isLoading) return <CenterLoader />
  if (q.isError || !q.data) return <Notice tone="error">{errorMessage(q.error)}</Notice>
  const d = q.data
  const openTasks = d.tasks.filter((t) => !t.doneAt)
  const doneTasks = d.tasks.filter((t) => t.doneAt)

  const submit = (fn: () => void) => (e: FormEvent) => {
    e.preventDefault()
    fn()
  }

  return (
    <div className="detail-grid">
      <div className="stack">
        <Card title="Follow-ups" flush>
          {openTasks.length ? (
            <div data-testid="client-followups">
              {openTasks.map((t) => (
                <TaskRow key={t.id} t={t} onToggle={() => toggleTask.mutate(t)} />
              ))}
            </div>
          ) : (
            <Empty title="Nothing to follow up" />
          )}
          <form className="card-body row wrap" onSubmit={submit(() => addTask.mutate())} style={{ borderTop: '1px solid var(--border)' }}>
            <Input aria-label="New follow-up" placeholder="What needs doing" value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} className="grow" style={{ minWidth: 200 }} />
            <Input aria-label="Due date" type="date" value={taskDue} onChange={(e) => setTaskDue(e.target.value)} style={{ width: 160 }} />
            <Button type="submit" disabled={!taskTitle.trim()} loading={addTask.isPending}>
              Add follow-up
            </Button>
            {addTask.isError ? <Notice tone="error">{errorMessage(addTask.error)}</Notice> : null}
          </form>
          {doneTasks.length ? (
            <details className="card-body" style={{ borderTop: '1px solid var(--border)' }}>
              <summary className="muted small">Done in the last 30 days ({doneTasks.length})</summary>
              {doneTasks.map((t) => (
                <TaskRow key={t.id} t={t} onToggle={() => toggleTask.mutate(t)} />
              ))}
            </details>
          ) : null}
        </Card>

        <Card title="Timeline" flush>
          <form className="card-body stack tight" onSubmit={submit(() => addNote.mutate())} style={{ borderBottom: '1px solid var(--border)' }}>
            <div className="row">
              <Select aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value as ActivityKind)} style={{ width: 130 }}>
                {ACTIVITY_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {ACTIVITY_KIND_LABELS[k]}
                  </option>
                ))}
              </Select>
              <span className="muted small">Only Card Front Office staff see this.</span>
            </div>
            <Textarea aria-label="Note" rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder="What happened, what was agreed, what’s next" />
            <div>
              <Button type="submit" size="sm" disabled={!body.trim()} loading={addNote.isPending}>
                Add to timeline
              </Button>
            </div>
            {addNote.isError ? <Notice tone="error">{errorMessage(addNote.error)}</Notice> : null}
          </form>
          {d.timeline.length ? (
            <ul className="timeline" data-testid="timeline">
              {d.timeline.map((e) =>
                e.type === 'activity' ? (
                  <li key={`a-${e.id}`}>
                    <div className="meta">
                      <Badge tone="brand">{ACTIVITY_KIND_LABELS[e.kind] ?? e.kind}</Badge>
                      <span>{e.authorName ?? 'Someone'}</span>
                      <span>{formatInstant(e.createdAt)}</span>
                    </div>
                    <div className="body">{e.body}</div>
                  </li>
                ) : (
                  <li key={`e-${e.id}`}>
                    <div className="meta">
                      <span>{formatInstant(e.createdAt)}</span>
                      {e.userName ? <span>· {e.userName}</span> : null}
                      {e.impersonatorName ? <Badge tone="support">via support: {e.impersonatorName}</Badge> : null}
                    </div>
                    <div className="body muted">{eventWords(e.action)}</div>
                  </li>
                )
              )}
            </ul>
          ) : (
            <Empty title="Nothing yet" />
          )}
        </Card>
      </div>

      <div className="stack">
        <Card title="Relationship">
          <form className="stack" onSubmit={submit(() => saveProfile.mutate())}>
            <Field label="Stage" htmlFor="p-stage">
              <Select id="p-stage" value={stage} onChange={(e) => setStage(e.target.value)}>
                {CLIENT_STAGES.map((s) => (
                  <option key={s} value={s}>
                    {CLIENT_STAGE_LABELS[s]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Looked after by" htmlFor="p-owner">
              <Select id="p-owner" value={owner} onChange={(e) => setOwner(e.target.value)}>
                <option value="">Nobody yet</option>
                {(staff.data ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label="Monthly price"
              htmlFor="p-price"
              hint="What they pay per month, as agreed. Counts toward monthly revenue while they are active or past due."
              error={price.trim() && priceCents === null ? 'Enter an amount like 149 or 149.50' : null}
            >
              <Input id="p-price" inputMode="decimal" placeholder="0.00" value={price} onChange={(e) => setPrice(e.target.value)} style={{ maxWidth: 160 }} />
            </Field>
            <Field label="Tags" htmlFor="p-tags" hint="Separated by commas, e.g. card-show, wholesale">
              <Input id="p-tags" value={tags} onChange={(e) => setTags(e.target.value)} />
            </Field>
            {saveProfile.isError ? <Notice tone="error">{errorMessage(saveProfile.error)}</Notice> : null}
            {saveProfile.isSuccess && !saveProfile.isPending ? <Notice tone="success">Saved.</Notice> : null}
            <div>
              <Button type="submit" variant="primary" disabled={!!price.trim() && priceCents === null} loading={saveProfile.isPending}>
                Save relationship
              </Button>
            </div>
            {d.profile.monthlyPriceCents !== null ? <p className="muted small">Recorded price: {formatCents(d.profile.monthlyPriceCents)} a month.</p> : null}
          </form>
        </Card>

        <Card title="Contacts" flush>
          {d.contacts.length ? (
            <ul className="attention-list" data-testid="contacts">
              {d.contacts.map((c) => (
                <li key={c.id}>
                  <div>
                    <div className="row">
                      <strong>{c.name}</strong>
                      {c.isPrimary ? <Badge tone="brand">Primary</Badge> : null}
                    </div>
                    <div className="muted small">{[c.title, c.email, c.phone].filter(Boolean).join(' · ') || 'No details'}</div>
                  </div>
                  <Button size="sm" variant="ghost" onClick={() => removeContact.mutate(c.id)} aria-label={`Remove ${c.name}`}>
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <Empty title="No contacts yet" />
          )}
          <form className="card-body stack tight" onSubmit={submit(() => addContact.mutate())} style={{ borderTop: '1px solid var(--border)' }}>
            <Input aria-label="Contact name" placeholder="Name" value={cName} onChange={(e) => setCName(e.target.value)} />
            <Input aria-label="Contact title" placeholder="Title, e.g. Owner" value={cTitle} onChange={(e) => setCTitle(e.target.value)} />
            <Input aria-label="Contact email" placeholder="Email" type="email" value={cEmail} onChange={(e) => setCEmail(e.target.value)} />
            <Input aria-label="Contact phone" placeholder="Phone" value={cPhone} onChange={(e) => setCPhone(e.target.value)} />
            <Checkbox label="Primary contact" checked={cPrimary} onChange={(e) => setCPrimary(e.target.checked)} />
            {addContact.isError ? <Notice tone="error">{errorMessage(addContact.error)}</Notice> : null}
            <div>
              <Button type="submit" size="sm" disabled={!cName.trim()} loading={addContact.isPending}>
                Add contact
              </Button>
            </div>
          </form>
        </Card>
      </div>
    </div>
  )
}

export function TaskRow({ t, onToggle, client }: { t: Task & { orgName?: string | null }; onToggle: () => void; client?: ReactNode }) {
  return (
    <div className={`task-row${t.doneAt ? ' done' : ''}`} data-testid="task-row">
      <input type="checkbox" checked={!!t.doneAt} onChange={onToggle} aria-label={t.doneAt ? `Mark “${t.title}” not done` : `Mark “${t.title}” done`} />
      <div className="grow">
        <div className="title">{t.title}</div>
        <div className="muted small row wrap">
          {client}
          <span>{t.assigneeName ?? 'Unassigned'}</span>
        </div>
      </div>
      {t.overdue ? <Badge tone="danger">Overdue · {formatDay(t.dueDate)}</Badge> : t.dueToday ? <Badge tone="warning">Today</Badge> : t.dueDate ? <span className="muted small nowrap">{formatDay(t.dueDate)}</span> : null}
    </div>
  )
}
