import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Badge, Button, Card, CenterLoader, Checkbox, Field, Input, Modal, Notice, Select, Textarea } from '@cfo/ui'
import {
  formatCents,
  invBoxesPerCase,
  parseMoneyToCents,
  PO_CARRIERS,
  PO_PAYMENT_TIMINGS,
  PO_RECEIVE_ALL_HINT,
  PO_STATUS_LABELS,
  PO_TRANSITIONS,
  poDetectCarrier,
  poOutstandingToCount,
  poReceiveAllQuestion,
  poRecordButtonLabel,
  poSplitUnits,
  poUnitsOf,
  type PoStatus
} from '@cfo/domain'
import { api, errorMessage } from '../../lib/api'
import { useEntitlements, usePermission, useWorkspace } from '../../lib/session'
import { formatDay, formatInstant } from '../../lib/format'
import { SubLink } from '../kit'
import { ContactPicker, type ContactPick } from '../contacts/ContactPicker'
import { ProductPicker, type ProductPick } from '../inventory/ProductPicker'
import { useOrder, useOrderWrite, usePoApi, usePoNavigate, type LineView, type OrderDetail } from './api'
import { priceWord } from './NewOrder'

const COLUMN_TONE = { ordered: 'neutral', received: 'warning', paid: 'brand', completed: 'success' } as const
const COLUMN_WORD = { ordered: 'Ordered', received: 'Received, not paid', paid: 'Paid, not received', completed: 'Completed' } as const

const MOVE_WORDS: Record<PoStatus, string> = { ordered: 'Reopen', paid: 'Move to Paid', received: 'Receive everything', cancelled: 'Cancel order' }

/** One purchase order: its lines, receiving, money, parcels and history. */
export function OrderScreen({ id }: { id: string }) {
  const ws = useWorkspace()
  const q = useOrder(id)
  const write = useOrderWrite(id)
  const canManage = usePermission('purchasing.manage')
  const canReceivePerm = usePermission('inventory.receive')
  const canCosts = usePermission('costs.view')
  const ent = useEntitlements()
  const [error, setError] = useState<string | null>(null)
  const [counts, setCounts] = useState<Record<string, { cases: string; boxes: string }>>({})
  const [askAll, setAskAll] = useState(false)
  const [editing, setEditing] = useState<LineView | null>(null)
  const [adding, setAdding] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [moving, setMoving] = useState<PoStatus | null>(null)

  const run = async (method: 'post' | 'patch' | 'del', path: string, body?: unknown): Promise<boolean> => {
    setError(null)
    try {
      await write.mutateAsync({ method, path, body })
      return true
    } catch (e) {
      setError(errorMessage(e))
      return false
    }
  }

  if (q.isLoading) return <CenterLoader />
  if (q.error || !q.data) return <Notice tone="error">{q.error ? errorMessage(q.error) : 'That purchase order was not found.'}</Notice>
  const po = q.data
  const receiving = ent.can('purchasing.receiving') && (canManage || canReceivePerm)
  const paying = canCosts && canManage && ent.can('purchasing.supplierPayments')
  const due = po.lines.filter((l) => !l.drop && l.outstanding > 0)
  const open = po.status !== 'cancelled'

  const countOf = (l: LineView): number => {
    const c = counts[l.id]
    return c ? poUnitsOf(l, Number(c.cases) || 0, Number(c.boxes) || 0) : 0
  }
  const counted = due.map((l) => ({ l, units: countOf(l) })).filter((x) => x.units > 0)
  const countedSplit = counted.reduce(
    (n, x) => {
      const s = poSplitUnits(x.l, x.units)
      return { units: n.units + s.cases, boxes: n.boxes + s.boxes }
    },
    { units: 0, boxes: 0 }
  )
  const wholeCount = counted.length === due.length && counted.every((x) => x.units === x.l.outstanding)
  const outstanding = poOutstandingToCount(due.map((l) => ({ product: l, outstanding: l.outstanding })))

  const record = async (): Promise<void> => {
    const items = counted.map((x) => ({ lineId: x.l.id, quantity: x.units }))
    if (!items.length) return setError('Type how many arrived on at least one line.')
    if (await run('post', '/receive', { items })) setCounts({})
  }

  return (
    <div className="stack po-order" data-testid="po-order">
      <div className="po-order-head">
        <div>
          <h1 className="po-title">
            {po.displayNumber} <Badge tone={COLUMN_TONE[po.column]}>{po.status === 'cancelled' ? 'Cancelled' : COLUMN_WORD[po.column]}</Badge>
          </h1>
          <p className="muted">
            {po.supplier?.name ?? 'No supplier yet'} · ordered {formatDay(po.orderedDay)} · to {po.destination}
            {po.orderKind === 'mixed' ? ' · part drop-shipped' : ''}
          </p>
        </div>
        <div className="row wrap">
          <SubLink to={`orders/${po.id}/print`} className="btn btn-secondary btn-sm">
            Print
          </SubLink>
          {canManage
            ? PO_TRANSITIONS[po.status]
                .filter((to) => (to === 'paid' ? paying : to === 'received' ? receiving : true))
                .map((to) => (
                  <Button key={to} size="sm" variant={to === 'cancelled' ? 'ghost' : 'secondary'} onClick={() => setMoving(to)} data-testid={`po-move-${to}`}>
                    {MOVE_WORDS[to]}
                  </Button>
                ))
            : null}
          {canManage ? (
            <Button size="sm" variant="ghost" onClick={() => setDeleting(true)}>
              Delete
            </Button>
          ) : null}
        </div>
      </div>

      <div className="po-fold">
        <span className="muted small">{po.fold.lead}:</span>
        {po.fold.reasons.map((r) => (
          <span key={r.id} className={`po-reason po-tone-${r.tone}`} title={r.detail}>
            {r.label}
          </span>
        ))}
        <span className="muted small">{po.progress.summary}</span>
      </div>

      {error ? <Notice tone="error">{error}</Notice> : null}

      <Card
        title="Lines"
        flush
        actions={
          canManage && open ? (
            <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>
              Add a line
            </Button>
          ) : null
        }
      >
        <table className="table po-cards-table">
          <thead>
            <tr>
              <th>Product</th>
              <th>Ordered</th>
              <th>In</th>
              {canCosts ? <th className="num">Price</th> : null}
              {canCosts ? <th className="num">Amount</th> : null}
              <th />
            </tr>
          </thead>
          <tbody>
            {po.lines.map((l) => (
              <tr key={l.id} data-testid="po-line">
                <td data-label="Product">
                  <div className="strong">{l.productName}</div>
                  <div className="muted small">
                    {[l.sku, l.drop ? `ships to ${l.destination}` : l.destination].filter(Boolean).join(' · ')}
                  </div>
                </td>
                <td data-label="Ordered">{l.qtyText}</td>
                <td data-label="In">{l.drop ? <span className="muted">Drop-ship</span> : l.outstanding === 0 ? <Badge tone="success">All in</Badge> : l.qtyReceived > 0 ? `${l.receivedText} in` : <span className="muted">None yet</span>}</td>
                {canCosts ? (
                  <td data-label={`Per ${priceWord(l)}`} className="num">
                    {l.pricePending ? <Badge tone="warning">No price</Badge> : formatCents(l.unitPriceCents ?? 0)}
                  </td>
                ) : null}
                {canCosts ? (
                  <td data-label="Amount" className="num">
                    {formatCents(l.lineTotalCents ?? 0)}
                  </td>
                ) : null}
                <td className="po-actions">
                  {canManage && open ? (
                    <Button size="sm" variant="ghost" onClick={() => setEditing(l)}>
                      Edit
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      {receiving && open && due.length > 0 ? (
        <Card title="Receive" actions={<Button size="sm" onClick={() => setAskAll(true)} data-testid="po-receive-all">Receive everything</Button>}>
          <p className="muted small">Part of it arrived? Count what came and type it here. The rest stays on the order.</p>
          <div className="stack">
            {due.map((l, i) => {
              const per = invBoxesPerCase(l)
              const c = counts[l.id] ?? { cases: '', boxes: '' }
              return (
                <div key={l.id} className="po-count-row">
                  <div>
                    <div className="strong">{l.productName}</div>
                    <div className="muted small">{l.outstandingText} still due</div>
                  </div>
                  <div className="row">
                    <Field label={per > 1 ? 'Cases' : 'How many arrived?'} htmlFor={`po-count-${i}`}>
                      <Input id={`po-count-${i}`} className="po-count" inputMode="numeric" value={c.cases} onChange={(e) => setCounts({ ...counts, [l.id]: { ...c, cases: e.target.value.replace(/\D/g, '') } })} />
                    </Field>
                    {per > 1 ? (
                      <Field label="Boxes" htmlFor={`po-countb-${i}`}>
                        <Input id={`po-countb-${i}`} className="po-count" inputMode="numeric" value={c.boxes} onChange={(e) => setCounts({ ...counts, [l.id]: { ...c, boxes: e.target.value.replace(/\D/g, '') } })} />
                      </Field>
                    ) : null}
                  </div>
                </div>
              )
            })}
            <div className="row">
              <Button variant="secondary" onClick={() => void record()} loading={write.isPending} disabled={!counted.length} data-testid="po-record">
                {poRecordButtonLabel({ units: countedSplit.units, boxes: countedSplit.boxes, whole: wholeCount })}
              </Button>
            </div>
          </div>
        </Card>
      ) : null}

      {po.receipts.length ? (
        <Card title="Received" flush>
          <table className="table po-cards-table">
            <tbody>
              {po.receipts.map((r) => (
                <tr key={r.id}>
                  <td data-label="When" className="nowrap">{formatInstant(r.at, ws.org.timeZone)}</td>
                  <td data-label="What">
                    {r.qtyText} of {r.productName}
                    {r.serials.length ? <div className="muted small mono">{r.serials.join(', ')}</div> : null}
                  </td>
                  <td data-label="Where">{r.location}</td>
                  {canCosts ? (
                    <td data-label="Cost" className="num">
                      {formatCents(r.costCents ?? 0)}
                    </td>
                  ) : null}
                  <td className="po-actions">
                    {receiving ? (
                      <Button size="sm" variant="ghost" onClick={() => void run('del', `/receipts/${r.id}`)}>
                        Undo
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}

      <div className="po-two">
        {canCosts && po.money ? <MoneyCard po={po} run={run} paying={paying} canManage={canManage} /> : null}
        <DetailsCard po={po} run={run} canManage={canManage} canCosts={canCosts} />
      </div>

      <ParcelsCard po={po} run={run} canManage={canManage} />

      <Card title="History">
        <ol className="po-events">
          {po.events
            .slice()
            .reverse()
            .map((e) => (
              <li key={e.id}>
                <span className="muted small nowrap">{formatInstant(e.at, ws.org.timeZone)}</span>
                <span>
                  {e.kind === 'stage' && !e.detail ? `Moved from ${PO_STATUS_LABELS[e.fromStage as PoStatus] ?? e.fromStage} to ${PO_STATUS_LABELS[e.toStage as PoStatus] ?? e.toStage}` : e.detail}
                  <span className="muted small"> · {e.by ?? 'the app'}</span>
                </span>
              </li>
            ))}
        </ol>
      </Card>

      {askAll ? (
        <Modal
          title="Receive everything"
          onClose={() => setAskAll(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setAskAll(false)}>
                Cancel
              </Button>
              <Button
                loading={write.isPending}
                data-testid="po-receive-confirm"
                onClick={async () => {
                  if (await run('post', '/receive', {})) setAskAll(false)
                }}
              >
                Receive it
              </Button>
            </>
          }
        >
          <p>{poReceiveAllQuestion({ poNumber: po.displayNumber, units: outstanding.units, boxes: outstanding.boxes, destination: po.shipTo.kind === 'location' ? po.destination : null })}</p>
          <p className="muted small">{PO_RECEIVE_ALL_HINT}</p>
        </Modal>
      ) : null}

      {moving ? <MoveDialog po={po} to={moving} onClose={() => setMoving(null)} run={run} pending={write.isPending} /> : null}
      {editing ? <LineDialog po={po} line={editing} onClose={() => setEditing(null)} run={run} canCosts={canCosts} /> : null}
      {adding ? <AddLineDialog onClose={() => setAdding(false)} run={run} canCosts={canCosts} /> : null}
      {deleting ? <DeleteDialog po={po} onClose={() => setDeleting(false)} /> : null}
    </div>
  )
}

type Run = (method: 'post' | 'patch' | 'del', path: string, body?: unknown) => Promise<boolean>

function MoveDialog({ po, to, onClose, run, pending }: { po: OrderDetail; to: PoStatus; onClose: () => void; run: Run; pending: boolean }) {
  const why: Record<PoStatus, string> = {
    received: 'Everything still due is checked in at its cost, onto its shelf.',
    paid: po.status === 'received' ? 'The stock it brought in is taken back off the shelf, and the rest of the bill is recorded as paid.' : 'The rest of the bill is recorded as paid.',
    ordered:
      po.status === 'received'
        ? 'The stock it brought in is taken back off the shelf. Payments stay.'
        : po.status === 'paid'
          ? 'Its payments are cleared.'
          : 'It goes back on the board as ordered.',
    cancelled: po.receipts.length ? 'The stock it brought in is taken back off the shelf.' : 'Nothing is owed on a cancelled order.'
  }
  return (
    <Modal
      title={`${MOVE_WORDS[to]}?`}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Keep it as it is
          </Button>
          <Button
            variant={to === 'cancelled' ? 'danger' : 'primary'}
            loading={pending}
            data-testid="po-move-confirm"
            onClick={async () => {
              if (await run('post', '/status', { to })) onClose()
            }}
          >
            {MOVE_WORDS[to]}
          </Button>
        </>
      }
    >
      <p>{why[to]}</p>
    </Modal>
  )
}

function MoneyCard({ po, run, paying, canManage }: { po: OrderDetail; run: Run; paying: boolean; canManage: boolean }) {
  const m = po.money!
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [adj, setAdj] = useState('')
  const [adjNote, setAdjNote] = useState('')
  const [adjLine, setAdjLine] = useState('')
  const [adjCases, setAdjCases] = useState('1')
  const [err, setErr] = useState<string | null>(null)
  const open = po.status !== 'cancelled'
  const pay = async (): Promise<void> => {
    const c = parseMoneyToCents(amount)
    if (c === null || c <= 0) return setErr('Enter how much was paid.')
    setErr(null)
    if (await run('post', '/payments', { amountCents: c, note: note.trim() || null })) {
      setAmount('')
      setNote('')
    }
  }
  const addAdj = async (): Promise<void> => {
    const c = parseMoneyToCents(adj)
    if (c === null || c === 0) return setErr('Enter an amount other than zero: a credit with a minus sign.')
    setErr(null)
    if (await run('post', '/adjustments', { amountCents: c, note: adjNote.trim() || null, lineId: adjLine || null, quantity: adjLine ? Number(adjCases) || 1 : null })) {
      setAdj('')
      setAdjNote('')
      setAdjLine('')
    }
  }
  return (
    <Card title="Money">
      <dl className="kv po-kv">
        <dt>Product</dt>
        <dd className="num">{formatCents(m.goodsCents)}</dd>
        <dt>Shipping</dt>
        <dd className="num">{m.shippingCents === null ? '—' : formatCents(m.shippingCents)}</dd>
        {m.adjustmentsCents ? (
          <>
            <dt>Adjustments</dt>
            <dd className="num">{formatCents(m.adjustmentsCents)}</dd>
          </>
        ) : null}
        <dt className="strong">Total</dt>
        <dd className="num strong" data-testid="po-total">
          {formatCents(m.totalCents)}
        </dd>
        <dt>Paid</dt>
        <dd className="num">{formatCents(m.paidCents)}</dd>
        <dt className="strong">We owe</dt>
        <dd className="num strong" data-testid="po-owed">
          {formatCents(m.owedCents)}
        </dd>
      </dl>
      {po.payments?.length ? (
        <ul className="po-list">
          {po.payments.map((p) => (
            <li key={p.id}>
              <span>
                {formatCents(p.amountCents)} on {formatDay(p.day)}
                {p.note ? ` — ${p.note}` : ''}
                {p.by ? <span className="muted small"> · {p.by}</span> : null}
              </span>
              {paying ? (
                <Button size="sm" variant="ghost" onClick={() => void run('del', `/payments/${p.id}`)}>
                  Remove
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {paying && open ? (
        <div className="stack po-subform">
          <div className="row wrap">
            <Input aria-label="Amount paid" placeholder="$0.00" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className="po-money-input" data-testid="po-pay-amount" />
            <Input aria-label="Payment note" placeholder="Note (deposit, wire …)" value={note} onChange={(e) => setNote(e.target.value)} className="grow" />
            <Button size="sm" variant="secondary" onClick={() => void pay()} data-testid="po-pay">
              Record payment
            </Button>
          </div>
          <div className="row wrap">
            {po.paidAt ? (
              <Button size="sm" variant="ghost" onClick={() => void run('post', '/paid', { paid: false })}>
                Un-mark paid
              </Button>
            ) : (
              <Button size="sm" variant="ghost" onClick={() => void run('post', '/paid', { paid: true })} data-testid="po-mark-paid">
                Mark paid in full
              </Button>
            )}
          </div>
        </div>
      ) : null}
      {po.adjustments?.length ? (
        <ul className="po-list">
          {po.adjustments.map((a) => (
            <li key={a.id}>
              <span>
                {formatCents(a.amountCents)} {a.on ? `on ${a.on}` : 'on the order'}
                {a.note ? ` — ${a.note}` : ''}
              </span>
              {canManage ? (
                <Button size="sm" variant="ghost" onClick={() => void run('del', `/adjustments/${a.id}`)}>
                  Remove
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {canManage && open ? (
        <details className="po-subform">
          <summary>Add an adjustment</summary>
          <div className="stack">
            <p className="muted small">A credit (with a minus sign) or a charge. On the whole order it changes only what we owe; on cases of a line it changes what those cases cost on the shelf too.</p>
            <div className="row wrap">
              <Input aria-label="Adjustment amount" placeholder="-$25.00" value={adj} onChange={(e) => setAdj(e.target.value)} className="po-money-input" />
              <Input aria-label="Adjustment note" placeholder="Why" value={adjNote} onChange={(e) => setAdjNote(e.target.value)} className="grow" />
            </div>
            <div className="row wrap">
              <Select aria-label="On" value={adjLine} onChange={(e) => setAdjLine(e.target.value)}>
                <option value="">On the whole order</option>
                {po.lines
                  .filter((l) => !l.drop && !l.pricePending)
                  .map((l) => (
                    <option key={l.id} value={l.id}>
                      On cases of {l.productName}
                    </option>
                  ))}
              </Select>
              {adjLine ? <Input aria-label="How many" inputMode="numeric" value={adjCases} onChange={(e) => setAdjCases(e.target.value.replace(/\D/g, ''))} className="po-count" /> : null}
              <Button size="sm" variant="secondary" onClick={() => void addAdj()}>
                Add adjustment
              </Button>
            </div>
          </div>
        </details>
      ) : null}
      {err ? <Notice tone="error">{err}</Notice> : null}
    </Card>
  )
}

function DetailsCard({ po, run, canManage, canCosts }: { po: OrderDetail; run: Run; canManage: boolean; canCosts: boolean }) {
  const [notes, setNotes] = useState(po.notes ?? '')
  const [supplier, setSupplier] = useState<ContactPick | null>(null)
  const [changing, setChanging] = useState(false)
  const [shipping, setShipping] = useState(po.shippingCostCents === null || po.shippingCostCents === undefined ? '' : (po.shippingCostCents / 100).toFixed(2))
  return (
    <Card title="Details">
      <dl className="kv po-kv">
        <dt>Supplier</dt>
        <dd>
          {po.supplierContact ? (
            <>
              <div>{po.supplierContact.name}</div>
              <div className="muted small">{[po.supplierContact.email, po.supplierContact.phone].filter(Boolean).join(' · ')}</div>
            </>
          ) : (
            'None yet'
          )}
          {canManage && !changing ? (
            <button type="button" className="link-button small" onClick={() => setChanging(true)}>
              Change
            </button>
          ) : null}
          {changing ? (
            <div className="stack">
              <ContactPicker role="supplier" value={supplier} onChange={setSupplier} autoFocus />
              <div className="row">
                <Button size="sm" disabled={!supplier} onClick={async () => (await run('patch', '', { supplierId: supplier!.id })) && setChanging(false)}>
                  Save
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setChanging(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : null}
        </dd>
        <dt>{po.shipTo.kind === 'customer' ? 'Ships to' : 'Comes to'}</dt>
        <dd>{po.shipTo.name}</dd>
        <dt>Payment</dt>
        <dd>
          {canManage ? (
            <div className="seg" role="tablist">
              {PO_PAYMENT_TIMINGS.map((t) => (
                <button key={t.id} type="button" aria-selected={po.paymentTiming === t.id} onClick={() => void run('patch', '', { paymentTiming: po.paymentTiming === t.id ? null : t.id })}>
                  {t.label}
                </button>
              ))}
            </div>
          ) : (
            po.paymentLabel || '—'
          )}
        </dd>
      </dl>
      {canManage && canCosts ? (
        <Field label="Shipping charged" htmlFor="po-ship-edit" hint="Part of what we owe; never part of what the stock cost.">
          <div className="row">
            <Input id="po-ship-edit" className="po-money-input" inputMode="decimal" value={shipping} onChange={(e) => setShipping(e.target.value)} />
            <Button size="sm" variant="secondary" onClick={() => void run('patch', '', { shippingCostCents: shipping.trim() ? parseMoneyToCents(shipping) : null })}>
              Save
            </Button>
          </div>
        </Field>
      ) : null}
      {canManage && po.orderKind !== 'drop' && po.status !== 'cancelled' ? (
        <Checkbox
          label="Label provided by buyer"
          hint="We send the supplier the shipping label for this order."
          checked={po.buyerLabel}
          onChange={(e) => void run('patch', '', { buyerLabel: e.target.checked })}
        />
      ) : null}
      <Field label="Notes" htmlFor="po-notes-edit">
        <Textarea id="po-notes-edit" rows={3} value={notes} disabled={!canManage} onChange={(e) => setNotes(e.target.value)} onBlur={() => notes !== (po.notes ?? '') && void run('patch', '', { notes })} />
      </Field>
    </Card>
  )
}

function ParcelsCard({ po, run, canManage }: { po: OrderDetail; run: Run; canManage: boolean }) {
  const [tracking, setTracking] = useState('')
  const [carrier, setCarrier] = useState('')
  if (!po.parcels.length && !canManage) return null
  return (
    <Card title="Parcels">
      {po.parcels.length ? (
        <ul className="po-list">
          {po.parcels.map((p) => (
            <li key={p.id}>
              <span>
                {p.carrierLabel || 'Carrier not set'}
                {p.service ? ` ${p.service}` : ''} ·{' '}
                {p.trackingUrl ? (
                  <a href={p.trackingUrl} target="_blank" rel="noreferrer" className="mono">
                    {p.trackingNumber}
                  </a>
                ) : (
                  <span className="mono">{p.trackingNumber ?? '—'}</span>
                )}
              </span>
              {canManage ? (
                <Button size="sm" variant="ghost" onClick={() => void run('del', `/parcels/${p.id}`)}>
                  Remove
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">No tracking yet.</p>
      )}
      {canManage ? (
        <div className="row wrap">
          <Input
            aria-label="Tracking number"
            placeholder="Tracking number"
            value={tracking}
            onChange={(e) => {
              setTracking(e.target.value)
              const c = poDetectCarrier(e.target.value)
              if (c) setCarrier(c)
            }}
            className="grow"
          />
          <Select aria-label="Carrier" value={carrier} onChange={(e) => setCarrier(e.target.value)}>
            <option value="">Carrier</option>
            {PO_CARRIERS.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </Select>
          <Button
            size="sm"
            variant="secondary"
            onClick={async () => {
              if (await run('post', '/parcels', { trackingNumber: tracking.trim() || null, carrier: carrier || null })) {
                setTracking('')
                setCarrier('')
              }
            }}
          >
            Add parcel
          </Button>
        </div>
      ) : null}
    </Card>
  )
}

function LineDialog({ po, line, onClose, run, canCosts }: { po: OrderDetail; line: LineView; onClose: () => void; run: Run; canCosts: boolean }) {
  const per = invBoxesPerCase(line)
  const split = poSplitUnits(line, line.quantity, line.looseUnits)
  const [cases, setCases] = useState(String(split.cases))
  const [boxes, setBoxes] = useState(split.boxes ? String(split.boxes) : '')
  const [price, setPrice] = useState(line.pricePending || line.unitPriceCents === undefined ? '' : (line.unitPriceCents / 100).toFixed(2))
  const [err, setErr] = useState<string | null>(null)
  const save = async (): Promise<void> => {
    const quantity = poUnitsOf(line, Number(cases) || 0, Number(boxes) || 0)
    if (quantity <= 0) return setErr('Say how many.')
    const body: Record<string, unknown> = { quantity, looseUnits: per > 1 && Number(boxes) > 0 ? Number(boxes) : null }
    if (canCosts) {
      const c = price.trim() ? parseMoneyToCents(price) : null
      if (price.trim() && (c === null || c < 0)) return setErr('That price is not a number.')
      body.unitPriceCents = c
    }
    if (await run('patch', `/lines/${line.id}`, body)) onClose()
  }
  return (
    <Modal
      title={line.productName}
      onClose={onClose}
      footer={
        <>
          {!line.hasReceipts && po.lines.length > 1 ? (
            <Button variant="danger" onClick={async () => (await run('del', `/lines/${line.id}`)) && onClose()}>
              Take it off the order
            </Button>
          ) : null}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void save()} data-testid="po-line-save">
            Save
          </Button>
        </>
      }
    >
      <div className="stack">
        <div className="row wrap">
          <Field label={per > 1 ? 'Cases' : 'Quantity'} htmlFor="po-edit-qty">
            <Input id="po-edit-qty" inputMode="numeric" value={cases} onChange={(e) => setCases(e.target.value.replace(/\D/g, ''))} />
          </Field>
          {per > 1 ? (
            <Field label="Loose boxes" htmlFor="po-edit-boxes">
              <Input id="po-edit-boxes" inputMode="numeric" value={boxes} onChange={(e) => setBoxes(e.target.value.replace(/\D/g, ''))} />
            </Field>
          ) : null}
        </div>
        {canCosts ? (
          <Field label={`Price per ${priceWord(line)}`} htmlFor="po-edit-price" hint={line.hasReceipts ? 'Some of this line is on the shelf; its cost there follows the new price.' : 'Leave empty if not known yet.'}>
            <Input id="po-edit-price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} data-testid="po-line-price" />
          </Field>
        ) : null}
        {err ? <Notice tone="error">{err}</Notice> : null}
      </div>
    </Modal>
  )
}

function AddLineDialog({ onClose, run, canCosts }: { onClose: () => void; run: Run; canCosts: boolean }) {
  const [product, setProduct] = useState<ProductPick | null>(null)
  const [cases, setCases] = useState('1')
  const [boxes, setBoxes] = useState('')
  const [price, setPrice] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const per = product ? invBoxesPerCase(product) : 0
  const save = async (): Promise<void> => {
    if (!product) return setErr('Pick a product.')
    const quantity = poUnitsOf(product, Number(cases) || 0, Number(boxes) || 0)
    if (quantity <= 0) return setErr('Say how many.')
    const c = canCosts && price.trim() ? parseMoneyToCents(price) : null
    if (await run('post', '/lines', { productId: product.id, quantity, looseUnits: per > 1 && Number(boxes) > 0 ? Number(boxes) : null, unitPriceCents: c })) onClose()
  }
  return (
    <Modal
      title="Add a line"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void save()}>Add</Button>
        </>
      }
    >
      <div className="stack">
        <ProductPicker value={product} onChange={setProduct} autoFocus />
        {product ? (
          <div className="row wrap">
            <Field label={per > 1 ? 'Cases' : 'Quantity'} htmlFor="po-add-qty">
              <Input id="po-add-qty" inputMode="numeric" value={cases} onChange={(e) => setCases(e.target.value.replace(/\D/g, ''))} />
            </Field>
            {per > 1 ? (
              <Field label="Loose boxes" htmlFor="po-add-boxes">
                <Input id="po-add-boxes" inputMode="numeric" value={boxes} onChange={(e) => setBoxes(e.target.value.replace(/\D/g, ''))} />
              </Field>
            ) : null}
            {canCosts ? (
              <Field label={`Price per ${priceWord(product)}`} htmlFor="po-add-price">
                <Input id="po-add-price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
              </Field>
            ) : null}
          </div>
        ) : null}
        {err ? <Notice tone="error">{err}</Notice> : null}
      </div>
    </Modal>
  )
}

function DeleteDialog({ po, onClose }: { po: OrderDetail; onClose: () => void }) {
  const url = usePoApi()
  const go = usePoNavigate()
  const qc = useQueryClient()
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const doDelete = async (removeStock: boolean | null): Promise<void> => {
    setBusy(true)
    setErr(null)
    try {
      if (removeStock === null) await api.del(url(`/orders/${po.id}`))
      else await api.post(url(`/orders/${po.id}/force-delete`), { removeStock })
      await qc.invalidateQueries({ queryKey: ['purchasing'] })
      go('')
    } catch (e) {
      setErr(errorMessage(e))
      setBusy(false)
    }
  }
  return (
    <Modal
      title={`Delete ${po.displayNumber}?`}
      onClose={onClose}
      footer={
        po.canDelete ? (
          <>
            <Button variant="ghost" onClick={onClose}>
              Keep it
            </Button>
            <Button variant="danger" loading={busy} onClick={() => void doDelete(null)}>
              Delete
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose}>
              Keep it
            </Button>
            <Button variant="secondary" loading={busy} onClick={() => void doDelete(false)}>
              Delete, keep the stock
            </Button>
            <Button variant="danger" loading={busy} onClick={() => void doDelete(true)}>
              Delete and remove {po.unitsOnShelf} units
            </Button>
          </>
        )
      }
    >
      <p>
        {po.canDelete
          ? 'Nothing on it has been received, so nothing on the shelf changes. Its history is kept.'
          : `Stock was checked in against this order (${po.unitsOnShelf} units). Keep that stock on the shelf, or take it back off as if it never arrived.`}
      </p>
      {err ? <Notice tone="error">{err}</Notice> : null}
    </Modal>
  )
}
