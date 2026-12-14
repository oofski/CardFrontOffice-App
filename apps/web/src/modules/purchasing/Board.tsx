import { useMemo, useState } from 'react'
import { CenterLoader, Empty, Notice } from '@cfo/ui'
import { formatCents, poAgeBarParts, PO_COLUMNS, type PoColumn } from '@cfo/domain'
import { errorMessage } from '../../lib/api'
import { usePermission } from '../../lib/session'
import { formatDay } from '../../lib/format'
import { SubLink } from '../kit'
import { useBoard, type OrderRow } from './api'

const COLUMN_TITLE: Record<PoColumn, string> = { ordered: 'Ordered', received: 'Received', paid: 'Paid', completed: 'Completed' }
const COLUMN_HINT: Record<PoColumn, string> = {
  ordered: 'Waiting on the goods, our payment, or both',
  received: 'In, and we still owe for it',
  paid: 'Paid for, still to arrive',
  completed: 'Paid and received, or cancelled'
}

/** The board: every live order in the column its paid and received dates put it in. */
export function BoardScreen() {
  const board = useBoard()
  const canManage = usePermission('purchasing.manage')
  const [q, setQ] = useState('')
  const orders = board.data?.orders
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase()
    if (!orders) return []
    if (!needle) return orders
    return orders.filter((o) => [o.displayNumber, o.number, o.supplier?.name ?? '', o.destination, ...o.products].some((s) => s.toLowerCase().includes(needle)))
  }, [orders, q])

  if (board.isLoading) return <CenterLoader />
  if (board.error) return <Notice tone="error">{errorMessage(board.error)}</Notice>
  const data = board.data!
  const bar = poAgeBarParts(data.aging)
  const showMoney = data.figures.owedCents !== undefined

  return (
    <div className="stack">
      <div className="po-toolbar">
        <div className="po-figures">
          <div className="po-figure">
            <span className="po-figure-n" data-testid="po-open-count">{data.figures.openCount}</span>
            <span className="muted small">open</span>
          </div>
          {showMoney ? (
            <div className="po-figure">
              <span className="po-figure-n">{formatCents(data.figures.owedCents ?? 0)}</span>
              <span className="muted small">we owe on {data.figures.owedCount} {data.figures.owedCount === 1 ? 'order' : 'orders'}</span>
            </div>
          ) : null}
        </div>
        <div className="row wrap">
          <input className="input po-search" placeholder="Find an order, supplier or product" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find an order" />
          {canManage ? (
            <SubLink to="new" className="btn btn-primary" data-testid="po-new">
              New purchase order
            </SubLink>
          ) : null}
        </div>
      </div>

      {showMoney && data.aging.count > 0 ? (
        <div className="po-agebar" aria-label="How long received orders have waited to be paid">
          <div className="po-agebar-track">
            {bar.parts.map((p) => (
              <span key={p.tone} className={`po-age-${p.tone}`} style={{ flexGrow: p.count }} title={`${p.label}: ${p.poNumbers.join(', ')}`} />
            ))}
          </div>
          <div className="po-agebar-legend small">
            {bar.parts.map((p) => (
              <span key={p.tone} className="row">
                <i className={`po-dot po-age-${p.tone}`} /> {p.count} received {p.label} ago · {formatCents(p.owedCents)}
              </span>
            ))}
            {bar.notReceived ? <span className="muted">+{bar.notReceived.count} not received yet · {formatCents(bar.notReceived.owedCents)}</span> : null}
          </div>
        </div>
      ) : null}

      {data.orders.length === 0 ? (
        <Empty title="No purchase orders yet">{canManage ? 'Raise one with New purchase order when you buy from a supplier.' : 'Nothing has been ordered from a supplier yet.'}</Empty>
      ) : (
        <div className="po-board">
          {PO_COLUMNS.map(({ id: c }) => {
            const list = filtered.filter((o) => o.column === c)
            return (
              <section key={c} className="po-col" aria-label={COLUMN_TITLE[c]} data-testid={`po-col-${c}`}>
                <header className="po-col-head">
                  <span className="po-col-title">{COLUMN_TITLE[c]}</span>
                  <span className="badge">{list.length}</span>
                </header>
                <p className="muted small po-col-hint">{COLUMN_HINT[c]}</p>
                {list.map((o) => (
                  <OrderCard key={o.id} o={o} />
                ))}
              </section>
            )
          })}
        </div>
      )}
    </div>
  )
}

function OrderCard({ o }: { o: OrderRow }) {
  return (
    <SubLink to={`orders/${o.id}`} className={`po-card ${o.status === 'cancelled' ? 'is-cancelled' : ''}`} data-testid="po-card">
      <div className="row between">
        <span className="po-card-number">{o.displayNumber}</span>
        {o.totalCents !== undefined ? <span className="po-card-total">{formatCents(o.totalCents)}</span> : null}
      </div>
      <div className="po-card-who">{o.supplier?.name ?? 'No supplier yet'}</div>
      <div className="muted small">
        {formatDay(o.orderedDay)} · to {o.destination}
      </div>
      <div className="po-fold">
        <span className="muted small">{o.fold.lead}:</span>
        {o.fold.reasons.map((r) => (
          <span key={r.id} className={`po-reason po-tone-${r.tone}`} title={r.detail}>
            {r.label}
          </span>
        ))}
      </div>
      {o.progress.ordered > 0 && o.status !== 'cancelled' ? (
        <div className="po-progress" title={o.progress.summary}>
          <span className={`po-progress-fill ${o.progress.state === 'complete' ? 'done' : ''}`} style={{ width: `${o.progress.percent}%` }} />
        </div>
      ) : null}
      <div className="muted small">{o.fold.notes.join(' · ')}</div>
      {o.ageTone ? <span className={`po-age-chip po-age-${o.ageTone}`}>{o.ageDays} business {o.ageDays === 1 ? 'day' : 'days'} unpaid</span> : null}
    </SubLink>
  )
}

