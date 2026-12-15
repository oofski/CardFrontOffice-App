import { useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { Button, Card, CenterLoader, Checkbox, Empty, Field, Input, Modal, Notice, Select, Textarea } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { formatDay, formatInstant } from '../../lib/format'
import { usePermission, useWorkspace } from '../../lib/session'
import { ContactPicker, type ContactPick } from '../contacts/ContactPicker'
import { ProductPicker, type ProductPick } from '../inventory/ProductPicker'
import type { LocationRow } from '../inventory/types'
import { SubLink } from '../kit'
import { dollars, money, salesApi, salesTo, toCents, type Consignment, type ConsignmentItem } from './api'

const BADGE_TONE: Record<string, string> = { out: 'info', part: 'warn', settled: 'good', owed: 'bad', ask: 'warn' }
const badgeClass = (tone: string) => `so-chip so-chip-${BADGE_TONE[tone] ?? 'idle'}`

/** Goods out on consignment: who has them, and what came of them. */
export function ConsignmentList() {
  const ws = useWorkspace()
  const slug = ws.org.slug
  const writeOrders = usePermission('orders.write')
  const manageStock = usePermission('inventory.manage')
  const write = writeOrders || manageStock
  const costs = usePermission('costs.view')
  const navigate = useNavigate()
  const list = useQuery({ queryKey: ['sales', slug, 'consignments'], queryFn: () => api.get<Consignment[]>(salesApi(slug, '/consignments')) })

  if (list.isLoading) return <CenterLoader />
  if (list.error) return <Notice tone="error">{errorMessage(list.error)}</Notice>
  const rows = list.data!
  return (
    <div className="stack">
      {write ? (
        <div className="row">
          <SubLink to="consignment/new" className="btn btn-primary btn-sm">
            Send goods on consignment
          </SubLink>
        </div>
      ) : null}
      {rows.length === 0 ? (
        <Empty title="Nothing out on consignment">Goods sent to another seller to sell for you are tracked here until they sell or come back.</Empty>
      ) : (
        <Card flush>
          <table className="table so-table">
            <thead>
              <tr>
                <th>Order</th>
                <th>With</th>
                <th className="num">Out</th>
                <th className="num">Sold</th>
                <th className="num">Back</th>
                {costs ? <th className="num">Cost out</th> : null}
                <th className="num">Owed to you</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id} className="clickable" onClick={() => void navigate(salesTo(slug, `consignment/${c.id}`))}>
                  <td data-label="Order">
                    <strong>{c.label}</strong> <span className={badgeClass(c.badge.tone)}>{c.badge.label}</span>
                  </td>
                  <td data-label="With">{c.consignee}</td>
                  <td data-label="Out" className="num">
                    {c.unitsOut}
                  </td>
                  <td data-label="Sold" className="num">
                    {c.unitsSold}
                  </td>
                  <td data-label="Back" className="num">
                    {c.unitsBack}
                  </td>
                  {costs ? (
                    <td data-label="Cost out" className="num">
                      {money(c.costOutCents)}
                    </td>
                  ) : null}
                  <td data-label="Owed to you" className="num">
                    {c.owedCents ? money(c.owedCents) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  )
}

interface ItemDraft {
  key: string
  product: ProductPick
  locationId: string
  quantity: string
}

/** Send goods out: who to, from which shelf, how many. */
export function ConsignmentForm() {
  const ws = useWorkspace()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const slug = ws.org.slug
  const locations = useQuery({ queryKey: ['sales', slug, 'locations'], queryFn: () => api.get<{ locations: LocationRow[] }>(`/api/o/${encodeURIComponent(slug)}/inventory/locations`).then((r) => r.locations), retry: false })
  const [who, setWho] = useState<ContactPick | null>(null)
  const [note, setNote] = useState('')
  const [shipping, setShipping] = useState('')
  const [byThem, setByThem] = useState(false)
  const [items, setItems] = useState<ItemDraft[]>([])
  const [pick, setPick] = useState<ProductPick | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const shelves = useMemo(() => (locations.data ?? []).filter((l) => !l.retired), [locations.data])

  useEffect(() => {
    if (!pick) return
    const first = pick.byLocation.find((b) => b.quantity > 0)?.locationId ?? shelves[0]?.id ?? ''
    setItems((xs) => [...xs, { key: `${pick.id}-${xs.length}`, product: pick, locationId: first, quantity: '1' }])
    setPick(null)
  }, [pick, shelves])

  const save = async () => {
    setError(null)
    if (!who) return setError('Say who has the goods.')
    const shippingCostCents = shipping.trim() ? toCents(shipping) : null
    if (shipping.trim() && shippingCostCents === null) return setError('Shipping must be an amount, like 12.00.')
    const body = {
      consignee: who.name,
      consigneeId: who.id,
      note: note || null,
      shippingCostCents,
      shippingByThem: byThem,
      items: items.map((i) => ({ productId: i.product.id, locationId: i.locationId, quantity: Number(i.quantity) }))
    }
    setSaving(true)
    try {
      const c = await api.post<Consignment>(salesApi(slug, '/consignments'), body)
      await qc.invalidateQueries({ queryKey: ['sales', slug] })
      void navigate(salesTo(slug, `consignment/${c.id}`))
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card title="Send goods on consignment">
      <div className="stack">
        <Field label="Who has them" htmlFor="so-cons-who">
          <ContactPicker id="so-cons-who" value={who} onChange={setWho} placeholder="Search or add a contact" />
        </Field>
        {items.map((i) => (
          <div key={i.key} className="so-line">
            <div className="so-line-item">
              <strong>{i.product.name}</strong>
              <div className="small muted">{i.product.sku}</div>
            </div>
            <Field label="From shelf" htmlFor={`so-cons-shelf-${i.key}`}>
              <Select id={`so-cons-shelf-${i.key}`} value={i.locationId} onChange={(e) => setItems(items.map((x) => (x.key === i.key ? { ...x, locationId: e.target.value } : x)))}>
                {shelves.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="How many" htmlFor={`so-cons-qty-${i.key}`}>
              <Input id={`so-cons-qty-${i.key}`} inputMode="numeric" value={i.quantity} onChange={(e) => setItems(items.map((x) => (x.key === i.key ? { ...x, quantity: e.target.value } : x)))} />
            </Field>
            <div className="so-line-end">
              <Button size="sm" variant="ghost" onClick={() => setItems(items.filter((x) => x.key !== i.key))}>
                Remove
              </Button>
            </div>
          </div>
        ))}
        <Field label="Add a product" htmlFor="so-cons-product">
          <ProductPicker id="so-cons-product" value={pick} onChange={setPick} inStockOnly placeholder="Search by name or SKU" />
        </Field>
        <div className="grid-2">
          <Field label="Shipping cost" htmlFor="so-cons-ship">
            <Input id="so-cons-ship" inputMode="decimal" value={shipping} onChange={(e) => setShipping(e.target.value)} />
          </Field>
          <div className="so-check-cell">
            <Checkbox label="They paid the shipping" checked={byThem} onChange={(e) => setByThem(e.target.checked)} />
          </div>
        </div>
        <Field label="Note" htmlFor="so-cons-note">
          <Textarea id="so-cons-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <div className="row wrap">
          <Button variant="primary" onClick={() => void save()} loading={saving}>
            Send out
          </Button>
          <SubLink to="consignment" className="btn btn-ghost">
            Cancel
          </SubLink>
        </div>
      </div>
    </Card>
  )
}

/** One consignment: settle each item as it sells or comes back. */
export function ConsignmentRecord({ consignmentId }: { consignmentId: string }) {
  const ws = useWorkspace()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const slug = ws.org.slug
  const writeOrders = usePermission('orders.write')
  const manageStock = usePermission('inventory.manage')
  const write = writeOrders || manageStock
  const costs = usePermission('costs.view')
  const key = ['sales', slug, 'consignment', consignmentId]
  const c = useQuery({ queryKey: key, queryFn: () => api.get<Consignment>(salesApi(slug, `/consignments/${consignmentId}`)) })
  const [settling, setSettling] = useState<ConsignmentItem | null>(null)
  const [error, setError] = useState<string | null>(null)

  if (c.isLoading) return <CenterLoader />
  if (c.error) return <Notice tone="error">{errorMessage(c.error)}</Notice>
  const cons = c.data!
  const refresh = () => void qc.invalidateQueries({ queryKey: ['sales', slug] })
  const post = async (path: string, body: unknown) => {
    setError(null)
    try {
      await api.post(salesApi(slug, path), body)
      refresh()
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  return (
    <div className="stack">
      <Card
        title={
          <span>
            {cons.label} · {cons.consignee} <span className={badgeClass(cons.badge.tone)}>{cons.badge.label}</span>
          </span>
        }
        actions={
          write && cons.unitsSold === 0 && cons.unitsBack === 0 ? (
            <Button
              size="sm"
              variant="danger"
              onClick={async () => {
                if (!window.confirm(`Delete ${cons.label}? Everything still out goes back on its shelf.`)) return
                try {
                  await api.del(salesApi(slug, `/consignments/${cons.id}`))
                  refresh()
                  void navigate(salesTo(slug, 'consignment'))
                } catch (e) {
                  setError(errorMessage(e))
                }
              }}
            >
              Delete
            </Button>
          ) : null
        }
      >
        <p className="small muted">
          Sent {formatInstant(cons.createdAt, ws.org.timeZone)}
          {cons.createdByName ? ` by ${cons.createdByName}` : ''}. {cons.shippingLine}
        </p>
        {cons.note ? <p>{cons.note}</p> : null}
        <div className="so-figures">
          <Fig label="Still out" value={String(cons.unitsOut)} />
          <Fig label="Sold" value={String(cons.unitsSold)} />
          <Fig label="Came back" value={String(cons.unitsBack)} />
          <Fig label="Owed to you" value={money(cons.owedCents)} />
        </div>
      </Card>
      {error ? <Notice tone="error">{error}</Notice> : null}
      <Card title="Items" flush>
        <table className="table so-table">
          <thead>
            <tr>
              <th>Item</th>
              <th className="num">Qty</th>
              <th>Status</th>
              {costs ? <th className="num">Cost</th> : null}
              <th className="num">Sold for</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {cons.items.map((i) => (
              <tr key={i.id}>
                <td data-label="Item">
                  {i.productName}
                  <div className="small muted">
                    {i.sku} · {i.locationName}
                  </div>
                </td>
                <td data-label="Qty" className="num">
                  {i.quantity}
                </td>
                <td data-label="Status">
                  {i.status === 'out' ? 'Out' : i.status === 'returned' ? 'Came back' : `Sold${i.settledDay ? ` ${formatDay(i.settledDay)}` : ''}`}
                  {i.status === 'sold' && i.paidAt ? <span className="so-chip so-chip-good">Paid</span> : null}
                </td>
                {costs ? (
                  <td data-label="Cost" className="num">
                    {money(i.costCents)}
                  </td>
                ) : null}
                <td data-label="Sold for" className="num">
                  {i.proceedsCents === null ? '—' : money(i.proceedsCents)}
                </td>
                <td data-label="" className="so-row-actions">
                  {write && i.status === 'out' ? (
                    <Button size="sm" onClick={() => setSettling(i)}>
                      Settle
                    </Button>
                  ) : null}
                  {write && i.status === 'sold' ? (
                    <Button size="sm" onClick={() => void post(`/consignment-items/${i.id}/paid`, { paid: !i.paidAt })}>
                      {i.paidAt ? 'Not paid' : 'Mark paid'}
                    </Button>
                  ) : null}
                  {write && i.status !== 'out' ? (
                    <Button size="sm" variant="ghost" onClick={() => void post(`/consignment-items/${i.id}/reopen`, {})}>
                      Put back out
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      {settling ? <SettleDialog item={settling} onClose={() => setSettling(null)} onDone={refresh} /> : null}
    </div>
  )
}

function SettleDialog({ item, onClose, onDone }: { item: ConsignmentItem; onClose: () => void; onDone: () => void }) {
  const ws = useWorkspace()
  const [sold, setSold] = useState(String(item.quantity))
  const [back, setBack] = useState('0')
  const [price, setPrice] = useState(dollars(item.proceedsCents))
  const [paid, setPaid] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const submit = async () => {
    setError(null)
    const s = Number(sold)
    const b = Number(back)
    const unitPriceCents = price.trim() ? toCents(price) : null
    if (price.trim() && unitPriceCents === null) return setError('The price must be an amount, like 40.00.')
    setSaving(true)
    try {
      await api.post(salesApi(ws.org.slug, `/consignment-items/${item.id}/settle`), { sold: s, returned: b, unitPriceCents, paid })
      onDone()
      onClose()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }
  return (
    <Modal
      title={`Settle ${item.productName}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={() => void submit()} loading={saving}>
            Settle
          </Button>
        </>
      }
    >
      <div className="stack">
        <p className="small muted">{item.quantity} out. Whatever is neither sold nor back stays out.</p>
        <div className="grid-2">
          <Field label="How many sold" htmlFor="so-settle-sold">
            <Input id="so-settle-sold" inputMode="numeric" value={sold} onChange={(e) => setSold(e.target.value)} />
          </Field>
          <Field label="How many came back" htmlFor="so-settle-back">
            <Input id="so-settle-back" inputMode="numeric" value={back} onChange={(e) => setBack(e.target.value)} />
          </Field>
          <Field label="Price each" htmlFor="so-settle-price" hint="Leave blank if the price is still to come.">
            <Input id="so-settle-price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
          </Field>
          <div className="so-check-cell">
            <Checkbox label="They have paid" checked={paid} onChange={(e) => setPaid(e.target.checked)} />
          </div>
        </div>
        {error ? <Notice tone="error">{error}</Notice> : null}
      </div>
    </Modal>
  )
}

function Fig({ label, value }: { label: string; value: string }) {
  return (
    <div className="so-figure">
      <div className="small muted">{label}</div>
      <div className="so-figure-value">{value}</div>
    </div>
  )
}
