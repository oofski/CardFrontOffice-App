import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { addDays, streamMonthSpan } from '@cfo/domain'
import { Button, Card, CenterLoader, Notice } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { SubLink } from '../kit'
import { useOverview, useStreamApi, type Planned, type Show } from './api'

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number]
  const d = new Date(Date.UTC(y, m - 1 + by, 1, 12))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

/** A month of shows and planned shows, by business day. */
export function Calendar() {
  const url = useStreamApi()
  const overview = useOverview()
  const [month, setMonth] = useState<string | null>(null)
  const current = month ?? overview.data?.today.slice(0, 7) ?? null
  const span = current ? streamMonthSpan(current) : null
  const data = useQuery({
    queryKey: ['streaming', 'calendar', current],
    queryFn: () => api.get<{ shows: Show[]; planned: Planned[] }>(url(`/shows?from=${span!.from}&to=${span!.to}`)),
    enabled: !!span
  })
  if (!current || !span || data.isLoading) return <CenterLoader />
  if (data.error) return <Notice tone="error">{errorMessage(data.error)}</Notice>
  const first = new Date(`${span.from}T12:00:00Z`).getUTCDay()
  const days: Array<string | null> = Array.from({ length: first }, () => null)
  for (let d = span.from; d <= span.to; d = addDays(d, 1)) days.push(d)
  while (days.length % 7) days.push(null)
  const label = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(`${span.from}T12:00:00Z`))
  const today = overview.data?.today
  return (
    <Card
      title={label}
      actions={
        <span className="row">
          <Button size="sm" variant="ghost" onClick={() => setMonth(shiftMonth(current, -1))} aria-label="Previous month">
            ‹
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setMonth(null)}>
            This month
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setMonth(shiftMonth(current, 1))} aria-label="Next month">
            ›
          </Button>
        </span>
      }
    >
      <div className="st-cal" data-testid="calendar">
        {WEEKDAYS.map((w) => (
          <div key={w} className="st-cal-head">
            {w}
          </div>
        ))}
        {days.map((d, i) => {
          if (!d) return <div key={`x${i}`} className="st-cal-day st-cal-blank" />
          const shows = (data.data?.shows ?? []).filter((s) => s.streamDate === d)
          const planned = (data.data?.planned ?? []).filter((p) => p.streamDate === d && p.status === 'planned')
          return (
            <div key={d} className={`st-cal-day${d === today ? ' st-cal-today' : ''}`}>
              <span className="st-cal-num">{Number(d.slice(8))}</span>
              {shows.map((s) => (
                <SubLink key={s.id} to={`shows/${s.id}`} className={`st-cal-chip${s.status === 'live' ? ' st-cal-live' : ''}`}>
                  {s.title}
                </SubLink>
              ))}
              {planned.map((p) => (
                <span key={p.id} className="st-cal-chip st-cal-planned" title="Planned">
                  {p.startTime} {p.title || 'Show'}
                </span>
              ))}
            </div>
          )
        })}
      </div>
    </Card>
  )
}
