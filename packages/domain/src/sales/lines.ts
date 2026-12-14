/**
 * SALES: an order's lines, how a line splits across shelves or a supplier,
 * and the checks an order must pass before it saves.
 *
 * A line's quantity is in its SELL unit (cases, boxes...). `unitsPer` turns
 * that into stock units, so the stock walk is quantity × unitsPer.
 */
import { isBusinessDate } from '../time'

export const SALES_LINE_SOURCES = ['stock', 'dropship', 'service'] as const
export type SalesLineSource = (typeof SALES_LINE_SOURCES)[number]

export function salesAsLineSource(v: unknown): SalesLineSource {
  return v === 'dropship' || v === 'service' ? v : 'stock'
}

export const SALES_SELL_UNITS = ['case', 'box', 'pack', 'single', 'unit'] as const
export type SalesSellUnit = (typeof SALES_SELL_UNITS)[number]

export function salesSellUnitWord(unit: string, n = 1): string {
  const one = (SALES_SELL_UNITS as readonly string[]).includes(unit) ? unit : 'unit'
  if (Math.abs(n) === 1) return one
  return one === 'box' ? 'boxes' : `${one}s`
}

/** "3 cases" */
export function salesQtyText(quantity: number, unit: string): string {
  return `${quantity} ${salesSellUnitWord(unit, quantity)}`
}

export interface SalesSellOption {
  unit: SalesSellUnit
  unitsPer: number
  label: string
}

/**
 * How a product can be sold. A case product counted in boxes sells by the case
 * (that many boxes off the shelf) or by the box; anything else by its own unit.
 */
export function salesSellOptions(p: { unitType: string; boxesPerCase?: number | null }): SalesSellOption[] {
  const per = p.unitType === 'case' ? Math.max(0, Math.trunc(Number(p.boxesPerCase) || 0)) : 0
  if (per > 1) {
    return [
      { unit: 'case', unitsPer: per, label: `Case (${per} boxes)` },
      { unit: 'box', unitsPer: 1, label: 'Box' }
    ]
  }
  const unit: SalesSellUnit = p.unitType === 'case' || p.unitType === 'box' || p.unitType === 'pack' || p.unitType === 'single' ? p.unitType : 'unit'
  return [{ unit, unitsPer: 1, label: unit.charAt(0).toUpperCase() + unit.slice(1) }]
}

/** The rate a sell unit starts at, from the product's price per stock unit (per case for a case product). */
export function salesDefaultRate(p: { unitType: string; boxesPerCase?: number | null; salePriceCents?: number | null }, unit: string): number {
  const price = Math.max(0, Math.trunc(Number(p.salePriceCents) || 0))
  const per = p.unitType === 'case' ? Math.max(0, Math.trunc(Number(p.boxesPerCase) || 0)) : 0
  if (per > 1 && unit === 'box') return Math.round(price / per)
  return price
}

export interface SalesSlice {
  quantity: number
  source: SalesLineSource
  locationId: string | null
  supplierName: string | null
  supplierId: string | null
  sourcePoId: string | null
}

export interface SalesLineShape {
  productId?: string | null
  quantity: number
  source: string
  locationId?: string | null
  supplierName?: string | null
  supplierId?: string | null
  sourcePoId?: string | null
  splits?: ReadonlyArray<Partial<SalesSlice> & { quantity: number }> | null
}

/** A line's slices: its splits when it has them, else the whole line at its own source. */
export function salesSlicesOf(line: SalesLineShape): SalesSlice[] {
  const one = (s: Partial<SalesSlice> & { quantity: number }, fallback: SalesLineShape): SalesSlice => {
    const source = salesAsLineSource(s.source ?? fallback.source)
    return {
      quantity: Math.trunc(Number(s.quantity) || 0),
      source,
      locationId: source === 'stock' ? (s.locationId ?? null) : null,
      supplierName: source === 'dropship' ? String(s.supplierName ?? '').trim() || null : null,
      supplierId: source === 'dropship' ? (s.supplierId ?? null) : null,
      sourcePoId: s.sourcePoId ?? null
    }
  }
  const splits = line.splits ?? []
  if (splits.length > 0) return splits.map((s) => one(s, line))
  return [one({ ...line, quantity: line.quantity, source: salesAsLineSource(line.source) }, line)]
}

/** Is there something wrong with how a line is split? Null when fine. */
export function salesSplitProblem(rows: ReadonlyArray<{ quantity: number }>, lineQuantity: number): string | null {
  if (rows.length === 0) return null
  for (const r of rows) {
    const q = Number(r.quantity)
    if (!Number.isFinite(q) || q <= 0) return 'Every split has to be at least one unit. Remove the empty one instead.'
    if (!Number.isInteger(q)) return 'A split has to be a whole number of units.'
  }
  const sum = rows.reduce((s, r) => s + Number(r.quantity), 0)
  if (sum !== lineQuantity) {
    return sum < lineQuantity
      ? `${lineQuantity - sum} of the ${lineQuantity} is not accounted for. Every unit has to come from somewhere.`
      : `That is ${sum} units split across a line of ${lineQuantity}. Take ${sum - lineQuantity} back off.`
  }
  if (rows.length === 1) return 'One split for the whole line is just the line. Set it on the line itself instead.'
  return null
}

/** Stock units this line takes off our shelves (product lines only). */
export function salesStockUnitsOf(line: SalesLineShape & { unitsPer?: number }): number {
  if (!line.productId) return 0
  const per = Math.max(1, Math.trunc(Number(line.unitsPer) || 1))
  return salesSlicesOf(line)
    .filter((s) => s.source === 'stock')
    .reduce((n, s) => n + s.quantity * per, 0)
}

/** Sell units a supplier ships direct. */
export function salesDropUnitsOf(line: SalesLineShape): number {
  return salesSlicesOf(line)
    .filter((s) => s.source === 'dropship')
    .reduce((n, s) => n + s.quantity, 0)
}

export type SalesOrderKind = 'stock' | 'dropship' | 'mixed' | 'service'

export function salesOrderKindOf(lines: readonly SalesLineShape[]): SalesOrderKind {
  let stock = 0
  let drop = 0
  for (const l of lines) {
    for (const s of salesSlicesOf(l)) {
      if (s.source === 'dropship') drop += s.quantity
      else if (s.source === 'stock' && l.productId) stock += s.quantity
    }
  }
  if (stock > 0 && drop > 0) return 'mixed'
  if (drop > 0) return 'dropship'
  if (stock > 0) return 'stock'
  return 'service'
}

export const SALES_TEXT_MAX = 1000

export interface SalesOrderInputShape {
  customerName?: string | null
  invoiceDate?: string | null
  dueDate?: string | null
  lines?: ReadonlyArray<{ item?: string | null; quantity: number; rateCents: number; amountCents?: number | null; splits?: ReadonlyArray<{ quantity: number }> | null }>
}

/** The first thing wrong with an order, in words for the person typing it, or null. */
export function salesOrderProblem(input: SalesOrderInputShape): string | null {
  if (!String(input.customerName ?? '').trim()) return 'Say who the order is for.'
  if (!isBusinessDate(input.invoiceDate)) return 'Pick an invoice date.'
  if (input.dueDate && !isBusinessDate(input.dueDate)) return 'The due date has to be a date.'
  if (input.dueDate && input.dueDate < (input.invoiceDate as string)) return 'The due date cannot be before the invoice date.'
  const lines = input.lines ?? []
  if (lines.length === 0) return 'Add at least one thing they are buying.'
  for (const [i, l] of lines.entries()) {
    const n = i + 1
    if (!String(l.item ?? '').trim()) return `Line ${n} needs a product or service.`
    if (!Number.isInteger(l.quantity) || l.quantity <= 0) return `Line ${n} needs a whole-number quantity above zero.`
    if (!Number.isInteger(l.rateCents) || l.rateCents < 0) return `Line ${n} needs a rate.`
    if (l.amountCents !== null && l.amountCents !== undefined && (!Number.isInteger(l.amountCents) || l.amountCents < 0)) return `Line ${n} needs an amount.`
    const split = salesSplitProblem(l.splits ?? [], l.quantity)
    if (split) return `Line ${n}: ${split}`
  }
  return null
}

export function salesLooksLikeEmail(email: string | null | undefined): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email ?? '').trim())
}
