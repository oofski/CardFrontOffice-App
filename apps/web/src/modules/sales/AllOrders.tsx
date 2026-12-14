import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { businessToday } from '@cfo/domain'
import { Card, CenterLoader, Empty, Input, Notice, Select } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { formatDay } from '../../lib/format'
import { useWorkspace } from '../../lib/session'
import { COLUMN_LABEL, money, salesApi, salesTo, toneClass, type OrderCard } from './api'

const STATUS_LABEL: Record<string, string> = { draft: 'Draft', invoiced: 'Invoiced', completed: 'Completed', void: 'Void' }

/** Every order, newest first: search, status, year, and a spreadsheet export. */
export function AllOrders() {
  const ws = useWorkspace()
  const navigate = useNavigate()
  const slug = ws.org.slug
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const [year, setYear] = useState('')
  const params = new URLSearchParams()
  if (q.trim()) params.set('q', q.trim())
  if (status) params.set('status', status)
  if (year) params.set('year', year)
  const qs = params.toString()
  const list = useQuery({ queryKey: ['sales', slug, 'list', qs], queryFn: () => api.get<OrderCard[]>(salesApi(slug, `/orders${qs ? `?${qs}` : ''}`)) })
  const thisYear = Number(businessToday(ws.org.timeZone).slice(0, 4))

  return (
    <div className="stack">
      <div className="row wrap so-filters">
        <Input className="so-search" placeholder="Search number, buyer, item, memo" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search orders" />
        <Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          <option value="">Any status</option>
          {Object.entries(STATUS_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>
        <Select value={year} onChange={(e) => setYear(e.target.value)} aria-label="Year">
          <option value="">Any year</option>
          {[0, 1, 2, 3, 4].map((n) => (
            <option key={n}>{thisYear - n}</option>
          ))}
        </Select>
        <a className="btn btn-secondary btn-sm" href={salesApi(slug, `/export.csv${qs ? `?${qs}` : ''}`)} download>
          Export CSV
        </a>
      </div>
      {list.isLoading ? <CenterLoader /> : null}
      {list.error ? <Notice tone="error">{errorMessage(list.error)}</Notice> : null}
      {list.data && list.data.length === 0 ? <Empty title="No orders match">Try another search, or write a new order.</Empty> : null}
      {list.data && list.data.length > 0 ? (
        <Card flush>
          <table className="table so-table">
            <thead>
              <tr>
                <th>Order</th>
                <th>Buyer</th>
                <th>Date</th>
                <th>Stage</th>
                <th className="num">Total</th>
                <th className="num">Owed</th>
              </tr>
            </thead>
            <tbody>
              {list.data.map((o) => (
                <tr key={o.id} className="clickable" onClick={() => void navigate(salesTo(slug, `o/${o.id}`))} data-testid="sales-row">
                  <td data-label="Order">
                    <strong>{o.label}</strong>
                    {o.invoiceNumber ? <div className="small muted">Invoice {o.invoiceNumber}</div> : null}
                  </td>
                  <td data-label="Buyer">
                    {o.customerName}
                    <div className="small muted">{o.itemsText}</div>
                  </td>
                  <td data-label="Date">{formatDay(o.invoiceDate)}</td>
                  <td data-label="Stage">
                    <span className={toneClass(o.status === 'void' ? 'idle' : 'info')}>{o.status === 'void' ? 'Void' : (COLUMN_LABEL[o.column ?? ''] ?? STATUS_LABEL[o.status])}</span>
                    {o.overdue.chip ? <span className="so-chip so-chip-bad">{o.overdue.chip}</span> : null}
                  </td>
                  <td data-label="Total" className="num">
                    {money(o.chargeTotalCents)}
                  </td>
                  <td data-label="Owed" className="num">
                    {o.owedCents > 0 ? money(o.owedCents) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}
    </div>
  )
}
