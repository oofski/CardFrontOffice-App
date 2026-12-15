import { useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import {
  businessToday,
  SALES_PAYMENT_TIMINGS,
  SALES_TERMS,
  salesCardFee,
  salesCardFeePercentText,
  salesDefaultRate,
  salesLineAmount,
  salesOrderDueDate,
  salesSellOptions,
  salesTogglePayment,
  type SalesPaymentTiming
} from '@cfo/domain'
import { Button, Card, CenterLoader, Checkbox, Field, Input, Notice, Select, Textarea } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { formatDay } from '../../lib/format'
import { useEntitlements, useWorkspace } from '../../lib/session'
import { ContactPicker, type ContactPick } from '../contacts/ContactPicker'
import { ProductPicker, type ProductPick } from '../inventory/ProductPicker'
import type { LocationRow } from '../inventory/types'
import { SubLink } from '../kit'
import { dollars, money, salesApi, salesTo, toCents, type Address, type OrderDetail, type SalesSettings } from './api'

type Source = 'stock' | 'dropship' | 'service'

interface LineDraft {
  key: string
  id: string | null
  productId: string | null
  options: Array<{ unit: string; unitsPer: number; label: string }>
  product: Pick<ProductPick, 'unitType' | 'boxesPerCase' | 'salePriceCents'> | null
  item: string
  sku: string
  sellUnit: string
  quantity: string
  rate: string
  /** Blank means quantity × rate; a typed amount is the agreed amount for the line. */
  amount: string
  source: Source
  locationId: string | null
  supplierName: string
}

const EMPTY_ADDRESS: Address = { line1: null, line2: null, city: null, region: null, postalCode: null, country: null }
let seq = 0
const key = () => `l${++seq}`

const intOf = (s: string): number | null => (/^-?\d+$/.test(s.trim()) ? Number(s.trim()) : null)

function draftFromLine(l: OrderDetail['lines'][number]): LineDraft {
  const agreed = l.amountCents !== salesLineAmount(l.quantity, l.rateCents)
  return {
    key: key(),
    id: l.id,
    productId: l.productId,
    options: [{ unit: l.sellUnit, unitsPer: l.unitsPer, label: l.unitsPer > 1 ? `${l.sellUnit} (${l.unitsPer})` : l.sellUnit }],
    product: null,
    item: l.item,
    sku: l.sku ?? '',
    sellUnit: l.sellUnit,
    quantity: String(l.quantity),
    rate: dollars(l.rateCents),
    amount: agreed ? dollars(l.amountCents) : '',
    source: l.source,
    locationId: l.locationId,
    supplierName: l.supplierName ?? ''
  }
}

/** Write a new order, or change one (orderId). */
export function OrderForm({ orderId }: { orderId?: string }) {
  const ws = useWorkspace()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const { can } = useEntitlements()
  const slug = ws.org.slug
  const today = businessToday(ws.org.timeZone)

  const existing = useQuery({
    queryKey: ['sales', slug, 'order', orderId],
    queryFn: () => api.get<OrderDetail>(salesApi(slug, `/orders/${orderId}`)),
    enabled: !!orderId
  })
  const locations = useQuery({ queryKey: ['sales', slug, 'locations'], queryFn: () => api.get<{ locations: LocationRow[] }>(`/api/o/${encodeURIComponent(slug)}/inventory/locations`).then((r) => r.locations), retry: false })
  const settings = useQuery({ queryKey: ['sales', slug, 'settings'], queryFn: () => api.get<SalesSettings>(salesApi(slug, '/settings')), retry: false })

  const [loadedId, setLoadedId] = useState<string | null>(null)
  const [customer, setCustomer] = useState<ContactPick | null>(null)
  const [customerName, setCustomerName] = useState('')
  const [email, setEmail] = useState('')
  const [invoiceDate, setInvoiceDate] = useState(today)
  const [terms, setTerms] = useState<string>('Due on receipt')
  const [timing, setTiming] = useState<SalesPaymentTiming | null>(null)
  const [locationId, setLocationId] = useState<string | null>(null)
  const [allowCard, setAllowCard] = useState(false)
  const [memo, setMemo] = useState('')
  const [message, setMessage] = useState('')
  const [shipName, setShipName] = useState('')
  const [ship, setShip] = useState<Address>(EMPTY_ADDRESS)
  const [bill, setBill] = useState<Address>(EMPTY_ADDRESS)
  const [lines, setLines] = useState<LineDraft[]>([])
  const [picker, setPicker] = useState<ProductPick | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  // Fill the form once from the saved order.
  useEffect(() => {
    const o = existing.data
    if (!o || loadedId === o.id) return
    setLoadedId(o.id)
    setCustomer(o.customerId ? { id: o.customerId, name: o.customerName, email: o.email, terms: o.terms, taxExempt: false, isCustomer: true, isSupplier: false } : null)
    setCustomerName(o.customerName)
    setEmail(o.email ?? '')
    setInvoiceDate(o.invoiceDate)
    setTerms(o.terms)
    setTiming(o.paymentTiming)
    setLocationId(o.locationId)
    setAllowCard(o.allowCard)
    setMemo(o.memo ?? '')
    setMessage(o.message ?? '')
    setShipName(o.shipName ?? '')
    setShip(o.ship)
    setBill(o.bill)
    setLines(o.lines.map(draftFromLine))
  }, [existing.data, loadedId])

  // A picked product becomes a new line, priced from the catalogue.
  useEffect(() => {
    if (!picker) return
    const options = salesSellOptions(picker)
    const first = options[0] ?? { unit: 'unit', unitsPer: 1, label: 'Unit' }
    setLines((ls) => [
      ...ls,
      {
        key: key(),
        id: null,
        productId: picker.id,
        options,
        product: picker,
        item: picker.name,
        sku: picker.sku,
        sellUnit: first.unit,
        quantity: '1',
        rate: dollars(salesDefaultRate(picker, first.unit)),
        amount: '',
        source: 'stock',
        locationId: null,
        supplierName: ''
      }
    ])
    setPicker(null)
  }, [picker])

  const lineMoney = useMemo(
    () =>
      lines.map((l) => {
        const typed = toCents(l.amount)
        const q = intOf(l.quantity) ?? 0
        const r = toCents(l.rate) ?? 0
        return typed ?? salesLineAmount(q, r)
      }),
    [lines]
  )
  const total = lineMoney.reduce((n, c) => n + c, 0)
  const feeBp = settings.data?.cardFeeBp ?? 300
  const fee = salesCardFee({ allowCard, cardFeeBp: null, totalCents: total }, feeBp)
  const due = salesOrderDueDate(invoiceDate, terms, timing)

  if (orderId && existing.isLoading) return <CenterLoader />
  if (orderId && existing.error) return <Notice tone="error">{errorMessage(existing.error)}</Notice>
  if (orderId && existing.data && !existing.data.canWrite) return <Notice tone="warning">You cannot change this order.</Notice>

  const setLine = (k: string, patch: Partial<LineDraft>) => setLines((ls) => ls.map((l) => (l.key === k ? { ...l, ...patch } : l)))

  const save = async () => {
    setError(null)
    const body = {
      customerId: customer?.id ?? null,
      customerName: customer?.name ?? customerName,
      email: email || null,
      bill,
      ship,
      shipName: shipName || null,
      terms,
      invoiceDate,
      locationId,
      memo: memo || null,
      message: message || null,
      allowCard,
      paymentTiming: timing,
      lines: [] as unknown[]
    }
    for (const [i, l] of lines.entries()) {
      const quantity = intOf(l.quantity)
      const rateCents = toCents(l.rate)
      if (quantity === null) return setError(`Line ${i + 1}: the quantity must be a whole number.`)
      if (rateCents === null) return setError(`Line ${i + 1}: the rate must be an amount, like 12.50.`)
      const amountCents = l.amount.trim() ? toCents(l.amount) : null
      if (l.amount.trim() && amountCents === null) return setError(`Line ${i + 1}: the amount must be an amount, like 12.50.`)
      body.lines.push({
        id: l.id,
        productId: l.productId,
        item: l.item,
        sku: l.sku || null,
        sellUnit: l.sellUnit,
        quantity,
        rateCents,
        amountCents,
        source: l.source,
        locationId: l.locationId,
        supplierName: l.supplierName || null
      })
    }
    setSaving(true)
    try {
      const saved = orderId ? await api.put<OrderDetail>(salesApi(slug, `/orders/${orderId}`), body) : await api.post<OrderDetail>(salesApi(slug, '/orders'), body)
      await qc.invalidateQueries({ queryKey: ['sales', slug] })
      void navigate(salesTo(slug, `o/${saved.id}`))
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  const shelves = (locations.data ?? []).filter((l) => !l.retired)
  const dropship = can('sales.dropship')

  return (
    <div className="stack so-form">
      <Card title={orderId ? `Change ${existing.data?.label ?? 'order'}` : 'New sales order'}>
        <div className="grid-2">
          <Field label="Buyer" htmlFor="so-buyer">
            <ContactPicker
              id="so-buyer"
              role="customer"
              value={customer}
              onChange={(c) => {
                setCustomer(c)
                if (c) {
                  setCustomerName(c.name)
                  if (c.email && !email) setEmail(c.email)
                  if ((SALES_TERMS as readonly string[]).includes(c.terms)) setTerms(c.terms)
                }
              }}
              placeholder="Search or add a customer"
            />
          </Field>
          <Field label="Buyer's email" htmlFor="so-email">
            <Input id="so-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="buyer@example.test" />
          </Field>
          <Field label="Invoice date" htmlFor="so-date">
            <Input id="so-date" type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} />
          </Field>
          <Field label="Terms" htmlFor="so-terms" hint={`Due ${formatDay(due)}`}>
            <Select id="so-terms" value={terms} onChange={(e) => setTerms(e.target.value)} disabled={!!timing}>
              {SALES_TERMS.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="stack tight so-timing">
          <span className="small muted">Payment</span>
          <div className="row wrap">
            {SALES_PAYMENT_TIMINGS.map((p) => (
              <button key={p.id} type="button" className={`so-filter${timing === p.id ? ' on' : ''}`} aria-pressed={timing === p.id} title={p.hint} onClick={() => setTiming(salesTogglePayment(timing, p.id))}>
                {p.id === 'front' ? 'Pays up front' : 'Pays upon delivery'}
              </button>
            ))}
          </div>
          <span className="small muted">An invoice cannot be issued until this is chosen. Either choice sets the due date.</span>
        </div>
        {shelves.length > 0 ? (
          <Field label="Ships from" htmlFor="so-shelf" hint="Where stock lines take from, unless a line says otherwise.">
            <Select id="so-shelf" value={locationId ?? ''} onChange={(e) => setLocationId(e.target.value || null)}>
              <option value="">The default shelf</option>
              {shelves.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
      </Card>

      <Card title="Lines">
        <div className="so-lines">
          {lines.length === 0 ? <p className="muted small">Add a product, or a line with no stock (a service or a fee).</p> : null}
          {lines.map((l, i) => (
            <div key={l.key} className="so-line" data-testid="sales-line">
              <div className="so-line-item">
                <Field label={`Line ${i + 1}`} htmlFor={`so-item-${l.key}`}>
                  <Input id={`so-item-${l.key}`} value={l.item} onChange={(e) => setLine(l.key, { item: e.target.value })} disabled={!!l.productId} />
                </Field>
                {l.sku ? <span className="small muted">{l.sku}</span> : null}
              </div>
              {l.productId && l.options.length > 1 ? (
                <Field label="Sold by" htmlFor={`so-unit-${l.key}`}>
                  <Select
                    id={`so-unit-${l.key}`}
                    value={l.sellUnit}
                    onChange={(e) => {
                      const unit = e.target.value
                      setLine(l.key, { sellUnit: unit, ...(l.product ? { rate: dollars(salesDefaultRate(l.product, unit)) } : {}) })
                    }}
                  >
                    {l.options.map((o) => (
                      <option key={o.unit} value={o.unit}>
                        {o.label}
                      </option>
                    ))}
                  </Select>
                </Field>
              ) : null}
              <Field label="Quantity" htmlFor={`so-qty-${l.key}`}>
                <Input id={`so-qty-${l.key}`} inputMode="numeric" value={l.quantity} onChange={(e) => setLine(l.key, { quantity: e.target.value })} />
              </Field>
              <Field label="Rate" htmlFor={`so-rate-${l.key}`}>
                <Input id={`so-rate-${l.key}`} inputMode="decimal" value={l.rate} onChange={(e) => setLine(l.key, { rate: e.target.value })} />
              </Field>
              <Field label="Amount" htmlFor={`so-amt-${l.key}`} hint={l.amount.trim() ? 'Agreed amount' : undefined}>
                <Input
                  id={`so-amt-${l.key}`}
                  inputMode="decimal"
                  value={l.amount}
                  placeholder={dollars(salesLineAmount(intOf(l.quantity) ?? 0, toCents(l.rate) ?? 0))}
                  onChange={(e) => setLine(l.key, { amount: e.target.value })}
                />
              </Field>
              {l.productId ? (
                <Field label="From" htmlFor={`so-src-${l.key}`}>
                  <Select id={`so-src-${l.key}`} value={l.source} onChange={(e) => setLine(l.key, { source: e.target.value as Source })}>
                    <option value="stock">Our shelf</option>
                    {dropship || l.source === 'dropship' ? <option value="dropship">Supplier ships it</option> : null}
                  </Select>
                </Field>
              ) : null}
              {l.source === 'dropship' ? (
                <Field label="Supplier" htmlFor={`so-sup-${l.key}`}>
                  <Input id={`so-sup-${l.key}`} value={l.supplierName} onChange={(e) => setLine(l.key, { supplierName: e.target.value })} />
                </Field>
              ) : null}
              {l.source === 'stock' && l.productId && shelves.length > 1 ? (
                <Field label="Shelf" htmlFor={`so-lshelf-${l.key}`}>
                  <Select id={`so-lshelf-${l.key}`} value={l.locationId ?? ''} onChange={(e) => setLine(l.key, { locationId: e.target.value || null })}>
                    <option value="">As the order</option>
                    {shelves.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              ) : null}
              <div className="so-line-end">
                <span className="so-money">{money(lineMoney[i] ?? 0)}</span>
                <Button size="sm" variant="ghost" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} aria-label={`Remove line ${i + 1}`}>
                  Remove
                </Button>
              </div>
            </div>
          ))}
        </div>
        <div className="so-add-line">
          <Field label="Add a product" htmlFor="so-add-product">
            <ProductPicker id="so-add-product" value={picker} onChange={setPicker} locationId={locationId} placeholder="Search by name or SKU" />
          </Field>
          <Button
            size="sm"
            onClick={() =>
              setLines((ls) => [
                ...ls,
                { key: key(), id: null, productId: null, options: [], product: null, item: '', sku: '', sellUnit: 'unit', quantity: '1', rate: '', amount: '', source: 'service', locationId: null, supplierName: '' }
              ])
            }
          >
            Add a line with no stock
          </Button>
        </div>
        <div className="so-totals">
          <div className="row between">
            <span>Total</span>
            <strong data-testid="sales-form-total">{money(total)}</strong>
          </div>
          <Checkbox label={`The buyer may pay by card (adds ${salesCardFeePercentText(feeBp)}%)`} checked={allowCard} onChange={(e) => setAllowCard(e.target.checked)} />
          {allowCard ? (
            <div className="row between small muted">
              <span>Card fee</span>
              <span>{money(fee)}</span>
            </div>
          ) : null}
        </div>
      </Card>

      <Card title="Ship to and notes">
        <details className="so-details">
          <summary>Ship-to address</summary>
          <div className="grid-2">
            <Field label="Name on the parcel" htmlFor="so-shipname">
              <Input id="so-shipname" value={shipName} onChange={(e) => setShipName(e.target.value)} />
            </Field>
            {(['line1', 'line2', 'city', 'region', 'postalCode', 'country'] as const).map((f) => (
              <Field key={f} label={ADDRESS_LABEL[f]} htmlFor={`so-ship-${f}`}>
                <Input id={`so-ship-${f}`} value={ship[f] ?? ''} onChange={(e) => setShip({ ...ship, [f]: e.target.value || null })} />
              </Field>
            ))}
          </div>
        </details>
        <div className="grid-2">
          <Field label="Memo (only you see it)" htmlFor="so-memo">
            <Textarea id="so-memo" rows={2} value={memo} onChange={(e) => setMemo(e.target.value)} />
          </Field>
          <Field label="Message on the invoice" htmlFor="so-message">
            <Textarea id="so-message" rows={2} value={message} onChange={(e) => setMessage(e.target.value)} />
          </Field>
        </div>
      </Card>

      {error ? <Notice tone="error">{error}</Notice> : null}
      <div className="row wrap">
        <Button variant="primary" onClick={() => void save()} loading={saving}>
          {orderId ? 'Save changes' : 'Save order'}
        </Button>
        <SubLink to={orderId ? `o/${orderId}` : ''} className="btn btn-ghost">
          Cancel
        </SubLink>
      </div>
    </div>
  )
}

const ADDRESS_LABEL: Record<keyof Address, string> = { line1: 'Street', line2: 'Apartment, suite', city: 'City', region: 'State', postalCode: 'ZIP', country: 'Country' }
