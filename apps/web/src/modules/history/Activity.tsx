import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { addDays, businessToday, historyMinutesText } from '@cfo/domain'
import { Button, Card, CenterLoader, Empty, Input, Notice } from '@cfo/ui'
import { api, errorMessage, orgApi } from '../../lib/api'
import { formatDay, formatTime } from '../../lib/format'
import { useWorkspace } from '../../lib/session'
import { PRESENCE_WORDS, historyKey, type ActivityDay, type ActivityDays } from './api'

const RANGES = [7, 30, 90] as const

/**
 * TIME ON THE APP: who was on, from when to when, and for how long, one day at
 * a time; then days active over a range. Ported from RM's Admin → Activity
 * ("In the office"). An estimate from clicks and keys, never pay: the time
 * clock is the record of hours.
 */
export function ActivityScreen() {
  const ws = useWorkspace()
  const today = businessToday(ws.org.timeZone)
  const [day, setDay] = useState(today)
  const [range, setRange] = useState<(typeof RANGES)[number]>(30)
  const reading = useQuery({
    queryKey: historyKey(ws.org.slug, 'activity', day),
    queryFn: () => api.get<ActivityDay>(orgApi(ws.org.slug, `/history/activity?day=${day}`)),
    refetchInterval: day === today ? 60_000 : false
  })
  const summary = useQuery({
    queryKey: historyKey(ws.org.slug, 'activity-days', String(range)),
    queryFn: () => api.get<ActivityDays>(orgApi(ws.org.slug, `/history/activity/days?from=${addDays(today, -(range - 1))}&to=${today}`))
  })
  const d = reading.data

  return (
    <div className="stack">
      <Card
        title={day === today ? 'Today' : formatDay(day)}
        actions={
          <div className="row wrap history-daynav">
            <Button size="sm" variant="ghost" onClick={() => setDay(addDays(day, -1))} aria-label="Day before">
              ‹
            </Button>
            <Input aria-label="Day" type="date" value={day} max={today} onChange={(e) => e.target.value && setDay(e.target.value > today ? today : e.target.value)} />
            <Button size="sm" variant="ghost" onClick={() => setDay(addDays(day, 1))} disabled={day >= today} aria-label="Day after">
              ›
            </Button>
            {day !== today ? (
              <Button size="sm" onClick={() => setDay(today)}>
                Today
              </Button>
            ) : null}
          </div>
        }
        flush
      >
        {reading.isLoading ? (
          <CenterLoader />
        ) : reading.isError ? (
          <div className="card-body">
            <Notice tone="error">{errorMessage(reading.error)}</Notice>
          </div>
        ) : !d?.people.length ? (
          <Empty title="Nobody used the app this day" />
        ) : (
          <div className="table-scroll">
            <table className="table history-activity">
              <thead>
                <tr>
                  <th>Person</th>
                  {d.today ? <th>Now</th> : null}
                  <th className="hide-phone">First in</th>
                  <th className="hide-phone">Last seen</th>
                  <th className="num">Active</th>
                  <th className="num hide-phone">Idle</th>
                  <th className="num hide-phone">On the app</th>
                </tr>
              </thead>
              <tbody>
                {d.people.map((p) => (
                  <tr key={p.userId} data-testid="activity-row">
                    <td>
                      <div className="strong">{p.name}</div>
                      <div className="muted small">
                        {p.roleLabel}
                        {p.devices > 1 ? ` · ${p.devices} devices` : ''}
                      </div>
                      <div className="muted small show-phone">
                        {formatTime(p.firstAt, ws.org.timeZone)} to {formatTime(p.lastAt, ws.org.timeZone)}
                      </div>
                    </td>
                    {d.today ? (
                      <td className="nowrap">
                        <span className={`presence ${p.now ?? 'away'}`} aria-hidden /> {p.now ? PRESENCE_WORDS[p.now] : '—'}
                        {p.now && p.now !== 'active' && p.minutesSinceLast !== null ? <span className="muted small"> {historyMinutesText(p.minutesSinceLast)}</span> : null}
                      </td>
                    ) : null}
                    <td className="nowrap hide-phone">{formatTime(p.firstAt, ws.org.timeZone)}</td>
                    <td className="nowrap hide-phone">{formatTime(p.lastAt, ws.org.timeZone)}</td>
                    <td className="num strong">{historyMinutesText(p.activeMinutes)}</td>
                    <td className="num hide-phone">{historyMinutesText(p.idleMinutes)}</td>
                    <td className="num hide-phone">{historyMinutesText(p.onAppMinutes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {d && d.absent.length ? (
          <p className="history-absent muted small">
            Not on the app {d.today ? 'today' : 'this day'}: {d.absent.map((a) => a.name).join(', ')}
          </p>
        ) : null}
        {d ? (
          <p className="history-absent muted small">
            A pause of more than {d.idleAfterMinutes} minutes counts as idle; more than {d.awayAfterMinutes} ends the stretch. An estimate from activity in the app, never pay.
          </p>
        ) : null}
      </Card>

      <Card
        title="Days active"
        actions={
          <div className="seg" role="tablist" aria-label="Range">
            {RANGES.map((r) => (
              <button key={r} type="button" role="tab" aria-selected={range === r} onClick={() => setRange(r)}>
                {r} days
              </button>
            ))}
          </div>
        }
        flush
      >
        {summary.isLoading ? (
          <CenterLoader />
        ) : summary.isError ? (
          <div className="card-body">
            <Notice tone="error">{errorMessage(summary.error)}</Notice>
          </div>
        ) : (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Person</th>
                  <th className="num">Days active</th>
                  <th className="num">Active time</th>
                  <th className="num hide-phone">Per day</th>
                  <th className="hide-phone">Last on</th>
                </tr>
              </thead>
              <tbody>
                {(summary.data?.people ?? []).map((p) => (
                  <tr key={p.userId} className={p.daysActive ? '' : 'dim'} data-testid="days-row">
                    <td>
                      <div className="strong">{p.name}</div>
                      <div className="muted small">{p.member ? p.roleLabel : 'No longer here'}</div>
                    </td>
                    <td className="num strong">{p.daysActive}</td>
                    <td className="num">{historyMinutesText(p.activeMinutes)}</td>
                    <td className="num hide-phone">{p.daysActive ? historyMinutesText(Math.round(p.activeMinutes / p.daysActive)) : '—'}</td>
                    <td className="nowrap hide-phone">
                      {p.lastDay ? (
                        <button type="button" className="link-button" onClick={() => setDay(p.lastDay!)}>
                          {formatDay(p.lastDay)}
                        </button>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}
