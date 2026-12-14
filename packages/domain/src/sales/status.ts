/**
 * SALES: the three chips on every card (money, shipping, payment terms) and
 * the board's filters. They read the same facts the board columns do.
 */
import { formatCents } from '../money'
import { salesIsPaid, salesIsOwed, salesChargeTotal, type SalesMoneyFacts } from './money'
import { salesShippingFinished, salesIsShipped, type SalesFacts } from './stages'

export type SalesTone = 'good' | 'bad' | 'warn' | 'info' | 'idle'

export interface SalesChip {
  slot: 'money' | 'ship' | 'terms'
  label: string
  tone: SalesTone
  title: string
}

export function salesMoneyChip(f: SalesMoneyFacts & { paymentTiming?: string | null }): SalesChip {
  if (f.status === 'void') return { slot: 'money', label: 'Void', tone: 'idle', title: 'This order was cancelled.' }
  if (salesIsPaid(f)) return { slot: 'money', label: 'Paid', tone: 'good', title: 'Somebody recorded the money as arrived.' }
  const paid = Math.max(0, Number(f.paidCents) || 0)
  const total = salesChargeTotal(f)
  if (paid > 0 && total > 0) {
    return {
      slot: 'money',
      label: 'Part paid',
      tone: 'warn',
      title: `${formatCents(paid)} of ${formatCents(total)} has arrived, so ${formatCents(total - paid)} is still owing. The order stays where it is until the rest does.`
    }
  }
  return {
    slot: 'money',
    label: 'Unpaid',
    tone: 'bad',
    title: f.paymentTiming === 'front' ? 'Nothing recorded. This buyer pays up front, so it cannot go on the packing list yet.' : 'Nothing recorded against this order yet.'
  }
}

export function salesShipChip(f: Pick<SalesFacts, 'parcels'>): SalesChip {
  const tracked = f.parcels.filter((p) => String(p.trackingNumber ?? '').trim() !== '').length
  if (tracked === 0) return { slot: 'ship', label: 'Not shipped', tone: 'idle', title: 'No tracking number on any of its parcels.' }
  return {
    slot: 'ship',
    label: 'Shipped',
    tone: 'info',
    title: 'There is a tracking number; the parcel line opens the carrier page.' + (tracked > 1 ? ` This order has ${tracked} parcels.` : '')
  }
}

export function salesTermsChip(f: { paymentTiming: string | null; paidUpFront?: boolean | null }): SalesChip {
  if (f.paymentTiming === 'delivery') return { slot: 'terms', label: 'On delivery', tone: 'info', title: 'The buyer pays when it lands, so it can be packed and sent unpaid.' }
  if (f.paymentTiming === 'front') {
    return {
      slot: 'terms',
      label: f.paidUpFront ? 'Paid up front' : 'Pay up front',
      tone: f.paidUpFront ? 'good' : 'warn',
      title: f.paidUpFront ? 'The money arrived before anything shipped.' : 'Nothing ships until the money is in, unless somebody sends it anyway.'
    }
  }
  return { slot: 'terms', label: 'Terms not set', tone: 'idle', title: 'Nobody has said whether this buyer pays up front or on delivery.' }
}

export const SALES_FILTERS = [
  { id: 'paid', label: 'Paid', hint: 'The money has arrived' },
  { id: 'unpaid', label: 'Unpaid', hint: 'Money is still owed on it' },
  { id: 'unshipped', label: 'Not shipped', hint: 'Nothing out yet, or it ships from several places and one still has to go' },
  { id: 'upfront', label: 'Pays up front', hint: 'The buyer pays before it ships' },
  { id: 'dropship', label: 'Dropship', hint: 'A supplier ships some or all of it direct' },
  { id: 'readyToPack', label: 'Ready to pack', hint: 'Cleared every gate: in hand, and payment says it may go' },
  { id: 'overdue', label: 'Overdue', hint: 'Payment is late' }
] as const

export type SalesFilterId = (typeof SALES_FILTERS)[number]['id']

/** Something still has to go out. */
export function salesHasShippingLeft(f: Pick<SalesFacts, 'parcels' | 'places' | 'shelfLines' | 'shippingDoneAt'>): boolean {
  if (!salesIsShipped(f)) return true
  if (f.places.length <= 1) return false
  return !salesShippingFinished(f)
}

export type SalesFilterFacts = SalesFacts &
  SalesMoneyFacts & {
    readyToPack: boolean
    overdue: boolean
    sourcePoId?: string | null
  }

/** Every active filter must pass (they combine with AND). */
export function salesPassesFilters(f: SalesFilterFacts, active: ReadonlySet<SalesFilterId>): boolean {
  if (active.size === 0) return true
  if (active.has('paid') && !salesIsPaid(f)) return false
  if (active.has('unpaid') && !salesIsOwed(f)) return false
  if (active.has('unshipped') && !salesHasShippingLeft(f)) return false
  if (active.has('upfront') && f.paymentTiming !== 'front') return false
  if (active.has('dropship') && !(f.dropshipUnits > 0 || !!f.sourcePoId)) return false
  if (active.has('readyToPack') && !f.readyToPack) return false
  if (active.has('overdue') && !f.overdue) return false
  return true
}
