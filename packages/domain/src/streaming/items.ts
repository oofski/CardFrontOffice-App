import { invBoxesPerCase, invUnitsPerStockUnit, type InvProductUnits } from '../inventory/units'
import type { StreamBreakRow } from './breakPnl'

/**
 * WHAT WAS BROKEN OR GIVEN AWAY ON A SHOW. Quantities are whole units of the
 * product's count (boxes of a case product that knows its boxes per case,
 * otherwise the product's own unit). Cost is the FIFO cost the stock service
 * charged, in cents, or, for a reconciliation with no stock to take, the
 * price entered per stock unit.
 */

export const STREAM_ITEM_KINDS = ['break', 'giveaway'] as const
export type StreamItemKindKey = (typeof STREAM_ITEM_KINDS)[number]

export const STREAM_RECIPIENT_MAX = 80
export const STREAM_ITEM_NOTE_MAX = 300
export const STREAM_BREAK_NUMBER_MAX = 999

export function streamIsItemKind(v: unknown): v is StreamItemKindKey {
  return v === 'break' || v === 'giveaway'
}

/** Cost of `units` at a price per stock unit (a case, for a case counted in boxes). */
export function streamCostFromPrice(units: number, priceCentsPerStockUnit: number, product: InvProductUnits): number {
  const per = invUnitsPerStockUnit(product)
  return Math.round((units * priceCentsPerStockUnit) / per)
}

/** How many boxes `units` of this product is, for the planner; null when it does not come in boxes. */
export function streamBoxesOf(product: InvProductUnits, units: number): number | null {
  if (invBoxesPerCase(product) > 0) return units
  if (product.unitType === 'box') return units
  return null
}

/** Cost of one box from a cost per stock unit; null when the product does not divide into boxes. */
export function streamPerBoxCents(product: InvProductUnits, costPerStockUnitCents: number | null): number | null {
  if (costPerStockUnitCents === null || costPerStockUnitCents <= 0) return null
  const per = invBoxesPerCase(product)
  if (per > 0) return Math.round(costPerStockUnitCents / per)
  if (product.unitType === 'box') return costPerStockUnitCents
  return null
}

/** The line written on the inventory history for something broken or given away. */
export function streamStockReason(kind: StreamItemKindKey, showTitle: string, breakNumber: number | null, recipient: string): string {
  const show = showTitle.trim() || 'a show'
  if (kind === 'giveaway') return `Given away on ${show}${recipient.trim() ? ` to ${recipient.trim()}` : ''}`
  return `Broken on ${show}${breakNumber !== null ? `, break #${breakNumber}` : ''}`
}

// ---------------------------------------------------------------------------
// The per-break CSV
// ---------------------------------------------------------------------------

const csvCell = (v: string | number | null): string => {
  if (v === null) return ''
  const s = String(v)
  // A cell that starts like a formula is quoted with a leading apostrophe so a spreadsheet shows it as text.
  const safe = /^[=+\-@\t\r]/.test(s) && typeof v === 'string' ? `'${s}` : s
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

const dollars = (cents: number | null): string => {
  if (cents === null) return ''
  const sign = cents < 0 ? '-' : ''
  const abs = Math.abs(cents)
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`
}

export interface StreamBreaksCsvDay {
  date: string
  titles: string[]
  rows: StreamBreakRow[]
}

/** One line per break per day. Cost and profit columns only when the viewer may see costs. */
export function streamBreaksCsv(days: readonly StreamBreaksCsvDay[], withCosts: boolean): string {
  const head = ['Date', 'Shows', 'Break', 'Product', 'Spots sold', 'Payout', 'Gross sales', 'Fees']
  if (withCosts) head.push('Cost', 'Cost from', 'Net profit')
  const lines = [head.map(csvCell).join(',')]
  for (const d of days) {
    for (const r of d.rows) {
      const cells: Array<string | number | null> = [d.date, d.titles.join(' / '), r.label, r.productName ?? '', r.saleCount, dollars(r.netCents), dollars(r.grossCents), dollars(r.feesCents)]
      if (withCosts) cells.push(r.costSource === 'unknown' ? '' : dollars(r.costCents), r.costSource, dollars(r.netProfitCents))
      lines.push(cells.map(csvCell).join(','))
    }
  }
  return lines.join('\r\n') + '\r\n'
}
