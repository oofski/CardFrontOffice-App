import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { SALES_CARRIERS, SALES_HERE, SALES_PAYMENT_METHODS, salesQtyText } from '@cfo/domain'
import { Button, Card, CenterLoader, Checkbox, CopyButton, Field, Input, Modal, Notice, Select, Textarea } from '@cfo/ui'
import { api, errorMessage, orgApi } from '../../lib/api'
import { formatDay, formatInstant } from '../../lib/format'
import { usePermission, useWorkspace } from '../../lib/session'
import { SubLink } from '../kit'
import { COLUMN_LABEL, dollars, money, salesApi, salesTo, toCents, toneClass, type Address, type OrderDetail, type Reminder } from './api'

type Dialog = null | 'payment' | 'parcel' | 'return' | 'reminder' | 'shipping'

const addressLines = (a: Address): string[] =>
  [a.line1, a.line2, [a.city, a.region, a.postalCode].filter(Boolean).join(', '), a.country].filter((x): x is string => !!x && !!x.trim())

/** One order: everything that happens to it, and the buttons that move it on. */
export function OrderRecord({ orderId }: { orderId: string }) {
  const ws = useWorkspace()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const slug = ws.org.slug
  const costs = usePermission('costs.view')
  const [dialog, setDialog] = useState<Dialog>(null)
  const [error, setError] = useState<string | null>(null)
  const queryKey = ['sales', slug, 'order', orderId]
  const order = useQuery({ queryKey, queryFn: () => api.get<OrderDetail>(salesApi(slug, `/orders/${orderId}`)) })

  const act = useMutation({
    mutationFn: async (fn: () => Promise<OrderDetail | { ok: true } | { id: string }>) => fn(),
    onMutate: () => setError(null),
    onSuccess: (data) => {
      if (data && 'label' in data && data.id === orderId) qc.setQueryData(queryKey, data)
      void qc.invalidateQueries({ queryKey: ['sales', slug] })
    },
    onError: (e) => setError(errorMessage(e))
  })

  if (order.isLoading) return <CenterLoader />
  if (order.error) return <Notice tone="error">{errorMessage(order.error)}</Notice>
  const o = order.data!
  const url = (path: string) => salesApi(slug, `/orders/${o.id}${path}`)
  const run = (fn: () => Promise<OrderDetail | { ok: true } | { id: string }>) => act.mutate(fn)
  const flag = (f: string, on: boolean) => run(() => api.post<OrderDetail>(url('/flag'), { flag: f, on }))
  const move = (to: 'invoiced' | 'completed' | 'void') => run(() => api.post<OrderDetail>(url('/status'), { to }))
  const live = o.status !== 'void'
  const w = o.canWrite
  const busy = act.isPending

  return (
    <div className="stack so-record" data-testid="sales-record">
      <div className="so-head">
        <div>
          <h2 className="so-title">
            {o.label}
            {o.invoiceNumber ? <span className="muted"> · Invoice {o.invoiceNumber}</span> : null}
          </h2>
          <div className="so-chips">
            <span className="so-chip so-chip-info" data-testid="sales-stage">
              {o.status === 'void' ? 'Void' : (COLUMN_LABEL[o.column ?? ''] ?? o.status)}
            </span>
            {o.chips.map((c) => (
              <span key={c.slot} className={toneClass(c.tone)} title={c.title}>
                {c.label}
              </span>
            ))}
            {o.overdue.chip ? <span className="so-chip so-chip-bad">{o.overdue.chip}</span> : null}
          </div>
          {o.nextStep ? (
            <p className="small so-next" title={o.nextStepDetail ?? undefined}>
              Next: {o.nextStep}
              {o.nextStepDetail ? <span className="muted"> — {o.nextStepDetail}</span> : null}
            </p>
          ) : null}
        </div>
        <div className="row wrap so-actions">
          {w && o.status === 'draft' ? (
            <Button variant="primary" onClick={() => run(() => api.post<OrderDetail>(url('/issue')))} loading={busy}>
              Issue invoice
            </Button>
          ) : null}
          {w ? (
            <SubLink to={`o/${o.id}/edit`} className="btn btn-secondary">
              Edit
            </SubLink>
          ) : null}
          <a className="btn btn-secondary" href={orgApi(slug, `/sales/orders/${o.id}/print`)} target="_blank" rel="noreferrer">
            Print invoice
          </a>
          {w ? (
            <Button
              onClick={() =>
                act.mutate(() => api.post<{ id: string }>(url('/copy')), {
                  onSuccess: (d) => {
                    if ('id' in d) void navigate(salesTo(slug, `o/${d.id}/edit`))
                  }
                })
              }
            >
              Copy
            </Button>
          ) : null}
        </div>
      </div>

      {error ? <Notice tone="error">{error}</Notice> : null}
      {o.readyBlocked && live ? <Notice tone="warning">{o.readyBlocked}</Notice> : null}
      {o.booksShortNote ? <Notice tone="warning">{o.booksShortNote}</Notice> : null}
      {o.linesVsTotalCents ? (
        <Notice tone="warning">
          The lines add up to {money(o.totalCents + o.linesVsTotalCents)} but the saved total is {money(o.totalCents)}.{' '}
          {w ? (
            <Button size="sm" onClick={() => run(() => api.post<OrderDetail>(url('/repair-total')))}>
              Fix the total
            </Button>
          ) : null}
        </Notice>
      ) : null}

      <div className="so-grid">
        <div className="stack">
          <Card title="Lines" flush>
            <table className="table so-table">
              <thead>
                <tr>
                  <th>Item</th>
                  <th className="num">Qty</th>
                  <th className="num">Rate</th>
                  <th className="num">Amount</th>
                  <th>Stock</th>
                  {costs ? <th className="num">Cost</th> : null}
                </tr>
              </thead>
              <tbody>
                {o.lines.map((l) => (
                  <tr key={l.id}>
                    <td data-label="Item">
                      <div>{l.item}</div>
                      <div className="small muted">
                        {[l.sku, l.source === 'dropship' ? `Supplier ships${l.supplierName ? `: ${l.supplierName}` : ''}` : l.source === 'service' ? 'No stock' : l.locationName].filter(Boolean).join(' · ')}
                      </div>
                    </td>
                    <td data-label="Qty" className="num">
                      {salesQtyText(l.quantity, l.sellUnit)}
                    </td>
                    <td data-label="Rate" className="num">
                      {money(l.rateCents)}
                    </td>
                    <td data-label="Amount" className="num">
                      {money(l.amountCents)}
                    </td>
                    <td data-label="Stock">
                      {l.source === 'stock' && l.productId ? (
                        <span className={l.takenUnits >= l.neededUnits ? 'so-chip so-chip-good' : 'so-chip so-chip-warn'}>
                          {l.takenUnits >= l.neededUnits ? 'Taken from the shelf' : `Waiting for ${l.neededUnits - l.takenUnits}`}
                        </span>
                      ) : (
                        <span className="muted small">—</span>
                      )}
                    </td>
                    {costs ? (
                      <td data-label="Cost" className="num">
                        {money(l.costCents ?? 0)}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="so-sum">
              <Row label="Goods" value={money(o.totalCents)} />
              {o.cardFeeCents ? <Row label="Card fee" value={money(o.cardFeeCents)} /> : null}
              <Row label="Total" value={money(o.chargeTotalCents)} strong />
              <Row label="Paid" value={money(o.paidCents)} />
              <Row label="Still owed" value={money(o.owedCents)} strong testId="sales-owed" />
              {costs && o.costCents !== undefined ? <Row label="Cost of goods" value={money(o.costCents)} /> : null}
              {costs && o.profitCents !== undefined ? <Row label="Profit" value={money(o.profitCents)} /> : null}
            </div>
          </Card>

          <Card
            title="Payments"
            actions={
              o.canPay && live && o.status !== 'draft' ? (
                <div className="row wrap">
                  {o.owedCents > 0 ? (
                    <Button size="sm" variant="primary" onClick={() => setDialog('payment')}>
                      Record payment
                    </Button>
                  ) : null}
                  {o.paidAction.id === 'record' ? (
                    <Button size="sm" title={o.paidAction.title} onClick={() => run(() => api.post<OrderDetail>(url('/mark-paid'), {}))}>
                      {o.paidAction.label}
                    </Button>
                  ) : null}
                  {o.paidAction.id === 'withdraw' ? (
                    <Button size="sm" title={o.paidAction.title} onClick={() => window.confirm('Take back every payment on this order?') && run(() => api.del<OrderDetail>(url('/payments')))}>
                      {o.paidAction.label}
                    </Button>
                  ) : null}
                </div>
              ) : null
            }
          >
            {o.payments.length === 0 ? (
              <p className="muted small">{o.status === 'draft' ? 'Payments are recorded once the invoice is issued.' : 'No payments yet.'}</p>
            ) : (
              <ul className="so-list">
                {o.payments.map((p) => (
                  <li key={p.id} className="row between">
                    <span>
                      {money(p.amountCents)} {p.method ? <span className="muted">· {p.method}</span> : null}
                      {p.reference ? <span className="muted"> · {p.reference}</span> : null}
                    </span>
                    <span className="small muted">
                      {formatInstant(p.createdAt, ws.org.timeZone)}
                      {p.actorName ? ` · ${p.actorName}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <p className="small muted">{o.paidAction.detail}</p>
            {o.overdue.kind !== 'not-chased' ? (
              <div className="row wrap between so-overdue">
                <span className="small">{o.overdue.why}</span>
                {o.overdue.kind === 'overdue' ? (
                  <Button size="sm" onClick={() => setDialog('reminder')}>
                    Payment reminder
                  </Button>
                ) : null}
              </div>
            ) : null}
          </Card>

          <Card
            title="Parcels"
            actions={
              w && live ? (
                <div className="row wrap">
                  <Button size="sm" variant="primary" onClick={() => setDialog('parcel')}>
                    Add parcel
                  </Button>
                  <Button size="sm" onClick={() => setDialog('shipping')}>
                    Shipping details
                  </Button>
                </div>
              ) : null
            }
          >
            {o.parcels.length === 0 ? <p className="muted small">Nothing has gone out yet.</p> : null}
            <ul className="so-list">
              {o.parcels.map((p) => (
                <li key={p.id} className="row between" data-testid="sales-parcel">
                  <span>
                    <strong>{p.carrier ? (SALES_CARRIERS.find((c) => c.id === p.carrier)?.label ?? p.carrier) : 'Parcel'}</strong>
                    {p.service ? ` · ${p.service}` : ''}{' '}
                    {p.trackingUrl ? (
                      <a href={p.trackingUrl} target="_blank" rel="noreferrer">
                        {p.trackingNumber}
                      </a>
                    ) : (
                      (p.trackingNumber ?? '')
                    )}
                    {p.shipsFrom ? <span className="muted small"> · from {p.shipsFrom.replace(/^drop:/, '')}</span> : null}
                  </span>
                  <span className="row">
                    {p.labelCostCents ? <span className="small muted">{money(p.labelCostCents)}</span> : null}
                    {w ? (
                      <Button size="sm" variant="ghost" onClick={() => window.confirm('Remove this parcel?') && run(() => api.del<OrderDetail>(salesApi(slug, `/parcels/${p.id}`)))}>
                        Remove
                      </Button>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
            {o.coverage.summary ? <p className="small muted">{o.coverage.summary}</p> : null}
            {o.ship.line1 || o.shipName ? (
              <div className="small so-address">
                <div className="muted">Ship to</div>
                {[o.shipName, ...addressLines(o.ship)].filter(Boolean).map((x) => (
                  <div key={x}>{x}</div>
                ))}
              </div>
            ) : null}
          </Card>

          {o.returns.length > 0 || (w && o.status !== 'draft' && live) ? (
            <Card
              title="Returns"
              actions={
                w && live && o.status !== 'draft' ? (
                  <Button size="sm" onClick={() => setDialog('return')}>
                    Record a return
                  </Button>
                ) : null
              }
            >
              {o.returns.length === 0 ? <p className="muted small">No returns.</p> : null}
              <ul className="so-list">
                {o.returns.map((r) => (
                  <li key={r.id} className="row between">
                    <span>
                      {salesQtyText(r.quantity, r.sellUnit)} of {r.item} · refund {money(r.refundCents)}
                      {r.restocked ? ' · back on the shelf' : ''}
                      {r.reason ? <span className="muted"> · {r.reason}</span> : null}
                    </span>
                    <span className="small muted">{formatDay(r.returnDay)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>

        <div className="stack">
          <Card title="Order">
            <dl className="so-facts">
              <dt>Buyer</dt>
              <dd>
                {o.customerName || '—'}
                {o.email ? <div className="small muted">{o.email}</div> : null}
              </dd>
              <dt>Invoice date</dt>
              <dd>{formatDay(o.invoiceDate)}</dd>
              <dt>Due</dt>
              <dd>
                {formatDay(o.dueDate)} <span className="small muted">({o.paymentTiming === 'front' ? 'pays up front' : o.paymentTiming === 'delivery' ? 'pays upon delivery' : o.terms})</span>
              </dd>
              {o.locationName ? (
                <>
                  <dt>Ships from</dt>
                  <dd>{o.locationName}</dd>
                </>
              ) : null}
              {o.createdByName ? (
                <>
                  <dt>Written by</dt>
                  <dd>{o.createdByName}</dd>
                </>
              ) : null}
              {o.memo ? (
                <>
                  <dt>Memo</dt>
                  <dd>{o.memo}</dd>
                </>
              ) : null}
            </dl>
          </Card>

          {w && live ? (
            <Card title="Move it on">
              <div className="stack tight">
                {o.dropshipUnits > 0 ? (
                  <Checkbox label="The supplier's items are in hand" checked={!!o.itemsInHandAt} onChange={(e) => flag('inHand', e.target.checked)} />
                ) : null}
                {o.readyBlocked || o.forceReadyAt ? (
                  <Checkbox label="Send it anyway (before payment clears)" checked={!!o.forceReadyAt} onChange={(e) => flag('sendAnyway', e.target.checked)} />
                ) : null}
                {o.status !== 'draft' ? (
                  <Checkbox
                    label="Ready to pack"
                    hint={o.packReadyRefusal ?? undefined}
                    checked={!!o.packReadyAt}
                    disabled={!o.packReadyAt && !!o.packReadyRefusal}
                    onChange={(e) => flag('packReady', e.target.checked)}
                  />
                ) : null}
                <Checkbox label="The buyer sends their own label" checked={!!o.buyerLabelAt} onChange={(e) => flag('buyerLabel', e.target.checked)} />
                {o.places.length > 1 ? (
                  <Checkbox label="Shipping is finished" hint={o.coverage.closeOutWarning ?? o.coverage.closeOutTitle} checked={!!o.shippingDoneAt} onChange={(e) => flag('shippingDone', e.target.checked)} />
                ) : null}
              </div>
              <div className="row wrap so-moves">
                {o.status !== 'completed' && o.status !== 'draft' ? (
                  <Button size="sm" onClick={() => move('completed')}>
                    Move to completed
                  </Button>
                ) : null}
                {o.status === 'completed' ? (
                  <Button size="sm" onClick={() => move('invoiced')}>
                    Take back out of completed
                  </Button>
                ) : null}
                {o.booksShortNote ? (
                  <Button size="sm" onClick={() => run(() => api.post<OrderDetail>(url('/rebook')))}>
                    Take stock again
                  </Button>
                ) : null}
                <Button size="sm" variant="danger" onClick={() => window.confirm(`Void ${o.label}? Its stock goes back on the shelf.`) && move('void')}>
                  Void
                </Button>
                {o.status === 'draft' && o.payments.length === 0 ? (
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() =>
                      window.confirm(`Delete ${o.label}? This cannot be undone.`) &&
                      act.mutate(() => api.del<{ ok: true }>(url('')), { onSuccess: () => void navigate(salesTo(slug, '')) })
                    }
                  >
                    Delete
                  </Button>
                ) : null}
              </div>
            </Card>
          ) : null}

          <Card title="History">
            <ol className="so-timeline">
              {o.events.map((e) => (
                <li key={e.id}>
                  <div className="small">{eventWords(e)}</div>
                  <div className="small muted">
                    {formatInstant(e.createdAt, ws.org.timeZone)}
                    {e.actorName ? ` · ${e.actorName}` : ''}
                  </div>
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>

      {dialog === 'payment' ? <PaymentDialog order={o} onClose={() => setDialog(null)} onSaved={(d) => qc.setQueryData(queryKey, d)} /> : null}
      {dialog === 'parcel' ? <ParcelDialog order={o} onClose={() => setDialog(null)} onSaved={(d) => qc.setQueryData(queryKey, d)} /> : null}
      {dialog === 'shipping' ? <ShippingDialog order={o} onClose={() => setDialog(null)} onSaved={(d) => qc.setQueryData(queryKey, d)} /> : null}
      {dialog === 'return' ? <ReturnDialog order={o} onClose={() => setDialog(null)} onSaved={(d) => qc.setQueryData(queryKey, d)} /> : null}
      {dialog === 'reminder' ? <ReminderDialog order={o} onClose={() => setDialog(null)} /> : null}
    </div>
  )
}

const EVENT_WORDS: Record<string, string> = {
  created: 'Order written',
  edited: 'Order changed',
  issued: 'Invoice issued',
  stage: 'Moved',
  inHand: 'Supplier items in hand',
  sendAnyway: 'Sent before payment cleared',
  packReady: 'Ready to pack',
  shippingDone: 'Shipping finished',
  buyerLabel: 'Buyer sends their own label'
}

function eventWords(e: OrderDetail['events'][number]): string {
  const head = EVENT_WORDS[e.kind] ?? e.kind.replace(/_/g, ' ')
  const move = e.fromStage && e.toStage && e.fromStage !== e.toStage ? ` (${COLUMN_LABEL[e.fromStage] ?? e.fromStage} → ${COLUMN_LABEL[e.toStage] ?? e.toStage})` : ''
  return `${e.detail ?? head}${move}`
}

function Row({ label, value, strong, testId }: { label: string; value: string; strong?: boolean; testId?: string }) {
  return (
    <div className="row between">
      <span className={strong ? '' : 'muted'}>{label}</span>
      {strong ? <strong data-testid={testId}>{value}</strong> : <span data-testid={testId}>{value}</span>}
    </div>
  )
}

interface DialogProps {
  order: OrderDetail
  onClose: () => void
  onSaved: (d: OrderDetail) => void
}

function useSave(order: OrderDetail, onSaved: (d: OrderDetail) => void, onClose: () => void) {
  const ws = useWorkspace()
  const qc = useQueryClient()
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const save = async (method: 'post' | 'patch', path: string, body: unknown) => {
    setError(null)
    setSaving(true)
    try {
      const d = await api[method]<OrderDetail>(salesApi(ws.org.slug, `/orders/${order.id}${path}`), body)
      onSaved(d)
      void qc.invalidateQueries({ queryKey: ['sales', ws.org.slug] })
      onClose()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }
  return { error, setError, saving, save }
}

function PaymentDialog({ order, onClose, onSaved }: DialogProps) {
  const [amount, setAmount] = useState(dollars(order.owedCents))
  const [method, setMethod] = useState('')
  const [reference, setReference] = useState('')
  const s = useSave(order, onSaved, onClose)
  const submit = () => {
    const cents = toCents(amount)
    if (cents === null || cents <= 0) return s.setError('Type the amount received, like 25.00.')
    void s.save('post', '/payments', { amountCents: cents, method: method || null, reference: reference || null })
  }
  return (
    <Modal
      title={`Payment on ${order.label}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit} loading={s.saving}>
            Record payment
          </Button>
        </>
      }
    >
      <div className="stack">
        <p className="small muted">
          {money(order.owedCents)} is still owed of {money(order.chargeTotalCents)}. A payment of less records a part payment; more than is owed is refused.
        </p>
        <Field label="Amount received" htmlFor="so-pay-amount">
          <Input id="so-pay-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
        </Field>
        <Field label="How they paid" htmlFor="so-pay-method">
          <Select id="so-pay-method" value={method} onChange={(e) => setMethod(e.target.value)}>
            <option value="">Not said</option>
            {SALES_PAYMENT_METHODS.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </Select>
        </Field>
        <Field label="Reference" htmlFor="so-pay-ref">
          <Input id="so-pay-ref" value={reference} onChange={(e) => setReference(e.target.value)} />
        </Field>
        {s.error ? <Notice tone="error">{s.error}</Notice> : null}
      </div>
    </Modal>
  )
}

function ParcelDialog({ order, onClose, onSaved }: DialogProps) {
  const [tracking, setTracking] = useState('')
  const [carrier, setCarrier] = useState('')
  const [service, setService] = useState('')
  const [cost, setCost] = useState('')
  const [from, setFrom] = useState(order.places[0]?.key ?? SALES_HERE)
  const s = useSave(order, onSaved, onClose)
  const services = SALES_CARRIERS.find((c) => c.id === carrier)?.services ?? []
  const submit = () => {
    const labelCostCents = cost.trim() ? toCents(cost) : null
    if (cost.trim() && labelCostCents === null) return s.setError('The label cost must be an amount, like 9.80.')
    void s.save('post', '/parcels', { trackingNumber: tracking || null, carrier: carrier || null, service: service || null, labelCostCents, shipsFrom: from })
  }
  return (
    <Modal
      title={`Parcel for ${order.label}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit} loading={s.saving}>
            Add parcel
          </Button>
        </>
      }
    >
      <div className="stack">
        <Field label="Tracking number" htmlFor="so-parcel-tracking" hint="The carrier is worked out from the number when it can be.">
          <Input id="so-parcel-tracking" value={tracking} onChange={(e) => setTracking(e.target.value)} autoFocus />
        </Field>
        <div className="grid-2">
          <Field label="Carrier" htmlFor="so-parcel-carrier">
            <Select id="so-parcel-carrier" value={carrier} onChange={(e) => setCarrier(e.target.value)}>
              <option value="">Work it out</option>
              {SALES_CARRIERS.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Service" htmlFor="so-parcel-service">
            <Select id="so-parcel-service" value={service} onChange={(e) => setService(e.target.value)} disabled={services.length === 0}>
              <option value="" />
              {services.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </Select>
          </Field>
          <Field label="Label cost" htmlFor="so-parcel-cost">
            <Input id="so-parcel-cost" inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} />
          </Field>
          {order.places.length > 1 ? (
            <Field label="Ships from" htmlFor="so-parcel-from">
              <Select id="so-parcel-from" value={from} onChange={(e) => setFrom(e.target.value)}>
                {order.places.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.label}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
        </div>
        {s.error ? <Notice tone="error">{s.error}</Notice> : null}
      </div>
    </Modal>
  )
}

function ShippingDialog({ order, onClose, onSaved }: DialogProps) {
  const [weight, setWeight] = useState(order.weightOz?.toString() ?? '')
  const [dims, setDims] = useState([order.lengthIn, order.widthIn, order.heightIn].map((x) => x?.toString() ?? ''))
  const [postage, setPostage] = useState(dollars(order.shippingCostCents))
  const s = useSave(order, onSaved, onClose)
  const int = (v: string) => (v.trim() ? Number(v.trim()) : null)
  const submit = () => {
    const nums = [weight, ...dims].map(int)
    if (nums.some((n) => n !== null && (!Number.isInteger(n) || n < 1))) return s.setError('Weight and sizes are whole numbers.')
    const shippingCostCents = postage.trim() ? toCents(postage) : null
    if (postage.trim() && shippingCostCents === null) return s.setError('Postage must be an amount, like 9.80.')
    void s.save('patch', '/shipping', { weightOz: nums[0], lengthIn: nums[1], widthIn: nums[2], heightIn: nums[3], shippingCostCents })
  }
  return (
    <Modal
      title="Shipping details"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit} loading={s.saving}>
            Save
          </Button>
        </>
      }
    >
      <div className="stack">
        <div className="grid-2">
          <Field label="Weight (oz)" htmlFor="so-ship-w">
            <Input id="so-ship-w" inputMode="numeric" value={weight} onChange={(e) => setWeight(e.target.value)} />
          </Field>
          <Field label="Postage charged" htmlFor="so-ship-cost">
            <Input id="so-ship-cost" inputMode="decimal" value={postage} onChange={(e) => setPostage(e.target.value)} />
          </Field>
          {(['Length', 'Width', 'Height'] as const).map((label, i) => (
            <Field key={label} label={`${label} (in)`} htmlFor={`so-ship-d${i}`}>
              <Input id={`so-ship-d${i}`} inputMode="numeric" value={dims[i]} onChange={(e) => setDims(dims.map((d, j) => (j === i ? e.target.value : d)))} />
            </Field>
          ))}
        </div>
        {s.error ? <Notice tone="error">{s.error}</Notice> : null}
      </div>
    </Modal>
  )
}

function ReturnDialog({ order, onClose, onSaved }: DialogProps) {
  const [lineId, setLineId] = useState(order.lines[0]?.id ?? '')
  const [quantity, setQuantity] = useState('1')
  const [refund, setRefund] = useState('')
  const [restock, setRestock] = useState(true)
  const [reason, setReason] = useState('')
  const s = useSave(order, onSaved, onClose)
  const line = order.lines.find((l) => l.id === lineId)
  const submit = () => {
    const q = Number(quantity)
    const cents = toCents(refund || '0')
    if (!Number.isInteger(q) || q < 1) return s.setError('Return a whole number of items.')
    if (cents === null || cents < 0) return s.setError('The refund must be an amount, like 25.00.')
    void s.save('post', '/returns', { lineId, quantity: q, refundCents: cents, restock: restock && !!line?.productId, reason: reason || null })
  }
  return (
    <Modal
      title={`Return on ${order.label}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit} loading={s.saving}>
            Record return
          </Button>
        </>
      }
    >
      <div className="stack">
        <Field label="Line" htmlFor="so-ret-line">
          <Select id="so-ret-line" value={lineId} onChange={(e) => setLineId(e.target.value)}>
            {order.lines.map((l) => (
              <option key={l.id} value={l.id}>
                {l.item} ({salesQtyText(l.quantity, l.sellUnit)}, {money(l.amountCents)})
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid-2">
          <Field label="How many came back" htmlFor="so-ret-qty">
            <Input id="so-ret-qty" inputMode="numeric" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
          </Field>
          <Field label="Refund" htmlFor="so-ret-refund" hint="Taken off the line's amount.">
            <Input id="so-ret-refund" inputMode="decimal" value={refund} onChange={(e) => setRefund(e.target.value)} />
          </Field>
        </div>
        {line?.productId ? <Checkbox label="Put it back on the shelf" checked={restock} onChange={(e) => setRestock(e.target.checked)} /> : null}
        <Field label="Reason" htmlFor="so-ret-reason">
          <Textarea id="so-ret-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {s.error ? <Notice tone="error">{s.error}</Notice> : null}
      </div>
    </Modal>
  )
}

function ReminderDialog({ order, onClose }: { order: OrderDetail; onClose: () => void }) {
  const ws = useWorkspace()
  const qc = useQueryClient()
  const slug = ws.org.slug
  const r = useQuery({ queryKey: ['sales', slug, 'reminder', order.id], queryFn: () => api.get<Reminder>(salesApi(slug, `/orders/${order.id}/reminder`)) })
  const mark = useMutation({
    mutationFn: () => api.post(salesApi(slug, `/orders/${order.id}/reminded`), {}),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['sales', slug] })
      onClose()
    }
  })
  return (
    <Modal
      title="Payment reminder"
      onClose={onClose}
      footer={
        r.data && !r.data.refusal ? (
          <>
            {r.data.mailtoUrl && r.data.to ? (
              <a className="btn btn-secondary" href={r.data.mailtoUrl}>
                Open in my email
              </a>
            ) : null}
            <CopyButton text={r.data.text} label="Copy text" size="md" />
            <Button variant="primary" onClick={() => mark.mutate()} loading={mark.isPending}>
              I sent it
            </Button>
          </>
        ) : (
          <Button onClick={onClose}>Close</Button>
        )
      }
    >
      {r.isLoading ? <CenterLoader /> : null}
      {r.error ? <Notice tone="error">{errorMessage(r.error)}</Notice> : null}
      {r.data ? (
        <div className="stack">
          {r.data.refusal ? <Notice tone="info">{r.data.refusal}</Notice> : null}
          <p className="small muted">
            {r.data.refusal ? '' : r.data.why}
            {r.data.lastRemindedAt ? ` Last reminded ${formatInstant(r.data.lastRemindedAt, ws.org.timeZone)}.` : ''}
          </p>
          <p className="small muted">Emails are sent from your own mail program; this app does not send them.</p>
          <Field label="Subject">
            <Input readOnly value={r.data.subject} />
          </Field>
          <Field label="Message">
            <Textarea readOnly rows={10} value={r.data.body} />
          </Field>
        </div>
      ) : null}
    </Modal>
  )
}
