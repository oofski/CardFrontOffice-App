import { useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { PRICING_RULE_WORDS, PRICING_SOURCE_LABEL, type PricingSuggestion } from '@cfo/domain'
import { Badge, Button, Card, Empty, Input, Modal, Notice } from '@cfo/ui'
import { api, errorMessage, orgApi } from '../../lib/api'
import { formatInstant } from '../../lib/format'
import { useWorkspace } from '../../lib/session'
import { pricingKey, type PricingPageData, type PricingRow, type RunView } from './api'
import { AVAILABILITY_WORDS, ago, money, plural } from './parts'

type Filter = 'all' | 'makes' | 'below' | 'nocost'

/** The Prices tab: every product we stock, the market beside it, our cost and what it should sell for. */
export function PricesTab({ data }: { data: PricingPageData }) {
  const ws = useWorkspace()
  const qc = useQueryClient()
  const [filter, setFilter] = useState<Filter>('all')
  const [q, setQ] = useState('')
  const [confirm, setConfirm] = useState<'web' | 'ebay' | null>(null)
  const [note, setNote] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)
  const refresh = () => qc.invalidateQueries({ queryKey: pricingKey(ws.org.slug) })

  const scan = useMutation({
    mutationFn: () => api.post(orgApi(ws.org.slug, '/pricing/scan'), {}),
    onSuccess: refresh,
    onError: (e) => setNote({ tone: 'error', text: errorMessage(e) })
  })
  const applyAll = useMutation({
    mutationFn: (channel: 'web' | 'ebay') => api.post<{ applied: number; unchanged: number }>(orgApi(ws.org.slug, '/pricing/apply'), { channel }),
    onSuccess: (r, channel) => {
      setConfirm(null)
      setNote({ tone: 'success', text: `${plural(r.applied, `${channel === 'web' ? 'website' : 'eBay'} price`)} applied${r.unchanged ? `; ${r.unchanged} already had it` : ''}.` })
      void refresh()
    },
    onError: (e) => {
      setConfirm(null)
      setNote({ tone: 'error', text: errorMessage(e) })
    }
  })

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return data.rows.filter((r) => {
      if (needle && !`${r.name} ${r.sku}`.toLowerCase().includes(needle)) return false
      const s = r.web.suggestion
      if (filter === 'makes') return !!s?.viable
      if (filter === 'below') return s?.rule === 'below_min'
      if (filter === 'nocost') return s?.rule === 'no_cost'
      return true
    })
  }, [data.rows, q, filter])

  const viable = (channel: 'web' | 'ebay') => data.rows.filter((r) => (channel === 'web' ? r.web.suggestion : r.ebay.suggestion)?.viable).length
  const canApply = data.can.manage && data.can.costs
  const scanning = data.scan.running

  return (
    <div className="pr-prices">
      {!data.connected.ebay && (
        <Notice tone="info">Pricing lookups are not connected yet: eBay prices need the platform&apos;s eBay keys. Store prices from the bookmark, and everything else here, still work.</Notice>
      )}
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      <div className="pr-toolbar">
        <Button variant="primary" onClick={() => scan.mutate()} disabled={!data.connected.ebay || !!scanning} loading={scan.isPending}>
          {scanning ? 'Scanning eBay…' : 'Scan eBay now'}
        </Button>
        <ScanLine running={scanning} last={data.scan.last} timeZone={data.timeZone} />
      </div>
      {data.scan.last?.error && !scanning && <Notice tone="warning">{data.scan.last.error}</Notice>}

      <div className="pr-stats">
        <Stat label="Products" value={data.summary.products} />
        {data.can.costs && <Stat label="Make the margin" value={data.summary.makesMargin} tone="success" />}
        {data.can.costs && <Stat label="Below the margin" value={data.summary.belowMargin} tone="danger" />}
        {data.can.costs && <Stat label="No cost recorded" value={data.summary.noCost} />}
        <Stat label="With a store price" value={data.summary.storePrices} />
        <Stat label="Found on eBay" value={data.summary.ebayFound} />
      </div>

      <div className="pr-filters">
        <div className="pr-chips" role="group" aria-label="Show">
          {(
            [
              ['all', 'All'],
              ['makes', 'Makes the margin'],
              ['below', 'Below the margin'],
              ['nocost', 'No cost']
            ] as Array<[Filter, string]>
          )
            .filter(([k]) => k === 'all' || data.can.costs)
            .map(([k, label]) => (
              <button key={k} type="button" className={`pr-chip${filter === k ? ' on' : ''}`} aria-pressed={filter === k} onClick={() => setFilter(k)}>
                {label}
              </button>
            ))}
        </div>
        <Input className="pr-search" placeholder="Search products…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search products" />
        <Button size="sm" onClick={() => void refresh()}>
          Refresh
        </Button>
        {canApply && (
          <>
            <Button size="sm" onClick={() => setConfirm('web')} disabled={!viable('web')}>
              Apply all website prices
            </Button>
            <Button size="sm" onClick={() => setConfirm('ebay')} disabled={!viable('ebay')}>
              Apply all eBay prices
            </Button>
          </>
        )}
      </div>

      {data.rows.length === 0 ? (
        <Empty title="Nothing to price yet">Products appear here once they are on a shelf or on their way in.</Empty>
      ) : (
        <Card flush>
          <table className="table pr-table">
            <thead>
              <tr>
                <th>Product</th>
                {data.can.costs && <th className="num">Our cost</th>}
                <th>Stores</th>
                <th>Website</th>
                <th>eBay</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <PriceRow key={r.productId} row={r} data={data} onDone={setNote} />
              ))}
            </tbody>
          </table>
          {rows.length === 0 && <p className="pr-none">Nothing matches.</p>}
        </Card>
      )}

      {confirm && (
        <Modal
          title={confirm === 'web' ? 'Apply all website prices?' : 'Apply all eBay prices?'}
          onClose={() => setConfirm(null)}
          footer={
            <>
              <Button onClick={() => setConfirm(null)}>Cancel</Button>
              <Button variant="primary" loading={applyAll.isPending} onClick={() => applyAll.mutate(confirm)}>
                Apply them
              </Button>
            </>
          }
        >
          <p>
            This puts the suggested {confirm === 'web' ? 'website' : 'eBay'} price on {plural(viable(confirm), 'product')} that make the margin. Products below the margin, or with no
            price to go by, are left as they are.
          </p>
        </Modal>
      )}
    </div>
  )
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: 'success' | 'danger' }) {
  return (
    <div className={`pr-stat${tone ? ` ${tone}` : ''}`}>
      <strong>{value.toLocaleString('en-US')}</strong>
      <span>{label}</span>
    </div>
  )
}

function ScanLine({ running, last, timeZone }: { running: RunView | null; last: RunView | null; timeZone: string }) {
  if (running) {
    const total = running.position
    return <span className="pr-muted">Scanning eBay: {plural(total, 'product')} searched so far.</span>
  }
  if (!last) return <span className="pr-muted">eBay has not been scanned yet.</span>
  return (
    <span className="pr-muted">
      Last eBay scan {formatInstant(last.finishedAt ?? last.startedAt, timeZone)} ({last.trigger === 'scheduled' ? 'by itself' : (last.startedByName ?? 'by hand')}):{' '}
      {plural(last.products ?? 0, 'product')} searched, {last.found ?? 0} found.
    </span>
  )
}

function PriceRow({ row, data, onDone }: { row: PricingRow; data: PricingPageData; onDone: (n: { tone: 'success' | 'error'; text: string }) => void }) {
  const ws = useWorkspace()
  const qc = useQueryClient()
  const refresh = () => qc.invalidateQueries({ queryKey: pricingKey(ws.org.slug) })
  const apply = useMutation({
    mutationFn: (channel: 'web' | 'ebay') => api.post<{ priceCents: number }>(orgApi(ws.org.slug, `/pricing/products/${row.productId}/apply`), { channel }),
    onSuccess: (r, channel) => {
      onDone({ tone: 'success', text: `${row.name}: ${channel === 'web' ? 'website' : 'eBay'} price ${money(r.priceCents)} applied.` })
      void refresh()
    },
    onError: (e) => onDone({ tone: 'error', text: errorMessage(e) })
  })
  const clearEbay = useMutation({
    mutationFn: () => api.del(orgApi(ws.org.slug, `/pricing/products/${row.productId}/ebay-price`)),
    onSuccess: () => void refresh(),
    onError: (e) => onDone({ tone: 'error', text: errorMessage(e) })
  })
  const canApply = data.can.manage && data.can.costs
  const ebay = row.ebay
  return (
    <tr>
      <td data-label="Product" className="pr-product">
        <strong>{row.name}</strong>
        <span className="pr-muted">
          {row.onHand > 0 ? row.qtyText : 'None on hand'}
          {row.incoming > 0 ? ` · ${row.incomingText} coming` : ''}
        </span>
      </td>
      {data.can.costs && (
        <td data-label="Our cost" className="num">
          {row.costCents ? (
            <>
              {money(row.costCents)}
              <span className="pr-muted">Next one out</span>
            </>
          ) : (
            <span className="pr-muted">No cost recorded</span>
          )}
        </td>
      )}
      <td data-label="Stores">
        <ul className="pr-stores">
          {row.stores.map((c) => (
            <li key={c.source} className={data.settings.sources[c.source] ? '' : 'off'}>
              <span className="pr-store-name">{PRICING_SOURCE_LABEL[c.source]}</span>
              {c.quote ? (
                <span className={c.quote.stale ? 'pr-stale' : ''} title={c.quote.stale ? 'Older than two weeks: no longer counted' : undefined}>
                  {money(c.quote.priceCents)}
                  {c.quote.availability === 'out_of_stock' || c.quote.availability === 'preorder' ? ` · ${AVAILABILITY_WORDS[c.quote.availability].toLowerCase()}` : ''}{' '}
                  <span className="pr-muted">{ago(c.quote.seenAt)}</span>
                </span>
              ) : (
                <span className="pr-muted">{c.match ? 'not checked yet' : 'not matched'}</span>
              )}
            </li>
          ))}
        </ul>
      </td>
      <td data-label="Website">
        {row.web.suggestion !== undefined && <SuggestionCell s={row.web.suggestion ?? null} channel="web" />}
        {row.web.suggestion === undefined && <MarketOnly row={row} />}
        {row.web.applied && <span className="pr-applied">On the website: {money(row.web.applied.priceCents)}</span>}
        {canApply && row.web.suggestion?.priceCents != null && row.web.suggestion.priceCents !== row.web.applied?.priceCents && (
          <Button size="sm" variant={row.web.suggestion.viable ? 'secondary' : 'ghost'} loading={apply.isPending && apply.variables === 'web'} onClick={() => apply.mutate('web')}>
            Apply website {money(row.web.suggestion.priceCents)}
          </Button>
        )}
      </td>
      <td data-label="eBay">
        {ebay.quote && ebay.current ? (
          <span>
            {money(ebay.quote.priceCents)}{' '}
            {ebay.quote.url && (
              <a href={ebay.quote.url} target="_blank" rel="noreferrer noopener">
                See the listing
              </a>
            )}
          </span>
        ) : ebay.lookedAt ? (
          <span className="pr-muted">None on eBay at the last scan</span>
        ) : (
          <span className="pr-muted">Not scanned yet</span>
        )}
        {ebay.suggestion && ebay.suggestion.rule !== 'no_market' && ebay.suggestion.rule !== 'no_cost' && <SuggestionCell s={ebay.suggestion} channel="ebay" />}
        {ebay.applied && (
          <span className="pr-applied">
            Applied: {money(ebay.applied.priceCents)}
            {canApply && (
              <Button size="sm" variant="ghost" loading={clearEbay.isPending} onClick={() => clearEbay.mutate()}>
                Use the usual eBay price
              </Button>
            )}
          </span>
        )}
        {canApply && ebay.suggestion?.priceCents != null && ebay.suggestion.rule !== 'no_market' && ebay.suggestion.priceCents !== ebay.applied?.priceCents && (
          <Button size="sm" variant={ebay.suggestion.viable ? 'secondary' : 'ghost'} loading={apply.isPending && apply.variables === 'ebay'} onClick={() => apply.mutate('ebay')}>
            Apply eBay {money(ebay.suggestion.priceCents)}
          </Button>
        )}
      </td>
    </tr>
  )
}

/** Without costs: the cheapest current price, and nothing that reveals what we paid. */
function MarketOnly({ row }: { row: PricingRow }) {
  const live = row.stores.filter((c) => c.quote && !c.quote.stale && (c.quote.availability === 'in_stock' || c.quote.availability === 'preorder'))
  if (!live.length) return <span className="pr-muted">No store price yet</span>
  const best = live.reduce((a, b) => (b.quote!.priceCents < a.quote!.priceCents ? b : a))
  return (
    <span>
      Cheapest store: {money(best.quote!.priceCents)} <span className="pr-muted">({PRICING_SOURCE_LABEL[best.source]})</span>
    </span>
  )
}

function SuggestionCell({ s, channel }: { s: PricingSuggestion | null; channel: 'web' | 'ebay' }) {
  if (!s) return null
  const tone = s.viable === true ? 'success' : s.viable === false ? 'danger' : 'neutral'
  return (
    <div className="pr-suggest">
      <div>
        {s.priceCents !== null && <strong>{money(s.priceCents)}</strong>} <Badge tone={tone}>{s.rule === 'match' && channel === 'ebay' ? 'Same as the cheapest listing' : PRICING_RULE_WORDS[s.rule]}</Badge>
      </div>
      {s.market && channel === 'web' && (
        <span className="pr-muted">
          Cheapest {s.market.source === 'ebay' ? 'listing' : 'store'}: {money(s.market.priceCents)} ({PRICING_SOURCE_LABEL[s.market.source]})
        </span>
      )}
      {s.minCents !== null && <span className="pr-muted">Least for the margin: {money(s.minCents)}</span>}
      {s.marginPct !== null && <span className="pr-muted">We make {s.marginPct}% on cost</span>}
    </div>
  )
}
