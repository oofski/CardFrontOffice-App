import { formatCents, parseMoneyToCents, type Cents } from '../money'
import { invProrateCents } from '../inventory/costs'

/**
 * A PURCHASE ORDER'S MONEY, IN WHOLE CENTS (RM's poMoney.ts and poCostLink.ts).
 *
 *   total = Σ lines + freight + adjustments
 *
 * A line is its unit price (per STOCK unit: per case for a case product)
 * shared exactly over the units it holds, so 30 boxes of a 12-box case at
 * $750.00 a case is $1,875.00 and nothing is lost to rounding. Freight is
 * what the supplier charged to bring the goods: it is in the total and NOT in
 * the stock's cost (each unit is costed at its line price). An adjustment is
 * money that bought no goods: on the whole order it changes the total only;
 * on some units of a line it changes what those units cost on the shelf too.
 *
 * A missing shipping figure is not a zero: null means nobody has said, 0
 * means the supplier did not charge.
 */

/** A line's money: its price per stock unit over the units ordered. */
export function poLineTotalCents(quantityUnits: number, unitPriceCents: Cents, unitsPerStockUnit: number): Cents {
  const per = Math.max(1, Math.trunc(unitsPerStockUnit) || 1)
  const q = Math.max(0, Math.trunc(quantityUnits) || 0)
  const price = Math.max(0, Math.trunc(unitPriceCents) || 0)
  return invProrateCents(price, q, per)
}

/**
 * What `units` arriving cost when `before` of the line's `lineUnits` are
 * already in: the line's total shared out in receipt order, so every receipt
 * of a fully received line adds back to the line total to the cent.
 */
export function poReceiptCostCents(lineTotalCents: Cents, lineUnits: number, before: number, units: number): Cents {
  if (lineUnits <= 0 || units <= 0) return 0
  const at = (n: number): Cents => invProrateCents(lineTotalCents, Math.min(Math.max(0, n), lineUnits), lineUnits)
  return at(before + units) - at(before)
}

/**
 * A case adjustment's share for `units` of the `adjUnits` it covers, when
 * `carved` of them already carry it (telescoping, like receipt costs).
 */
export function poAdjustmentShareCents(adjAmountCents: Cents, adjUnits: number, carved: number, units: number): Cents {
  if (adjUnits <= 0 || units <= 0) return 0
  const at = (n: number): Cents => invProrateCents(adjAmountCents, Math.min(Math.max(0, n), adjUnits), adjUnits)
  return at(carved + units) - at(carved)
}

export interface PoMoneyFacts {
  totalCents: Cents
  shippingCostCents?: Cents | null
  adjustmentsCents?: Cents
}

export interface PoMoneySplit {
  goodsCents: Cents
  shippingCents: Cents | null
  adjustmentsCents: Cents
  totalCents: Cents
}

/** The total taken apart: the three parts add up to the stored total exactly. */
export function poMoneySplit(po: PoMoneyFacts): PoMoneySplit {
  const shipping = po.shippingCostCents ?? null
  const adj = po.adjustmentsCents ?? 0
  return { goodsCents: po.totalCents - (shipping ?? 0) - adj, shippingCents: shipping, adjustmentsCents: adj, totalCents: po.totalCents }
}

/** Worth breaking the total apart? Only when there is freight (zero included) or an adjustment. */
export function poNeedsSplit(po: PoMoneyFacts): boolean {
  return (po.shippingCostCents ?? null) !== null || (po.adjustmentsCents ?? 0) !== 0
}

/** "$1,400.00 product + $100.00 shipping − $50.00 adjustment", or null when there is nothing to explain. */
export function poSplitLabel(po: PoMoneyFacts, money: (c: Cents) => string = (c) => formatCents(c)): string | null {
  if (!poNeedsSplit(po)) return null
  const s = poMoneySplit(po)
  let out = `${money(s.goodsCents)} product`
  if (s.shippingCents !== null) out += ` + ${money(s.shippingCents)} shipping`
  if (s.adjustmentsCents > 0) out += ` + ${money(s.adjustmentsCents)} adjustment`
  if (s.adjustmentsCents < 0) out += ` − ${money(Math.abs(s.adjustmentsCents))} adjustment`
  return out
}

/** Σ lines + freight + adjustments. */
export function poTotalCents(lineTotals: readonly Cents[], shippingCostCents: Cents | null | undefined, adjustments: readonly Cents[]): Cents {
  const goods = lineTotals.reduce((n, c) => n + c, 0)
  const adj = adjustments.reduce((n, c) => n + c, 0)
  return goods + Math.max(0, shippingCostCents ?? 0) + adj
}

export type PoFreightInput = { ok: true; value: Cents | null } | { ok: false; error: string }

/** What somebody typed in a shipping box: empty clears it (nobody has said); a negative is refused, not coerced. */
export function poParseFreightInput(raw: string): PoFreightInput {
  const text = String(raw ?? '').trim()
  if (text === '') return { ok: true, value: null }
  const c = parseMoneyToCents(text)
  if (c === null || c < 0) return { ok: false, error: 'Shipping has to be a number, and not a negative one.' }
  return { ok: true, value: c }
}

/** Do the payments cover the total? A cent of rounding is settled. */
export function poPaymentsCover(paidCents: Cents, totalCents: Cents): boolean {
  return paidCents >= totalCents - 1
}

/** What is left to pay, never below zero. */
export function poBalanceCents(totalCents: Cents, paidCents: Cents): Cents {
  const left = totalCents - paidCents
  return left <= 1 ? 0 : left
}

/**
 * WHEN A CHANGE TO THE TOTAL MOVES THE PAID MARK (RM's restatePaidForTotal).
 *
 *   - A paid order whose total goes UP is owed the difference: the mark
 *     comes off when the payments covered the old total and no longer cover
 *     the new one. An order in the Paid stage goes back to Ordered.
 *   - Undoing that change marks it paid again by itself, but only when the
 *     latest paid-mark event was the app's own "No longer marked paid".
 *   - Otherwise a change to the total never marks an order paid.
 *   - A cancelled order keeps its paid date whatever happens.
 */
export const PO_UNMARKED_PREFIX = 'No longer marked paid'

export type PoRestatePaid =
  | { action: 'none' }
  | { action: 'unmark'; backToOrdered: boolean; detail: string }
  | { action: 'remark'; backToPaid: boolean; detail: string }

export function poRestatePaid(args: {
  status: string
  paid: boolean
  wasCents: Cents
  nowCents: Cents
  paidCents: Cents
  /** The latest paid-mark event that is not a payment: its detail, and the stage move it made. */
  lastMarkEvent?: { kind: string; detail: string | null; fromStage: string | null; toStage: string | null } | null
}): PoRestatePaid {
  const { status, paid, wasCents, nowCents, paidCents } = args
  if (status === 'cancelled' || nowCents === wasCents) return { action: 'none' }
  const usd = (c: Cents): string => formatCents(c)
  if (paid) {
    const covered = paidCents >= wasCents - 1 && paidCents > 0
    if (!(nowCents > wasCents && covered && paidCents < nowCents - 1)) return { action: 'none' }
    const backToOrdered = status === 'paid'
    return {
      action: 'unmark',
      backToOrdered,
      detail:
        `${PO_UNMARKED_PREFIX} — the order now comes to ${usd(nowCents)}, ${usd(nowCents - paidCents)} more than the ${usd(paidCents)} paid` +
        `${backToOrdered ? ', so it moves back from Paid to Ordered' : ''}. Paying the difference marks it paid again.`
    }
  }
  if (!(nowCents < wasCents && nowCents > 0 && paidCents > 0 && paidCents >= nowCents - 1)) return { action: 'none' }
  const last = args.lastMarkEvent
  if (!last || last.kind !== 'unpaid' || !String(last.detail ?? '').startsWith(PO_UNMARKED_PREFIX)) return { action: 'none' }
  const backToPaid = last.fromStage === 'paid' && last.toStage === 'ordered' && status === 'ordered'
  return {
    action: 'remark',
    backToPaid,
    detail: `Marked paid again — the order is back to ${usd(nowCents)}, which the payments cover${backToPaid ? ', so it moves back to Paid' : ''}.`
  }
}

/** A price per stock unit as a price per box, for a case of `boxesPerCase` (display: "or a box"). */
export function poBoxPriceFromCase(casePriceCents: Cents, boxesPerCase: number): Cents | null {
  if (!(boxesPerCase > 1)) return null
  return invProrateCents(casePriceCents, 1, boxesPerCase)
}

/** A box price typed in, as the case price it implies. */
export function poCasePriceFromBox(boxPriceCents: Cents, boxesPerCase: number): Cents | null {
  if (!(boxesPerCase > 1)) return null
  return boxPriceCents * boxesPerCase
}

// ---------------------------------------------------------------------------
// What units of a line cost on the shelf
// ---------------------------------------------------------------------------

/**
 * A line's cost basis: its goods money, and the case adjustments on it. A
 * case adjustment sits on the line's LAST units in the order they are
 * received (the first ones in are usually on the shelf, priced, by the time a
 * supplier credits a damaged case), so adding one to a part-received line
 * reaches the units still to come before it reaches any already in.
 */
export interface PoLineCostBasis {
  lineTotalCents: Cents
  lineUnits: number
  adjustments: ReadonlyArray<{ amountCents: Cents; units: number }>
}

/** Units [start, start + count) of a line, costed exactly: slices of the same line always add up to its total. */
export function poRangeCostCents(b: PoLineCostBasis, start: number, count: number): Cents {
  if (count <= 0) return 0
  let cost = poReceiptCostCents(b.lineTotalCents, b.lineUnits, start, count)
  for (const a of b.adjustments) {
    const units = Math.min(Math.max(0, a.units), b.lineUnits)
    if (units <= 0) continue
    const offset = b.lineUnits - units
    const from = Math.min(Math.max(0, start - offset), units)
    const to = Math.min(Math.max(0, start + count - offset), units)
    if (to > from) cost += poAdjustmentShareCents(a.amountCents, units, from, to - from)
  }
  return cost
}

/** The whole basis (price plus every adjustment). */
export function poLineBasisCents(b: PoLineCostBasis): Cents {
  return b.lineTotalCents + b.adjustments.reduce((n, a) => n + a.amountCents, 0)
}

/** Null when no stock unit of the line would cost less than nothing; otherwise why. */
export function poLineCostRefusal(b: PoLineCostBasis, unitsPerStockUnit: number, productName: string): string | null {
  const per = Math.max(1, Math.trunc(unitsPerStockUnit) || 1)
  for (let at = 0; at < b.lineUnits; at += per) {
    if (poRangeCostCents(b, at, Math.min(per, b.lineUnits - at)) < 0) {
      return `That takes more off a case of ${productName} than it cost. Put the rest on the whole order instead.`
    }
  }
  return null
}
