import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  INV_PRICE_BANDS,
  invCountByPriceBand,
  invDescribeQty,
  invMatchesPriceBand,
  invSpreadPercent,
  parseMoneyToCents,
  pricingBuyerDayText,
  pricingBuyersFor,
  pricingCategoryNote,
  pricingOrdersText,
  pricingPlanBidClear,
  type PricingBuyer
} from '@cfo/domain'
import { Button, Card, CenterLoader, Empty, Input, Modal, Notice } from '@cfo/ui'
import { api, errorMessage, orgApi } from '../../lib/api'
import { formatDate } from '../../lib/format'
import { useWorkspace } from '../../lib/session'
import { SubLink } from '../kit'
import { pricingKey, type DailyData, type DailyRow } from './api'
import { money } from './parts'

type SortKey = 'name' | 'onHand' | 'pending' | 'avgCost' | 'highBid' | 'invValue' | 'spread' | 'spreadPct' | 'lastPriced'

/**
 * DAILY PRICING: the high bid on everything we hold, against what it cost,
 * with who buys it. "Current pricing" is what is on the shelves; "Future
 * pricing" is what is on its way. A high bid is saved through the inventory
 * catalog, so it needs permission to change products.
 */
export function DailyPricing({ future }: { future: boolean }) {
  const ws = useWorkspace()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: pricingKey(ws.org.slug, 'daily'), queryFn: () => api.get<DailyData>(orgApi(ws.org.slug, '/pricing/daily')) })
  const [query, setQuery] = useState('')
  const [band, setBand] = useState<string | null>(null)
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' }>({ key: 'spread', dir: 'desc' })
  const [askClear, setAskClear] = useState(false)
  const [buyersOf, setBuyersOf] = useState<DailyRow | null>(null)
  const [note, setNote] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)
  const refresh = () => qc.invalidateQueries({ queryKey: pricingKey(ws.org.slug) })

  const all = useMemo(() => (q.data?.rows ?? []).filter((r) => (future ? r.pending > 0 : r.onHand > 0)), [q.data, future])
  const searched = useMemo(() => {
    const n = query.trim().toLowerCase()
    return n ? all.filter((r) => `${r.name} ${r.sku} ${r.category}`.toLowerCase().includes(n)) : all
  }, [all, query])
  const filtered = useMemo(() => searched.filter((r) => invMatchesPriceBand(r.highBidCents, band)), [searched, band])
  const counts = useMemo(() => invCountByPriceBand(searched, (r) => r.highBidCents), [searched])
  const shown = useMemo(() => {
    const v = (r: DailyRow): number | string => {
      switch (sort.key) {
        case 'name':
          return r.name.toLowerCase()
        case 'onHand':
          return r.onHand
        case 'pending':
          return r.pending
        case 'avgCost':
          return r.avgCostCents ?? -1
        case 'highBid':
          return r.highBidCents ?? -1
        case 'invValue':
          return r.marketCents ?? -1
        case 'spread':
          return r.highBidCents ? (r.spreadCents ?? 0) : -Infinity
        case 'spreadPct':
          return r.highBidCents && r.costCents ? (r.spreadCents ?? 0) / r.costCents : -Infinity
        case 'lastPriced':
          return r.highBidAt ?? ''
      }
    }
    const dir = sort.dir === 'asc' ? 1 : -1
    return [...filtered].sort((a, b) => {
      const x = v(a)
      const y = v(b)
      return (x < y ? -1 : x > y ? 1 : 0) * dir || a.name.localeCompare(b.name)
    })
  }, [filtered, sort])
  const plan = useMemo(() => pricingPlanBidClear(shown, all), [shown, all])
  const totals = useMemo(
    () => filtered.reduce((t, r) => ({ value: t.value + (r.marketCents ?? 0), spread: t.spread + (r.highBidCents ? (r.spreadCents ?? 0) : 0), cost: t.cost + (r.highBidCents ? (r.costCents ?? 0) : 0) }), { value: 0, spread: 0, cost: 0 }),
    [filtered]
  )

  const saveBid = useMutation({
    mutationFn: (v: { id: string; cents: number | null }) => api.patch(orgApi(ws.org.slug, `/inventory/products/${v.id}`), { highBidCents: v.cents }),
    onSuccess: () => void refresh(),
    onError: (e) => setNote({ tone: 'error', text: errorMessage(e) })
  })
  const clearAll = useMutation({
    mutationFn: async (ids: string[]) => {
      for (const id of ids) await api.patch(orgApi(ws.org.slug, `/inventory/products/${id}`), { highBidCents: null })
      return ids.length
    },
    onSuccess: (n) => {
      setAskClear(false)
      setNote({ tone: 'success', text: n === 1 ? 'Cleared 1 price.' : `Cleared ${n} prices.` })
      void refresh()
    },
    onError: (e) => {
      setAskClear(false)
      setNote({ tone: 'error', text: errorMessage(e) })
      void refresh()
    }
  })

  if (q.isLoading) return <CenterLoader />
  if (q.error || !q.data) return <Notice tone="error">{errorMessage(q.error)}</Notice>
  const d = q.data
  const costs = d.can.costs
  const edit = d.can.editBids
  const th = (label: string, key: SortKey, num = true) => (
    <th className={num ? 'num' : undefined} aria-sort={sort.key === key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
      <button type="button" className="pr-sort" onClick={() => setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'name' ? 'asc' : 'desc' }))}>
        {label}
        {sort.key === key ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
      </button>
    </th>
  )
  const pct = totals.cost > 0 ? invSpreadPercent(totals.spread, totals.cost) : null

  return (
    <div className="pr-daily">
      <div className="tabs pr-subtabs" role="tablist">
        <SubLink to="daily" exact className={`tab${future ? '' : ' active'}`}>
          Current pricing
        </SubLink>
        <SubLink to="daily/future" className={`tab${future ? ' active' : ''}`}>
          Future pricing
        </SubLink>
      </div>
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      {!edit && <Notice tone="info">High bids are saved on the catalog, so changing them needs permission to edit products.</Notice>}
      <div className="pr-filters">
        <span className="pr-muted">
          {future ? `${filtered.length} on the way` : `${filtered.length} in stock`}
          {!future && (
            <>
              {' '}
              · Value <strong>{money(totals.value)}</strong>
              {costs && (
                <>
                  {' '}
                  · Spread <strong className={totals.spread < 0 ? 'pr-neg' : totals.spread > 0 ? 'pr-pos' : ''}>{money(totals.spread)}</strong>
                  {pct ? ` (${pct})` : ''}
                </>
              )}
            </>
          )}
        </span>
        <Input className="pr-search" placeholder="Filter products…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Filter products" />
      </div>
      <div className="pr-chips" role="group" aria-label="Price band">
        {INV_PRICE_BANDS.map((b) => (
          <button key={b.id} type="button" className={`pr-chip${band === b.id ? ' on' : ''}`} aria-pressed={band === b.id} onClick={() => setBand(band === b.id ? null : b.id)}>
            {b.label} <span className="pr-muted">{counts[b.id] ?? 0}</span>
          </button>
        ))}
      </div>
      {all.length === 0 ? (
        <Empty title={future ? 'Nothing on the way' : 'Nothing in stock'}>{future ? 'Stock on order shows here until it arrives.' : 'Products show here while they are on a shelf.'}</Empty>
      ) : (
        <Card flush>
          <table className="table pr-table pr-daily-table">
            <thead>
              <tr>
                {th('Product', 'name', false)}
                {!future && <th>Top buyer</th>}
                {future ? th('Coming in', 'pending') : th('On hand', 'onHand')}
                {future ? th('On hand now', 'onHand') : th('Pending in', 'pending')}
                {!future && costs && th('Avg cost', 'avgCost')}
                <th className="num">
                  <span className="pr-bid-head">
                    <button type="button" className="pr-sort" onClick={() => setSort((s) => ({ key: 'highBid', dir: s.key === 'highBid' && s.dir === 'desc' ? 'asc' : 'desc' }))}>
                      High bid{sort.key === 'highBid' ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                    </button>
                    {edit && (
                      <button type="button" className="pr-clear-all" title="Clear the high bids shown" aria-label="Clear the high bids shown" onClick={() => setAskClear(true)}>
                        ×
                      </button>
                    )}
                  </span>
                </th>
                {!future && th('Inv. value', 'invValue')}
                {!future && costs && th('Spread', 'spread')}
                {!future && costs && th('Spread %', 'spreadPct')}
                {th('Last priced', 'lastPriced')}
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id}>
                  <td data-label="Product" className="pr-product">
                    <strong>{r.name}</strong>
                    {r.category && <span className="pr-muted">{r.category}</span>}
                  </td>
                  {!future && (
                    <td data-label="Top buyer">
                      <TopBuyer data={d} row={r} onOpen={() => setBuyersOf(r)} />
                    </td>
                  )}
                  <td data-label={future ? 'Coming in' : 'On hand'} className="num">
                    {future ? invDescribeQty(r, r.pending) : r.qtyText}
                  </td>
                  <td data-label={future ? 'On hand now' : 'Pending in'} className="num">
                    {future ? (r.onHand > 0 ? r.qtyText : '—') : r.pending > 0 ? invDescribeQty(r, r.pending) : '—'}
                  </td>
                  {!future && costs && (
                    <td data-label="Avg cost" className="num">
                      {r.avgCostCents ? money(r.avgCostCents) : '—'}
                    </td>
                  )}
                  <td data-label="High bid" className="num">
                    <BidInput row={r} editable={edit} onSave={(cents) => saveBid.mutate({ id: r.id, cents })} />
                  </td>
                  {!future && (
                    <td data-label="Inv. value" className="num">
                      {money(r.marketCents)}
                    </td>
                  )}
                  {!future && costs && (
                    <td data-label="Spread" className={`num ${(r.spreadCents ?? 0) < 0 ? 'pr-neg' : (r.spreadCents ?? 0) > 0 ? 'pr-pos' : ''}`}>
                      {r.highBidCents ? money(r.spreadCents ?? 0) : '—'}
                    </td>
                  )}
                  {!future && costs && (
                    <td data-label="Spread %" className="num">
                      {r.highBidCents ? (r.spreadPercent ?? '—') : '—'}
                    </td>
                  )}
                  <td data-label="Last priced" className="num">
                    {r.highBidAt ? formatDate(r.highBidAt, ws.org.timeZone) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {shown.length === 0 && <p className="pr-none">Nothing matches.</p>}
        </Card>
      )}

      {askClear && (
        <Modal
          title="Clear the prices?"
          onClose={() => setAskClear(false)}
          footer={
            <>
              <Button onClick={() => setAskClear(false)}>Keep them</Button>
              {plan.count > 0 && (
                <Button variant="danger" loading={clearAll.isPending} onClick={() => clearAll.mutate(plan.ids)}>
                  Clear {plan.count === 1 ? '1 price' : `${plan.count} prices`}
                </Button>
              )}
            </>
          }
        >
          <p>{plan.sentence}</p>
        </Modal>
      )}
      {buyersOf && <BuyersPanel data={d} row={buyersOf} onClose={() => setBuyersOf(null)} />}
    </div>
  )
}

/** A high bid typed in place: saved on Enter or on leaving the box; emptied, it is cleared. */
function BidInput({ row, editable, onSave }: { row: DailyRow; editable: boolean; onSave: (cents: number | null) => void }) {
  const shownValue = row.highBidCents !== null ? (row.highBidCents / 100).toFixed(2) : ''
  const [text, setText] = useState(shownValue)
  const [was, setWas] = useState(shownValue)
  const [bad, setBad] = useState(false)
  if (was !== shownValue) {
    setWas(shownValue)
    setText(shownValue)
  }
  if (!editable) return <>{money(row.highBidCents)}</>
  const commit = () => {
    const t = text.trim()
    if (t === shownValue) return
    if (!t) {
      setBad(false)
      onSave(null)
      return
    }
    const cents = parseMoneyToCents(t)
    if (cents === null || cents < 0) {
      setBad(true)
      return
    }
    setBad(false)
    onSave(cents)
  }
  return (
    <span className="pr-bid">
      <Input
        className="pr-bid-input"
        inputMode="decimal"
        value={text}
        invalid={bad}
        placeholder="—"
        aria-label={`High bid for ${row.name}`}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
          if (e.key === 'Escape') setText(shownValue)
        }}
      />
      {row.highBidCents !== null && (
        <button type="button" className="pr-link" aria-label={`Clear the high bid for ${row.name}`} onClick={() => onSave(null)}>
          ×
        </button>
      )}
    </span>
  )
}

function TopBuyer({ data, row, onOpen }: { data: DailyData; row: DailyRow; onOpen: () => void }) {
  const f = pricingBuyersFor(data.buyers, { id: row.id, category: row.category })
  if (f.basis === 'none') return <span className="pr-muted">—</span>
  const top = f.buyers[0]!
  return (
    <button type="button" className="pr-link" onClick={onOpen} title={f.basis === 'category' ? `Top buyer of ${f.category}` : undefined}>
      {top.name}
      {f.basis === 'category' ? ' *' : ''}
    </button>
  )
}

function BuyersPanel({ data, row, onClose }: { data: DailyData; row: DailyRow; onClose: () => void }) {
  const f = pricingBuyersFor(data.buyers, { id: row.id, category: row.category })
  return (
    <Modal title={`Who buys ${row.name}`} onClose={onClose}>
      {f.basis === 'category' && <Notice tone="info">{pricingCategoryNote(f.category)}</Notice>}
      {f.basis === 'none' ? (
        <p className="pr-muted">{data.buyersNote ?? 'Nobody has bought this or its category in the last 90 days.'}</p>
      ) : (
        <ul className="pr-buyers">
          {f.buyers.map((b: PricingBuyer) => (
            <li key={b.customerKey}>
              <strong>{b.name}</strong>
              <span className="pr-muted">
                {b.units} units · {pricingOrdersText(b.orders)} · {money(b.spendCents)} · last {pricingBuyerDayText(b.lastDay)}
                {b.lastPriceCents !== null ? ` at ${money(b.lastPriceCents)}` : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}
