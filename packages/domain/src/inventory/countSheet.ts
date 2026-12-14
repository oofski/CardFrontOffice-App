import { contactParseGrid } from '../contacts/importSheet'
import { invNormalizeUpc } from './identifiers'
import { invBoxesPerCase, invUnitsPerStockUnit, type InvProductUnits } from './units'

/**
 * A STOCK COUNT FROM A SPREADSHEET (RM's inventory reset).
 *
 * One row per product per location with the counted quantity, and optionally
 * what one costs and what one is worth. The preview says what would change;
 * applying sets every named shelf to its count. With "the sheet is the whole
 * warehouse" ticked, every shelf the sheet does not name goes to zero, so a row
 * that cannot be matched to exactly one product BLOCKS the run: zeroing what
 * the sheet did not name is only safe when everything it did name was
 * understood.
 *
 * Quantities on the sheet are in each product's stock unit (cases for a case
 * product), and may be a fraction of a case when it comes out as whole boxes
 * ("1.5" cases of 12 = 18 boxes).
 */

export type InvCountField = 'ignore' | 'name' | 'sku' | 'upc' | 'location' | 'quantity' | 'costEach' | 'marketEach'

export const INV_COUNT_FIELDS: ReadonlyArray<{ id: InvCountField; label: string }> = [
  { id: 'ignore', label: 'Ignore' },
  { id: 'name', label: 'Product name' },
  { id: 'sku', label: 'SKU' },
  { id: 'upc', label: 'UPC / barcode' },
  { id: 'location', label: 'Location' },
  { id: 'quantity', label: 'Quantity on hand' },
  { id: 'costEach', label: 'Cost (each)' },
  { id: 'marketEach', label: 'Market value (each)' }
]

const HEADER_ALIASES: Array<{ field: InvCountField; test: RegExp }> = [
  { field: 'upc', test: /\b(upc|barcode|ean|gtin)\b/i },
  { field: 'sku', test: /\bsku\b|item\s*code|product\s*code/i },
  { field: 'location', test: /\b(location|shelf|warehouse|store|place)\b/i },
  { field: 'costEach', test: /\b(cost|avg\s*cost|unit\s*cost)\b/i },
  { field: 'marketEach', test: /\b(market|high\s*bid|value|price)\b/i },
  { field: 'quantity', test: /\b(qty|quantity|count|counted|on\s*hand|units|cases)\b/i },
  { field: 'name', test: /\b(name|product|item|description|title)\b/i }
]

export function invCountFieldFromHeader(label: string): InvCountField {
  const t = String(label ?? '').trim()
  if (!t) return 'ignore'
  if (/total/i.test(t)) return 'ignore'
  for (const a of HEADER_ALIASES) if (a.test.test(t)) return a.field
  return 'ignore'
}

export interface InvCountSheet {
  header: string[] | null
  rows: string[][]
  mapping: InvCountField[]
}

/** Read the pasted or uploaded sheet and guess what each column is (a header row is optional). */
export function invParseCountSheet(text: string): InvCountSheet {
  const grid = contactParseGrid(text).filter((r) => r.some((c) => c.trim() !== ''))
  const first = grid[0] ?? []
  const guessed = first.map(invCountFieldFromHeader)
  const isHeader = guessed.filter((f) => f !== 'ignore').length >= 2 && !first.some((c) => /^\s*-?\d+(\.\d+)?\s*$/.test(c))
  const header = isHeader ? first : null
  const rows = isHeader ? grid.slice(1) : grid
  const columns = Math.max(header?.length ?? 0, ...rows.map((r) => r.length), 0)
  let mapping: InvCountField[]
  if (header) mapping = Array.from({ length: columns }, (_, i) => guessed[i] ?? 'ignore')
  else {
    // No header: the first column whose cells are all numbers is the quantity, the first text column the name.
    mapping = Array.from({ length: columns }, () => 'ignore' as InvCountField)
    const numeric = (i: number) => rows.every((r) => /^\s*-?\d+(\.\d+)?\s*$/.test(r[i] ?? ''))
    const q = Array.from({ length: columns }, (_, i) => i).find(numeric)
    const n = Array.from({ length: columns }, (_, i) => i).find((i) => !numeric(i))
    if (q !== undefined) mapping[q] = 'quantity'
    if (n !== undefined) mapping[n] = 'name'
  }
  return { header, rows, mapping }
}

/** Problems with a column mapping, in words (none means it can be previewed). */
export function invCountMappingProblems(mapping: readonly InvCountField[]): string[] {
  const out: string[] = []
  for (const f of INV_COUNT_FIELDS) {
    if (f.id === 'ignore') continue
    if (mapping.filter((m) => m === f.id).length > 1) out.push(`Only one column can be ${f.label}.`)
  }
  if (!mapping.includes('quantity')) out.push('Say which column is the quantity on hand.')
  if (!mapping.some((m) => m === 'name' || m === 'sku' || m === 'upc')) out.push('Say which column names the product (its name, SKU or barcode).')
  return out
}

/** Money as typed on a sheet ("$1,250.00", "1250") to cents, or null for blank; NaN when it is not money. */
export function invParseSheetMoney(raw: string | null | undefined): number | null {
  const t = String(raw ?? '').replace(/[$,\s]/g, '')
  if (!t) return null
  if (!/^-?\d+(\.\d{1,2})?$/.test(t)) return Number.NaN
  const neg = t.startsWith('-')
  const [whole, frac = ''] = t.replace('-', '').split('.')
  const cents = Number(whole) * 100 + Number((frac + '00').slice(0, 2))
  return neg ? -cents : cents
}

export interface InvCountProduct extends InvProductUnits {
  id: string
  name: string
  sku: string
  upc: string | null
}

export interface InvCountLocation {
  id: string
  name: string
}

export type InvCountRowStatus = 'change' | 'same' | 'unmatched' | 'ambiguous' | 'invalid'

export interface InvCountRowPlan {
  row: number
  label: string
  status: InvCountRowStatus
  problem: string | null
  productId: string | null
  productName: string | null
  locationId: string | null
  locationName: string | null
  /** Counted units (boxes for a case product with boxes per case). */
  units: number | null
  beforeUnits: number
  /** Cost of one stock unit from the sheet, when it gave one. */
  costEachCents: number | null
  marketEachCents: number | null
}

export interface InvCountPlan {
  rows: InvCountRowPlan[]
  /** Shelves holding stock that the sheet does not name (set to zero when the sheet is the whole warehouse). */
  missing: Array<{ productId: string; productName: string; locationId: string; locationName: string; beforeUnits: number }>
  blocking: string[]
  warnings: string[]
}

const fold = (s: string): string =>
  String(s ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

/** A quantity in stock units -> whole units, or null when it is not a whole number of units. */
export function invSheetQtyToUnits(p: InvProductUnits, raw: string): number | null {
  const t = String(raw ?? '').replace(/,/g, '').trim()
  if (!/^\d+(\.\d+)?$/.test(t)) return null
  const q = Number(t)
  const per = invUnitsPerStockUnit(p)
  const units = Math.round(q * per)
  if (Math.abs(q * per - units) > 0.02) return null
  return units
}

/** The plan for a count sheet: what each row matches and changes, and what blocks it. */
export function invBuildCountPlan(args: {
  sheet: InvCountSheet
  mapping: readonly InvCountField[]
  products: readonly InvCountProduct[]
  locations: readonly InvCountLocation[]
  defaultLocationId: string
  /** productId -> locationId -> units on hand now. */
  onHand: ReadonlyMap<string, ReadonlyMap<string, number>>
  wholeWarehouse: boolean
}): InvCountPlan {
  const { sheet, mapping, products, locations } = args
  const col = (f: InvCountField) => mapping.indexOf(f)
  const cell = (r: string[], f: InvCountField) => {
    const i = col(f)
    return i < 0 ? '' : String(r[i] ?? '').trim()
  }
  const byUpc = new Map<string, InvCountProduct[]>()
  const bySku = new Map<string, InvCountProduct[]>()
  const byName = new Map<string, InvCountProduct[]>()
  const add = (m: Map<string, InvCountProduct[]>, k: string | null, p: InvCountProduct) => {
    if (!k) return
    m.set(k, [...(m.get(k) ?? []), p])
  }
  for (const p of products) {
    add(byUpc, invNormalizeUpc(p.upc), p)
    add(bySku, p.sku.trim().toUpperCase() || null, p)
    add(byName, fold(p.name) || null, p)
  }
  const locByName = new Map(locations.map((l) => [fold(l.name), l]))
  const defaultLoc = locations.find((l) => l.id === args.defaultLocationId) ?? locations[0]
  const seen = new Map<string, number>()
  const rows: InvCountRowPlan[] = []
  const blocking: string[] = []
  const warnings: string[] = []

  sheet.rows.forEach((r, i) => {
    const rowNo = i + 1 + (sheet.header ? 1 : 0)
    const label = cell(r, 'name') || cell(r, 'sku') || cell(r, 'upc') || `Row ${rowNo}`
    const base: InvCountRowPlan = { row: rowNo, label, status: 'invalid', problem: null, productId: null, productName: null, locationId: null, locationName: null, units: null, beforeUnits: 0, costEachCents: null, marketEachCents: null }
    let hits: InvCountProduct[] = []
    const upc = invNormalizeUpc(cell(r, 'upc'))
    const sku = cell(r, 'sku').toUpperCase()
    const name = fold(cell(r, 'name'))
    if (upc && byUpc.get(upc)?.length) hits = byUpc.get(upc)!
    else if (sku && bySku.get(sku)?.length) hits = bySku.get(sku)!
    else if (name && byName.get(name)?.length) hits = byName.get(name)!
    if (hits.length > 1 && name) {
      const narrowed = hits.filter((p) => fold(p.name) === name)
      if (narrowed.length) hits = narrowed
    }
    if (!hits.length) {
      rows.push({ ...base, status: 'unmatched', problem: 'No product in the catalog matches this row.' })
      return
    }
    if (hits.length > 1) {
      rows.push({ ...base, status: 'ambiguous', problem: `${hits.length} products match this row. Add its SKU or barcode.` })
      return
    }
    const p = hits[0]!
    const locText = cell(r, 'location')
    const loc = locText ? locByName.get(fold(locText)) : defaultLoc
    if (!loc) {
      rows.push({ ...base, productId: p.id, productName: p.name, status: 'invalid', problem: `There is no location called "${locText}".` })
      return
    }
    const qtyRaw = cell(r, 'quantity')
    const units = qtyRaw === '' ? null : invSheetQtyToUnits(p, qtyRaw)
    const before = args.onHand.get(p.id)?.get(loc.id) ?? 0
    const common = { ...base, productId: p.id, productName: p.name, locationId: loc.id, locationName: loc.name, beforeUnits: before }
    if (units === null) {
      const per = invBoxesPerCase(p)
      rows.push({ ...common, status: 'invalid', problem: qtyRaw === '' ? 'No quantity.' : per > 1 ? `"${qtyRaw}" is not a whole number of boxes (${per} to a case).` : `"${qtyRaw}" is not a whole number.` })
      return
    }
    const cost = invParseSheetMoney(cell(r, 'costEach'))
    const market = invParseSheetMoney(cell(r, 'marketEach'))
    if (Number.isNaN(cost) || (cost !== null && cost < 0)) {
      rows.push({ ...common, units, status: 'invalid', problem: `"${cell(r, 'costEach')}" is not an amount of money.` })
      return
    }
    if (Number.isNaN(market) || (market !== null && market < 0)) {
      rows.push({ ...common, units, status: 'invalid', problem: `"${cell(r, 'marketEach')}" is not an amount of money.` })
      return
    }
    const key = `${p.id}|${loc.id}`
    if (seen.has(key)) {
      rows.push({ ...common, units, status: 'invalid', problem: `${p.name} at ${loc.name} is already on row ${seen.get(key)}.` })
      return
    }
    seen.set(key, rowNo)
    const changes = units !== before || cost !== null || market !== null
    rows.push({ ...common, units, costEachCents: cost, marketEachCents: market, status: changes ? 'change' : 'same' })
  })

  const bad = rows.filter((r) => r.status === 'unmatched' || r.status === 'ambiguous' || r.status === 'invalid')
  if (bad.length) blocking.push(`${bad.length} row${bad.length === 1 ? '' : 's'} could not be read. Fix ${bad.length === 1 ? 'it' : 'them'} on the sheet, or remove ${bad.length === 1 ? 'it' : 'them'}, before applying.`)
  const missing: InvCountPlan['missing'] = []
  for (const p of products) {
    for (const [locId, units] of args.onHand.get(p.id) ?? []) {
      if (units <= 0 || seen.has(`${p.id}|${locId}`)) continue
      missing.push({ productId: p.id, productName: p.name, locationId: locId, locationName: locations.find((l) => l.id === locId)?.name ?? '', beforeUnits: units })
    }
  }
  if (missing.length && args.wholeWarehouse) warnings.push(`${missing.length} shelf count${missing.length === 1 ? '' : 's'} the sheet does not name will be set to zero.`)
  return { rows, missing, blocking, warnings }
}

/** Today's count as a tab-separated sheet that can be edited and pasted back. */
export function invCountSheetText(lines: Array<{ name: string; sku: string; upc: string | null; location: string; units: number; product: InvProductUnits; costEachCents?: number | null }>, withCost: boolean): string {
  const head = ['Product', 'SKU', 'UPC', 'Location', 'Quantity', ...(withCost ? ['Cost (each)'] : [])]
  const out = [head.join('\t')]
  for (const l of lines) {
    const per = invUnitsPerStockUnit(l.product)
    const qty = per > 1 ? String(Math.round((l.units / per) * 10000) / 10000) : String(l.units)
    // Tabs and line breaks would split a cell; a leading = + @ would run as a formula in a spreadsheet.
    const clean = (s: string) => s.replace(/[\t\r\n]+/g, ' ').replace(/^([=+@])/, "'$1")
    const cost = l.costEachCents === null || l.costEachCents === undefined ? '' : (l.costEachCents / 100).toFixed(2)
    out.push([clean(l.name), clean(l.sku), clean(l.upc ?? ''), clean(l.location), qty, ...(withCost ? [cost] : [])].join('\t'))
  }
  return out.join('\n') + '\n'
}
