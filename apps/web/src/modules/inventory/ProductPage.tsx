import { useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { invDescribeQty } from '@cfo/domain'
import { Badge, Button, Card, CenterLoader, Field, Modal, Notice, PageHead } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { formatDate } from '../../lib/format'
import { SubLink } from '../kit'
import { ProductForm } from './ProductForm'
import { StockModal, type StockMode } from './StockModal'
import { centsOf, money, MoneyInput, TxnTable, useInv, useInvAccess, useInvRefresh } from './shared'
import type { LotRow, ProductDetail, TxnRow } from './types'

/** One product: stock by location, cost layers, photos, every movement, and every way to change it. */
export function ProductPage({ id }: { id: string }) {
  const { url, key, slug } = useInv()
  const access = useInvAccess()
  const refresh = useInvRefresh()
  const navigate = useNavigate()
  const fileRef = useRef<HTMLInputElement>(null)
  const [mode, setMode] = useState<StockMode | null>(null)
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [recosting, setRecosting] = useState(false)
  const [recost, setRecost] = useState('')
  const [flash, setFlash] = useState<string | null>(null)
  const one = useQuery({ queryKey: key('product', id), queryFn: () => api.get<ProductDetail>(url(`/products/${id}`)) })
  const lots = useQuery({ queryKey: key('lots', id, 'all'), queryFn: () => api.get<{ lots: LotRow[] }>(url(`/products/${id}/lots`)), enabled: one.isSuccess })
  const txns = useQuery({ queryKey: key('txns', id), queryFn: () => api.get<{ transactions: TxnRow[] }>(url(`/transactions?productId=${id}&limit=50`)), enabled: one.isSuccess })
  const upload = useMutation({
    mutationFn: (f: File) => {
      const fd = new FormData()
      fd.append('file', f)
      return api.post(url(`/products/${id}/photos`), fd)
    },
    onSuccess: () => void refresh()
  })
  const dropPhoto = useMutation({ mutationFn: (photoId: string) => api.del(url(`/products/${id}/photos/${photoId}`)), onSuccess: () => void refresh() })
  const remove = useMutation({
    mutationFn: () => api.del(url(`/products/${id}`)),
    onSuccess: () => {
      void refresh()
      void navigate({ to: '/$orgSlug/$module/$', params: { orgSlug: slug, module: 'inventory', _splat: 'products' } })
    }
  })
  const fill = useMutation({
    mutationFn: (cents: number) => api.post<{ layers: number }>(url(`/products/${id}/recost`), { unitCostCents: cents }),
    onSuccess: (r) => {
      setRecosting(false)
      setFlash(r.layers ? `Cost filled in on ${r.layers} layer${r.layers === 1 ? '' : 's'}.` : 'No layer was missing a cost.')
      void refresh()
    }
  })

  if (one.isLoading) return <CenterLoader />
  if (one.isError || !one.data) {
    return (
      <div className="stack">
        <Notice tone="error">{errorMessage(one.error)}</Notice>
        <p>
          <SubLink to="products">Back to the catalog</SubLink>
        </p>
      </div>
    )
  }
  const p = one.data
  const held = p.byLocation.filter((s) => s.quantity > 0)
  const unit = p.unitType === 'case' ? 'case' : p.unitType
  return (
    <div className="stack">
      <PageHead
        title={p.name}
        sub={
          <span>
            <SubLink to="products">Catalog</SubLink> · {[p.sku, p.upc, p.category].filter(Boolean).join(' · ') || 'No SKU or barcode'}
          </span>
        }
        actions={
          <div className="inv-actions">
            {access.receive ? (
              <Button variant="primary" onClick={() => setMode('add')}>
                Add stock
              </Button>
            ) : null}
            {access.manage ? (
              <>
                <Button onClick={() => setMode('adjust')}>Correct count</Button>
                <Button onClick={() => setMode('sell')} disabled={p.onHand <= 0}>
                  Sell
                </Button>
                <Button variant="ghost" onClick={() => setEditing(true)}>
                  Edit
                </Button>
              </>
            ) : null}
          </div>
        }
      />
      {flash ? <div className="inv-flash">{flash}</div> : null}
      <div className="inv-product">
        <div className="stack">
          <Card title="On hand" actions={<strong data-testid="on-hand">{p.qtyText}</strong>} flush>
            {held.length ? (
              <table className="table compact inv-cards">
                <tbody>
                  {held.map((s) => (
                    <tr key={s.locationId}>
                      <td>{p.locations.find((l) => l.id === s.locationId)?.name ?? '—'}</td>
                      <td className="inv-num" data-label="Here">
                        {invDescribeQty(p, s.quantity, s.looseUnits)}
                      </td>
                      {access.manage ? (
                        <td className="inv-cell-action" style={{ textAlign: 'right' }}>
                          {access.locations && p.locations.filter((l) => !l.retired).length > 1 ? (
                            <Button size="sm" variant="ghost" onClick={() => setMode('move')}>
                              Move
                            </Button>
                          ) : null}
                          {p.boxesPerCase && p.boxesPerCase > 1 && s.quantity - s.looseUnits >= p.boxesPerCase ? (
                            <Button size="sm" variant="ghost" onClick={() => setMode('open')}>
                              Open a case
                            </Button>
                          ) : null}
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className="card-body muted small">None on hand.</div>
            )}
          </Card>
          {access.costs ? (
            <Card
              title="Cost layers (oldest goes first)"
              actions={
                access.manage && access.fifo && (p.uncostedUnits ?? 0) > 0 ? (
                  <Button size="sm" onClick={() => setRecosting(true)}>
                    Fill in missing cost
                  </Button>
                ) : null
              }
              flush
            >
              {lots.data?.lots.length ? (
                <table className="table compact inv-cards">
                  <thead>
                    <tr>
                      <th>Received</th>
                      <th>Where</th>
                      <th>From</th>
                      <th className="inv-num">Left</th>
                      <th className="inv-num">{p.unitType === 'case' && p.boxesPerCase ? 'Per box' : 'Each'}</th>
                      <th className="inv-num">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lots.data.lots.map((l) => (
                      <tr key={l.id}>
                        <td className="nowrap">{formatDate(l.receivedAt)}</td>
                        <td data-label="Where">{l.locationName}</td>
                        <td data-label="From">{l.sourceLabel ?? l.vendor ?? '—'}</td>
                        <td className="inv-num" data-label="Left">
                          {l.qtyText}
                        </td>
                        <td className="inv-num" data-label={p.unitType === 'case' && p.boxesPerCase ? 'Per box' : 'Each'}>
                          {money(l.unitCostCents)}
                          {l.costRemainingCents === 0 ? (
                            <>
                              {' '}
                              <Badge tone="warning">No cost</Badge>
                            </>
                          ) : null}
                        </td>
                        <td className="inv-num" data-label="Total">
                          {money(l.costRemainingCents)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <div className="card-body muted small">No stock, so no layers.</div>
              )}
            </Card>
          ) : null}
          <Card title="Movements" flush>
            {txns.data?.transactions.length ? <TxnTable rows={txns.data.transactions} showProduct={false} onChanged={() => void refresh()} /> : <div className="card-body muted small">Nothing has moved yet.</div>}
          </Card>
        </div>
        <div className="stack">
          <Card
            title="Photos"
            actions={
              access.manage ? (
                <Button size="sm" loading={upload.isPending} onClick={() => fileRef.current?.click()}>
                  Add photo
                </Button>
              ) : null
            }
          >
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              hidden
              aria-label="Choose a photo"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) upload.mutate(f)
                e.target.value = ''
              }}
            />
            {upload.isError ? <Notice tone="error">{errorMessage(upload.error)}</Notice> : null}
            {p.photos.length ? (
              <div className="inv-photos">
                {p.photos.map((ph) => (
                  <div className="inv-photo" key={ph}>
                    <a href={url(`/products/${p.id}/photos/${ph}`)} target="_blank" rel="noreferrer">
                      <img src={url(`/products/${p.id}/photos/${ph}`)} alt={p.name} loading="lazy" />
                    </a>
                    {access.manage ? (
                      <Button size="sm" variant="ghost" aria-label="Remove photo" onClick={() => dropPhoto.mutate(ph)}>
                        ✕
                      </Button>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : (
              <p className="muted small">No photos yet.</p>
            )}
          </Card>
          <Card title="Details">
            <dl className="inv-kv">
              <dt>Sold as</dt>
              <dd>
                {p.unitType}
                {p.boxesPerCase ? `, ${p.boxesPerCase} boxes a case` : ''}
                {p.packsPerBox ? `, ${p.packsPerBox} packs a box` : ''}
              </dd>
              {access.costs ? (
                <>
                  <dt>Average cost</dt>
                  <dd>
                    {money(p.avgCostCents)} a {unit}
                  </dd>
                  <dt>At cost</dt>
                  <dd>{money(p.costCents)}</dd>
                </>
              ) : null}
              <dt>High bid</dt>
              <dd>{p.highBidCents ? `${money(p.highBidCents)} a ${unit}` : 'Not priced'}</dd>
              <dt>Market</dt>
              <dd>{p.marketCents !== null && p.onHand ? money(p.marketCents) : '—'}</dd>
              {access.costs && p.spreadPercent ? (
                <>
                  <dt>Spread</dt>
                  <dd>
                    {money(p.spreadCents)} ({p.spreadPercent})
                  </dd>
                </>
              ) : null}
              <dt>Sale price</dt>
              <dd>{p.salePriceCents ? `${money(p.salePriceCents)} a ${unit}` : '—'}</dd>
              <dt>Reorder at</dt>
              <dd>
                {p.reorderPoint} {p.lowStock ? <Badge tone="warning">Low</Badge> : null}
              </dd>
              {p.brand || p.setName || p.year ? (
                <>
                  <dt>Set</dt>
                  <dd>{[p.year, p.brand, p.setName].filter(Boolean).join(' ')}</dd>
                </>
              ) : null}
              {p.serial ? (
                <>
                  <dt>Serial</dt>
                  <dd className="mono">{p.serial}</dd>
                </>
              ) : null}
            </dl>
            {p.notes ? <p className="note-body small">{p.notes}</p> : null}
          </Card>
          {p.sources.length ? (
            <Card title="Where it came from">
              <ul className="plain-list small">
                {p.sources.map((s, i) => (
                  <li key={i}>
                    {s.sourceLabel ?? s.vendor ?? s.source}: {invDescribeQty(p, s.quantity)} since {formatDate(s.firstAt)}
                    {access.costs && s.costRemainingCents !== undefined ? ` · ${money(s.costRemainingCents)}` : ''}
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
          {access.manage ? (
            <Button variant="ghost" onClick={() => setDeleting(true)}>
              Delete product
            </Button>
          ) : null}
        </div>
      </div>

      {mode ? (
        <StockModal
          product={p}
          mode={mode}
          onClose={() => setMode(null)}
          onDone={(m) => {
            setMode(null)
            setFlash(m)
          }}
        />
      ) : null}
      {editing ? <ProductForm product={p} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); setFlash('Saved.') }} /> : null}
      {recosting ? (
        <Modal
          title="Fill in the missing cost"
          onClose={() => setRecosting(false)}
          footer={
            <>
              <Button onClick={() => setRecosting(false)}>Cancel</Button>
              <Button variant="primary" loading={fill.isPending} onClick={() => { const c = centsOf(recost); if (c && c > 0) fill.mutate(c) }}>
                Fill in
              </Button>
            </>
          }
        >
          <div className="stack">
            {fill.isError ? <Notice tone="error">{errorMessage(fill.error)}</Notice> : null}
            <p>{p.uncostedUnits} units carry no cost. This cost is written onto those layers only; stock bought at a real price keeps it.</p>
            <Field label={`Cost per ${unit}`} htmlFor="inv-recost">
              <MoneyInput id="inv-recost" value={recost} onChange={setRecost} />
            </Field>
          </div>
        </Modal>
      ) : null}
      {deleting ? (
        <Modal
          title={`Delete ${p.name}?`}
          onClose={() => setDeleting(false)}
          footer={
            <>
              <Button onClick={() => setDeleting(false)}>Keep it</Button>
              <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate()}>
                Delete product
              </Button>
            </>
          }
        >
          {remove.isError ? <Notice tone="error">{errorMessage(remove.error)}</Notice> : null}
          <p>This removes the product, its photos, its stock and its movements for everyone. The audit log keeps a record. If anything else still uses it, it will not be deleted.</p>
        </Modal>
      ) : null}
    </div>
  )
}
