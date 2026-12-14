/**
 * SALES: what an order comes to, what is owed on it, and what a payment may be.
 * Every amount is integer cents; quantities are whole numbers.
 */
import { applyBasisPoints, formatCents } from '../money'

/** qty × rate: the suggestion a line starts from. The agreed amount may differ. */
export function salesLineAmount(quantity: number, rateCents: number): number {
  const q = Math.trunc(Number(quantity) || 0)
  const r = Math.trunc(Number(rateCents) || 0)
  return q * r
}

/**
 * Keep a line's rate and amount in step as somebody types. Typing the amount
 * keeps it exactly (it is the agreed figure) and works the rate back from it;
 * typing the quantity or the rate recomputes the amount.
 */
export function salesReconcileLineMoney(
  quantity: number,
  rateCents: number,
  amountCents: number,
  changed: 'quantity' | 'rate' | 'amount'
): { rateCents: number; amountCents: number } {
  const q = Math.trunc(Number(quantity) || 0)
  const r = Math.trunc(Number(rateCents) || 0)
  const a = Math.trunc(Number(amountCents) || 0)
  if (changed === 'amount') {
    if (q === 0) return { rateCents: r, amountCents: a }
    return { rateCents: Math.round(a / q), amountCents: a }
  }
  return { rateCents: r, amountCents: salesLineAmount(q, r) }
}

/** The goods total: the agreed amounts added up. */
export function salesOrderTotal(lines: ReadonlyArray<{ amountCents: number }>): number {
  return lines.reduce((s, l) => s + (Math.trunc(Number(l.amountCents)) || 0), 0)
}

/** How far the stored total is from the lines (stored − lines), or null when they agree. */
export function salesLinesVsTotal(order: { totalCents: number; lines: ReadonlyArray<{ amountCents: number }> }): number | null {
  const gap = (Math.trunc(Number(order.totalCents)) || 0) - salesOrderTotal(order.lines)
  return gap === 0 ? null : gap
}

/** The card fee the workspace charges unless set otherwise: 3% (300 basis points). */
export const SALES_CARD_FEE_BP = 300

export function salesCardFeePercentText(bp: number): string {
  return (Math.trunc(Number(bp) || 0) / 100).toFixed(1)
}

export interface SalesCardFacts {
  allowCard?: boolean | null
  cardFeeBp?: number | null
}

/** The fee rate the order charges, in basis points. */
export function salesCardFeeBpOf(order: SalesCardFacts, fallbackBp: number = SALES_CARD_FEE_BP): number {
  const own = Number(order.cardFeeBp)
  if (order.cardFeeBp !== null && order.cardFeeBp !== undefined && Number.isInteger(own) && own >= 0 && own < 10000) return own
  return fallbackBp
}

/** The card fee on a goods total, when the order offers card payment. Zero otherwise. */
export function salesCardFee(order: SalesCardFacts & { totalCents: number }, fallbackBp: number = SALES_CARD_FEE_BP): number {
  if (order.allowCard !== true) return 0
  const goods = Math.trunc(Number(order.totalCents) || 0)
  if (!(goods > 0)) return 0
  return applyBasisPoints(goods, salesCardFeeBpOf(order, fallbackBp))
}

/** What the buyer is asked for: the goods, plus the card fee when card is allowed. */
export function salesChargeTotal(order: SalesCardFacts & { totalCents: number }, fallbackBp: number = SALES_CARD_FEE_BP): number {
  return (Math.trunc(Number(order.totalCents)) || 0) + salesCardFee(order, fallbackBp)
}

export interface SalesMoneyFacts extends SalesCardFacts {
  status?: string | null
  totalCents: number
  paidAt?: string | Date | null
  /** Money recorded against the order. */
  paidCents?: number | null
}

/** Paid means somebody recorded it settled. */
export function salesIsPaid(o: { paidAt?: string | Date | null; status?: string | null }): boolean {
  if (o.status === 'void') return false
  return !!o.paidAt
}

/** Anything at all recorded against it. */
export function salesAnyPayment(o: { paidAt?: string | Date | null; paidCents?: number | null; status?: string | null }): boolean {
  if (o.status === 'void') return false
  return !!o.paidAt || (Number(o.paidCents) || 0) > 0
}

/** What the sale is worth: its charge total, or nothing when void. */
export function salesValue(o: SalesMoneyFacts): number {
  if (o.status === 'void') return 0
  return salesChargeTotal(o)
}

/** What is still owed. A cent or less left over counts as settled. */
export function salesOwed(o: SalesMoneyFacts): number {
  const value = salesValue(o)
  if (value <= 0) return 0
  if (o.paidAt) return 0
  const owed = value - Math.max(0, Math.trunc(Number(o.paidCents) || 0))
  if (owed <= 1) return 0
  return Math.min(value, owed)
}

export function salesCollected(o: SalesMoneyFacts): number {
  return salesValue(o) - salesOwed(o)
}

export function salesIsOwed(o: SalesMoneyFacts): boolean {
  return salesOwed(o) > 0
}

export interface SalesBoardTotals {
  owedCount: number
  outstandingCents: number
  collectedCents: number
  onBoardCents: number
}

/** The figures above the board: Awaiting payment + Paid = On the board, always. */
export function salesBoardTotals(sales: readonly SalesMoneyFacts[]): SalesBoardTotals {
  let owed = 0
  let value = 0
  let owedCount = 0
  for (const s of sales) {
    const o = salesOwed(s)
    owed += o
    value += salesValue(s)
    if (o > 0) owedCount++
  }
  return { owedCount, outstandingCents: owed, collectedCents: value - owed, onBoardCents: value }
}

export const SALES_PAYMENT_METHODS = ['Cash', 'Zelle', 'Card', 'Bank transfer', 'PayPal', 'Other'] as const
export const SALES_PAYMENT_REFERENCE_MAX = 120

/**
 * Is this payment allowed? More than nothing, and not more than is left of the
 * charge total (a cent of slack for rounding).
 */
export function salesPaymentProblem(input: { amountCents?: number | null; reference?: string | null }, chargeTotalCents: number, alreadyPaidCents = 0): string | null {
  if (input.amountCents !== undefined && input.amountCents !== null) {
    const a = Number(input.amountCents)
    if (!Number.isInteger(a) || a <= 0) return 'A payment has to be more than nothing.'
    const left = chargeTotalCents - alreadyPaidCents
    if (a > left + 1) {
      return alreadyPaidCents > 0
        ? `That is more than the ${formatCents(Math.max(0, left))} still owing on this order. Check the amount.`
        : 'That is more than the order comes to. Check the amount.'
    }
  }
  if ((input.reference ?? '').length > SALES_PAYMENT_REFERENCE_MAX) return 'That reference is too long.'
  return null
}

export interface SalesBalance {
  totalCents: number
  paidCents: number
  outstandingCents: number
  settled: boolean
  partly: boolean
}

/** Where an order's money stands from the payments recorded against it. */
export function salesBalance(chargeTotalCents: number, payments: ReadonlyArray<{ amountCents: number }>): SalesBalance {
  const total = Math.trunc(Number(chargeTotalCents) || 0)
  const paid = payments.reduce((s, p) => s + (Math.trunc(Number(p.amountCents)) || 0), 0)
  const settled = paid >= total - 1
  return { totalCents: total, paidCents: paid, outstandingCents: settled ? 0 : Math.max(0, total - paid), settled, partly: paid > 0 && !settled }
}

/** "Mark paid…" / "Mark not paid" / nothing, and why. */
export interface SalesPaidAction {
  id: 'record' | 'withdraw' | 'none'
  label: string
  title: string
  detail: string
}

export function salesPaidAction(o: { status: string; paidAt?: string | Date | null; paymentTiming?: string | null }): SalesPaidAction {
  if (o.status === 'void') return { id: 'none', label: '', title: 'This order was voided, so it can neither owe nor be paid.', detail: '' }
  if (o.paidAt) {
    return {
      id: 'withdraw',
      label: 'Mark not paid',
      title: 'Withdraws the payments recorded here. Nothing is refunded; it only changes what the board says. The order keeps its place on the packing list.',
      detail: ''
    }
  }
  return {
    id: 'record',
    label: 'Mark paid…',
    title:
      o.paymentTiming === 'front'
        ? 'This buyer pays up front and nothing is recorded yet. Records the money and releases it to the packing list.'
        : 'Records that the money arrived, with how it was paid.',
    detail:
      o.paymentTiming === 'front'
        ? 'This buyer pays up front, so recording the money is what lets it be picked.'
        : o.paymentTiming === 'delivery'
          ? 'This buyer pays on delivery, so it was never held for the money.'
          : 'Nobody has said whether this buyer pays up front or on delivery.'
  }
}
