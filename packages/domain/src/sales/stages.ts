/**
 * SALES: where an order stands on the board, and why it may or may not move.
 *
 * The stored status says little: draft, invoiced, completed (moved there by
 * hand) or void. The board COLUMN is derived from facts: whether the money is
 * in, whether the goods are in hand, whether it has gone out. Where an order
 * is and whether it is paid are two separate facts, and the card shows both.
 */
import { salesAnyPayment, salesIsPaid } from './money'
import { salesShipCoverage, type SalesPlace, type SalesParcelFact } from './ship'

export const SALES_STATUSES = ['draft', 'invoiced', 'completed', 'void'] as const
export type SalesStatus = (typeof SALES_STATUSES)[number]

export function isSalesStatus(v: unknown): v is SalesStatus {
  return typeof v === 'string' && (SALES_STATUSES as readonly string[]).includes(v)
}

/** The stored moves a person may make. Ready to ship is never stored: the facts decide it. */
export const SALES_TRANSITIONS: Record<SalesStatus, SalesStatus[]> = {
  draft: ['invoiced', 'completed', 'void'],
  invoiced: ['completed', 'void'],
  completed: ['void'],
  void: []
}

export function salesCanMove(from: string, to: string): boolean {
  return isSalesStatus(from) && isSalesStatus(to) && SALES_TRANSITIONS[from].includes(to)
}

export const SALES_COLUMNS = ['draft', 'invoiced', 'ready', 'completed'] as const
export type SalesColumn = (typeof SALES_COLUMNS)[number]

export const SALES_COLUMN_INFO: Record<SalesColumn, { label: string; hint: string }> = {
  draft: { label: 'Draft', hint: 'Being built, not sent to anybody yet' },
  invoiced: { label: 'Invoiced', hint: 'Invoice issued; waiting on the goods or the money' },
  ready: { label: 'Ready to ship', hint: 'In hand and cleared: buy the label and send it' },
  completed: { label: 'Completed', hint: 'Off the bench; the card says whether the money is in' }
}

export interface SalesFacts {
  status: string
  paymentTiming: string | null
  paidAt: string | Date | null
  paidCents: number
  /** Stock units this order sells off our own shelves (product lines only). */
  stockUnits: number
  /** Stock units actually taken off a shelf. */
  drawnUnits: number
  /** Sell units a supplier ships direct. */
  dropshipUnits: number
  itemsInHandAt: string | Date | null
  forceReadyAt: string | Date | null
  shippingDoneAt: string | Date | null
  packReadyAt?: string | Date | null
  places: readonly SalesPlace[]
  parcels: readonly SalesParcelFact[]
  /** Units per line that come off our shelf, in the line's sell unit (for the shelf-in-a-label check). */
  shelfLines: ReadonlyArray<{ lineId: string; quantity: number }>
}

const has = (v: unknown): boolean => v !== null && v !== undefined && String(v).trim() !== ''

/** A parcel with a tracking number is out with a carrier. */
export function salesTrackedParcels(f: Pick<SalesFacts, 'parcels'>): number {
  return f.parcels.filter((p) => has(p.trackingNumber)).length
}

/** A pickup or hand delivery has left too, without a tracking number. */
export function salesHandedOverParcels(f: Pick<SalesFacts, 'parcels'>): number {
  return f.parcels.filter((p) => !has(p.trackingNumber) && p.carrier === 'local').length
}

export function salesIsShipped(f: Pick<SalesFacts, 'parcels'>): boolean {
  return salesTrackedParcels(f) > 0
}

export function salesGoneFromHere(f: Pick<SalesFacts, 'parcels'>): boolean {
  return salesIsShipped(f) || salesHandedOverParcels(f) > 0
}

export function salesCoverageOf(f: Pick<SalesFacts, 'places' | 'parcels' | 'shelfLines'>) {
  return salesShipCoverage({ places: f.places, parcels: f.parcels, shelfLines: f.shelfLines })
}

/** Every place it ships from has a label, or somebody closed shipping out. */
export function salesShippingFinished(f: Pick<SalesFacts, 'shippingDoneAt' | 'places' | 'parcels' | 'shelfLines'>): boolean {
  if (has(f.shippingDoneAt)) return true
  return salesCoverageOf(f).covered
}

/** Units the shelf still owes: sold off it but not taken, because there were not enough. */
export function salesShelfShortfall(f: Pick<SalesFacts, 'stockUnits' | 'drawnUnits'>): number {
  const gap = (Number(f.stockUnits) || 0) - (Number(f.drawnUnits) || 0)
  return gap > 0 ? gap : 0
}

/** Short on the shelf even though somebody said the goods are in hand. */
export function salesBooksShort(f: Pick<SalesFacts, 'stockUnits' | 'drawnUnits' | 'itemsInHandAt'>): number {
  return f.itemsInHandAt ? salesShelfShortfall(f) : 0
}

export function salesBooksShortNote(f: Pick<SalesFacts, 'stockUnits' | 'drawnUnits' | 'itemsInHandAt'>): string | null {
  const short = salesBooksShort(f)
  if (short <= 0) return null
  const u = (n: number) => `${n} ${n === 1 ? 'unit' : 'units'}`
  return (
    `This order sells ${u(Math.max(0, f.stockUnits))} off our own shelves. The shelf has given ${u(Math.max(0, f.drawnUnits))}, ` +
    `so ${u(short)} are still owed. The units it did give are booked; these are the ones beyond them. Receive the rest ` +
    'and they fill this order on their own, or press Take the stock again. Until then those units are missing from ' +
    'inventory and from the cost of this sale.'
  )
}

/** Payment lets it go: on delivery always, otherwise once any money is recorded. */
export function salesPaymentClears(f: Pick<SalesFacts, 'status' | 'paymentTiming' | 'paidAt' | 'paidCents'>): boolean {
  if (f.paymentTiming === 'delivery') return true
  return salesAnyPayment(f)
}

/** Why Ready to ship is closed to it for money reasons, or null. */
export function salesReadyBlockedReason(f: Pick<SalesFacts, 'status' | 'paymentTiming' | 'paidAt' | 'paidCents' | 'forceReadyAt'>): string | null {
  if (f.status === 'void') return 'That order was voided, so it cannot be shipped.'
  if (f.forceReadyAt) return null
  if (f.paymentTiming !== 'front') return null
  if (salesAnyPayment(f)) return null
  return (
    'This buyer pays up front and the money has not arrived, so it cannot go on the packing list yet. ' +
    'Record the payment, or use Send anyway if you are shipping it regardless.'
  )
}

/** The goods are here: nothing short on the shelf and nothing waiting on a supplier, or somebody said so. */
export function salesItemsInHand(f: Pick<SalesFacts, 'stockUnits' | 'drawnUnits' | 'dropshipUnits' | 'itemsInHandAt'>): boolean {
  if (salesShelfShortfall(f) > 0) return !!f.itemsInHandAt
  if ((Number(f.dropshipUnits) || 0) > 0) return !!f.itemsInHandAt
  return true
}

export type SalesFulfillmentStage = 'awaiting_items' | 'ready'

export function salesFulfillmentStage(f: SalesFacts): SalesFulfillmentStage | null {
  if (f.status === 'void') return null
  if (salesIsShipped(f)) return null
  if (f.forceReadyAt) return 'ready'
  if (!salesPaymentClears(f)) return null
  if (!salesItemsInHand(f)) return 'awaiting_items'
  return 'ready'
}

/** The column the card is drawn in. Null = off the board (void). */
export function salesBoardColumn(f: SalesFacts): SalesColumn | null {
  if (f.status === 'void') return null
  const paid = salesIsPaid(f)
  const gone = salesGoneFromHere(f)
  const finished = salesShippingFinished(f)
  if (gone && paid && finished) return 'completed'
  if (f.status === 'completed') return 'completed'
  if (f.status === 'draft') return 'draft'
  const several = f.places.length > 1
  if (several && gone && !finished && salesFulfillmentStage({ ...f, parcels: [] }) === 'ready') return 'ready'
  if (!gone && salesFulfillmentStage(f) === 'ready') return 'ready'
  return 'invoiced'
}

/** Why a card cannot be put in that column, or null when it can. */
export function salesMoveRefusal(f: SalesFacts, to: SalesColumn): string | null {
  const from = salesBoardColumn(f)
  if (from === to) return null
  if (f.status === 'void') return 'That order was voided.'
  if (to === 'invoiced' && from === 'draft') return null
  if (to === 'draft') return 'An order that has been invoiced cannot go back to a draft.'
  if (to === 'completed') return null
  if (to === 'ready') {
    if (f.status === 'draft') return 'This order is still a draft. Issue the invoice first.'
    const stage = salesFulfillmentStage(f)
    if (stage === 'awaiting_items') return 'The goods are not in the building yet.'
    return salesReadyBlockedReason(f) ?? 'This order is not ready to ship yet.'
  }
  return 'That move is not available.'
}

/** A short line on the card saying what it waits on. */
export function salesNextStep(f: SalesFacts): string | null {
  if (salesFulfillmentStage(f) !== 'awaiting_items') return null
  const short = salesShelfShortfall(f)
  if (short > 0) return `${short} short on the shelf`
  return 'Waiting on the supplier'
}

export function salesNextStepDetail(f: SalesFacts): string | null {
  if (salesFulfillmentStage(f) !== 'awaiting_items') return null
  const short = salesShelfShortfall(f)
  if (short > 0) {
    return `${short} unit${short === 1 ? '' : 's'} of this order could not come off the shelf: there was not enough on hand when it saved. Receive the stock and it fills this order, or fill it from somewhere else.`
  }
  return 'Nothing here knows whether the supplier has these in hand, so it waits until somebody says. Tick In hand once they have confirmed.'
}

/** Why Ready to pack cannot be marked, or null. */
export function salesPackReadyRefusal(f: SalesFacts): string | null {
  if (f.status === 'void') return 'This order was voided.'
  if (f.status === 'draft') return 'This order is still a draft. Issue the invoice first; a draft cannot go to Ready to ship.'
  if (!(f.stockUnits > 0)) {
    return (f.dropshipUnits || 0) > 0 ? 'Nothing on this order leaves from our shelf; it all ships from a supplier.' : 'Nothing on this order leaves from our shelf.'
  }
  const column = salesBoardColumn(f)
  if (column === 'ready') return null
  if (column === 'completed') return 'This order is finished: it has gone and been paid for.'
  if (salesBoardColumn({ ...f, forceReadyAt: f.forceReadyAt || 'ready-to-pack' }) !== 'ready') return 'This order has already gone out.'
  return null
}

/** Marking it would move it to Ready to ship by hand. */
export function salesPackReadyMoves(f: SalesFacts): boolean {
  return salesBoardColumn(f) !== 'ready'
}

export function salesIsOnPackList(f: SalesFacts): boolean {
  return !!f.packReadyAt && salesBoardColumn(f) === 'ready'
}

/* ------------------------------------------------------------------------- */
/* LEAVING THE BOARD                                                          */
/* ------------------------------------------------------------------------- */

/** A finished sale stays on the board this many days, then lives in All orders. */
export const SALES_SETTLE_DAYS = 4

const ms = (v: string | Date | null | undefined): number => {
  if (v === null || v === undefined) return NaN
  return v instanceof Date ? v.getTime() : Date.parse(v)
}

/**
 * When the sale finished: the later of the money arriving and the last box
 * leaving. Null until both have happened (and, for an order shipping from
 * several places, until shipping is finished).
 */
export function salesCompletedAt(f: SalesFacts): number | null {
  if (f.status === 'void') return null
  if (!salesIsPaid(f)) return null
  const money = ms(f.paidAt)
  const goneTimes = f.parcels.filter((p) => has(p.trackingNumber) || p.carrier === 'local').map((p) => ms(p.shippedAt)).filter(Number.isFinite)
  if (goneTimes.length === 0 || !Number.isFinite(money)) return null
  let gone = Math.max(...goneTimes)
  if (f.places.length > 1) {
    if (!salesShippingFinished(f)) return null
    const done = ms(f.shippingDoneAt)
    if (Number.isFinite(done)) gone = Math.max(gone, done)
  }
  return Math.max(money, gone)
}

export function salesIsSettled(f: SalesFacts, now: number = Date.now()): boolean {
  const done = salesCompletedAt(f)
  if (done === null) return false
  return now - done >= SALES_SETTLE_DAYS * 86_400_000
}

/** The first time anything left, for the on-delivery clock. */
export function salesFirstShippedAt(f: Pick<SalesFacts, 'parcels' | 'shippingDoneAt'>): number | null {
  const times = f.parcels.filter((p) => has(p.trackingNumber) || p.carrier === 'local').map((p) => ms(p.shippedAt)).filter(Number.isFinite)
  if (times.length > 0) return Math.min(...times)
  const done = ms(f.shippingDoneAt)
  return Number.isFinite(done) ? done : null
}
