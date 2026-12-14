/**
 * CASE LABELS (RM's caseLabels.ts): one 3 × 2 inch sticker per sealed case,
 * with the product name and SKU large enough to read across a stock room,
 * and a summary sticker ahead of each order's cases so a stack of them can be
 * told apart. Loose boxes get no label.
 */

export const PO_LABEL_WIDTH_IN = 3
export const PO_LABEL_HEIGHT_IN = 2

const WRAP_STEPS: ReadonlyArray<{ chars: number; fontPt: number }> = [
  { chars: 28, fontPt: 12.5 },
  { chars: 32, fontPt: 11 },
  { chars: 38, fontPt: 9.5 },
  { chars: 46, fontPt: 8 }
]

function fill(name: string, chars: number): string[] {
  const words = String(name ?? '').trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return ['']
  const lines: string[] = []
  let line = ''
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word
    if (candidate.length > chars && line) {
      lines.push(line)
      line = word
    } else {
      line = candidate
    }
  }
  if (line) lines.push(line)
  return lines
}

/** A product name on two lines at the largest size that fits; past that, the middle is squeezed out. */
export function poWrapLabelName(name: string): { lines: string[]; fontPt: number } {
  for (const step of WRAP_STEPS) {
    const lines = fill(name, step.chars)
    if (lines.length <= 2) return { lines, fontPt: step.fontPt }
  }
  const last = WRAP_STEPS[WRAP_STEPS.length - 1]!
  const lines = fill(name, last.chars)
  const head = lines[0] ?? ''
  const tail = lines.slice(1).join(' ')
  const room = last.chars - 1
  const half = Math.floor(room / 2)
  const squeezed = tail.length <= room ? tail : `${tail.slice(0, Math.max(1, half))}…${tail.slice(-half)}`
  return { lines: [head, squeezed], fontPt: last.fontPt }
}

export interface PoCaseLabel {
  kind: 'case'
  nameLines: string[]
  namePt: number
  sku: string
  serial: string | null
  productId: string | null
}

export interface PoHeaderLabel {
  kind: 'po-header'
  poNumber: string
  supplier: string | null
  dateText: string
  cases: number
}

export type PoLabelPage = PoCaseLabel | PoHeaderLabel

export interface PoLabelUnit {
  productId: string | null
  productName: string
  sku: string | null
  serial: string | null
}

export interface PoLabelGroup {
  poNumber: string
  supplier: string | null
  /** A business date (YYYY-MM-DD) in the workspace's zone. */
  orderedDay: string | null
  units: readonly PoLabelUnit[]
}

/** "Mar 4, 2026" from a business date, read at UTC noon. */
export function poLabelDateText(day: string | null | undefined): string {
  const v = String(day ?? '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return ''
  const d = new Date(`${v}T12:00:00Z`)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric' })
}

/** Each order: its summary sticker, then one per case. An order with no cases prints nothing. */
export function poLabelPages(groups: readonly PoLabelGroup[]): PoLabelPage[] {
  const pages: PoLabelPage[] = []
  for (const g of groups) {
    if (g.units.length === 0) continue
    pages.push({ kind: 'po-header', poNumber: g.poNumber.trim(), supplier: (g.supplier ?? '').trim() || null, dateText: poLabelDateText(g.orderedDay), cases: g.units.length })
    for (const u of g.units) {
      const { lines, fontPt } = poWrapLabelName(u.productName)
      pages.push({ kind: 'case', nameLines: lines, namePt: fontPt, sku: (u.sku ?? '').trim(), serial: (u.serial ?? '').trim() || null, productId: u.productId })
    }
  }
  return pages
}

/** "Printed Mar 4 by Sam" / "Not printed yet". */
export function poLabelPrintedWords(printedDay: string | null | undefined, by: string | null | undefined): string {
  const d = poLabelDateText(printedDay)
  if (!d) return 'Not printed yet'
  return `Printed ${d}${by ? ` by ${by}` : ''}`
}
