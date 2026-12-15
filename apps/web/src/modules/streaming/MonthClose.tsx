import { useId, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { STREAM_MONTH_FIGURE_LABELS, type StreamMonthFigures } from '@cfo/domain'
import { Badge, Button, Card, CenterLoader, Field, Input, Modal, Notice } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { formatDay, formatInstant } from '../../lib/format'
import { money, useOverview, useRefreshStreaming, useStreamAccess, useStreamApi, type MonthCloseResponse } from './api'

const KEYS = Object.keys(STREAM_MONTH_FIGURE_LABELS) as Array<keyof StreamMonthFigures>

function lastMonth(today: string): string {
  const [y, m] = today.split('-').map(Number) as [number, number]
  const d = new Date(Date.UTC(y, m - 2, 1, 12))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

/** Close a month: its streaming figures are kept as they stood, and anything that moves them later shows as drift. */
export function MonthClose() {
  const url = useStreamApi()
  const access = useStreamAccess()
  const overview = useOverview()
  const refresh = useRefreshStreaming()
  const [month, setMonth] = useState<string | null>(null)
  const [reopening, setReopening] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fid = useId()
  const current = month ?? (overview.data ? lastMonth(overview.data.today) : null)
  const q = useQuery({ queryKey: ['streaming', 'month', current], queryFn: () => api.get<MonthCloseResponse>(url(`/month-closes?month=${current}`)), enabled: !!current })

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
      await refresh()
      setReopening(false)
      setReason('')
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  if (!current || q.isLoading) return <CenterLoader />
  if (q.error || !q.data) return <Notice tone="error">{errorMessage(q.error)}</Notice>
  const d = q.data
  const closed = d.close?.state === 'closed'
  const shown = closed && d.close?.snapshot ? d.close.snapshot : d.live
  return (
    <div className="stack">
      <div className="st-times st-range">
        <Field label="Month" htmlFor={`${fid}m`}>
          <Input id={`${fid}m`} type="month" value={current} onChange={(e) => setMonth(e.target.value)} />
        </Field>
      </div>
      <Card
        title={
          <span className="row">
            {formatDay(`${current}-15`).replace(/ \d+,/, '')} {closed ? <Badge tone="success">Closed</Badge> : d.close?.state === 'reopened' ? <Badge tone="warning">Reopened</Badge> : <Badge>Open</Badge>}
          </span>
        }
        actions={
          access.monthCloseManage ? (
            closed ? (
              <Button size="sm" onClick={() => setReopening(true)}>
                Reopen
              </Button>
            ) : (
              <Button size="sm" variant="primary" loading={busy} onClick={() => act(() => api.post(url('/month-closes'), { month: current }))} data-testid="close-month">
                Close the month
              </Button>
            )
          ) : null
        }
      >
        <dl className="kv st-statement">
          {KEYS.map((k) => (
            <Pair key={k} label={STREAM_MONTH_FIGURE_LABELS[k]} value={money(shown.totals[k])} strong={k === 'netProfitCents'} />
          ))}
          <dt>Show days</dt>
          <dd className="num">{shown.totals.dayCount}</dd>
          <dt>Waiting for a show</dt>
          <dd className="num">
            {shown.waiting.rowCount} rows · {money(shown.waiting.cents)}
          </dd>
        </dl>
        {closed && d.close ? (
          <p className="muted small">
            Closed {formatInstant(d.close.closedAt, overview.data?.timeZone)} by {d.close.closedByName}.
          </p>
        ) : null}
        {d.close?.state === 'reopened' && d.close.reopenReason ? (
          <p className="muted small">
            Reopened by {d.close.reopenedByName}: {d.close.reopenReason}
          </p>
        ) : null}
        {d.drift && !d.drift.matches ? (
          <Notice tone="warning">
            Something changed since this month was closed: net profit moved by {money(d.drift.totalsDelta.netProfitCents)}.
            <ul className="st-warnings">
              {d.drift.moved.map((m) => (
                <li key={m.date}>
                  {formatDay(m.date)}: net {money(m.delta.netProfitCents)}
                  {m.waitingDelta ? `, waiting ${money(m.waitingDelta)}` : ''}
                </li>
              ))}
            </ul>
          </Notice>
        ) : null}
        {d.drift?.matches ? <Notice tone="success">Nothing has moved since the month was closed.</Notice> : null}
        {error ? <Notice tone="error">{error}</Notice> : null}
      </Card>
      {d.recent.length ? (
        <Card title="Closed months" flush>
          <table className="table st-cards">
            <thead>
              <tr>
                <th>Month</th>
                <th>State</th>
                <th className="num">Net profit</th>
                <th>Closed</th>
              </tr>
            </thead>
            <tbody>
              {d.recent.map((r) => (
                <tr key={r.id} className="clickable" onClick={() => setMonth(r.month)}>
                  <td data-label="Month" className="st-card-head">
                    {r.month}
                  </td>
                  <td data-label="State">{r.state}</td>
                  <td data-label="Net profit" className="num">
                    {money(r.netProfitCents)}
                  </td>
                  <td data-label="Closed">{r.closedByName}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}
      {reopening && d.close ? (
        <Modal
          title="Reopen the month"
          onClose={() => setReopening(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setReopening(false)}>
                Cancel
              </Button>
              <Button variant="primary" loading={busy} onClick={() => act(() => api.post(url(`/month-closes/${d.close!.id}/reopen`), { reason }))}>
                Reopen
              </Button>
            </>
          }
        >
          <Field label="Why" htmlFor={`${fid}w`}>
            <Input id={`${fid}w`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
          </Field>
          {error ? <Notice tone="error">{error}</Notice> : null}
        </Modal>
      ) : null}
    </div>
  )
}

function Pair({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <>
      <dt className={strong ? 'st-total' : undefined}>{label}</dt>
      <dd className={`num${strong ? ' st-total' : ''}`}>{value}</dd>
    </>
  )
}
