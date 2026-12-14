import { Button } from '@cfo/ui'
import { api, orgApi } from '../../lib/api'
import { useWorkspace } from '../../lib/session'
import { Typeahead } from '../contacts/Typeahead'
import type { ProductRow } from './types'

/**
 * PRODUCT PICKER: find a product by any word of its name, its SKU or its
 * barcode (a handheld scanner works: Enter on an exact barcode or SKU picks it
 * straight away). Each row shows what is on hand, at `locationId` when given.
 *
 *   <ProductPicker value={product} onChange={setProduct} locationId={shelf} />
 *
 * Quantities are units: boxes for a case product with boxes per case
 * (`boxesPerCase`), otherwise the product's own stock unit (`unitType`).
 * `qtyText` says it in words ("2 cases + 3 boxes").
 */
export type ProductPick = ProductRow

const norm = (s: string): string => s.replace(/[\s_-]/g, '').toUpperCase()

export function ProductPicker({
  value,
  onChange,
  locationId,
  inStockOnly,
  id,
  placeholder,
  autoFocus,
  disabled
}: {
  value: ProductPick | null
  onChange: (p: ProductPick | null) => void
  locationId?: string | null
  /** Offer only products with stock (at locationId when given). */
  inStockOnly?: boolean
  id?: string
  placeholder?: string
  autoFocus?: boolean
  disabled?: boolean
}) {
  const ws = useWorkspace()
  if (value) {
    return (
      <div className="picked" data-testid="product-picked">
        <span className="t-main">
          <span className="t-name">{value.name}</span>
          <span className="t-sub">{[value.sku, `${value.qtyText} on hand`].filter(Boolean).join(' · ')}</span>
        </span>
        {!disabled ? (
          <Button size="sm" variant="ghost" onClick={() => onChange(null)}>
            Change
          </Button>
        ) : null}
      </div>
    )
  }
  const params = (q: string): string => {
    const p = new URLSearchParams({ q, limit: '10' })
    if (locationId) p.set('locationId', locationId)
    if (inStockOnly) p.set('stock', 'in')
    return p.toString()
  }
  return (
    <Typeahead<ProductRow>
      id={id}
      aria-label="Find a product"
      queryKey={['ws', ws.org.slug, 'inventory', 'pick', locationId ?? 'all', inStockOnly ? 'in' : 'any']}
      search={(q) => api.get<{ products: ProductRow[] }>(orgApi(ws.org.slug, `/inventory/products?${params(q)}`)).then((r) => r.products)}
      itemKey={(p) => p.id}
      renderItem={(p) => (
        <>
          <span className="t-main">
            <span className="t-name">{p.name}</span>
            <span className="t-sub">{[p.sku, p.upc, p.category].filter(Boolean).join(' · ') || 'No SKU or barcode'}</span>
          </span>
          <span className={`t-side${p.onHand <= 0 ? ' none' : ''}`}>{p.onHand > 0 ? `${p.qtyText} on hand` : 'None on hand'}</span>
        </>
      )}
      exact={(q, items) => {
        const n = norm(q)
        if (n.length < 3) return null
        const hits = items.filter((p) => (p.upc && norm(p.upc).replace(/^0+/, '') === n.replace(/^0+/, '')) || norm(p.sku) === n)
        return hits.length === 1 ? hits[0]! : null
      }}
      onPick={(p) => onChange(p)}
      placeholder={placeholder ?? 'Search by name, SKU or barcode'}
      autoFocus={autoFocus}
      disabled={disabled}
    />
  )
}
