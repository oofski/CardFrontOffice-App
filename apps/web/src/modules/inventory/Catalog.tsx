import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { INV_PRICE_BANDS } from '@cfo/domain'
import { Badge, Button, Card, CenterLoader, Empty, Input, Notice, Select } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { SubLink } from '../kit'
import { ProductForm } from './ProductForm'
import { money, useInv, useInvAccess, useLocations } from './shared'
import type { ProductRow } from './types'

/** The catalog: every product, searchable and filtered, with what is on hand and what it is worth. */
export function Catalog() {
  const { url, key, slug } = useInv()
  const access = useInvAccess()
  const navigate = useNavigate()
  const locations = useLocations()
  const [q, setQ] = useState('')
  const [category, setCategory] = useState('')
  const [stock, setStock] = useState('all')
  const [locationId, setLocationId] = useState('')
  const [band, setBand] = useState('')
  const [missing, setMissing] = useState('')
  const [adding, setAdding] = useState(false)
  const params = new URLSearchParams({ limit: '1000' })
  if (q) params.set('q', q)
  if (category) params.set('category', category)
  if (stock !== 'all') params.set('stock', stock)
  if (locationId) params.set('locationId', locationId)
  if (band) params.set('band', band)
  if (missing) params.set('missing', missing)
  const list = useQuery({ queryKey: key('products', params.toString()), queryFn: () => api.get<{ products: ProductRow[]; total: number }>(url(`/products?${params.toString()}`)), placeholderData: (p) => p })
  const cats = useQuery({ queryKey: key('categories'), queryFn: () => api.get<{ inUse: Array<{ name: string; products: number }> }>(url('/categories')), staleTime: 60_000 })
  const rows = list.data?.products ?? []
  const locName = new Map((locations.data?.locations ?? []).map((l) => [l.id, l.name]))

  return (
    <div className="stack">
      <div className="inv-toolbar">
        <div className="inv-grow">
          <Input type="search" aria-label="Search products" placeholder="Search by name, SKU, barcode, set…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {access.manage ? (
          <Button variant="primary" onClick={() => setAdding(true)}>
            Add product
          </Button>
        ) : null}
      </div>
      <div className="inv-filters">
        <Select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">Every category</option>
          {(cats.data?.inUse ?? []).map((c) => (
            <option key={c.name} value={c.name}>
              {c.name} ({c.products})
            </option>
          ))}
          <option value="__none">No category</option>
        </Select>
        <Select aria-label="Stock" value={stock} onChange={(e) => setStock(e.target.value)}>
          <option value="all">In stock or not</option>
          <option value="in">In stock</option>
          <option value="low">Low stock</option>
          <option value="out">Out of stock</option>
        </Select>
        {(locations.data?.locations.length ?? 0) > 1 ? (
          <Select aria-label="Location" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
            <option value="">Every location</option>
            {(locations.data?.locations ?? []).map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </Select>
        ) : null}
        <Select aria-label="Market value" value={band} onChange={(e) => setBand(e.target.value)}>
          <option value="">Any market value</option>
          {INV_PRICE_BANDS.map((b) => (
            <option key={b.id} value={b.id}>
              {b.label}
            </option>
          ))}
        </Select>
        <Select aria-label="Missing" value={missing} onChange={(e) => setMissing(e.target.value)}>
          <option value="">SKU and barcode: any</option>
          <option value="either">Missing SKU or barcode</option>
          <option value="sku">Missing SKU</option>
          <option value="upc">Missing barcode</option>
        </Select>
      </div>
      <Card flush>
        {list.isLoading ? (
          <CenterLoader />
        ) : list.isError ? (
          <div className="card-body">
            <Notice tone="error">{errorMessage(list.error)}</Notice>
          </div>
        ) : !rows.length ? (
          <Empty title={q || category || stock !== 'all' || band || missing ? 'Nothing matches' : 'No products yet'}>{access.manage && !q ? 'Add your first product with Add product.' : null}</Empty>
        ) : (
          <div className="table-scroll">
            <table className="table inv-cards" data-testid="catalog-table">
              <thead>
                <tr>
                  <th style={{ width: 52 }} />
                  <th>Product</th>
                  <th>Category</th>
                  <th className="inv-num">On hand</th>
                  {access.costs ? <th className="inv-num">Avg cost</th> : null}
                  <th className="inv-num">High bid</th>
                  {access.costs ? <th className="inv-num">At cost</th> : null}
                  <th className="inv-num">Market</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id} data-testid="product-row">
                    <td className="inv-cell-photo">
                      {p.photoId ? <img className="inv-thumb" src={url(`/products/${p.id}/photos/${p.photoId}`)} alt="" loading="lazy" /> : <span className="inv-thumb none">—</span>}
                    </td>
                    <td>
                      <SubLink to={`products/${p.id}`} className="inv-name">
                        {p.name}
                      </SubLink>
                      <span className="inv-sub">
                        {[p.sku, p.upc].filter(Boolean).join(' · ') || 'No SKU or barcode'}
                      </span>
                    </td>
                    <td data-label="Category">{p.category || <span className="muted">—</span>}</td>
                    <td className={`inv-num${p.lowStock ? ' inv-low' : ''}`} data-label="On hand">
                      {p.qtyText}
                      {locationId ? <span className="inv-sub">at {locName.get(locationId)}</span> : null}
                      {p.lowStock ? (
                        <>
                          {' '}
                          <Badge tone="warning">Low</Badge>
                        </>
                      ) : null}
                    </td>
                    {access.costs ? (
                      <td className="inv-num" data-label="Avg cost">
                        {money(p.avgCostCents)}
                      </td>
                    ) : null}
                    <td className="inv-num" data-label="High bid">
                      {money(p.highBidCents)}
                    </td>
                    {access.costs ? (
                      <td className="inv-num" data-label="At cost">
                        {p.onHand ? money(p.costCents) : '—'}
                      </td>
                    ) : null}
                    <td className="inv-num" data-label="Market">
                      {p.onHand && p.marketCents !== null ? money(p.marketCents) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {list.data && rows.length ? <p className="muted small">{rows.length === 1 ? '1 product' : `${rows.length} products`}</p> : null}
      {adding ? (
        <ProductForm
          product={null}
          onClose={() => setAdding(false)}
          onSaved={(id) => {
            setAdding(false)
            void navigate({ to: '/$orgSlug/$module/$', params: { orgSlug: slug, module: 'inventory', _splat: `products/${id}` } })
          }}
        />
      ) : null}
    </div>
  )
}
