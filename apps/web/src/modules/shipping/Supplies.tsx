import { useState } from 'react'
import { Badge, Button, Card, CenterLoader, Checkbox, Empty, Field, Input, Modal, Notice, Select, Textarea } from '@cfo/ui'
import { SHIP_SUPPLY_ORDER_LABELS, SHIP_SUPPLY_ROLE_LABELS, SHIP_SUPPLY_ROLES, parseMoneyToCents, type ShipSupplyOrderStatus } from '@cfo/domain'
import { api } from '../../lib/api'
import { formatInstant } from '../../lib/format'
import { usePermission, useWorkspace } from '../../lib/session'
import { ErrorLine, Tile, money, plural } from './common'
import { useShip, useShipWrite, type Supply, type SuppliesResponse, type SupplyPlanResponse } from './data'

/**
 * Supplies: what the floor will use tonight (labels, sleeves, toploaders,
 * team bags, shipping labels, mailers), what is on the shelf, what is on
 * order, and every movement. Costs are whole cents per item.
 */
export function Supplies() {
  const manage = usePermission('shipping.manage')
  const canPack = usePermission('shipping.pack')
  const plan = useShip<SupplyPlanResponse>('/supply-plan')
  const q = useShip<SuppliesResponse>('/supplies')
  const [editing, setEditing] = useState<Supply | 'new' | null>(null)
  const [action, setAction] = useState<{ kind: 'purchase' | 'use' | 'adjust' | 'order'; supply: Supply } | null>(null)
  const [removing, setRemoving] = useState<Supply | null>(null)
  const move = useShipWrite<{ id: string; status: ShipSupplyOrderStatus }>(({ id, status }, url) => api.post(url(`/supply-orders/${id}/status`), { status }))
  const dropOrder = useShipWrite<string>((id, url) => api.del(url(`/supply-orders/${id}`)))
  const ws = useWorkspace()

  if (q.isLoading || plan.isLoading) return <CenterLoader />
  if (q.error || !q.data) return <ErrorLine error={q.error} />
  const { supplies, stats, orders, transactions } = q.data
  const p = plan.data?.plan
  const costed = plan.data?.costed ?? null
  const openOrders = orders.filter((o) => o.status === 'ordered' || o.status === 'in_transit')

  return (
    <div className="stack">
      <div className="ship-tiles">
        <Tile label="Supplies" value={stats.itemCount} sub={`${stats.unitsOnHand} items on the shelf`} />
        <Tile label="Running low" value={stats.lowStockCount} tone={stats.lowStockCount ? 'warn' : 'good'} />
        {manage ? <Tile label="Stock value" value={money(stats.stockValueCents)} /> : null}
        {manage ? <Tile label="Spent this month" value={money(stats.spendThisMonthCents)} /> : null}
      </div>

      {p ? (
        <Card title="What tonight's floor will use" flush>
          <p className="small muted ship-pad">
            {plural(p.breakCount, 'break')} ({p.packs} packs) and {plural(p.orderCount, 'package')} on the floor.
          </p>
          <table className="table ship-cards">
            <thead>
              <tr>
                <th>Supply</th>
                <th className="num">Needed</th>
                <th>How</th>
                {costed ? <th className="num">On hand</th> : null}
                {costed ? <th className="num">Cost</th> : null}
              </tr>
            </thead>
            <tbody>
              {(costed?.lines ?? p.lines).map((l) => {
                const c = costed ? costed.lines.find((x) => x.role === l.role) : undefined
                return (
                  <tr key={l.role}>
                    <td data-label="Supply" className="ship-card-head">
                      {l.label}
                      {c && !c.supplyId ? <span className="muted small"> · not linked to a supply</span> : null}
                      {c && c.shortBy > 0 ? <Badge tone="warning">Short {c.shortBy}</Badge> : null}
                    </td>
                    <td data-label="Needed" className="num">
                      {l.quantity}
                    </td>
                    <td data-label="How" className="small muted">
                      {l.basis}
                    </td>
                    {costed ? (
                      <td data-label="On hand" className="num">
                        {c?.supplyId ? c.onHand : '—'}
                      </td>
                    ) : null}
                    {costed ? (
                      <td data-label="Cost" className="num">
                        {c?.supplyId ? money(c.lineCostCents) : '—'}
                      </td>
                    ) : null}
                  </tr>
                )
              })}
            </tbody>
          </table>
          {costed ? (
            <p className="small ship-pad">
              <strong>Supplies for tonight: {money(costed.totalCostCents)}</strong>
              {costed.unmappedRoles.length ? <span className="muted"> · link a supply to each line (Edit → “Used for”) to cost it.</span> : null}
            </p>
          ) : null}
        </Card>
      ) : null}

      <Card
        title="On the shelf"
        flush
        actions={
          manage ? (
            <Button size="sm" variant="primary" onClick={() => setEditing('new')}>
              Add a supply
            </Button>
          ) : null
        }
      >
        {supplies.length ? (
          <table className="table ship-cards">
            <thead>
              <tr>
                <th>Supply</th>
                <th className="num">On hand</th>
                {manage ? <th className="num">Cost each</th> : null}
                <th />
              </tr>
            </thead>
            <tbody>
              {supplies.map((s) => (
                <tr key={s.id} data-testid="supply-row">
                  <td data-label="Supply" className="ship-card-head">
                    <strong>{s.name}</strong> {s.low ? <Badge tone="warning">Low</Badge> : null}
                    {s.recurring ? <Badge>Reorders</Badge> : null}
                    <div className="small muted">
                      {s.shipRole ? `Used for ${SHIP_SUPPLY_ROLE_LABELS[s.shipRole as keyof typeof SHIP_SUPPLY_ROLE_LABELS] ?? s.shipRole}` : ''}
                      {s.reorderPoint ? `${s.shipRole ? ' · ' : ''}reorder at ${s.reorderPoint}` : ''}
                      {s.reorderUrl ? (
                        <>
                          {' · '}
                          <a href={s.reorderUrl} target="_blank" rel="noreferrer">
                            reorder link
                          </a>
                        </>
                      ) : null}
                    </div>
                  </td>
                  <td data-label="On hand" className="num">
                    {s.quantity} <span className="muted small">{s.unit}</span>
                  </td>
                  {manage ? (
                    <td data-label="Cost each" className="num">
                      {money(s.unitCostCents)}
                    </td>
                  ) : null}
                  <td data-label="" className="ship-actions">
                    {canPack ? (
                      <Button size="sm" onClick={() => setAction({ kind: 'use', supply: s })}>
                        Use
                      </Button>
                    ) : null}
                    {manage ? (
                      <>
                        <Button size="sm" onClick={() => setAction({ kind: 'purchase', supply: s })}>
                          Bought
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setAction({ kind: 'order', supply: s })}>
                          Order
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setAction({ kind: 'adjust', supply: s })}>
                          Count
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setEditing(s)}>
                          Edit
                        </Button>
                      </>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty title="No supplies yet">{manage ? 'Add the mailers, sleeves and labels you keep, and link each to the line of the plan it answers.' : 'Nobody has added any supplies yet.'}</Empty>
        )}
      </Card>

      {orders.length ? (
        <Card title={`On order · ${openOrders.length} open`} flush>
          <table className="table ship-cards">
            <thead>
              <tr>
                <th>Supply</th>
                <th>Amount</th>
                <th>Status</th>
                {manage ? <th /> : null}
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id}>
                  <td data-label="Supply" className="ship-card-head">
                    {o.supplyName}
                    {o.note ? <div className="small muted">{o.note}</div> : null}
                  </td>
                  <td data-label="Amount">
                    {o.units} × {o.itemsPerUnit}
                    {o.totalCents !== null ? <span className="muted small"> · {money(o.totalCents)}</span> : null}
                  </td>
                  <td data-label="Status">
                    <Badge tone={o.status === 'delivered' ? 'success' : o.status === 'cancelled' ? 'neutral' : 'brand'}>{SHIP_SUPPLY_ORDER_LABELS[o.status]}</Badge>
                    <div className="small muted">{formatInstant(o.deliveredAt ?? o.inTransitAt ?? o.orderedAt, ws.org.timeZone, { withYear: false })}</div>
                  </td>
                  {manage ? (
                    <td data-label="" className="ship-actions">
                      {o.status === 'ordered' ? (
                        <Button size="sm" variant="ghost" disabled={move.isPending} onClick={() => move.mutate({ id: o.id, status: 'in_transit' })}>
                          Shipped
                        </Button>
                      ) : null}
                      {o.status === 'ordered' || o.status === 'in_transit' ? (
                        <>
                          <Button size="sm" disabled={move.isPending} onClick={() => move.mutate({ id: o.id, status: 'delivered' })}>
                            Arrived
                          </Button>
                          <Button size="sm" variant="ghost" disabled={move.isPending} onClick={() => move.mutate({ id: o.id, status: 'cancelled' })}>
                            Cancel
                          </Button>
                        </>
                      ) : (
                        <Button size="sm" variant="ghost" disabled={dropOrder.isPending} onClick={() => dropOrder.mutate(o.id)}>
                          Remove
                        </Button>
                      )}
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
          <ErrorLine error={move.error ?? dropOrder.error} />
        </Card>
      ) : null}

      {transactions.length ? (
        <Card title="Recent movements" flush>
          <table className="table ship-cards">
            <thead>
              <tr>
                <th>When</th>
                <th>Supply</th>
                <th className="num">Change</th>
                <th>Who</th>
              </tr>
            </thead>
            <tbody>
              {transactions.slice(0, 30).map((t) => (
                <tr key={t.id}>
                  <td data-label="When">{formatInstant(t.createdAt, ws.org.timeZone, { withYear: false })}</td>
                  <td data-label="Supply" className="ship-card-head">
                    {t.supplyName} <span className="muted small">{t.type}</span>
                    {t.note ? <div className="small muted">{t.note}</div> : null}
                  </td>
                  <td data-label="Change" className="num">
                    {t.quantityChange > 0 ? `+${t.quantityChange}` : t.quantityChange}
                    {t.totalCents !== null && t.totalCents !== undefined ? <span className="muted small"> · {money(t.totalCents)}</span> : null}
                  </td>
                  <td data-label="Who">{t.actorName ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}

      {editing ? <EditSupply supply={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onRemove={(s) => { setEditing(null); setRemoving(s) }} /> : null}
      {action ? <SupplyAction kind={action.kind} supply={action.supply} onClose={() => setAction(null)} /> : null}
      {removing ? <RemoveSupply supply={removing} onClose={() => setRemoving(null)} /> : null}
    </div>
  )
}

function centsText(c: number | null): string {
  return c === null ? '' : (c / 100).toFixed(2)
}

function EditSupply({ supply, onClose, onRemove }: { supply: Supply | null; onClose: () => void; onRemove: (s: Supply) => void }) {
  const [name, setName] = useState(supply?.name ?? '')
  const [unit, setUnit] = useState(supply?.unit ?? 'each')
  const [cost, setCost] = useState(centsText(supply?.unitCostCents ?? null))
  const [reorderPoint, setReorderPoint] = useState(String(supply?.reorderPoint ?? 0))
  const [recurring, setRecurring] = useState(supply?.recurring ?? false)
  const [reorderUrl, setReorderUrl] = useState(supply?.reorderUrl ?? '')
  const [notes, setNotes] = useState(supply?.notes ?? '')
  const [role, setRole] = useState(supply?.shipRole ?? '')
  const [bad, setBad] = useState<string | null>(null)
  const save = useShipWrite<Record<string, unknown>>((b, url) => (supply ? api.patch(url(`/supplies/${supply.id}`), b) : api.post(url('/supplies'), b)), onClose)
  const submit = () => {
    setBad(null)
    const cents = cost.trim() ? parseMoneyToCents(cost) : 0
    if (cents === null || cents < 0) return setBad('The cost is dollars and cents, like 0.24.')
    const rp = Number(reorderPoint || '0')
    if (!Number.isInteger(rp) || rp < 0) return setBad('The reorder point is a whole number.')
    save.mutate({ name, unit, unitCostCents: cents, reorderPoint: rp, recurring, reorderUrl: reorderUrl.trim() || null, notes: notes.trim() || null, shipRole: role || null })
  }
  return (
    <Modal
      title={supply ? `Edit ${supply.name}` : 'Add a supply'}
      onClose={onClose}
      footer={
        <>
          {supply ? (
            <Button variant="ghost" onClick={() => onRemove(supply)}>
              Delete
            </Button>
          ) : null}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={save.isPending} disabled={!name.trim()} onClick={submit}>
            Save
          </Button>
        </>
      }
    >
      <div className="stack">
        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="6×10 bubble mailers" />
        </Field>
        <div className="grid-2">
          <Field label="Counted in">
            <Input value={unit} onChange={(e) => setUnit(e.target.value)} maxLength={40} />
          </Field>
          <Field label="Cost each ($)">
            <Input value={cost} onChange={(e) => setCost(e.target.value)} inputMode="decimal" />
          </Field>
          <Field label="Reorder at">
            <Input value={reorderPoint} onChange={(e) => setReorderPoint(e.target.value)} inputMode="numeric" />
          </Field>
          <Field label="Used for" hint="The line of tonight's plan this supply answers.">
            <Select value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="">Nothing in the plan</option>
              {SHIP_SUPPLY_ROLES.map((r) => (
                <option key={r} value={r}>
                  {SHIP_SUPPLY_ROLE_LABELS[r]}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Reorder link">
          <Input value={reorderUrl} onChange={(e) => setReorderUrl(e.target.value)} placeholder="https://" maxLength={500} />
        </Field>
        <Checkbox label="Bought regularly" checked={recurring} onChange={(e) => setRecurring(e.target.checked)} />
        <Field label="Notes">
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={2000} />
        </Field>
        {bad ? <Notice tone="error">{bad}</Notice> : null}
        <ErrorLine error={save.error} />
      </div>
    </Modal>
  )
}

function SupplyAction({ kind, supply, onClose }: { kind: 'purchase' | 'use' | 'adjust' | 'order'; supply: Supply; onClose: () => void }) {
  const [units, setUnits] = useState('1')
  const [per, setPer] = useState(String(supply.itemsPerUnit || 1))
  const [total, setTotal] = useState('')
  const [qty, setQty] = useState('')
  const [note, setNote] = useState('')
  const [bad, setBad] = useState<string | null>(null)
  const run = useShipWrite<{ path: string; body: Record<string, unknown> }>(({ path, body }, url) => api.post(url(path), body), onClose)
  const titles = { purchase: `Bought ${supply.name}`, use: `Used ${supply.name}`, adjust: `Count ${supply.name}`, order: `Order ${supply.name}` }
  const whole = (v: string) => (/^-?\d+$/.test(v.trim()) ? Number(v) : NaN)
  const submit = () => {
    setBad(null)
    if (kind === 'use') {
      const n = whole(qty)
      if (!(n > 0)) return setBad('How many were used? A whole number.')
      return run.mutate({ path: `/supplies/${supply.id}/use`, body: { quantity: n, note: note || undefined } })
    }
    if (kind === 'adjust') {
      const n = whole(qty)
      if (!Number.isInteger(n) || n < 0) return setBad('Count what is on the shelf: a whole number.')
      if (n === supply.quantity) return setBad('That is already the count.')
      return run.mutate({ path: `/supplies/${supply.id}/adjust`, body: { quantityChange: n - supply.quantity, note: note || 'Counted' } })
    }
    const u = whole(units)
    const pu = whole(per)
    const cents = total.trim() ? parseMoneyToCents(total) : 0
    if (!(u > 0) || !(pu > 0)) return setBad('Packs and items per pack are whole numbers.')
    if (cents === null || cents < 0) return setBad('The total is dollars and cents.')
    if (kind === 'purchase') return run.mutate({ path: `/supplies/${supply.id}/purchase`, body: { units: u, itemsPerUnit: pu, totalCents: cents, note: note || undefined } })
    return run.mutate({ path: '/supply-orders', body: { supplyId: supply.id, units: u, itemsPerUnit: pu, totalCents: cents, note: note || undefined } })
  }
  return (
    <Modal
      title={titles[kind]}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={run.isPending} onClick={submit}>
            Save
          </Button>
        </>
      }
    >
      <div className="stack">
        {kind === 'use' || kind === 'adjust' ? (
          <Field label={kind === 'use' ? 'How many were used' : 'How many are on the shelf'} hint={`${supply.quantity} on hand now.`}>
            <Input value={qty} onChange={(e) => setQty(e.target.value)} inputMode="numeric" autoFocus />
          </Field>
        ) : (
          <div className="grid-2">
            <Field label="Packs">
              <Input value={units} onChange={(e) => setUnits(e.target.value)} inputMode="numeric" />
            </Field>
            <Field label="Items per pack">
              <Input value={per} onChange={(e) => setPer(e.target.value)} inputMode="numeric" />
            </Field>
            <Field label="Total paid ($)" hint={kind === 'purchase' ? 'Folded into the average cost per item.' : undefined}>
              <Input value={total} onChange={(e) => setTotal(e.target.value)} inputMode="decimal" />
            </Field>
          </div>
        )}
        <Field label="Note">
          <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
        </Field>
        {bad ? <Notice tone="error">{bad}</Notice> : null}
        <ErrorLine error={run.error} />
      </div>
    </Modal>
  )
}

function RemoveSupply({ supply, onClose }: { supply: Supply; onClose: () => void }) {
  const del = useShipWrite<void>((_v, url) => api.del(url(`/supplies/${supply.id}`)), onClose)
  return (
    <Modal
      title={`Delete ${supply.name}?`}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" loading={del.isPending} onClick={() => del.mutate()}>
            Delete
          </Button>
        </>
      }
    >
      <p>Its stock count, its movements and any orders for it are deleted.</p>
      <ErrorLine error={del.error} />
    </Modal>
  )
}
