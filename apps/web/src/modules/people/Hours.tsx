import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { peopleAddMonths, peopleMonthGrid, peopleMonthLabel, peopleMonthOf, peopleShortDay } from '@cfo/domain'
import { Button, Card, CenterLoader, Empty, Notice } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { formatTime } from '../../lib/format'
import { usePermission } from '../../lib/session'
import { hoursText, Tile } from './bits'
import { usePeopleApi, type ClockStatus, type MyHours, type PeopleMe } from './data'

/** My hours: the time clock, then every day I worked, by month, and the recent pay periods. */
export function Hours({ me }: { me: PeopleMe }) {
  const canClock = usePermission('timeclock.use')
  return (
    <div className="stack">
      {canClock ? <TimeClock zone={me.timeZone} /> : null}
      <MyHoursPanel me={me} />
    </div>
  )
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

function elapsed(fromIso: string, now: number): string {
  const secs = Math.max(0, Math.floor((now - Date.parse(fromIso)) / 1000))
  return `${pad(Math.floor(secs / 3600))}:${pad(Math.floor((secs % 3600) / 60))}:${pad(secs % 60)}`
}

export function TimeClock({ zone }: { zone: string }) {
  const { url, key, refresh } = usePeopleApi()
  const status = useQuery({ queryKey: key('clock'), queryFn: () => api.get<ClockStatus>(url('/clock')) })
  const [now, setNow] = useState(() => Date.now())
  const open = status.data?.open ?? null
  useEffect(() => {
    if (!open) return undefined
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [open])
  const punch = useMutation({
    mutationFn: (dir: 'in' | 'out') => api.post<ClockStatus>(url(`/clock/${dir}`)),
    onSuccess: () => {
      setNow(Date.now())
      void refresh()
    }
  })

  return (
    <Card>
      <div className="pp-clock" data-on={open ? 'true' : 'false'} data-testid="time-clock">
        <div className="pp-clock-left">
          <span className="pp-clock-ring" aria-hidden="true">
            {open ? '●' : '▶'}
          </span>
          <div>
            <div className="pp-clock-state">{open ? 'On the clock' : 'Clocked out'}</div>
            <div className="pp-clock-timer">{status.isLoading ? '…' : open ? elapsed(open.clockIn, now) : hoursText(status.data?.todayMinutes ?? 0)}</div>
            <div className="pp-clock-sub">
              {open ? (
                <span>
                  Since <b>{formatTime(open.clockIn, zone)}</b>
                </span>
              ) : (
                <span>logged today</span>
              )}
              <span>
                This week <b>{hoursText(status.data?.weekMinutes ?? 0)}</b>
              </span>
            </div>
          </div>
        </div>
        <Button variant={open ? 'danger' : 'primary'} loading={punch.isPending} disabled={status.isLoading} onClick={() => punch.mutate(open ? 'out' : 'in')}>
          {open ? 'Clock out' : 'Clock in'}
        </Button>
      </div>
      {punch.isError ? (
        <div className="pp-pad-x">
          <Notice tone="error">{errorMessage(punch.error)}</Notice>
        </div>
      ) : null}
    </Card>
  )
}

function MyHoursPanel({ me }: { me: PeopleMe }) {
  const { url, key } = usePeopleApi()
  const hours = useQuery({ queryKey: key('hours', 'mine'), queryFn: () => api.get<MyHours>(url('/hours/mine')) })
  const thisMonth = peopleMonthOf(me.today)
  const [month, setMonth] = useState(thisMonth)
  const byDay = useMemo(() => new Map((hours.data?.days ?? []).map((d) => [d.day, d])), [hours.data])

  if (hours.isLoading) return <CenterLoader />
  if (hours.isError || !hours.data) return <Notice tone="error">{errorMessage(hours.error)}</Notice>
  const h = hours.data
  if (h.days.length === 0) {
    return (
      <Card>
        <Empty title="No shifts yet">
          <p>Clock in above and your hours appear here.</p>
        </Empty>
      </Card>
    )
  }
  const cells = peopleMonthGrid(month)
  const firstMonth = peopleMonthOf(h.firstDay ?? me.today)
  const monthMinutes = cells.filter((c) => c.inMonth).reduce((n, c) => n + (byDay.get(c.day)?.minutes ?? 0), 0)

  return (
    <div className="stack">
      <div className="grid-3 pp-tiles">
        <Tile label="Hours, all time" value={hoursText(h.totalMinutes)} />
        <Tile label="This pay period" value={hoursText(h.periods.find((p) => p.current)?.minutes ?? 0)} />
        <Tile label="First shift" value={h.firstDay ? peopleShortDay(h.firstDay) : '—'} />
      </div>
      <div className="pp-two">
        <Card
          title={
            <h2>
              {peopleMonthLabel(month)} <span className="muted small pp-h-sub">{hoursText(monthMinutes)} this month</span>
            </h2>
          }
          actions={
            <span className="row">
              <Button size="sm" variant="ghost" aria-label="Earlier" disabled={month <= firstMonth} onClick={() => setMonth((m) => peopleAddMonths(m, -1))}>
                ‹
              </Button>
              <Button size="sm" variant="ghost" aria-label="Later" disabled={month >= thisMonth} onClick={() => setMonth((m) => peopleAddMonths(m, 1))}>
                ›
              </Button>
            </span>
          }
        >
          <div className="pp-cal pp-cal-hours">
            {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
              <div className="pp-cal-head" key={i}>
                {d}
              </div>
            ))}
            {cells.map((c) => {
              const hit = c.inMonth ? byDay.get(c.day) : undefined
              return (
                <div
                  key={c.day}
                  className="pp-cal-cell"
                  data-out={c.inMonth ? 'false' : 'true'}
                  data-worked={hit ? 'true' : 'false'}
                  data-today={c.day === me.today ? 'true' : 'false'}
                  title={hit ? `${hoursText(hit.minutes)} over ${hit.shifts} shift${hit.shifts === 1 ? '' : 's'}` : undefined}
                >
                  <span className="pp-cal-n">{c.inMonth ? c.date : ''}</span>
                  {hit ? <span className="pp-cal-h">{hoursText(hit.minutes)}</span> : null}
                </div>
              )
            })}
          </div>
        </Card>
        <Card title="Pay periods">
          <div className="stack tight">
            {h.periods.map((p) => (
              <div className="row between pp-metric" key={p.start}>
                <span>
                  {peopleShortDay(p.start)} – {peopleShortDay(p.end)} {p.current ? <span className="pp-now">now</span> : null}
                </span>
                <span className="mono">{hoursText(p.minutes)}</span>
              </div>
            ))}
          </div>
          <p className="muted small pp-note">{me.payroll.explainer}</p>
        </Card>
      </div>
    </div>
  )
}
