import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatCents, invBoxesPerCase, invCountUnit, invUnitWord, parseMoneyToCents, type InvProductUnits } from '@cfo/domain'
import { Badge, Button, Field, Input, Modal, Notice } from '@cfo/ui'
import { api, errorMessage, orgApi } from '../../lib/api'
import { formatInstant } from '../../lib/format'
import { useEntitlements, usePermission, useWorkspace } from '../../lib/session'
import { SubLink } from '../kit'
import type { LocationRow, TxnRow } from './types'
import './inventory.css'

/** The workspace's inventory API and query keys. */
export function useInv() {
  const ws = useWorkspace()
  const slug = ws.org.slug
  return {
    ws,
    slug,
    url: (path: string) => orgApi(slug, `/inventory${path}`),
    key: (...parts: unknown[]) => ['ws', slug, 'inventory', ...parts]
  }
}

/** What this person may do here. */
export function useInvAccess() {
  const ent = useEntitlements()
  const ws = useWorkspace()
  const costs = usePermission('costs.view')
  const manage = usePermission('inventory.manage')
  const receiveOnly = usePermission('inventory.receive')
  return {
    costs,
    manage,
    receive: manage || receiveOnly,
    owner: ws.member.role === 'owner',
    scanning: ent.can('inventory.scanning'),
    labels: ent.can('inventory.labels'),
    locations: ent.can('inventory.locations'),
    fifo: ent.can('inventory.fifo')
  }
}

/** Every change to stock touches several screens; refresh them all. */
export function useInvRefresh() {
  const qc = useQueryClient()
  const { key } = useInv()
  return () => qc.invalidateQueries({ queryKey: key() })
}

export function useLocations() {
  const { url, key } = useInv()
  return useQuery({ queryKey: key('locations'), queryFn: () => api.get<{ locations: LocationRow[]; limit: number | null; active: number }>(url('/locations')), staleTime: 30_000 })
}

export const money = (c: number | null | undefined): string => (c === null || c === undefined ? '—' : formatCents(c))

/** A money box: what was typed, and the cents it means (null when blank, NaN when not money). */
export function MoneyInput({ id, value, onChange, placeholder, disabled }: { id?: string; value: string; onChange: (v: string) => void; placeholder?: string; disabled?: boolean }) {
  return <Input id={id} inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder ?? '0.00'} disabled={disabled} />
}

export function centsOf(text: string): number | null {
  if (!text.trim()) return null
  const c = parseMoneyToCents(text)
  return c === null || c < 0 ? Number.NaN : c
}

export const centsText = (c: number | null | undefined): string => (c === null || c === undefined ? '' : (c / 100).toFixed(2))

/**
 * How many: cases and boxes for a case product counted in boxes, one number
 * otherwise. Gives back units (boxes for a counted-in-boxes case).
 */
export function QtyFields({ product, cases, boxes, onChange, label = 'Quantity', allowNegative }: { product: InvProductUnits; cases: string; boxes: string; onChange: (cases: string, boxes: string) => void; label?: string; allowNegative?: boolean }) {
  const per = invBoxesPerCase(product)
  if (per > 1) {
    return (
      <div className="inv-qty">
        <Field label={`${label}: cases`} htmlFor="inv-qty-cases">
          <Input id="inv-qty-cases" inputMode="numeric" value={cases} onChange={(e) => onChange(e.target.value, boxes)} placeholder="0" />
        </Field>
        <Field label={`and boxes (${per} a case)`} htmlFor="inv-qty-boxes">
          <Input id="inv-qty-boxes" inputMode="numeric" value={boxes} onChange={(e) => onChange(cases, e.target.value)} placeholder="0" />
        </Field>
      </div>
    )
  }
  const unit = invCountUnit(product)
  return (
    <Field label={`${label} (${invUnitWord(unit, 2)})`} htmlFor="inv-qty-units" hint={allowNegative ? 'Use − to take away.' : undefined}>
      <Input id="inv-qty-units" inputMode="numeric" value={cases} onChange={(e) => onChange(e.target.value, '')} placeholder="0" />
    </Field>
  )
}

/** Units from the quantity boxes, or null when they do not make a whole number. */
export function unitsFrom(product: InvProductUnits, cases: string, boxes: string): number | null {
  const per = invBoxesPerCase(product)
  const c = cases.trim() === '' || cases.trim() === '-' ? 0 : Number(cases.replace('−', '-'))
  const b = boxes.trim() === '' ? 0 : Number(boxes.replace('−', '-'))
  if (!Number.isInteger(c) || !Number.isInteger(b)) return null
  if (per > 1) return c * per + (c < 0 ? -Math.abs(b) : b)
  return c
}

/** The ledger: one row per movement, newest first, with Reverse where allowed. */
export function TxnTable({ rows, showProduct = true, onChanged }: { rows: TxnRow[]; showProduct?: boolean; onChanged?: () => void }) {
  const { url, ws } = useInv()
  const access = useInvAccess()
  const [reversing, setReversing] = useState<TxnRow | null>(null)
  const [reason, setReason] = useState('')
  const reverse = useMutation({
    mutationFn: (t: TxnRow) => api.post(url(`/transactions/${t.id}/reverse`), { reason }),
    onSuccess: () => {
      setReversing(null)
      setReason('')
      onChanged?.()
    }
  })
  const reversible = (t: TxnRow) => access.manage && t.type !== 'reversal' && !t.reversedById && (!t.sourceKind || ['manual', 'counter_sale', 'transfer', 'scan', 'opening', 'count', 'incoming'].includes(t.sourceKind))
  return (
    <>
      <div className="table-scroll">
      <table className="table inv-cards" data-testid="txn-table">
        <thead>
          <tr>
            <th>When</th>
            {showProduct ? <th>Product</th> : null}
            <th>What</th>
            <th className="inv-num">Change</th>
            <th>Where</th>
            {access.costs ? <th className="inv-num">Cost</th> : null}
            {access.manage ? <th /> : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.id} className={t.reversedById ? 'dim' : ''}>
              <td className="muted" data-label="When">
                <span className="nowrap">{formatInstant(t.createdAt, ws.org.timeZone)}</span>
                {t.actorName ? <span className="inv-sub">by {t.actorName}</span> : null}
              </td>
              {showProduct ? (
                <td>
                  <SubLink to={`products/${t.productId}`} className="inv-name">
                    {t.productName}
                  </SubLink>
                </td>
              ) : null}
              <td data-label="What">
                {t.typeLabel} {t.reversedById ? <Badge>Reversed</Badge> : null}
                {t.reason ? <span className="inv-sub">{t.reason}</span> : null}
                {t.counterparty && !(t.reason ?? '').includes(t.counterparty) ? <span className="inv-sub">{t.counterparty}</span> : null}
              </td>
              <td className={`inv-num ${t.quantityChange > 0 ? 'inv-pos' : t.quantityChange < 0 ? 'inv-neg' : ''}`} data-label="Change">
                {t.quantityChange > 0 ? '+' : ''}
                {t.qtyText}
              </td>
              <td data-label="Where">{t.locationName ?? '—'}</td>
              {access.costs ? (
                <td className="inv-num" data-label="Cost">
                  {money(t.costCents)}
                </td>
              ) : null}
              {access.manage ? (
                <td className="inv-cell-action" style={{ textAlign: 'right' }}>
                  {reversible(t) ? (
                    <Button size="sm" variant="ghost" onClick={() => setReversing(t)}>
                      Reverse
                    </Button>
                  ) : null}
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      {reversing ? (
        <Modal
          title="Reverse this movement?"
          onClose={() => setReversing(null)}
          footer={
            <>
              <Button onClick={() => setReversing(null)}>Keep it</Button>
              <Button variant="primary" disabled={!reason.trim()} loading={reverse.isPending} onClick={() => reverse.mutate(reversing)}>
                Reverse
              </Button>
            </>
          }
        >
          <div className="stack">
            {reverse.isError ? <Notice tone="error">{errorMessage(reverse.error)}</Notice> : null}
            <p>
              {reversing.typeLabel}: {reversing.quantityChange > 0 ? '+' : ''}
              {reversing.qtyText} of {reversing.productName}
              {reversing.locationName ? ` at ${reversing.locationName}` : ''}. The units go back exactly where they came from, at the cost they left at. The original row stays in the ledger.
            </p>
            <Field label="Why" htmlFor="inv-rev-reason">
              <Input id="inv-rev-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
            </Field>
          </div>
        </Modal>
      ) : null}
    </>
  )
}
