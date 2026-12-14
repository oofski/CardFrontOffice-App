import { useState } from 'react'
import { Badge, Button, Card, CenterLoader, Empty, Field, Input, Modal, Notice, Select, Textarea } from '@cfo/ui'
import {
  HOME_RECURRING_DEFAULT_LEAD_DAYS,
  HOME_RECURRING_MAX_EVERY_DAYS,
  HOME_RECURRING_MAX_LEAD_DAYS,
  HOME_RECURRING_TITLE_MAX,
  HOME_TODO_MAX_LENGTH,
  addDays,
  businessToday,
  homeNextOccurrence,
  homeRecurringLabel,
  homeValidateRecurring,
  type HomeTodo
} from '@cfo/domain'
import { errorMessage } from '../../lib/api'
import { useWorkspace } from '../../lib/session'
import { homeApi, useHomeAccess, useHomeWrite, usePeople, useRecurring, useTodos, type HomePerson, type RecurringJob } from './api'
import { AddTodo, TodoLine, shortDay } from './parts'

/**
 * LISTS: every to-do and repeating job, to add, change, pause and delete.
 * People who hand out work (home.assign) choose whose list they are looking at,
 * or everyone's, and can put things on other people's lists.
 */
export function HomeLists() {
  const access = useHomeAccess()
  const people = usePeople(access.assign)
  const [who, setWho] = useState('me')
  return (
    <div className="stack">
      {access.assign ? (
        <div className="row wrap home-who">
          <label htmlFor="home-who" className="muted small">
            Whose list
          </label>
          <Select id="home-who" value={who} onChange={(e) => setWho(e.target.value)} style={{ maxWidth: 260 }}>
            <option value="me">Mine</option>
            {(people.data ?? [])
              .filter((p) => !p.isMe)
              .map((p) => (
                <option key={p.userId} value={p.userId}>
                  {p.name} · {p.roleLabel}
                </option>
              ))}
            <option value="all">Everyone’s</option>
          </Select>
        </div>
      ) : null}
      <div className="home-lists">
        <TodoCard who={who} people={access.assign ? (people.data ?? []) : undefined} />
        <JobsCard who={who} people={access.assign ? (people.data ?? []) : undefined} />
      </div>
    </div>
  )
}

function TodoCard({ who, people }: { who: string; people?: HomePerson[] }) {
  const todos = useTodos(who)
  const [editing, setEditing] = useState<HomeTodo | null>(null)
  const add = useHomeWrite(homeApi.addTodo)
  const patch = useHomeWrite(homeApi.patchTodo, () => setEditing(null))
  const remove = useHomeWrite(homeApi.deleteTodo)
  const clear = useHomeWrite(homeApi.clearDone)
  const list = todos.data?.todos ?? []
  const doneCount = list.filter((t) => t.done).length
  const everyone = who === 'all'
  const error = add.error ?? remove.error ?? clear.error ?? (editing ? null : patch.error)
  const defaultWho = who !== 'me' && who !== 'all' ? who : undefined
  return (
    <Card
      title="To-dos"
      actions={
        doneCount && !everyone ? (
          <Button size="sm" variant="ghost" loading={clear.isPending} onClick={() => clear.mutate(who === 'me' ? undefined : who)}>
            Clear {doneCount} ticked
          </Button>
        ) : null
      }
      flush
    >
      {error ? (
        <div className="home-pad">
          <Notice tone="error">{errorMessage(error)}</Notice>
        </div>
      ) : null}
      <AddTodo key={who} busy={add.isPending} people={people} defaultWho={defaultWho} onAdd={(body, assigneeId) => add.mutate({ body, assigneeId })} />
      {todos.isLoading ? (
        <CenterLoader />
      ) : todos.isError ? (
        <div className="home-pad">
          <Notice tone="error">{errorMessage(todos.error)}</Notice>
        </div>
      ) : !list.length ? (
        <Empty title="No to-dos">Add one above.</Empty>
      ) : (
        <ul className="home-list">
          {list.map((t) => (
            <TodoLine
              key={t.id}
              t={t}
              showWho={everyone}
              busy={patch.isPending && patch.variables?.id === t.id}
              onToggle={() => patch.mutate({ id: t.id, done: !t.done })}
              actions={
                <>
                  <Button size="sm" variant="ghost" onClick={() => setEditing(t)}>
                    Edit
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => remove.mutate(t.id)} aria-label={`Delete: ${t.body}`}>
                    Delete
                  </Button>
                </>
              }
            />
          ))}
        </ul>
      )}
      {editing ? <EditTodo t={editing} people={people} busy={patch.isPending} error={patch.error} onClose={() => setEditing(null)} onSave={(v) => patch.mutate({ id: editing.id, ...v })} /> : null}
    </Card>
  )
}

function EditTodo({ t, people, busy, error, onClose, onSave }: { t: HomeTodo; people?: HomePerson[]; busy: boolean; error: unknown; onClose: () => void; onSave: (v: { body: string; assigneeId?: string }) => void }) {
  const [body, setBody] = useState(t.body)
  const [who, setWho] = useState(t.assigneeId)
  return (
    <Modal
      title="Edit to-do"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} disabled={!body.trim()} onClick={() => onSave({ body: body.trim(), ...(people ? { assigneeId: who } : {}) })}>
            Save
          </Button>
        </>
      }
    >
      <div className="stack tight">
        {error ? <Notice tone="error">{errorMessage(error)}</Notice> : null}
        <Field label="To-do" htmlFor="edit-todo">
          <Textarea id="edit-todo" rows={3} value={body} maxLength={HOME_TODO_MAX_LENGTH} onChange={(e) => setBody(e.target.value)} />
        </Field>
        {people && people.length ? (
          <Field label="On whose list" htmlFor="edit-todo-who">
            <Select id="edit-todo-who" value={who} onChange={(e) => setWho(e.target.value)}>
              {people.map((p) => (
                <option key={p.userId} value={p.userId}>
                  {p.isMe ? 'Mine' : p.name}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
      </div>
    </Modal>
  )
}

/** The next occurrence of a job that is not asking for anything yet. */
function nextOf(j: RecurringJob, today: string): string {
  const after = j.lastDoneOn && j.lastDoneOn >= today ? addDays(j.lastDoneOn, 1) : today
  return homeNextOccurrence(j.anchorDate, j.everyDays, after)
}

function JobsCard({ who, people }: { who: string; people?: HomePerson[] }) {
  const ws = useWorkspace()
  const jobs = useRecurring(who)
  const today = jobs.data?.today ?? businessToday(ws.org.timeZone)
  const [form, setForm] = useState<RecurringJob | 'new' | null>(null)
  const [deleting, setDeleting] = useState<RecurringJob | null>(null)
  const tick = useHomeWrite(homeApi.tickJob)
  const undo = useHomeWrite(homeApi.undoJob)
  const pause = useHomeWrite(homeApi.patchJob)
  const remove = useHomeWrite(homeApi.deleteJob, () => setDeleting(null))
  const list = jobs.data?.tasks ?? []
  const everyone = who === 'all'
  const error = tick.error ?? undo.error ?? pause.error
  return (
    <Card
      title="Repeating jobs"
      actions={
        <Button size="sm" variant="primary" onClick={() => setForm('new')}>
          New repeating job
        </Button>
      }
      flush
    >
      {error ? (
        <div className="home-pad">
          <Notice tone="error">{errorMessage(error)}</Notice>
        </div>
      ) : null}
      {jobs.isLoading ? (
        <CenterLoader />
      ) : jobs.isError ? (
        <div className="home-pad">
          <Notice tone="error">{errorMessage(jobs.error)}</Notice>
        </div>
      ) : !list.length ? (
        <Empty title="No repeating jobs">Payroll every two weeks, a stock count every month: set it once and it comes back on its own.</Empty>
      ) : (
        <ul className="home-list">
          {list.map((j) => (
            <li key={j.id} className={`home-job${j.active ? '' : ' paused'}`} data-testid="job-row">
              <div className="grow">
                <div className="home-line-text">
                  {j.title} {!j.active ? <Badge>Paused</Badge> : null}
                </div>
                <div className={`home-meta${j.due && j.due.daysLate > 0 ? ' warn' : ''}`}>
                  {j.everyLabel}
                  {j.due ? ` · ${homeRecurringLabel(j.due)} (${shortDay(j.due.dueOn)})` : j.active ? ` · next ${shortDay(nextOf(j, today))}` : ''}
                  {j.lastDoneOn ? ` · last done for ${shortDay(j.lastDoneOn)}${j.lastDoneByName ? ` by ${j.lastDoneByName}` : ''}` : ''}
                  {everyone || (who !== 'me' && j.assigneeName) ? ` · ${j.assigneeName ?? 'Someone'}` : ''}
                </div>
              </div>
              <div className="home-line-acts">
                {j.due ? (
                  <Button size="sm" loading={tick.isPending && tick.variables?.id === j.id} onClick={() => tick.mutate({ id: j.id, occurrence: j.due!.dueOn })}>
                    Done
                  </Button>
                ) : null}
                {j.lastDoneOn ? (
                  <Button size="sm" variant="ghost" loading={undo.isPending && undo.variables?.id === j.id} onClick={() => undo.mutate({ id: j.id, occurrence: j.lastDoneOn! })}>
                    Undo last
                  </Button>
                ) : null}
                <Button size="sm" variant="ghost" onClick={() => setForm(j)}>
                  Edit
                </Button>
                <Button size="sm" variant="ghost" onClick={() => pause.mutate({ id: j.id, active: !j.active })}>
                  {j.active ? 'Pause' : 'Resume'}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setDeleting(j)}>
                  Delete
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {form ? <JobForm job={form === 'new' ? null : form} people={people} defaultWho={who !== 'me' && who !== 'all' ? who : undefined} today={today} onClose={() => setForm(null)} /> : null}
      {deleting ? (
        <Modal
          title={`Delete “${deleting.title}”?`}
          onClose={() => setDeleting(null)}
          footer={
            <>
              <Button onClick={() => setDeleting(null)}>Keep it</Button>
              <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate(deleting.id)}>
                Delete job
              </Button>
            </>
          }
        >
          {remove.isError ? <Notice tone="error">{errorMessage(remove.error)}</Notice> : null}
          <p>It stops coming back. To stop it for a while instead, pause it.</p>
        </Modal>
      ) : null}
    </Card>
  )
}

const EVERY_PRESETS = [
  { days: 1, label: 'Every day' },
  { days: 7, label: 'Every week' },
  { days: 14, label: 'Every 2 weeks' },
  { days: 28, label: 'Every 4 weeks' }
]

function JobForm({ job, people, defaultWho, today, onClose }: { job: RecurringJob | null; people?: HomePerson[]; defaultWho?: string; today: string; onClose: () => void }) {
  const [title, setTitle] = useState(job?.title ?? '')
  const [every, setEvery] = useState(String(job?.everyDays ?? 7))
  const [custom, setCustom] = useState(job ? !EVERY_PRESETS.some((p) => p.days === job.everyDays) : false)
  // The date shown is the occurrence the job is on now, not an anchor that may be years back.
  const shownAnchor = job ? (job.due?.dueOn ?? homeNextOccurrence(job.anchorDate, job.everyDays, today)) : today
  const meId = people?.find((p) => p.isMe)?.userId
  const [anchor, setAnchor] = useState(shownAnchor)
  const [lead, setLead] = useState(String(job?.leadDays ?? HOME_RECURRING_DEFAULT_LEAD_DAYS))
  const [who, setWho] = useState(job ? (job.assigneeId === meId ? '' : job.assigneeId) : (defaultWho ?? ''))
  const add = useHomeWrite(homeApi.addJob, onClose)
  const patch = useHomeWrite(homeApi.patchJob, onClose)
  const everyDays = Number(every)
  const leadDays = Number(lead)
  const problem = homeValidateRecurring({ title, everyDays, anchorDate: anchor, leadDays })
  const busy = add.isPending || patch.isPending
  const error = add.error ?? patch.error

  const save = (): void => {
    if (problem) return
    const assigneeId = people ? who || meId : undefined
    if (!job) {
      add.mutate({ title: title.trim(), everyDays, anchorDate: anchor, leadDays, ...(assigneeId && assigneeId !== meId ? { assigneeId } : {}) })
      return
    }
    // Leaving the date as shown is no change to the series (and keeps its ticks).
    const anchorChanged = anchor !== shownAnchor
    patch.mutate({
      id: job.id,
      title: title.trim(),
      everyDays,
      leadDays,
      ...(anchorChanged ? { anchorDate: anchor } : {}),
      ...(assigneeId && assigneeId !== job.assigneeId ? { assigneeId } : {})
    })
  }

  return (
    <Modal
      title={job ? 'Edit repeating job' : 'New repeating job'}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} disabled={!!problem} onClick={save}>
            {job ? 'Save' : 'Add job'}
          </Button>
        </>
      }
    >
      <div className="stack tight">
        {error ? <Notice tone="error">{errorMessage(error)}</Notice> : null}
        <Field label="Job" htmlFor="job-title">
          <Input id="job-title" value={title} maxLength={HOME_RECURRING_TITLE_MAX} placeholder="Run payroll" onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label="Repeats" htmlFor="job-every">
          <Select
            id="job-every"
            value={custom ? 'custom' : every}
            onChange={(e) => {
              if (e.target.value === 'custom') setCustom(true)
              else {
                setCustom(false)
                setEvery(e.target.value)
              }
            }}
          >
            {EVERY_PRESETS.map((p) => (
              <option key={p.days} value={String(p.days)}>
                {p.label}
              </option>
            ))}
            <option value="custom">Every … days</option>
          </Select>
        </Field>
        {custom ? (
          <Field label="Every how many days" htmlFor="job-days">
            <Input id="job-days" type="number" min={1} max={HOME_RECURRING_MAX_EVERY_DAYS} value={every} onChange={(e) => setEvery(e.target.value)} />
          </Field>
        ) : null}
        <Field label="Next due" htmlFor="job-anchor" hint="Every later one follows from this date.">
          <Input id="job-anchor" type="date" value={anchor} onChange={(e) => setAnchor(e.target.value)} />
        </Field>
        <Field label="Show it this many days before" htmlFor="job-lead">
          <Input id="job-lead" type="number" min={0} max={HOME_RECURRING_MAX_LEAD_DAYS} value={lead} onChange={(e) => setLead(e.target.value)} />
        </Field>
        {people && people.length ? (
          <Field label="On whose list" htmlFor="job-who">
            <Select id="job-who" value={who} onChange={(e) => setWho(e.target.value)}>
              <option value="">Mine</option>
              {people
                .filter((p) => !p.isMe)
                .map((p) => (
                  <option key={p.userId} value={p.userId}>
                    {p.name}
                  </option>
                ))}
            </Select>
          </Field>
        ) : null}
        {title.trim() && problem ? <p className="muted small">{problem}</p> : null}
        {job && (job.lastDoneOn || job.previousDoneOn) ? <p className="muted small">Changing how often it repeats, or the date, starts it afresh: past ticks no longer count.</p> : null}
      </div>
    </Modal>
  )
}
