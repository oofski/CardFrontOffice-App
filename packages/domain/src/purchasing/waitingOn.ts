import { formatCents } from '../money'
import { poColumnOf, poOwedCents, type PoStatus } from './stages'
import { poFormatCount } from './receiving'

/**
 * WHAT AN ORDER IS WAITING ON, for its folded card on the board (RM's
 * poWaitingOn). The board's columns answer the same question by position, so
 * these words are read off the same facts and never name a wait the column is
 * not showing. "We owe" rather than "Payment": here the money goes out.
 */

export type PoWaitTone = 'goods' | 'money' | 'ship' | 'stop' | 'done'

export interface PoWaitReason {
  id: string
  tone: PoWaitTone
  label: string
  detail: string
}

export interface PoWaitSummary {
  lead: 'Waiting on' | 'Done'
  reasons: PoWaitReason[]
  notes: string[]
}

export interface PoWaitFacts {
  status: PoStatus
  supplier?: string | null
  destination?: string | null
  /** Null when the viewer may not see money: nothing about amounts is said. */
  totalCents: number | null
  paidCents?: number | null
  paidAt?: string | null
  receivedAt?: string | null
  cancelledAt?: string | null
  /** Stock units (cases for a case product) coming here, and checked in so far. */
  receivableUnits: number
  receivedUnits: number
  dropUnits: number
  lineCount: number
  /** "4 cases + 2 boxes" — the order's size in words, worked out by the caller. */
  sizeWords?: string | null
  pendingPriceCount?: number
  trackingCount?: number
  /** Formats an instant as a short business day ("Mar 4"); the caller knows the zone. */
  dayOf?: (at: string) => string
}

function howMany(po: PoWaitFacts): string {
  const items = `${po.lineCount} ${po.lineCount === 1 ? 'item' : 'items'}`
  return po.sizeWords ? `${items} · ${po.sizeWords}` : items
}

export function poFold(po: PoWaitFacts): PoWaitSummary {
  const day = (at: string | null | undefined): string => (at && po.dayOf ? po.dayOf(at) : '')
  const notes: string[] = [howMany(po)]
  const unpriced = po.pendingPriceCount ?? 0
  if (unpriced > 0) notes.push(`${unpriced} not priced`)

  if (po.status === 'cancelled') {
    const d = day(po.cancelledAt)
    return {
      lead: 'Done',
      reasons: [{ id: 'cancelled', tone: 'stop', label: 'Cancelled', detail: `Cancelled${d ? ` ${d}` : ''}. Open it to reopen it if that was a mistake.` }],
      notes
    }
  }

  const column = poColumnOf({ status: po.status, paidAt: po.paidAt ?? null, receivedAt: po.receivedAt ?? null })
  const received = column === 'received' || column === 'completed'
  const paid = !!po.paidAt

  if (column === 'completed') {
    const p = day(po.paidAt)
    const r = day(po.receivedAt)
    if (p) notes.push(`paid ${p}`)
    if (r) notes.push(`received ${r}`)
    return { lead: 'Done', reasons: [{ id: 'done', tone: 'done', label: 'Paid and received', detail: 'Paid for and in. It moves to History after a few days.' }], notes }
  }

  const reasons: PoWaitReason[] = []
  const who = (po.supplier ?? '').trim() || 'the supplier'

  if (!received) {
    const here = po.receivableUnits
    const inSoFar = po.receivedUnits
    if (here > 0) {
      let label = 'Goods to arrive'
      let detail = `Nothing from ${who} has been checked in yet.`
      if (inSoFar > 0) {
        label = `Goods · ${poFormatCount(inSoFar)} of ${poFormatCount(here)} in`
        detail = `${poFormatCount(inSoFar)} of the ${poFormatCount(here)} units coming here have been checked in; the rest have not.`
      } else if ((po.trackingCount ?? 0) > 0) {
        label = 'Goods · on its way'
        detail = `${who[0]!.toUpperCase()}${who.slice(1)} has sent tracking. Receive it once it is unpacked.`
      }
      reasons.push({ id: 'goods', tone: 'goods', label, detail })
    } else if (po.dropUnits > 0) {
      const dest = (po.destination ?? '').trim() || 'the customer'
      reasons.push({ id: 'supplier-ships', tone: 'goods', label: 'Supplier to ship it', detail: `${who[0]!.toUpperCase()}${who.slice(1)} ships it straight to ${dest}; nothing arrives here.` })
    } else {
      reasons.push({ id: 'goods', tone: 'goods', label: 'Goods to arrive', detail: `Nothing from ${who} has been checked in yet.` })
    }
  }

  if (!paid && po.totalCents !== null) {
    const owed = poOwedCents({ status: po.status, paidAt: po.paidAt ?? null, totalCents: po.totalCents, amountPaidCents: po.paidCents ?? 0 })
    const already = po.paidCents ?? 0
    if (owed > 0) {
      reasons.push({
        id: 'we-owe',
        tone: 'money',
        label: `We owe ${formatCents(owed)}`,
        detail: already > 0 ? `${formatCents(already)} paid to ${who} so far; ${formatCents(owed)} still to pay.` : `Nothing is recorded as paid to ${who} yet.`
      })
    } else if (unpriced > 0) {
      reasons.push({
        id: 'prices',
        tone: 'money',
        label: `Prices · ${unpriced} ${unpriced === 1 ? 'line' : 'lines'}`,
        detail: `${unpriced} ${unpriced === 1 ? 'line has' : 'lines have'} no price yet, so there is nothing to pay until ${unpriced === 1 ? 'it is' : 'they are'} priced.`
      })
    }
  }
  if (paid) {
    const p = day(po.paidAt)
    notes.push(p ? `paid ${p}` : 'paid')
  } else if ((po.paidCents ?? 0) > 0 && po.totalCents !== null) {
    notes.push(`${formatCents(po.paidCents ?? 0)} paid so far`)
  }

  if (reasons.length === 0) {
    reasons.push({ id: 'unknown', tone: 'ship', label: 'Open it to see', detail: 'Nothing on this card says what the order is waiting on. Open it to look.' })
  }
  return { lead: 'Waiting on', reasons, notes }
}
