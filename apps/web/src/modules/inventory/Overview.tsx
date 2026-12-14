import { useQuery } from '@tanstack/react-query'
import { Card, CenterLoader, Empty, Notice } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { formatDay, formatInstant } from '../../lib/format'
import { SubLink } from '../kit'
import { money, useInv, useInvAccess } from './shared'

interface OverviewData {
  totals: {
    products: number
    productsInStock: number
    units: number
    sealedCases: number
    looseBoxes: number
    valueCents?: number
    marketCents: number
    spreadCents?: number
    spreadPercent?: string | null
    unpriced: number
    uncostedUnits?: number
    lowStock: number
    outOfStock: number
    missingIdentifiers: { sku: number; upc: number; both: number; total: number }
  }
  byCategory: Array<{ category: string; products: number; units: number; valueCents?: number; marketCents: number }>
  byLocation: Array<{ locationId: string; name: string; products: number; units: number; valueCents?: number }>
  lowStock: Array<{ id: string; name: string; qtyText: string; reorderPoint: number; unitType: string }>
  incoming: { shipments: number; units: number; late: number; totalCostCents?: number; next: Array<{ id: string; productName: string; qtyText: string; locationName: string; expectedDate: string | null; reference: string | null }> }
  recent: Array<{ id: string; typeLabel: string; createdAt: string; productId: string; productName: string; qtyText: string; quantityChange: number; locationName: string | null; actorName: string | null }>
}

function Tile({ label, figure, sub, warn, testId }: { label: string; figure: string; sub?: string; warn?: boolean; testId?: string }) {
  return (
    <div className={`inv-tile${warn ? ' warn' : ''}`} data-testid={testId}>
      <span className="inv-tile-label">{label}</span>
      <span className="inv-tile-figure">{figure}</span>
      {sub ? <span className="inv-tile-sub">{sub}</span> : null}
    </div>
  )
}

const n = (v: number) => v.toLocaleString('en-US')

/** What is on hand, what it cost and is worth, what is low, coming and just moved. */
export function Overview() {
  const { url, key, ws } = useInv()
  const access = useInvAccess()
  const q = useQuery({ queryKey: key('overview'), queryFn: () => api.get<OverviewData>(url('/overview')) })
  if (q.isLoading) return <CenterLoader />
  if (q.isError || !q.data) return <Notice tone="error">{errorMessage(q.error)}</Notice>
  const d = q.data
  const t = d.totals
  if (!t.products) {
    return (
      <Card>
        <Empty title="No products yet">
          Add your first product in the <SubLink to="products">Catalog</SubLink>, or bring a whole count in from a spreadsheet with <SubLink to="count">Stock count</SubLink>.
        </Empty>
      </Card>
    )
  }
  return (
    <div className="stack">
      <div className="inv-tiles">
        {access.costs ? <Tile testId="tile-value" label="Value at cost" figure={money(t.valueCents)} sub={t.uncostedUnits ? `${n(t.uncostedUnits)} units carry no cost yet` : 'Every unit has a cost'} warn={!!t.uncostedUnits} /> : null}
        <Tile label="Market value" figure={money(t.marketCents)} sub={t.unpriced ? `${n(t.unpriced)} products have no high bid` : 'Every product is priced'} />
        {access.costs ? <Tile label="Spread" figure={money(t.spreadCents)} sub={t.spreadPercent ? `${t.spreadPercent} over cost, priced stock only` : 'Market minus cost, priced stock only'} /> : null}
        <Tile label="On hand" figure={`${n(t.units)} units`} sub={`${n(t.sealedCases)} sealed cases · ${n(t.looseBoxes)} loose boxes · ${n(t.productsInStock)} products`} />
        <Tile label="Low stock" figure={n(t.lowStock)} sub={`${n(t.outOfStock)} out of stock`} warn={t.lowStock > 0} />
        <Tile label="On its way" figure={n(d.incoming.units)} sub={`${n(d.incoming.shipments)} shipments${d.incoming.late ? ` · ${d.incoming.late} late` : ''}`} warn={d.incoming.late > 0} />
      </div>
      {t.missingIdentifiers.total ? (
        <Notice tone="warning">
          {n(t.missingIdentifiers.total)} products are missing a SKU or barcode, so a scanner cannot find them. In the <SubLink to="products">Catalog</SubLink>, filter by
          “Missing SKU or barcode” to see them.
        </Notice>
      ) : null}
      <div className="inv-two">
        <Card title="By category" flush>
          <table className="table compact inv-cards">
            <thead>
              <tr>
                <th>Category</th>
                <th className="inv-num">Units</th>
                {access.costs ? <th className="inv-num">At cost</th> : null}
                <th className="inv-num">Market</th>
              </tr>
            </thead>
            <tbody>
              {d.byCategory.map((c) => (
                <tr key={c.category || 'none'}>
                  <td>{c.category || <span className="muted">No category</span>}</td>
                  <td className="inv-num" data-label="Units">
                    {n(c.units)}
                  </td>
                  {access.costs ? (
                    <td className="inv-num" data-label="At cost">
                      {money(c.valueCents)}
                    </td>
                  ) : null}
                  <td className="inv-num" data-label="Market">
                    {c.marketCents ? money(c.marketCents) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <div className="stack">
          <Card title="By location" flush>
            <table className="table compact inv-cards">
              <tbody>
                {d.byLocation.map((l) => (
                  <tr key={l.locationId}>
                    <td>{l.name}</td>
                    <td className="inv-num" data-label="Units">
                      {n(l.units)} units
                    </td>
                    {access.costs ? (
                      <td className="inv-num" data-label="At cost">
                        {money(l.valueCents)}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <Card title="Coming in" actions={<SubLink to="incoming">All shipments</SubLink>} flush>
            {d.incoming.next.length ? (
              <ul className="feed">
                {d.incoming.next.map((i) => (
                  <li key={i.id}>
                    <span className="feed-dot" />
                    <span className="grow">
                      <span className="feed-what">
                        {i.qtyText} {i.productName}
                      </span>
                      <span className="muted small">
                        To {i.locationName} · {i.expectedDate ? `due ${formatDay(i.expectedDate)}` : 'No ETA'}
                        {i.reference ? ` · ${i.reference}` : ''}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="card-body muted small">Nothing logged as on its way.</div>
            )}
          </Card>
        </div>
      </div>
      <div className="inv-two">
        <Card title="Low stock" flush>
          {d.lowStock.length ? (
            <table className="table compact inv-cards">
              <tbody>
                {d.lowStock.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <SubLink to={`products/${p.id}`} className="inv-name">
                        {p.name}
                      </SubLink>
                    </td>
                    <td className="inv-num inv-low" data-label="On hand">
                      {p.qtyText}
                    </td>
                    <td className="inv-num muted" data-label="Reorder at">
                      reorder at {p.reorderPoint}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="card-body muted small">Nothing is below its reorder point.</div>
          )}
        </Card>
        <Card title="Latest movements" actions={<SubLink to="history">Stock movements</SubLink>} flush>
          <ul className="feed">
            {d.recent.map((m) => (
              <li key={m.id}>
                <span className="feed-dot" />
                <span className="grow">
                  <span className="feed-what">
                    {m.typeLabel}: {m.quantityChange > 0 ? '+' : ''}
                    {m.qtyText} {m.productName}
                  </span>
                  <span className="muted small">
                    {[m.locationName, m.actorName, formatInstant(m.createdAt, ws.org.timeZone)].filter(Boolean).join(' · ')}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  )
}
