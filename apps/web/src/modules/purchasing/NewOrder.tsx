import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Card, Field, Input, Notice, Select, Textarea } from '@cfo/ui'
import {
  businessToday,
  formatCents,
  invBoxesPerCase,
  invUnitsPerStockUnit,
  invUnitWord,
  parseMoneyToCents,
  poDetectCarrier,
  poLineTotalCents,
  PO_CARRIERS,
  PO_PAYMENT_TIMINGS,
  poUnitsOf
} from '@cfo/domain'
import { api, errorMessage, orgApi } from '../../lib/api'
import { usePermission, useWorkspace } from '../../lib/session'
import { ContactPicker, type ContactPick } from '../contacts/ContactPicker'
import { ProductPicker, type ProductPick } from '../inventory/ProductPicker'
import { usePoApi, usePoNavigate, type OrderDetail } from './api'

interface DraftLine {
  key: number
  product: ProductPick | null
  cases: string
  boxes: string
  price: string
}

let nextKey = 1
const blankLine = (): DraftLine => ({ key: nextKey++, product: null, cases: '1', boxes: '', price: '' })

/** "Price per case", "Price per box". */
export function priceWord(p: { unitType: string; boxesPerCase: number | null }): string {
  return invUnitWord(p.unitType === 'case' ? 'case' : p.unitType, 1)
}

export function useLocations() {
  const ws = useWorkspace()
  return useQuery({
    queryKey: ['purchasing', 'locations'],
    queryFn: () => api.get<{ locations: Array<{ id: string; name: string; retired: boolean }> }>(orgApi(ws.org.slug, '/inventory/locations'))
  })
}

/** Raise a purchase order: who from, where it goes, what and at what price. */
export function NewOrderScreen() {
  const ws = useWorkspace()
  const url = usePoApi()
  const go = usePoNavigate()
  const qc = useQueryClient()
  const canCosts = usePermission('costs.view')
  const locations = useLocations()
  const [supplier, setSupplier] = useState<ContactPick | null>(null)
  const [dest, setDest] = useState<'shelf' | 'drop'>('shelf')
  const [locationId, setLocationId] = useState('')
  const [dropTo, setDropTo] = useState<ContactPick | null>(null)
  const [lines, setLines] = useState<DraftLine[]>(() => [blankLine()])
  const [shipping, setShipping] = useState('')
  const [timing, setTiming] = useState<'' | 'front' | 'delivery'>('')
  const [tracking, setTracking] = useState('')
  const [carrier, setCarrier] = useState('')
  const [orderedOn, setOrderedOn] = useState(() => businessToday(ws.org.timeZone))
  const [notes, setNotes] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const setLine = (key: number, patch: Partial<DraftLine>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  const unitsOf = (l: DraftLine): number => (l.product ? poUnitsOf(l.product, Number(l.cases) || 0, Number(l.boxes) || 0) : 0)
  const priceOf = (l: DraftLine): number | null => (l.price.trim() ? parseMoneyToCents(l.price) : null)
  let goods = 0
  for (const l of lines) {
    const p = priceOf(l)
    if (l.product && p !== null) goods += poLineTotalCents(unitsOf(l), p, invUnitsPerStockUnit(l.product))
  }
  const shippingCents = shipping.trim() ? parseMoneyToCents(shipping) : null

  const submit = async (): Promise<void> => {
    setError(null)
    const ready = lines.filter((l) => l.product)
    if (!ready.length) return setError('Add at least one product.')
    for (const l of ready) {
      if (unitsOf(l) <= 0) return setError(`Say how many of ${l.product!.name}.`)
      if (l.price.trim() && (priceOf(l) === null || priceOf(l)! < 0)) return setError(`The price of ${l.product!.name} is not a number.`)
    }
    if (dest === 'drop' && !dropTo) return setError('Pick the customer it ships to.')
    if (shipping.trim() && (shippingCents === null || shippingCents < 0)) return setError('Shipping has to be a number, and not a negative one.')
    setSaving(true)
    try {
      const po = await api.post<OrderDetail>(url('/orders'), {
        supplierId: supplier?.id ?? null,
        locationId: dest === 'shelf' ? locationId || null : null,
        dropContactId: dest === 'drop' ? dropTo!.id : null,
        notes: notes.trim() || null,
        shippingCostCents: canCosts ? shippingCents : null,
        paymentTiming: timing || null,
        orderedOn,
        lines: ready.map((l) => {
          const per = invBoxesPerCase(l.product!)
          return {
            productId: l.product!.id,
            quantity: unitsOf(l),
            looseUnits: per > 1 && Number(l.boxes) > 0 ? Number(l.boxes) : null,
            unitPriceCents: canCosts ? priceOf(l) : null
          }
        }),
        parcels: tracking.trim() || carrier ? [{ trackingNumber: tracking.trim() || null, carrier: carrier || poDetectCarrier(tracking) }] : []
      })
      await qc.invalidateQueries({ queryKey: ['purchasing'] })
      go(`orders/${po.id}`)
    } catch (e) {
      setError(errorMessage(e))
      setSaving(false)
    }
  }

  return (
    <div className="stack po-new">
      <h1 className="po-title">New purchase order</h1>
      <Card title="Who and where">
        <div className="po-form-grid">
          <Field label="Supplier" htmlFor="po-supplier">
            <ContactPicker id="po-supplier" role="supplier" value={supplier} onChange={setSupplier} placeholder="Search suppliers" />
          </Field>
          <Field label="Ordered on" htmlFor="po-ordered">
            <Input id="po-ordered" type="date" value={orderedOn} onChange={(e) => setOrderedOn(e.target.value)} />
          </Field>
          <Field label="Where it goes">
            <div className="seg" role="tablist">
              <button type="button" aria-selected={dest === 'shelf'} onClick={() => setDest('shelf')}>
                Comes to us
              </button>
              <button type="button" aria-selected={dest === 'drop'} onClick={() => setDest('drop')}>
                Drop-ship to a customer
              </button>
            </div>
          </Field>
          {dest === 'shelf' ? (
            <Field label="Location" htmlFor="po-location">
              <Select id="po-location" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
                <option value="">Default location</option>
                {(locations.data?.locations ?? [])
                  .filter((l) => !l.retired)
                  .map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
              </Select>
            </Field>
          ) : (
            <Field label="Ships to" htmlFor="po-dropto" hint="The supplier sends it straight to them; nothing is received here.">
              <ContactPicker id="po-dropto" role="customer" value={dropTo} onChange={setDropTo} placeholder="Search customers" />
            </Field>
          )}
        </div>
      </Card>

      <Card title="What we ordered" actions={<Button variant="secondary" size="sm" onClick={() => setLines((ls) => [...ls, blankLine()])}>Add a line</Button>}>
        <div className="stack">
          {lines.map((l, i) => {
            const per = l.product ? invBoxesPerCase(l.product) : 0
            const p = priceOf(l)
            return (
              <div key={l.key} className="po-draft-line" data-testid="po-draft-line">
                <div className="po-draft-product">
                  <ProductPicker id={`po-product-${i}`} value={l.product} onChange={(product) => setLine(l.key, { product })} placeholder="Search products by name, SKU or barcode" />
                </div>
                {l.product ? (
                  <div className="po-draft-fields">
                    <Field label={per > 1 ? 'Cases' : 'Quantity'} htmlFor={`po-qty-${i}`}>
                      <Input id={`po-qty-${i}`} inputMode="numeric" value={l.cases} onChange={(e) => setLine(l.key, { cases: e.target.value.replace(/\D/g, '') })} />
                    </Field>
                    {per > 1 ? (
                      <Field label="Loose boxes" htmlFor={`po-boxes-${i}`}>
                        <Input id={`po-boxes-${i}`} inputMode="numeric" value={l.boxes} onChange={(e) => setLine(l.key, { boxes: e.target.value.replace(/\D/g, '') })} />
                      </Field>
                    ) : null}
                    {canCosts ? (
                      <Field label={`Price per ${priceWord(l.product)}`} htmlFor={`po-price-${i}`} hint={p === null ? 'Leave empty if not known yet' : `Line: ${formatCents(poLineTotalCents(unitsOf(l), p, invUnitsPerStockUnit(l.product)))}`}>
                        <Input id={`po-price-${i}`} inputMode="decimal" placeholder="$0.00" value={l.price} onChange={(e) => setLine(l.key, { price: e.target.value })} />
                      </Field>
                    ) : null}
                    {lines.length > 1 ? (
                      <Button variant="ghost" size="sm" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                        Remove
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            )
          })}
        </div>
      </Card>

      <Card title="Shipping and payment">
        <div className="po-form-grid">
          {canCosts ? (
            <Field label="Shipping charged" htmlFor="po-shipping" hint="Part of what we owe, not part of what the stock cost.">
              <Input id="po-shipping" inputMode="decimal" placeholder="$0.00" value={shipping} onChange={(e) => setShipping(e.target.value)} />
            </Field>
          ) : null}
          <Field label="Payment">
            <div className="seg" role="tablist">
              {PO_PAYMENT_TIMINGS.map((t) => (
                <button key={t.id} type="button" title={t.hint} aria-selected={timing === t.id} onClick={() => setTiming(timing === t.id ? '' : t.id)}>
                  {t.label}
                </button>
              ))}
            </div>
          </Field>
          <Field label="Tracking number" htmlFor="po-tracking">
            <Input
              id="po-tracking"
              value={tracking}
              onChange={(e) => {
                setTracking(e.target.value)
                const c = poDetectCarrier(e.target.value)
                if (c) setCarrier(c)
              }}
            />
          </Field>
          <Field label="Carrier" htmlFor="po-carrier">
            <Select id="po-carrier" value={carrier} onChange={(e) => setCarrier(e.target.value)}>
              <option value="">—</option>
              {PO_CARRIERS.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Notes" htmlFor="po-notes">
          <Textarea id="po-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </Card>

      {error ? <Notice tone="error">{error}</Notice> : null}
      <div className="row wrap between">
        {canCosts ? (
          <span className="po-total-preview">
            Total {formatCents(goods + (shippingCents ?? 0))}
          </span>
        ) : (
          <span className="muted small">Prices are left for someone who can see costs.</span>
        )}
        <Button onClick={() => void submit()} loading={saving} data-testid="po-create">
          Raise purchase order
        </Button>
      </div>
    </div>
  )
}
