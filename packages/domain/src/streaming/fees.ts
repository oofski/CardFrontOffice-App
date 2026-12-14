import { isBusinessDate } from '../time'

/**
 * WHATNOT'S FEES, worked out from what was paid out. A sale row in the ledger
 * carries the payout (item + shipping - commission - processing), never the
 * price the buyer saw, so the gross and the fees are recovered by inverting
 * Whatnot's order arithmetic. Ported from RM; rates are stored as integer
 * parts per million (8% = 80000) so nothing about a rate is a float on disk.
 */

export const STREAM_PPM = 1_000_000

export interface StreamFeeRates {
  commissionPpm: number
  taxPpm: number
  processingPpm: number
  processingFlatCents: number
  shippingCents: number
}

export const STREAM_DEFAULT_FEE_RATES: StreamFeeRates = {
  commissionPpm: 80_000,
  taxPpm: 51_800,
  processingPpm: 29_000,
  processingFlatCents: 30,
  shippingCents: 0
}

export const STREAM_COMMISSION_MAX_PPM = 500_000
export const STREAM_TAX_MAX_PPM = 250_000
export const STREAM_PROCESSING_MAX_PPM = 250_000
export const STREAM_PROCESSING_FLAT_MAX_CENTS = 500

const ppmOf = (cents: number, ppm: number): number => Math.round((cents * ppm) / STREAM_PPM)

export interface StreamWhatnotOrder {
  itemCents: number
  shippingCents: number
  commissionCents: number
  taxCents: number
  orderTotalCents: number
  processingCents: number
  payoutCents: number
}

/** Whatnot's order arithmetic, forward: commission on the item, tax on item+shipping, processing on the order total. */
export function streamWhatnotOrder(itemCents: number, r: StreamFeeRates): StreamWhatnotOrder {
  const item = Number.isFinite(itemCents) ? Math.round(itemCents) : 0
  const shipping = r.shippingCents
  const commissionCents = ppmOf(item, r.commissionPpm)
  const taxCents = ppmOf(item + shipping, r.taxPpm)
  const orderTotalCents = item + shipping + taxCents
  const processingCents = ppmOf(orderTotalCents, r.processingPpm) + r.processingFlatCents
  return { itemCents: item, shippingCents: shipping, commissionCents, taxCents, orderTotalCents, processingCents, payoutCents: item + shipping - commissionCents - processingCents }
}

/** How far either side of the closed-form guess the search looks for an exact item price. */
const PAYOUT_SEARCH_CENTS = 5

/** The item price that pays out exactly this, or the nearest if rounding leaves a gap. */
export function streamItemPriceFromPayout(payoutCents: number, r: StreamFeeRates): { itemCents: number | null; nearestCents: number } {
  const payout = Math.round(payoutCents)
  const commission = r.commissionPpm / STREAM_PPM
  const tax = r.taxPpm / STREAM_PPM
  const processing = r.processingPpm / STREAM_PPM
  const k = processing * (1 + tax)
  const divisor = 1 - commission - k
  if (!(divisor > 0)) return { itemCents: null, nearestCents: payout }
  const start = Math.round((payout + r.processingFlatCents - r.shippingCents * (1 - k)) / divisor)
  let nearest = 0
  let bestMiss = Number.POSITIVE_INFINITY
  for (let d = 0; d <= PAYOUT_SEARCH_CENTS; d++) {
    for (const candidate of d === 0 ? [start] : [start - d, start + d]) {
      if (candidate < 0) continue
      const miss = payout - streamWhatnotOrder(candidate, r).payoutCents
      if (miss === 0) return { itemCents: candidate, nearestCents: candidate }
      if (Math.abs(miss) < bestMiss) {
        bestMiss = Math.abs(miss)
        nearest = candidate
      }
    }
  }
  return { itemCents: null, nearestCents: nearest }
}

export interface StreamSaleFee {
  netCents: number
  grossCents: number
  /** Negative: money Whatnot kept. */
  commissionCents: number
  processingCents: number
  exact: boolean
}

/** One sale's gross and fees from its payout. A zero or negative row carries no fee. */
export function streamDeriveSaleFee(netCents: number, r: StreamFeeRates): StreamSaleFee {
  const net = Math.round(netCents)
  if (net <= 0) return { netCents: net, grossCents: net, commissionCents: 0, processingCents: 0, exact: true }
  const inv = streamItemPriceFromPayout(net, r)
  const order = streamWhatnotOrder(inv.itemCents ?? inv.nearestCents, r)
  return { netCents: net, grossCents: net + order.commissionCents + order.processingCents, commissionCents: -order.commissionCents, processingCents: -order.processingCents, exact: inv.itemCents !== null }
}

export interface StreamFeeTotals {
  saleCount: number
  netCents: number
  grossCents: number
  commissionCents: number
  processingCents: number
  /** commission + processing, negative. */
  feesCents: number
  unresolved: number
}

export function streamComputeFees(rows: ReadonlyArray<{ netCents: number; rates: StreamFeeRates }>): StreamFeeTotals {
  const out: StreamFeeTotals = { saleCount: rows.length, netCents: 0, grossCents: 0, commissionCents: 0, processingCents: 0, feesCents: 0, unresolved: 0 }
  for (const row of rows) {
    const fee = streamDeriveSaleFee(row.netCents, row.rates)
    out.netCents += fee.netCents
    out.grossCents += fee.grossCents
    out.commissionCents += fee.commissionCents
    out.processingCents += fee.processingCents
    if (!fee.exact) out.unresolved += 1
  }
  out.feesCents = out.commissionCents + out.processingCents
  return out
}

// ---------------------------------------------------------------------------
// Fee periods: the rates in force over a range of days
// ---------------------------------------------------------------------------

export type StreamRateScope = 'all' | 'break_spots' | 'whole_products'

export const STREAM_RATE_SCOPES: ReadonlyArray<{ key: StreamRateScope; label: string; hint: string }> = [
  { key: 'all', label: 'Everything', hint: 'Break spots and whole products alike.' },
  { key: 'break_spots', label: 'Break spots', hint: 'Spots sold out of a break.' },
  { key: 'whole_products', label: 'Whole products', hint: 'Sealed boxes and cases sold outright.' }
]

export function streamScopeForBucket(bucket: string): StreamRateScope {
  return bucket === 'product_sale' ? 'whole_products' : 'break_spots'
}

export interface StreamFeePeriod {
  id: string
  fromDate: string
  toDate: string | null
  commissionPpm: number
  taxPpm: number
  processingPpm: number
  processingFlatCents: number
  scope: StreamRateScope
  note: string
}

const OPEN_ENDED = '9999-12-31'

export function streamFeePeriodCovers(p: Pick<StreamFeePeriod, 'fromDate' | 'toDate'>, day: string): boolean {
  return day >= p.fromDate && day <= (p.toDate ?? OPEN_ENDED)
}

/** The period that prices this day: a scoped one beats a general one. */
export function streamCoveringFeePeriod(periods: readonly StreamFeePeriod[], day: string, scope: StreamRateScope = 'all'): StreamFeePeriod | null {
  let general: StreamFeePeriod | null = null
  for (const p of periods) {
    if (!streamFeePeriodCovers(p, day)) continue
    if (p.scope !== 'all' && p.scope !== scope) continue
    if (p.scope !== 'all') return p
    if (general === null) general = p
  }
  return general
}

export function streamEffectiveFeeRates(periods: readonly StreamFeePeriod[], day: string, scope: StreamRateScope = 'all'): StreamFeeRates {
  const p = streamCoveringFeePeriod(periods, day, scope)
  if (!p) return STREAM_DEFAULT_FEE_RATES
  return { commissionPpm: p.commissionPpm, taxPpm: p.taxPpm, processingPpm: p.processingPpm, processingFlatCents: p.processingFlatCents, shippingCents: 0 }
}

/** Another period of the same scope that shares a day with this one. */
export function streamOverlappingFeePeriod(periods: readonly StreamFeePeriod[], c: { fromDate: string; toDate: string | null; scope: StreamRateScope }, ignoreId?: string): StreamFeePeriod | null {
  const to = c.toDate ?? OPEN_ENDED
  for (const p of periods) {
    if (ignoreId && p.id === ignoreId) continue
    if (p.scope !== c.scope) continue
    if (c.fromDate <= (p.toDate ?? OPEN_ENDED) && to >= p.fromDate) return p
  }
  return null
}

export interface StreamFeePeriodInput {
  fromDate: string
  toDate: string | null
  commissionPpm: number
  taxPpm: number
  processingPpm: number
  processingFlatCents: number
  scope: StreamRateScope
}

const pct = (ppm: number): string => `${(ppm / 10_000).toFixed(2)}%`

export function streamValidateFeePeriod(input: StreamFeePeriodInput): string | null {
  if (!isBusinessDate(input.fromDate)) return 'The start date is not a real date.'
  if (input.toDate !== null && !isBusinessDate(input.toDate)) return 'The end date is not a real date.'
  if (input.toDate !== null && input.toDate < input.fromDate) return 'The end date is before the start date.'
  if (!STREAM_RATE_SCOPES.some((s) => s.key === input.scope)) return 'That is not something a rate can apply to.'
  const band = (v: number, hi: number, what: string): string | null =>
    !Number.isInteger(v) || v < 0 || v > hi ? `A ${what} of ${pct(v)} is outside the 0–${pct(hi)} this app will accept.` : null
  const bad =
    band(input.commissionPpm, STREAM_COMMISSION_MAX_PPM, 'commission') ??
    band(input.taxPpm, STREAM_TAX_MAX_PPM, 'tax rate') ??
    band(input.processingPpm, STREAM_PROCESSING_MAX_PPM, 'processing rate')
  if (bad) return bad
  if (!Number.isInteger(input.processingFlatCents) || input.processingFlatCents < 0 || input.processingFlatCents > STREAM_PROCESSING_FLAT_MAX_CENTS) {
    return `A flat processing charge must be between 0 and ${STREAM_PROCESSING_FLAT_MAX_CENTS} cents.`
  }
  const divisor = STREAM_PPM - input.commissionPpm - (input.processingPpm * (STREAM_PPM + input.taxPpm)) / STREAM_PPM
  if (!(divisor > 0)) return 'Those rates add up to the whole of a sale — there would be nothing left to pay out.'
  return null
}

/** "8.00%" from 80000. For screens. */
export function streamPpmPercent(ppm: number): string {
  return pct(ppm)
}

/** "8" or "8.5" (percent) to parts per million; null when unreadable. Exact: no float is stored. */
export function streamPercentToPpm(text: string): number | null {
  const m = /^\s*(\d{1,3})(?:\.(\d{0,4}))?\s*%?\s*$/.exec(text || '')
  if (!m) return null
  const whole = Number(m[1])
  const frac = Number(((m[2] ?? '') + '0000').slice(0, 4))
  return whole * 10_000 + frac
}
