import { useCallback, useEffect, useRef, useState, type ComponentType } from 'react'
import { useQuery } from '@tanstack/react-query'
import { addDays, homeBusinessClock, homeGreeting, homeRecurringLabel } from '@cfo/domain'
import { Button } from '@cfo/ui'
import { api, orgApi } from '../../lib/api'
import { useMe, useWorkspace } from '../../lib/session'
import type { WorkspaceContext } from '../../lib/types'
import { historyKey, historyQuery, type HistoryPage } from '../history/api'
import { homeApi, useRecurring, useReminders, useTodos } from './api'
import { can, holds } from './tiles/types'

/** How often an open window asks whether the brief is due. */
const RECHECK_MS = 5 * 60_000

/**
 * THE MORNING BRIEF: the owner's day at a glance, once a day, from 8:00 AM on
 * the workspace's clock until they close it. Ported from RM's MorningBrief.
 *
 *   - The Owner ROLE's, and never a support visit's (the API says forYou).
 *   - Asked on opening, on coming back to the window, and every five minutes,
 *     so a screen left on overnight still shows it in the morning.
 *   - It waits rather than interrupt: never over another dialog, never under
 *     somebody's keyboard. The next look asks again.
 *   - Closed for THE DAY IT WAS FOR (the server keeps it), and remembered here
 *     too so it does not spring back while the request is on its way.
 *
 * Its sections are a registry like Home's tiles. RM's sections that need other
 * modules (Coming in, Sitting 3+ days, Working today, the sales report after
 * it) are listed in TILES.md.
 */
export function MorningBrief() {
  const ws = useWorkspace()
  const slug = ws.org.slug
  const eligible = ws.member.role === 'owner' && !ws.supportAccess && can(ws, 'home.dashboard')
  const [day, setDay] = useState<string | null>(null)
  const closedDay = useRef<string | null>(null)
  const asking = useRef(false)

  const check = useCallback(async (): Promise<void> => {
    if (!eligible || asking.current || document.visibilityState !== 'visible') return
    asking.current = true
    try {
      const state = await homeApi.brief(slug)
      if (!state.forYou || !state.due || closedDay.current === state.day) {
        setDay(null)
        return
      }
      setDay((current) => {
        if (current === state.day) return current
        // Only over a clear screen: no dialog up, nobody typing.
        if (document.querySelector('[aria-modal="true"]')) return current
        const active = document.activeElement
        if (active instanceof HTMLElement && active.matches('input, textarea, select, [contenteditable="true"]')) return current
        return state.day
      })
    } catch {
      // Offline, or between releases: the next look asks again.
    } finally {
      asking.current = false
    }
  }, [eligible, slug])

  useEffect(() => {
    if (!eligible) return
    void check()
    const timer = window.setInterval(() => void check(), RECHECK_MS)
    const onLook = (): void => {
      if (document.visibilityState === 'visible') void check()
    }
    document.addEventListener('visibilitychange', onLook)
    window.addEventListener('focus', onLook)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onLook)
      window.removeEventListener('focus', onLook)
    }
  }, [eligible, check])

  const close = useCallback((): void => {
    if (!day) return
    closedDay.current = day
    setDay(null)
    void homeApi.closeBrief(slug, day).catch(() => undefined)
  }, [day, slug])

  useEffect(() => {
    if (!day) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [day, close])

  if (!eligible || !day) return null
  return <BriefDialog ws={ws} day={day} onClose={close} />
}

function BriefDialog({ ws, day, onClose }: { ws: WorkspaceContext; day: string; onClose: () => void }) {
  const me = useMe()
  const first = (me.data?.user?.name ?? '').trim().split(/\s+/)[0] ?? ''
  const hour = homeBusinessClock(Date.now(), ws.org.timeZone)?.hour ?? 9
  const longDay = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' }).format(new Date(`${day}T12:00:00Z`))
  const sections = BRIEF_SECTIONS.filter((s) => s.shows(ws))
  const title = `${homeGreeting(hour)}${first ? `, ${first}` : ''}`
  return (
    // No closing on a click outside: a stray click must not lose the day's brief.
    <div className="modal-backdrop">
      <div className="modal home-brief" role="dialog" aria-modal="true" aria-label={title} data-testid="morning-brief">
        <div className="modal-head">
          <div>
            <h2>{title}</h2>
            <p className="muted small">Your day at a glance · {longDay}</p>
          </div>
          <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close">
            ✕
          </Button>
        </div>
        <div className="modal-body stack">
          {sections.map((s) => (
            <s.Section key={s.key} day={day} />
          ))}
          {!sections.length ? <p className="muted">Nothing to report yet. As your plan’s modules arrive, their figures will appear here.</p> : null}
        </div>
        <div className="modal-foot between">
          <span className="muted small">Shows once a day, after 8:00 AM.</span>
          <Button variant="primary" onClick={onClose} autoFocus>
            Got it
          </Button>
        </div>
      </div>
    </div>
  )
}

interface BriefSectionDef {
  key: string
  shows: (ws: WorkspaceContext) => boolean
  Section: ComponentType<{ day: string }>
}

function SectionHead({ title, sub }: { title: string; sub?: string }) {
  return (
    <header className="brief-head">
      <h3>{title}</h3>
      {sub ? <span className="muted small">{sub}</span> : null}
    </header>
  )
}

const SHOW = 5

function WaitingSection() {
  const list = useReminders()
  const open = (list.data?.reminders ?? []).filter((r) => r.status === 'open')
  return (
    <section className="brief-sec">
      <SectionHead title="Waiting for you" sub={open.length ? `${open.length} reminder${open.length === 1 ? '' : 's'}${list.data?.urgent ? `, ${list.data.urgent} urgent` : ''}` : undefined} />
      {list.isLoading ? null : !open.length ? (
        <p className="muted small">No reminders waiting.</p>
      ) : (
        <ul className="brief-list">
          {open.slice(0, SHOW).map((r) => (
            <li key={r.id}>
              <span className="grow">{r.body}</span>
              <span className="muted small">
                {r.urgent ? 'Urgent · ' : ''}
                {r.fromName ?? 'Someone'}
              </span>
            </li>
          ))}
          {open.length > SHOW ? <li className="muted small">and {open.length - SHOW} more on Home</li> : null}
        </ul>
      )}
    </section>
  )
}

function ListSection() {
  const jobs = useRecurring('me')
  const todos = useTodos('me')
  const due = jobs.data?.due ?? []
  const open = (todos.data?.todos ?? []).filter((t) => !t.done)
  return (
    <section className="brief-sec">
      <SectionHead title="On your list" sub={due.length || open.length ? `${due.length} job${due.length === 1 ? '' : 's'}, ${open.length} to-do${open.length === 1 ? '' : 's'}` : undefined} />
      {jobs.isLoading || todos.isLoading ? null : !due.length && !open.length ? (
        <p className="muted small">Nothing due today.</p>
      ) : (
        <ul className="brief-list">
          {due.map((d) => (
            <li key={d.id}>
              <span className="grow">{d.title}</span>
              <span className={`small ${d.daysLate > 0 ? 'warn-text' : 'muted'}`}>{homeRecurringLabel(d)}</span>
            </li>
          ))}
          {open.slice(0, SHOW).map((t) => (
            <li key={t.id}>
              <span className="grow">{t.body}</span>
              <span className="muted small">To-do</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function YesterdaySection({ day }: { day: string }) {
  const ws = useWorkspace()
  const yesterday = addDays(day, -1)
  const page = useQuery({
    queryKey: historyKey(ws.org.slug, 'brief', yesterday),
    queryFn: () => api.get<HistoryPage>(orgApi(ws.org.slug, `/history${historyQuery({ from: yesterday, to: yesterday, limit: '200' })}`))
  })
  const entries = page.data?.entries ?? []
  const byPerson = new Map<string, number>()
  for (const e of entries) {
    const name = e.by?.name ?? 'Card Front Office'
    byPerson.set(name, (byPerson.get(name) ?? 0) + 1)
  }
  const people = [...byPerson.entries()].sort((a, b) => b[1] - a[1])
  return (
    <section className="brief-sec">
      <SectionHead title="Yesterday in the workspace" sub={entries.length ? `${entries.length}${page.data?.more ? '+' : ''} change${entries.length === 1 ? '' : 's'}` : undefined} />
      {page.isLoading ? null : !entries.length ? (
        <p className="muted small">Nothing was changed yesterday.</p>
      ) : (
        <ul className="brief-list">
          {people.slice(0, SHOW).map(([name, n]) => (
            <li key={name}>
              <span className="grow">{name}</span>
              <span className="muted small">
                {n} change{n === 1 ? '' : 's'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** The brief's sections, in order; each shows only when the route behind it would answer. */
export const BRIEF_SECTIONS: readonly BriefSectionDef[] = [
  { key: 'waiting', shows: (ws) => can(ws, 'home.reminders') && holds(ws, 'home.inbox'), Section: WaitingSection },
  { key: 'list', shows: (ws) => can(ws, 'home.reminders'), Section: ListSection },
  { key: 'yesterday', shows: (ws) => can(ws, 'history.whoDidWhat') && holds(ws, 'history.view'), Section: YesterdaySection }
]
