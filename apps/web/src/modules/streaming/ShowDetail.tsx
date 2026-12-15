import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { invBoxesPerCase, invDescribeQty, parseMoneyToCents, streamFormatDuration, STREAM_STATEMENT_LINES } from '@cfo/domain'
import { Badge, Button, Card, CenterLoader, Empty, Field, Input, Modal, Notice, Select } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { formatDay, formatTime } from '../../lib/format'
import { useWorkspace } from '../../lib/session'
import { orgApi } from '../../lib/api'
import { ProductPicker, type ProductPick } from '../inventory/ProductPicker'
import type { LocationRow } from '../inventory/types'
import { SubLink } from '../kit'
import { money, useOverview, useRefreshStreaming, useStreamAccess, useStreamApi, type ShowDetail, type ShowItem } from './api'
import { ShowFormModal } from './Shows'

/** One show: when it ran, who was on it, what was broken and given away, and what it made. */
export function ShowDetailPage({ id }: { id: string }) {
  const url = useStreamApi()
  const access = useStreamAccess()
  const overview = useOverview()
  const refresh = useRefreshStreaming()
  const detail = useQuery({ queryKey: ['streaming', 'show', id], queryFn: () => api.get<ShowDetail>(url(`/shows/${id}`)) })
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const tz = overview.data?.timeZone

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
      await refresh()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  if (detail.isLoading || !overview.data) return <CenterLoader />
  if (detail.error || !detail.data) return <Notice tone="error">{errorMessage(detail.error)}</Notice>
  const { show, items, profit, ledger } = detail.data
  const local = (iso: string | null): string | undefined =>
    iso ? new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso)) : undefined
  const breaks = items.filter((i) => i.kind === 'break')
  const giveaways = items.filter((i) => i.kind === 'giveaway')

  return (
    <div className="stack">
      <div className="row st-crumbs">
        <SubLink to="">← All shows</SubLink>
      </div>
      <Card
        title={
          <span className="row">
            <span data-testid="show-title">{show.title}</span>
            {show.status === 'live' ? <Badge tone="danger">LIVE</Badge> : <Badge>{show.source === 'manual' ? 'Logged afterwards' : 'Ended'}</Badge>}
          </span>
        }
        actions={
          access.manage ? (
            <span className="row">
              <Button size="sm" onClick={() => setEditing(true)}>
                Edit
              </Button>
              {show.status === 'live' ? (
                <Button size="sm" variant="danger" loading={busy} onClick={() => act(() => api.post(url(`/shows/${show.id}/end`)))}>
                  End stream
                </Button>
              ) : null}
            </span>
          ) : null
        }
      >
        <dl className="kv">
          <dt>Day</dt>
          <dd>{formatDay(show.streamDate)}</dd>
          <dt>Time</dt>
          <dd>
            {formatTime(show.startedAt, tz)} – {show.endedAt ? formatTime(show.endedAt, tz) : 'still live'}
            {show.durationMinutes !== null ? ` (${streamFormatDuration(show.durationMinutes)})` : ''}
          </dd>
          {show.crew.length || show.hostName ? (
            <>
              <dt>Crew</dt>
              <dd>{show.crew.length ? show.crew.map((c) => c.name).join(', ') : show.hostName}</dd>
            </>
          ) : null}
          {show.note ? (
            <>
              <dt>Note</dt>
              <dd>{show.note}</dd>
            </>
          ) : null}
          {ledger ? (
            <>
              <dt>Ledger</dt>
              <dd>
                {ledger.rows} row{ledger.rows === 1 ? '' : 's'} · {money(ledger.netCents)} paid out
              </dd>
            </>
          ) : null}
        </dl>
        {error ? <Notice tone="error">{error}</Notice> : null}
      </Card>

      {access.manage ? <AddItemForm showId={show.id} hasCatalog={access.catalog && overview.data.hasCatalog} canGiveaways={access.giveaways} canCost={access.costs} /> : null}

      <ItemTable title="Broken" items={breaks} kind="break" />
      {access.giveaways || giveaways.length ? <ItemTable title="Given away" items={giveaways} kind="giveaway" /> : null}

      {profit ? <ShowProfit profit={profit} costs={access.costs} /> : null}

      {access.manage && show.status !== 'live' ? (
        <DeleteShow id={show.id} hasItems={items.length > 0} />
      ) : null}

      {editing ? (
        <ShowFormModal onClose={() => setEditing(false)} today={overview.data.today} canCrew={access.crew} show={show} startLocal={local(show.startedAt)} endLocal={local(show.endedAt)} />
      ) : null}
    </div>
  )
}

function ItemTable({ title, items, kind }: { title: string; items: ShowItem[]; kind: 'break' | 'giveaway' }) {
  const url = useStreamApi()
  const access = useStreamAccess()
  const refresh = useRefreshStreaming()
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const remove = async (item: ShowItem) => {
    setBusyId(item.id)
    setError(null)
    try {
      await api.del(url(`/items/${item.id}`))
      await refresh()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusyId(null)
    }
  }
  return (
    <Card title={title} flush>
      {items.length === 0 ? (
        <Empty title={kind === 'break' ? 'Nothing broken yet' : 'Nothing given away yet'} />
      ) : (
        <table className="table st-cards" data-testid={`items-${kind}`}>
          <thead>
            <tr>
              <th>Product</th>
              <th>{kind === 'break' ? 'Break' : 'To'}</th>
              <th className="num">Quantity</th>
              <th>From</th>
              {access.costs ? <th className="num">Cost</th> : null}
              {access.manage ? <th /> : null}
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.id}>
                <td data-label="Product" className="st-card-head">
                  {i.productName}
                </td>
                <td data-label={kind === 'break' ? 'Break' : 'To'}>{kind === 'break' ? (i.breakNumber !== null ? `#${i.breakNumber}` : '—') : i.recipient || '—'}</td>
                <td data-label="Quantity" className="num">
                  {i.quantity}
                </td>
                <td data-label="From">{i.tookStock ? i.locationName || 'Shelf' : i.costFrom === 'price' ? 'Cost typed' : 'No cost yet'}</td>
                {access.costs ? (
                  <td data-label="Cost" className="num">
                    {money(i.costCents ?? null)}
                  </td>
                ) : null}
                {access.manage ? (
                  <td className="st-cell-action">
                    <Button size="sm" variant="ghost" loading={busyId === i.id} onClick={() => remove(i)}>
                      Remove
                    </Button>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {error ? <Notice tone="error">{error}</Notice> : null}
    </Card>
  )
}

/** Record a product broken or given away: from the shelf at its real cost, or with a cost typed when the stock already left. */
function AddItemForm({ showId, hasCatalog, canGiveaways, canCost }: { showId: string; hasCatalog: boolean; canGiveaways: boolean; canCost: boolean }) {
  const ws = useWorkspace()
  const url = useStreamApi()
  const refresh = useRefreshStreaming()
  const locations = useQuery({
    queryKey: ['inventory', 'locations'],
    queryFn: () => api.get<{ locations: LocationRow[] }>(orgApi(ws.org.slug, '/inventory/locations')),
    enabled: hasCatalog
  })
  const [kind, setKind] = useState<'break' | 'giveaway'>('break')
  const [product, setProduct] = useState<ProductPick | null>(null)
  const [typedName, setTypedName] = useState('')
  const [locationId, setLocationId] = useState('')
  const [cases, setCases] = useState('')
  const [boxes, setBoxes] = useState('1')
  const [breakNumber, setBreakNumber] = useState('')
  const [recipient, setRecipient] = useState('')
  const [costFrom, setCostFrom] = useState<'stock' | 'price'>(hasCatalog ? 'stock' : 'price')
  const [price, setPrice] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const per = product ? invBoxesPerCase(product) : 0
  const units = (Number(cases || 0) || 0) * (per || 1) + (Number(boxes || 0) || 0)
  const shelf = product && locationId ? (product.byLocation.find((l) => l.locationId === locationId)?.quantity ?? 0) : product?.onHand ?? 0
  const live = (locations.data?.locations ?? []).filter((l) => !l.retired)

  const save = async () => {
    setError(null)
    if (!Number.isInteger(units) || units < 1) return setError('Enter how many.')
    const priceCents = costFrom === 'price' ? parseMoneyToCents(price) : null
    if (costFrom === 'price' && (priceCents === null || priceCents < 0)) return setError('Enter what it cost.')
    setBusy(true)
    try {
      await api.post(url(`/shows/${showId}/items`), {
        kind,
        productId: product?.id,
        productName: product ? undefined : typedName.trim(),
        quantity: units,
        locationId: costFrom === 'stock' && locationId ? locationId : undefined,
        breakNumber: kind === 'break' && breakNumber ? Number(breakNumber) : null,
        recipient: kind === 'giveaway' ? recipient.trim() : undefined,
        costFrom,
        unitPriceCents: priceCents ?? undefined
      })
      setProduct(null)
      setTypedName('')
      setCases('')
      setBoxes('1')
      setRecipient('')
      setPrice('')
      await refresh()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card title="Add to this show">
      <div className="stack">
        <div className="row st-kind" role="radiogroup" aria-label="What happened">
          <Button size="sm" variant={kind === 'break' ? 'primary' : 'secondary'} onClick={() => setKind('break')}>
            Broken
          </Button>
          {canGiveaways ? (
            <Button size="sm" variant={kind === 'giveaway' ? 'primary' : 'secondary'} onClick={() => setKind('giveaway')}>
              Given away
            </Button>
          ) : null}
        </div>
        {hasCatalog ? (
          <Field label="Product">
            <ProductPicker value={product} onChange={setProduct} inStockOnly={costFrom === 'stock'} locationId={costFrom === 'stock' && locationId ? locationId : null} />
          </Field>
        ) : (
          <Field label="Product">
            <Input value={typedName} onChange={(e) => setTypedName(e.target.value)} maxLength={160} placeholder="e.g. Demo Hobby Box" />
          </Field>
        )}
        <div className="st-times">
          {per > 0 ? (
            <Field label="Cases">
              <Input inputMode="numeric" value={cases} onChange={(e) => setCases(e.target.value.replace(/\D/g, ''))} />
            </Field>
          ) : null}
          <Field label={per > 0 ? 'Boxes' : 'Quantity'}>
            <Input inputMode="numeric" value={boxes} onChange={(e) => setBoxes(e.target.value.replace(/\D/g, ''))} data-testid="item-qty" />
          </Field>
          {kind === 'break' ? (
            <Field label="Break #">
              <Input inputMode="numeric" value={breakNumber} onChange={(e) => setBreakNumber(e.target.value.replace(/\D/g, '').slice(0, 3))} data-testid="item-break" />
            </Field>
          ) : (
            <Field label="Given to">
              <Input value={recipient} onChange={(e) => setRecipient(e.target.value)} maxLength={80} />
            </Field>
          )}
        </div>
        {hasCatalog ? (
          <div className="st-times st-stack">
            <Field label="Cost">
              <Select value={costFrom} onChange={(e) => setCostFrom(e.target.value as 'stock' | 'price')}>
                <option value="stock">Take it off the shelf (real cost)</option>
                {canCost ? <option value="price">Stock already gone: type the cost</option> : null}
              </Select>
            </Field>
            {costFrom === 'stock' ? (
              <Field label="Shelf">
                <Select value={locationId} onChange={(e) => setLocationId(e.target.value)}>
                  <option value="">Where it usually is</option>
                  {live.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
          </div>
        ) : null}
        {costFrom === 'price' ? (
          <Field label={per > 0 ? 'Cost per case' : 'Cost each'}>
            <Input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="0.00" />
          </Field>
        ) : null}
        {product && costFrom === 'stock' ? (
          <p className="muted small">
            Taking {invDescribeQty(product, units)} · {invDescribeQty(product, shelf)} on that shelf.
          </p>
        ) : null}
        {error ? <Notice tone="error">{error}</Notice> : null}
        <div>
          <Button variant="primary" loading={busy} onClick={save} disabled={hasCatalog ? !product : !typedName.trim()} data-testid="add-item">
            {kind === 'break' ? 'Add to the break' : 'Add the giveaway'}
          </Button>
        </div>
      </div>
    </Card>
  )
}

function ShowProfit({ profit, costs }: { profit: NonNullable<ShowDetail['profit']>; costs: boolean }) {
  const f = profit.figures
  const lines = STREAM_STATEMENT_LINES.filter((l) => (costs || l.section !== 'cogs') && f[l.key] !== 0 && f[l.key] !== undefined)
  return (
    <Card title="What this show made">
      {f.rowCount === 0 ? (
        <Empty title="No ledger rows on this show yet">Upload the Whatnot ledger in the Ledger tab and its rows are filed to this show by time.</Empty>
      ) : (
        <div className="stack">
          <dl className="kv st-statement">
            {lines.map((l) => (
              <FragmentLine key={l.key} label={l.label} cents={f[l.key] as number} />
            ))}
            <dt className="st-total">Revenue</dt>
            <dd className="st-total num">{money(f.revenueCents)}</dd>
            <dt className="st-total">Fees & costs</dt>
            <dd className="st-total num">{money(f.feesCents)}</dd>
            {costs ? (
              <>
                <dt className="st-total">Net profit</dt>
                <dd className="st-total num" data-testid="show-net">
                  {money(f.netProfitCents)}
                </dd>
              </>
            ) : null}
          </dl>
          {profit.statedGrossCents !== null ? (
            <p className="muted small">
              Whatnot's show summary said {money(profit.statedGrossCents)}; the ledger gives {money(profit.ledgerGrossCents)}.
            </p>
          ) : null}
          <BreakTable split={profit.breaks} costs={costs} />
        </div>
      )}
    </Card>
  )
}

function FragmentLine({ label, cents }: { label: string; cents: number }) {
  return (
    <>
      <dt>{label}</dt>
      <dd className="num">{money(cents)}</dd>
    </>
  )
}

export function BreakTable({ split, costs }: { split: NonNullable<ShowDetail['profit']>['breaks']; costs: boolean }) {
  if (!split.rows.length) return null
  return (
    <table className="table st-cards" data-testid="break-table">
      <thead>
        <tr>
          <th>Break</th>
          <th>Product</th>
          <th className="num">Spots</th>
          <th className="num">Gross</th>
          <th className="num">Fees</th>
          {costs ? <th className="num">Cost</th> : null}
          {costs ? <th className="num">Profit</th> : null}
        </tr>
      </thead>
      <tbody>
        {split.rows.map((r) => (
          <tr key={r.label}>
            <td data-label="Break" className="st-card-head">
              {r.label}
            </td>
            <td data-label="Product">{r.productName ?? '—'}</td>
            <td data-label="Spots" className="num">
              {r.saleCount}
            </td>
            <td data-label="Gross" className="num">
              {money(r.grossCents)}
            </td>
            <td data-label="Fees" className="num">
              {money(r.feesCents)}
            </td>
            {costs ? (
              <td data-label="Cost" className="num">
                {r.costSource === 'unknown' ? <span className="muted">not known</span> : money(r.costCents)}
                {r.costSource === 'derived' ? <span className="muted small"> (from title)</span> : null}
              </td>
            ) : null}
            {costs ? (
              <td data-label="Profit" className={`num ${r.netProfitCents !== null && r.netProfitCents < 0 ? 'st-neg' : ''}`}>
                {money(r.netProfitCents)}
              </td>
            ) : null}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function DeleteShow({ id, hasItems }: { id: string; hasItems: boolean }) {
  const url = useStreamApi()
  const refresh = useRefreshStreaming()
  const [open, setOpen] = useState(false)
  const [impact, setImpact] = useState<{ items: number; ledgerRows: number; ledgerCents: number | null } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const ask = async () => {
    setOpen(true)
    try {
      setImpact(await api.get(url(`/shows/${id}/impact`)))
    } catch (e) {
      setError(errorMessage(e))
    }
  }
  const go = async () => {
    setBusy(true)
    try {
      await api.del(url(`/shows/${id}`))
      await refresh()
      window.history.back()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div>
      <Button variant="ghost" onClick={ask} disabled={hasItems} title={hasItems ? 'Remove the products on it first' : undefined}>
        Delete this show
      </Button>
      {open ? (
        <Modal
          title="Delete this show?"
          onClose={() => setOpen(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setOpen(false)}>
                Keep it
              </Button>
              <Button variant="danger" loading={busy} onClick={go}>
                Delete
              </Button>
            </>
          }
        >
          {impact ? (
            <p>
              {impact.ledgerRows
                ? `${impact.ledgerRows} ledger row${impact.ledgerRows === 1 ? '' : 's'}${impact.ledgerCents !== null ? ` (${money(impact.ledgerCents)})` : ''} will wait for a show again.`
                : 'No ledger rows are filed to it.'}
            </p>
          ) : (
            <CenterLoader />
          )}
          {error ? <Notice tone="error">{error}</Notice> : null}
        </Modal>
      ) : null}
    </div>
  )
}
