import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Card, CenterLoader, CopyButton, Empty, Field, Input, Notice } from '@cfo/ui'
import { addDays, businessToday, formatCents, poPaidEntryBy, poPaidNowText } from '@cfo/domain'
import { api, errorMessage } from '../../lib/api'
import { useWorkspace } from '../../lib/session'
import { formatDay, formatInstant } from '../../lib/format'
import { SubLink } from '../kit'
import { usePoApi, type InTransit, type Incoming, type OrderRow, type PaidBetween } from './api'

/** On its way: every product still due in, with the orders bringing it. */
export function IncomingScreen() {
  const url = usePoApi()
  const q = useQuery({ queryKey: ['purchasing', 'incoming'], queryFn: () => api.get<Incoming>(url('/incoming')) })
  if (q.isLoading) return <CenterLoader />
  if (q.error) return <Notice tone="error">{errorMessage(q.error)}</Notice>
  const list = q.data!.products
  if (!list.length) return <Empty title="Nothing on its way">Every purchase order coming here has been received.</Empty>
  const tsv = ['Product\tSKU\tQty', ...list.map((p) => `${p.name}\t${p.sku}\t${p.qtyText}`)].join('\n')
  return (
    <Card title={`${list.length} ${list.length === 1 ? 'product' : 'products'} on the way`} actions={<CopyButton text={tsv} label="Copy for labels" />} flush>
      <table className="table po-cards-table">
        <thead>
          <tr>
            <th>Product</th>
            <th>Due</th>
            <th>On</th>
          </tr>
        </thead>
        <tbody>
          {list.map((p) => (
            <tr key={p.productId} data-testid="po-incoming-row">
              <td data-label="Product">
                <div className="strong">{p.name}</div>
                <div className="muted small">{p.sku}</div>
              </td>
              <td data-label="Due" className="nowrap">
                {p.qtyText}
              </td>
              <td data-label="On">
                {p.orders.map((o) => (
                  <div key={o.poId + o.qtyText} className="small">
                    <SubLink to={`orders/${o.poId}`}>{o.number}</SubLink> · {o.qtyText}
                    {o.supplier ? ` from ${o.supplier}` : ''} · to {o.destination} · ordered {formatDay(o.orderedDay)}
                  </div>
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  )
}

/** In transit: the tracking numbers on orders still waiting for their goods. */
export function InTransitScreen() {
  const url = usePoApi()
  const q = useQuery({ queryKey: ['purchasing', 'in-transit'], queryFn: () => api.get<InTransit>(url('/in-transit')) })
  if (q.isLoading) return <CenterLoader />
  if (q.error) return <Notice tone="error">{errorMessage(q.error)}</Notice>
  const list = q.data!.parcels
  if (!list.length) return <Empty title="No parcels in transit">Add a tracking number to an open purchase order and it shows here until the order is received.</Empty>
  return (
    <Card flush>
      <table className="table po-cards-table">
        <thead>
          <tr>
            <th>Order</th>
            <th>Supplier</th>
            <th>Carrier</th>
            <th>Tracking</th>
          </tr>
        </thead>
        <tbody>
          {list.map((p) => (
            <tr key={p.id}>
              <td data-label="Order">
                <SubLink to={`orders/${p.poId}`}>{p.number}</SubLink>
                <div className="muted small">ordered {formatDay(p.orderedDay)}</div>
              </td>
              <td data-label="Supplier">{p.supplier ?? '—'}</td>
              <td data-label="Carrier">
                {p.carrierLabel || '—'}
                {p.service ? ` ${p.service}` : ''}
              </td>
              <td data-label="Tracking" className="mono">
                {p.trackingUrl ? (
                  <a href={p.trackingUrl} target="_blank" rel="noreferrer">
                    {p.trackingNumber}
                  </a>
                ) : (
                  (p.trackingNumber ?? '—')
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  )
}

/** Finished orders: paid and received (or cancelled) more than three days ago. */
export function HistoryScreen() {
  const url = usePoApi()
  const [q, setQ] = useState('')
  const r = useQuery({ queryKey: ['purchasing', 'history', q], queryFn: () => api.get<{ orders: OrderRow[] }>(url(`/history${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`)) })
  return (
    <div className="stack">
      <Input className="po-search" placeholder="Find an order, supplier or product" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find an order" />
      {r.isLoading ? (
        <CenterLoader />
      ) : r.error ? (
        <Notice tone="error">{errorMessage(r.error)}</Notice>
      ) : !r.data!.orders.length ? (
        <Empty title="No finished orders">Orders move here three days after they are paid and received, or cancelled.</Empty>
      ) : (
        <Card flush>
          <table className="table po-cards-table">
            <thead>
              <tr>
                <th>Order</th>
                <th>Supplier</th>
                <th>Ordered</th>
                <th>Status</th>
                <th className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              {r.data!.orders.map((o) => (
                <tr key={o.id}>
                  <td data-label="Order">
                    <SubLink to={`orders/${o.id}`}>{o.displayNumber}</SubLink>
                  </td>
                  <td data-label="Supplier">{o.supplier?.name ?? '—'}</td>
                  <td data-label="Ordered">{formatDay(o.orderedDay)}</td>
                  <td data-label="Status">{o.status === 'cancelled' ? 'Cancelled' : 'Paid and received'}</td>
                  <td data-label="Total" className="num">
                    {o.totalCents === undefined ? '—' : formatCents(o.totalCents)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  )
}

/** What did we pay between these days? Every payment, mark and undoing of one. */
export function PaidBetweenScreen() {
  const ws = useWorkspace()
  const url = usePoApi()
  const today = businessToday(ws.org.timeZone)
  const [from, setFrom] = useState(() => addDays(today, -6))
  const [to, setTo] = useState(today)
  const r = useQuery({ queryKey: ['purchasing', 'paid', from, to], queryFn: () => api.get<PaidBetween>(url(`/paid-between?from=${from}&to=${to}`)), enabled: !!from && !!to })
  return (
    <div className="stack">
      <div className="row wrap">
        <Field label="From" htmlFor="po-paid-from">
          <Input id="po-paid-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="To" htmlFor="po-paid-to">
          <Input id="po-paid-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
      </div>
      {r.isLoading ? (
        <CenterLoader />
      ) : r.error ? (
        <Notice tone="error">{errorMessage(r.error)}</Notice>
      ) : (
        <>
          <p className="po-summary">
            {formatCents(r.data!.summary.moneyCents)} paid out on {r.data!.summary.paidOn} {r.data!.summary.paidOn === 1 ? 'order' : 'orders'}
            {r.data!.summary.takenBack ? ` · ${r.data!.summary.takenBack} taken back` : ''}
          </p>
          {!r.data!.entries.length ? (
            <Empty title="Nothing paid in those days" />
          ) : (
            <Card flush>
              <table className="table po-cards-table">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Order</th>
                    <th>What</th>
                    <th className="num">Amount</th>
                    <th>Now</th>
                  </tr>
                </thead>
                <tbody>
                  {r.data!.entries.map((e) => (
                    <tr key={e.id}>
                      <td data-label="When" className="nowrap">
                        {formatInstant(e.at, ws.org.timeZone)}
                      </td>
                      <td data-label="Order">
                        {e.status === 'deleted' ? e.poNumber : <SubLink to={`orders/${e.poId}`}>{e.poNumber}</SubLink>}
                        {e.supplier ? <div className="muted small">{e.supplier}</div> : null}
                      </td>
                      <td data-label="What">
                        {e.what}
                        {poPaidEntryBy(e) ? <span className="muted small"> · {poPaidEntryBy(e)}</span> : null}
                      </td>
                      <td data-label="Amount" className="num">
                        {e.amountCents === null ? '' : formatCents(e.amountCents)}
                      </td>
                      <td data-label="Now">{poPaidNowText(e, (c) => formatCents(c))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
        </>
      )}
    </div>
  )
}
