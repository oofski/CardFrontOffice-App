import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { invDescribeQty, invTracksLoose } from '@cfo/domain'
import { Button, Checkbox, Field, Input, Modal, Notice, Select } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { formatDate } from '../../lib/format'
import { ContactPicker, type ContactPick } from '../contacts/ContactPicker'
import { centsOf, money, MoneyInput, QtyFields, unitsFrom, useInv, useInvAccess, useInvRefresh, useLocations } from './shared'
import type { LotRow, ProductDetail } from './types'

export type StockMode = 'add' | 'adjust' | 'sell' | 'move' | 'open'

const TITLES: Record<StockMode, string> = { add: 'Add stock', adjust: 'Correct the count', sell: 'Record a counter sale', move: 'Move stock', open: 'Open a case' }

/**
 * Every hand movement of one product: receive stock, correct a count up or
 * down, sell over the counter, move between locations, open a case. Taking
 * stock away uses the oldest cost layers unless the person picks layers.
 */
export function StockModal({ product, mode: initial, onClose, onDone }: { product: ProductDetail; mode: StockMode; onClose: () => void; onDone: (message: string) => void }) {
  const { url, key } = useInv()
  const access = useInvAccess()
  const refresh = useInvRefresh()
  const locations = useLocations()
  const active = (locations.data?.locations ?? []).filter((l) => !l.retired)
  const shelfOf = (id: string) => product.byLocation.find((s) => s.locationId === id)
  const firstHeld = product.byLocation.find((s) => s.quantity > 0)?.locationId ?? ''
  const [mode, setMode] = useState<StockMode>(initial)
  const [locationId, setLocationId] = useState(initial === 'add' ? (active[0]?.id ?? '') : firstHeld || (active[0]?.id ?? ''))
  const [toId, setToId] = useState('')
  const [cases, setCases] = useState('')
  const [boxes, setBoxes] = useState('')
  const [cost, setCost] = useState('')
  // A case counted in boxes sells by the box, so its case price is shared over the boxes.
  const [price, setPrice] = useState(product.salePriceCents ? (Math.round(product.salePriceCents / Math.max(1, product.unitType === 'case' && (product.boxesPerCase ?? 0) > 1 ? product.boxesPerCase! : 1)) / 100).toFixed(2) : '')
  const [vendor, setVendor] = useState('')
  const [reason, setReason] = useState('')
  const [buyer, setBuyer] = useState<ContactPick | null>(null)
  const [choose, setChoose] = useState(false)
  const [picks, setPicks] = useState<Record<string, string>>({})
  const [reseal, setReseal] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const lots = useQuery({
    queryKey: key('lots', product.id, locationId),
    queryFn: () => api.get<{ lots: LotRow[] }>(url(`/products/${product.id}/lots?locationId=${locationId}`)),
    enabled: !!locationId && (mode === 'sell' || mode === 'adjust') && access.costs
  })
  const run = useMutation({
    mutationFn: (args: { path: string; body: unknown }) => api.post(url(`/products/${product.id}/${args.path}`), args.body),
    onSuccess: (_r, args) => {
      void refresh()
      onDone(args.path === 'receive' ? 'Stock added.' : args.path === 'adjust' ? 'Count corrected.' : args.path === 'sell' ? 'Sale recorded.' : args.path === 'transfer' ? 'Stock moved.' : 'Done.')
    }
  })
  const per = product.boxesPerCase ?? 0
  const shelf = shelfOf(locationId)
  const units = unitsFrom(product, cases, boxes)

  const submit = () => {
    setProblem(null)
    if (mode === 'open') return run.mutate({ path: 'open-case', body: { locationId, reseal } })
    if (units === null || units === 0) return setProblem('Enter how many.')
    if (mode !== 'adjust' && units < 0) return setProblem('Enter how many, above zero.')
    const pickList = choose
      ? Object.entries(picks)
          .map(([lotId, v]) => ({ lotId, quantity: Number(v) || 0 }))
          .filter((p) => p.quantity > 0)
      : null
    if (pickList && pickList.reduce((n, p) => n + p.quantity, 0) !== Math.abs(units)) return setProblem(`The layers picked must add up to ${Math.abs(units)}.`)
    if (mode === 'add') {
      const c = access.costs ? centsOf(cost) : null
      if (Number.isNaN(c)) return setProblem('The cost is an amount like 120.00.')
      // The cost typed is per case (or per box for a box product); the API takes the exact total.
      const total = c === null ? null : per > 1 ? Math.round((c * units) / per) : c * units
      return run.mutate({ path: 'receive', body: { locationId, quantity: units, totalCostCents: total, vendor: vendor.trim() || null, note: reason.trim() || null } })
    }
    if (mode === 'adjust') {
      if (!reason.trim()) return setProblem('Say why the count changed.')
      return run.mutate({ path: 'adjust', body: { locationId, change: units, reason: reason.trim(), picks: units < 0 ? pickList : null } })
    }
    if (mode === 'sell') {
      const p = centsOf(price)
      if (p === null || Number.isNaN(p)) return setProblem('Enter the price each.')
      return run.mutate({ path: 'sell', body: { locationId, quantity: units, unitPriceCents: p, contactId: buyer?.id ?? null, counterparty: buyer?.name ?? null, note: reason.trim() || null, picks: pickList } })
    }
    if (mode === 'move') {
      if (!toId || toId === locationId) return setProblem('Pick a different location to move it to.')
      return run.mutate({ path: 'transfer', body: { fromLocationId: locationId, toLocationId: toId, quantity: units, reason: reason.trim() || null } })
    }
  }

  const modes: StockMode[] = ['add', 'adjust', 'sell', ...(access.locations && active.length > 1 ? (['move'] as const) : []), ...(invTracksLoose(product) ? (['open'] as const) : [])]
  return (
    <Modal
      title={TITLES[mode]}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={run.isPending} onClick={submit}>
            {mode === 'add' ? 'Add stock' : mode === 'adjust' ? 'Correct count' : mode === 'sell' ? 'Record sale' : mode === 'move' ? 'Move' : reseal ? 'Mark as sealed' : 'Open case'}
          </Button>
        </>
      }
    >
      <div className="stack inv-modal-scroll">
        <div className="seg inv-modes" role="tablist" aria-label="What to do">
          {modes.map((m) => (
            <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => { setMode(m); setProblem(null); run.reset() }}>
              {m === 'add' ? 'Add' : m === 'adjust' ? 'Correct' : m === 'sell' ? 'Sell' : m === 'move' ? 'Move' : 'Open case'}
            </button>
          ))}
        </div>
        {problem ? <Notice tone="error">{problem}</Notice> : null}
        {run.isError ? <Notice tone="error">{errorMessage(run.error)}</Notice> : null}
        <Field label={mode === 'move' ? 'From' : mode === 'add' ? 'Add to' : 'At'} htmlFor="inv-s-loc">
          <Select id="inv-s-loc" value={locationId} onChange={(e) => { setLocationId(e.target.value); setPicks({}) }}>
            {(mode === 'add' ? active : (locations.data?.locations ?? [])).map((l) => {
              const s = shelfOf(l.id)
              return (
                <option key={l.id} value={l.id}>
                  {l.name} — {s ? invDescribeQty(product, s.quantity, s.looseUnits) : 'none'} on hand
                </option>
              )
            })}
          </Select>
        </Field>
        {mode === 'move' ? (
          <Field label="To" htmlFor="inv-s-to">
            <Select id="inv-s-to" value={toId} onChange={(e) => setToId(e.target.value)}>
              <option value="">Pick a location</option>
              {active
                .filter((l) => l.id !== locationId)
                .map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
            </Select>
          </Field>
        ) : null}
        {mode === 'open' ? (
          <>
            <p className="muted small">
              {shelf ? `${invDescribeQty(product, shelf.quantity, shelf.looseUnits)} here.` : 'None here.'} Opening a case makes its {per} boxes loose. Nothing is sold or used, and its box numbers stay the same.
            </p>
            {access.owner ? <Checkbox label="These loose boxes are one sealed case again" checked={reseal} onChange={(e) => setReseal(e.target.checked)} /> : null}
          </>
        ) : (
          <QtyFields product={product} cases={cases} boxes={boxes} onChange={(c, b) => { setCases(c); setBoxes(b) }} label={mode === 'adjust' ? 'Add or take away' : 'How many'} allowNegative={mode === 'adjust'} />
        )}
        {mode === 'add' ? (
          <>
            {access.costs ? (
              <Field label={`Cost per ${product.unitType === 'case' ? 'case' : product.unitType}`} htmlFor="inv-s-cost" hint="Leave blank to use the average cost.">
                <MoneyInput id="inv-s-cost" value={cost} onChange={setCost} />
              </Field>
            ) : null}
            <Field label="Bought from (optional)" htmlFor="inv-s-vendor">
              <Input id="inv-s-vendor" value={vendor} onChange={(e) => setVendor(e.target.value)} maxLength={200} />
            </Field>
          </>
        ) : null}
        {mode === 'sell' ? (
          <>
            <Field label={`Price per ${per > 1 ? 'box' : product.unitType}`} htmlFor="inv-s-price">
              <MoneyInput id="inv-s-price" value={price} onChange={setPrice} />
            </Field>
            <Field label="Sold to (optional)">
              <ContactPicker role="customer" value={buyer} onChange={setBuyer} />
            </Field>
          </>
        ) : null}
        {mode !== 'open' ? (
          <Field label={mode === 'adjust' ? 'Why' : 'Note (optional)'} htmlFor="inv-s-reason">
            <Input id="inv-s-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder={mode === 'adjust' ? 'Found in the back room, damaged, recount…' : ''} />
          </Field>
        ) : null}
        {(mode === 'sell' || (mode === 'adjust' && units !== null && units < 0)) && access.costs && (lots.data?.lots.length ?? 0) > 1 ? (
          <div className="stack tight">
            <Checkbox label="Choose which cost layers it comes out of" hint="Otherwise the oldest goes first." checked={choose} onChange={(e) => setChoose(e.target.checked)} />
            {choose ? (
              <table className="inv-lots">
                <thead>
                  <tr>
                    <th>Received</th>
                    <th>From</th>
                    <th>Left</th>
                    <th>Each</th>
                    <th>Take</th>
                  </tr>
                </thead>
                <tbody>
                  {lots.data!.lots.map((l) => (
                    <tr key={l.id}>
                      <td>{formatDate(l.receivedAt)}</td>
                      <td>{l.sourceLabel ?? l.vendor ?? '—'}</td>
                      <td>{l.qtyText}</td>
                      <td>{money(l.unitCostCents)}</td>
                      <td>
                        <Input aria-label={`Take from the layer received ${formatDate(l.receivedAt)}`} inputMode="numeric" value={picks[l.id] ?? ''} onChange={(e) => setPicks({ ...picks, [l.id]: e.target.value })} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
          </div>
        ) : null}
      </div>
    </Modal>
  )
}
