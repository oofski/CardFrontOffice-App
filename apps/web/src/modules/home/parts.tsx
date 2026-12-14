import { useState, type FormEvent, type ReactNode } from 'react'
import { Button, Input, Select } from '@cfo/ui'
import { HOME_TODO_MAX_LENGTH, homeRecurringLabel, type HomeRecurringDue, type HomeTodo } from '@cfo/domain'
import type { HomePerson } from './api'

/** A business day as "Sat, Dec 12": the list is about this week or so, so no year. */
export function shortDay(day: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(`${day}T12:00:00Z`))
}

/** A repeating job that is asking for something: its title, how late, and a tick. */
export function JobDueLine({ due, who, onTick, busy }: { due: HomeRecurringDue; who?: string | null; onTick: () => void; busy: boolean }) {
  const late = due.daysLate > 0
  return (
    <li className={`home-line${late ? ' late' : ''}`} data-testid="job-due">
      <button type="button" className="home-tick" onClick={onTick} disabled={busy} aria-label={`Done: ${due.title} for ${shortDay(due.dueOn)}`} title="Done" />
      <div className="grow">
        <div className="home-line-text">{due.title}</div>
        <div className={`home-meta${late ? ' warn' : ''}`}>
          {homeRecurringLabel(due)} · {shortDay(due.dueOn)}
          {who ? ` · ${who}` : ''}
        </div>
      </div>
      <span className="home-chip">Repeats</span>
    </li>
  )
}

/** A job ticked in this sitting, with its Undo (RM kept the last tick undoable). */
export function JobTickedLine({ title, occurrence, onUndo, busy }: { title: string; occurrence: string; onUndo: () => void; busy: boolean }) {
  return (
    <li className="home-line" data-testid="job-ticked">
      <span className="home-tick on" aria-hidden>
        ✓
      </span>
      <div className="grow">
        <div className="home-line-text struck">{title}</div>
        <div className="home-meta">Done for {shortDay(occurrence)}</div>
      </div>
      <Button size="sm" variant="ghost" onClick={onUndo} loading={busy}>
        Undo
      </Button>
    </li>
  )
}

/** One to-do: tick, its words, and (when allowed) whose list it is on. */
export function TodoLine({ t, onToggle, actions, showWho, busy }: { t: HomeTodo; onToggle: () => void; actions?: ReactNode; showWho?: boolean; busy: boolean }) {
  return (
    <li className={`home-line${t.done ? ' is-done' : ''}`} data-testid="todo">
      <button
        type="button"
        className={`home-tick${t.done ? ' on' : ''}`}
        onClick={onToggle}
        disabled={busy}
        aria-pressed={t.done}
        aria-label={t.done ? `Not done: ${t.body}` : `Done: ${t.body}`}
        title={t.done ? 'Not done' : 'Done'}
      >
        {t.done ? '✓' : null}
      </button>
      <div className="grow">
        <div className={`home-line-text${t.done ? ' struck' : ''}`}>{t.body}</div>
        {showWho || (t.createdByName && t.createdById !== t.assigneeId) ? (
          <div className="home-meta">
            {showWho ? (t.assigneeName ?? 'Someone') : null}
            {showWho && t.createdByName && t.createdById !== t.assigneeId ? ' · ' : null}
            {t.createdByName && t.createdById !== t.assigneeId ? `from ${t.createdByName}` : null}
          </div>
        ) : null}
      </div>
      {actions ? <div className="home-line-acts">{actions}</div> : null}
    </li>
  )
}

/** Add a to-do: one line, Enter to add; with home.assign, a list to put it on. */
export function AddTodo({ onAdd, busy, people, defaultWho }: { onAdd: (body: string, assigneeId?: string) => void; busy: boolean; people?: HomePerson[]; defaultWho?: string }) {
  const [body, setBody] = useState('')
  const [who, setWho] = useState(defaultWho ?? '')
  const submit = (e: FormEvent): void => {
    e.preventDefault()
    if (!body.trim()) return
    onAdd(body.trim(), who || undefined)
    setBody('')
  }
  return (
    <form className="home-add" onSubmit={submit}>
      <label htmlFor="add-todo" className="sr-only">
        New to-do
      </label>
      <Input id="add-todo" placeholder="Add a to-do…" value={body} maxLength={HOME_TODO_MAX_LENGTH} onChange={(e) => setBody(e.target.value)} />
      {people && people.length > 1 ? (
        <Select aria-label="On whose list" value={who} onChange={(e) => setWho(e.target.value)}>
          <option value="">My list</option>
          {people
            .filter((p) => !p.isMe)
            .map((p) => (
              <option key={p.userId} value={p.userId}>
                {p.name}
              </option>
            ))}
        </Select>
      ) : null}
      <Button type="submit" loading={busy} disabled={!body.trim()}>
        Add
      </Button>
    </form>
  )
}
