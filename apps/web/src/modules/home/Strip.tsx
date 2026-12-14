import { useEffect, useState, type ComponentType } from 'react'
import { homeBusinessClock, homeGreeting } from '@cfo/domain'
import { useMe, useWorkspace } from '../../lib/session'
import type { WorkspaceContext } from '../../lib/types'
import { useRecurring, useReminders } from './api'
import { useHomeView } from './view'
import { can, holds } from './tiles/types'

/**
 * THE STRIP: the greeting and today's date on the WORKSPACE's clock (a phone
 * set to another zone still says the shop's morning), and a row of pills.
 * Ported from RM's HomeStrip. RM's pills were the time clock, going live and
 * the pack list; those belong to modules still being built and are listed in
 * TILES.md. A pill is a small component in HOME_PILLS, like a tile.
 */
export function HomeStrip() {
  const ws = useWorkspace()
  const me = useMe()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(t)
  }, [])
  const clock = homeBusinessClock(now, ws.org.timeZone)
  const first = (me.data?.user?.name ?? '').trim().split(/\s+/)[0] ?? ''
  const longDay = clock
    ? new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' }).format(new Date(`${clock.day}T12:00:00Z`))
    : ''
  const pills = HOME_PILLS.filter((p) => p.shows(ws))
  return (
    <div className="home-strip">
      <div className="home-greeting">
        <p className="home-hello" data-testid="home-greeting">
          {homeGreeting(clock?.hour ?? 9)}
          {first ? `, ${first}` : ''}
        </p>
        <h1>{ws.org.name}</h1>
        <p className="muted">
          {longDay} · You are {ws.member.roleLabel} here
        </p>
      </div>
      {pills.length ? (
        <div className="home-pills">
          {pills.map((p) => (
            <p.Pill key={p.key} />
          ))}
        </div>
      ) : null}
    </div>
  )
}

interface HomePillDef {
  key: string
  shows: (ws: WorkspaceContext) => boolean
  Pill: ComponentType
}

function RemindersPill() {
  const list = useReminders()
  const open = list.data?.open ?? 0
  if (!open) return null
  const urgent = list.data?.urgent ?? 0
  return (
    <span className={`home-pill${urgent ? ' alert' : ''}`} data-testid="pill-reminders">
      {open} reminder{open === 1 ? '' : 's'} waiting{urgent ? ` · ${urgent} urgent` : ''}
    </span>
  )
}

function JobsPill() {
  const jobs = useRecurring('me')
  const view = useHomeView()
  const due = jobs.data?.due ?? []
  if (!due.length) return null
  const late = due.filter((d) => d.daysLate > 0).length
  return (
    <button type="button" className={`home-pill${late ? ' warn' : ''}`} onClick={() => view.set('lists')} data-testid="pill-jobs">
      {due.length} job{due.length === 1 ? '' : 's'} due{late ? ` · ${late} overdue` : ''}
    </button>
  )
}

/** The pills, in order. Same rule as tiles: shown only when the route behind them would answer. */
export const HOME_PILLS: readonly HomePillDef[] = [
  { key: 'reminders', shows: (ws) => can(ws, 'home.reminders') && holds(ws, 'home.inbox'), Pill: RemindersPill },
  { key: 'jobs', shows: (ws) => can(ws, 'home.reminders'), Pill: JobsPill }
]
