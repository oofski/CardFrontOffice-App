import type { Cents } from '../money'
import { invUnitsPerStockUnit, type InvProductUnits } from './units'

/**
 * COST OF STOCK, IN WHOLE CENTS.
 *
 * RM kept a per-unit cost to four decimals so that a blended average times a
 * count came out near the truth. Here a cost layer carries its TOTAL cost in
 * cents, and a slice of it is the exact share: a $1,000.00 case counted as 12
 * boxes gives eleven boxes at $83.33 or $83.34 between them and the twelfth the
 * rest, and the twelve add back to $1,000.00 to the cent. Totals are always
 * sums of slices, never a count times an average (RM's rule too).
 */

/** round(total * part / whole), half away from zero, exactly (BigInt underneath). */
export function invProrateCents(total: Cents, part: number, whole: number): Cents {
  if (!Number.isSafeInteger(total) || !Number.isSafeInteger(part) || !Number.isSafeInteger(whole)) throw new Error('integer inputs only')
  if (whole <= 0) throw new Error('cannot share out over nothing')
  if (part === whole) return total
  if (part === 0) return 0
  const num = BigInt(total) * BigInt(part)
  const den = BigInt(whole)
  const q = num / den
  const r = num % den
  const twice = (r < 0n ? -r : r) * 2n
  const bump = twice >= den ? (num < 0n ? -1n : 1n) : 0n
  return Number(q + bump)
}

/** The cost of taking `take` units off a layer holding `remaining` units worth `costRemaining`. */
export function invSliceCost(costRemaining: Cents, remaining: number, take: number): Cents {
  if (take >= remaining) return costRemaining
  return invProrateCents(costRemaining, take, remaining)
}

/** Total cost of `units` bought at `unitCostCents` each, or exactly `totalCostCents`. */
export function invReceiptCost(units: number, unitCostCents: Cents | null | undefined, totalCostCents?: Cents | null): Cents {
  if (totalCostCents !== null && totalCostCents !== undefined) return totalCostCents
  return (unitCostCents ?? 0) * units
}

/** A per-stock-unit price (a case's high bid) as the value of `units` counted units. */
export function invValueOfUnits(p: InvProductUnits, perStockUnitCents: Cents, units: number): Cents {
  return invProrateCents(perStockUnitCents * 1, units, invUnitsPerStockUnit(p))
}

/** The average cost of one stock unit (a case, a box) given what `units` cost in total. Rounded to the cent; display and fallback only. */
export function invAvgStockUnitCost(p: InvProductUnits, totalCents: Cents, units: number): Cents {
  if (units <= 0) return 0
  return invProrateCents(totalCents, invUnitsPerStockUnit(p), units)
}

/**
 * Spread % as RM shows it: one decimal, a sign on every value ("+12.4%",
 * "−3.1%", "0.0%"), measured against cost. Null when there is no cost to
 * measure against.
 */
export function invSpreadPercent(spreadCents: Cents, costCents: Cents): string | null {
  if (!(costCents > 0)) return null
  const tenths = Math.round((spreadCents * 1000) / costCents)
  const sign = tenths > 0 ? '+' : tenths < 0 ? '−' : ''
  const abs = Math.abs(tenths)
  return `${sign}${Math.trunc(abs / 10)}.${abs % 10}%`
}

export interface InvValuationInput {
  units: number
  /** Total cost of the units, from the layers. */
  costCents: Cents
  /** Units whose layers carry no cost (a $0.00 layer). */
  uncostedUnits: number
  highBidCents: Cents | null
}

export interface InvValuation {
  /** Market value of the costed units: high bid × units, or cost when nobody has set a bid. */
  marketCents: Cents
  costCents: Cents
  spreadCents: Cents
  /** Market value of stock with no cost recorded, left out of market and spread (RM since 0.0.405). */
  uncostedMarketCents: Cents
}

/**
 * Market value, cost and spread for one product. Stock with no cost is left out
 * of value and spread but still counted; an unpriced product is valued at cost
 * so it adds nothing to the spread.
 */
export function invValuation(p: InvProductUnits, v: InvValuationInput): InvValuation {
  const costedUnits = Math.max(0, v.units - v.uncostedUnits)
  const priced = v.highBidCents !== null && v.highBidCents > 0
  const marketCents = priced ? invValueOfUnits(p, v.highBidCents!, costedUnits) : v.costCents
  const uncostedMarketCents = priced ? invValueOfUnits(p, v.highBidCents!, Math.max(0, v.uncostedUnits)) : 0
  return { marketCents, costCents: v.costCents, spreadCents: marketCents - v.costCents, uncostedMarketCents }
}
