import { useId, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { addDays, STREAM_STATEMENT_LINES, type StreamDayFigures } from '@cfo/domain'
import { Button, Card, CenterLoader, Empty, Field, Input, Notice } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { formatDay } from '../../lib/format'
import { SubLink } from '../kit'
import { money, useOverview, useStreamApi, type ProfitResponse } from './api'
import { BreakTable } from './ShowDetail'

/** Profit per show day and per break, from the ledger against the cost of what was broken. */
export function ProfitTab() {
  const url = useStreamApi()
  const overview = useOverview()
  const today = overview.data?.today ?? ''
  const [from, setFrom] = useState<string | null>(null)
  const [to, setTo] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const fid = useId()
  const rangeTo = to ?? today
  const rangeFrom = from ?? (today ? addDays(today, -30) : '')
  const q = useQuery({
    queryKey: ['streaming', 'profit', rangeFrom, rangeTo],
    queryFn: () => api.get<ProfitResponse>(url(`/profit?from=${rangeFrom}&to=${rangeTo}`)),
    enabled: !!today
  })
  if (!today || q.isLoading) return <CenterLoader />
  if (q.error || !q.data) return <Notice tone="error">{errorMessage(q.error)}</Notice>
  const d = q.data
  const costs = d.canSeeCosts
  return (
    <div className="stack">
      <div className="st-times st-range">
        <Field label="From" htmlFor={`${fid}f`}>
          <Input id={`${fid}f`} type="date" value={rangeFrom} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="To" htmlFor={`${fid}t`}>
          <Input id={`${fid}t`} type="date" value={rangeTo} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <a className="btn btn-secondary st-csv" href={url(`/profit/breaks.csv?from=${rangeFrom}&to=${rangeTo}`)} download>
          Breaks CSV
        </a>
      </div>
      <Card title="The period">
        <Statement f={d.totals} costs={costs} />
        {d.waiting.rowCount ? (
          <Notice tone="warning">
            {money(d.waiting.cents)} in {d.waiting.rowCount} ledger row{d.waiting.rowCount === 1 ? '' : 's'} is waiting for a show and is not counted above.
          </Notice>
        ) : null}
        {costs && d.totals.uncostedItems ? <Notice tone="warning">{d.totals.uncostedItems} product line(s) have no cost yet, so profit is overstated.</Notice> : null}
      </Card>
      <Card title="By show day" flush>
        {d.days.length === 0 ? (
          <Empty title="No shows in these dates" />
        ) : (
          <table className="table st-cards" data-testid="profit-days">
            <thead>
              <tr>
                <th>Day</th>
                <th>Shows</th>
                <th className="num">Revenue</th>
                <th className="num">Fees</th>
                {costs ? <th className="num">Cost</th> : null}
                {costs ? <th className="num">Net profit</th> : null}
                <th />
              </tr>
            </thead>
            <tbody>
              {d.days.map((day) => (
                <DayRow key={day.date} day={day} costs={costs} open={open === day.date} onToggle={() => setOpen(open === day.date ? null : day.date)} />
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  )
}

function DayRow({ day, costs, open, onToggle }: { day: ProfitResponse['days'][number]; costs: boolean; open: boolean; onToggle: () => void }) {
  const f = day.figures
  return (
    <>
      <tr>
        <td data-label="Day" className="st-card-head">
          {formatDay(day.date)}
        </td>
        <td data-label="Shows">
          {day.sessionIds.map((id, i) => (
            <span key={id}>
              {i ? ', ' : ''}
              <SubLink to={`shows/${id}`}>{day.titles[i]}</SubLink>
            </span>
          ))}
          {day.sessionIds.length === 0 ? <span className="muted">Whole products only</span> : null}
        </td>
        <td data-label="Revenue" className="num">
          {money(f.revenueCents)}
        </td>
        <td data-label="Fees" className="num">
          {money(f.feesCents)}
        </td>
        {costs ? (
          <td data-label="Cost" className="num">
            {money(f.cogsCents)}
          </td>
        ) : null}
        {costs ? (
          <td data-label="Net profit" className={`num ${f.netProfitCents < 0 ? 'st-neg' : ''}`}>
            {money(f.netProfitCents)}
          </td>
        ) : null}
        <td className="st-cell-action">
          <Button size="sm" variant="ghost" onClick={onToggle}>
            {open ? 'Hide breaks' : 'Breaks'}
          </Button>
        </td>
      </tr>
      {open ? (
        <tr className="st-subrow">
          <td colSpan={costs ? 7 : 5} className="st-subcell">
            {day.breaks.rows.length ? <BreakTable split={day.breaks} costs={costs} /> : <span className="muted">No break spots sold.</span>}
          </td>
        </tr>
      ) : null}
    </>
  )
}

export function Statement({ f, costs }: { f: StreamDayFigures; costs: boolean }) {
  const lines = STREAM_STATEMENT_LINES.filter((l) => (costs || l.section !== 'cogs') && f[l.key] !== 0 && f[l.key] !== undefined)
  return (
    <dl className="kv st-statement">
      {lines.map((l) => (
        <Pair key={l.key} label={l.label} value={money(f[l.key] as number)} />
      ))}
      <dt className="st-total">Revenue</dt>
      <dd className="st-total num">{money(f.revenueCents)}</dd>
      <dt className="st-total">Fees & costs</dt>
      <dd className="st-total num">{money(f.feesCents)}</dd>
      {costs ? (
        <>
          <dt className="st-total">Net profit</dt>
          <dd className={`st-total num ${f.netProfitCents < 0 ? 'st-neg' : ''}`} data-testid="period-net">
            {money(f.netProfitCents)}
          </dd>
        </>
      ) : null}
    </dl>
  )
}

function Pair({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt>{label}</dt>
      <dd className="num">{value}</dd>
    </>
  )
}
