/**
 * PURCHASE ORDER STAGES, COLUMNS AND MOVES (RM's shared/purchaseOrders.ts).
 *
 * An order has one STAGE (ordered, paid, received, cancelled). The board's
 * COLUMN is derived from the stage plus two dates, the paid date and the
 * received date, so it can never disagree with them:
 *
 *   cancelled              -> Completed (with a Cancelled chip)
 *   paid AND received      -> Completed
 *   paid, not received     -> Paid
 *   otherwise              -> the stage itself (Ordered or Received)
 *
 * Received is drawn before Paid because that is the usual order of events:
 * stock lands, then the invoice is settled. Nothing is dragged into
 * Completed; an order gets there by being paid and received, or cancelled.
 */

export type PoStatus = 'ordered' | 'paid' | 'received' | 'cancelled'
export const PO_STATUSES: readonly PoStatus[] = ['ordered', 'paid', 'received', 'cancelled']

export type PoColumn = 'ordered' | 'received' | 'paid' | 'completed'

export const PO_COLUMNS: ReadonlyArray<{ id: PoColumn; label: string }> = [
  { id: 'ordered', label: 'Ordered' },
  { id: 'received', label: 'Received' },
  { id: 'paid', label: 'Paid' },
  { id: 'completed', label: 'Completed' }
]

export const PO_STATUS_LABELS: Record<PoStatus, string> = {
  ordered: 'Ordered',
  paid: 'Paid',
  received: 'Received',
  cancelled: 'Cancelled'
}

export function isPoStatus(value: unknown): value is PoStatus {
  return typeof value === 'string' && (PO_STATUSES as readonly string[]).includes(value)
}

/**
 * Allowed moves. Cancel is reachable from every live stage (a buy checked in
 * by mistake has to be undoable); received goes back to ordered or paid by
 * handing the stock back; cancelled reopens to ordered only, because the
 * cancel handed every received unit back.
 */
export const PO_TRANSITIONS: Record<PoStatus, readonly PoStatus[]> = {
  ordered: ['paid', 'received', 'cancelled'],
  paid: ['ordered', 'received', 'cancelled'],
  received: ['ordered', 'paid', 'cancelled'],
  cancelled: ['ordered']
}

export function poCanTransition(from: PoStatus, to: PoStatus): boolean {
  return PO_TRANSITIONS[from]?.includes(to) ?? false
}

/** The stage a card dropped on this column moves to; null where the column takes no drops (Completed). */
export function poColumnStatus(column: PoColumn): PoStatus | null {
  return column === 'completed' ? null : column
}

export interface PoDates {
  status: PoStatus | string
  paidAt?: string | null
  receivedAt?: string | null
  cancelledAt?: string | null
}

export function poColumnOf(po: PoDates): PoColumn {
  if (po.status === 'cancelled') return 'completed'
  if (po.paidAt && po.receivedAt) return 'completed'
  if (po.paidAt) return 'paid'
  return po.status === 'received' ? 'received' : po.status === 'paid' ? 'paid' : 'ordered'
}

/** Has the supplier been paid? The paid DATE answers, never the column. */
export function poIsPaid(po: { paidAt?: string | null }): boolean {
  return !!po.paidAt
}

/** Is money still owed, whatever stage it stands in? A cancelled order owes nothing. */
export function poIsOwed(po: PoDates): boolean {
  if (po.status === 'cancelled') return false
  return !poIsPaid(po)
}

/**
 * What is still owed, in cents. A cent is settled (totals are restated from
 * parts that each round), the same slack the paid stamp uses.
 */
export function poOwedCents(po: PoDates & { totalCents: number; amountPaidCents?: number | null }): number {
  if (po.status === 'cancelled') return 0
  const owed = (po.totalCents || 0) - (po.amountPaidCents ?? 0)
  return owed <= 1 ? 0 : owed
}

/** The same, summed, so no screen adds these up its own way. */
export function poOwedSumCents(pos: ReadonlyArray<PoDates & { totalCents: number; amountPaidCents?: number | null }>): number {
  return pos.reduce((n, p) => n + poOwedCents(p), 0)
}

/** When the order stopped being live work: the later of paid and received, or the cancel date. */
export function poCompletedAt(po: PoDates): string | null {
  if (po.status === 'cancelled') return po.cancelledAt ?? null
  if (po.paidAt && po.receivedAt) return Date.parse(po.paidAt) >= Date.parse(po.receivedAt) ? po.paidAt : po.receivedAt
  return null
}

/** A finished order sits in Completed for three days (clears an ordinary weekend), then goes to history. */
export const PO_SETTLE_DAYS = 3

/** Finished with: off the board and into history. Derived from the dates, never stored. */
export function poIsSettled(po: PoDates, now: number = Date.now()): boolean {
  const done = poCompletedAt(po)
  if (!done) return false
  const at = Date.parse(done)
  if (!Number.isFinite(at)) return false
  return now - at >= PO_SETTLE_DAYS * 24 * 60 * 60 * 1000
}

/** What the card's move buttons say. */
export const PO_MOVE_LABEL: Record<PoStatus, string> = {
  ordered: 'Reopen',
  paid: 'Move to Paid',
  received: 'Receive',
  cancelled: 'Cancel'
}

// ---------------------------------------------------------------------------
// Closed to new sales (the drop-ship seam)
// ---------------------------------------------------------------------------

export type PoClosedWhy = 'cancelled' | 'completed'

/**
 * Is this order closed to NEW sales, and why? Cancelled, or paid AND received
 * (the Completed column). A sale already tied to it keeps its tie; this only
 * stops a new one.
 */
export function poClosedWhy(po: PoDates): PoClosedWhy | null {
  if (po.status === 'cancelled') return 'cancelled'
  if (po.paidAt && po.receivedAt) return 'completed'
  return null
}

export function poClosedRefusal(poNumber: string, po: PoDates): string | null {
  const number = (poNumber ?? '').trim() || 'That purchase order'
  switch (poClosedWhy(po)) {
    case 'cancelled':
      return `${number} was cancelled, so nothing on it is being bought.`
    case 'completed':
      return `${number} is completed (received and paid), so it can't be tied to a sales order any more.`
    default:
      return null
  }
}

// ---------------------------------------------------------------------------
// Order kind: stock, drop-ship or mixed (derived from where units go)
// ---------------------------------------------------------------------------

export type PoOrderKind = 'stock' | 'drop' | 'mixed'

/** Never stored: a stored flag would drift the first time a line's destination changed. */
export function poOrderKindOf(receivableUnits: number, dropUnits: number, headerIsDrop: boolean): PoOrderKind {
  if (receivableUnits <= 0 && dropUnits <= 0) return headerIsDrop ? 'drop' : 'stock'
  if (dropUnits <= 0) return 'stock'
  if (receivableUnits <= 0) return 'drop'
  return 'mixed'
}

/** PO-1001 reads Drop-1001 when nothing on it comes to us. Display only; the stored number is one series. */
export function poDisplayNumber(poNumber: string, kind: PoOrderKind): string {
  if (kind !== 'drop') return poNumber
  return poNumber.startsWith('PO-') ? 'Drop-' + poNumber.slice(3) : poNumber
}

/** "Label provided by buyer": offered on an order with boxes coming to us. */
export const PO_BUYER_LABEL_ADVICE = 'We send the supplier the shipping label for this order. Make it, add the tracking under Parcels and send it to them.'
export const PO_BUYER_LABEL_ON_EVENT = 'Label provided by buyer — we send the supplier the label'
export const PO_BUYER_LABEL_OFF_EVENT = 'No longer on our label — the supplier ships it on their own'

export function poBuyerLabelRefusal(po: { orderKind: PoOrderKind; status: string }): string | null {
  if (po.status === 'cancelled') return 'That order was cancelled.'
  if (po.orderKind === 'drop') return 'Nothing on this order comes to us — the supplier ships it straight to the customer.'
  return null
}
