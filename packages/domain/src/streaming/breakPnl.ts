import { streamComputeFees, type StreamFeeRates } from './fees'

/**
 * PROFIT PER BREAK: each break's sales from the ledger against the cost of
 * what was broken. Ported from RM's breakPnl, in integer cents.
 *
 * Cost comes from one of three places, in order:
 *   recorded  the products entered on the show against that break number
 *   derived   nothing entered, but the listing title names a box count
 *             ("Break #4 - 6x ...") and the catalog has a per-box cost
 *   unknown   neither: profit is not shown rather than shown as all margin
 */

export interface StreamBreakSale {
  breakNumber: number | null
  netCents: number
  rates: StreamFeeRates
  message: string
}

export interface StreamBreakCost {
  breakNumber: number | null
  costCents: number
  productName: string
}

export interface StreamBoxCost {
  productName: string
  perBoxCents: number
  boxesPerCase: number | null
  caseCents: number | null
}

export type StreamBreakCostSource = 'recorded' | 'derived' | 'unknown'

export interface StreamBreakRow {
  breakNumber: number | null
  label: string
  /** The listing title of the break's first sale. */
  title: string
  saleCount: number
  netCents: number
  grossCents: number
  feesCents: number
  costCents: number
  costSource: StreamBreakCostSource
  boxes: number | null
  productName: string | null
  tradeCount: number
  tradeGrossCents: number
  /** gross - cost; null when the cost is unknown. */
  grossProfitCents: number | null
  /** gross - cost + fees (fees are negative); equals net - cost. */
  netProfitCents: number | null
}

export interface StreamBreakSplit {
  rows: StreamBreakRow[]
  netCents: number
  grossCents: number
  feesCents: number
  costCents: number
  uncostedBreaks: number
  tradeCount: number
  tradeGrossCents: number
}

export function streamBreakLabel(n: number | null): string {
  return n === null ? 'No break named' : `#${n}`
}

function listingHead(message: string): string {
  const m = message || ''
  const cut = /\bBreak\s*#?\s*=?\s*\d+/i.exec(m)
  return cut ? m.slice(0, cut.index) : m
}

/** "6x Demo Hobby - Break #4": the box count before the break marker, 1 to 60. */
export function streamParseBreakBoxes(message: string): number | null {
  const hit = /\b(\d{1,2})\s*x\b/i.exec(listingHead(message))
  if (!hit) return null
  const n = Number(hit[1])
  return n >= 1 && n <= 60 ? n : null
}

/** The spot sold, the first segment after the break marker ("Break #4 - Team - ..."). */
export function streamParseBreakSpot(message: string): string | null {
  const m = message || ''
  const cut = /\bBreak\s*#?\s*=?\s*\d+\s*[-–—:]?\s*/i.exec(m)
  if (!cut) return null
  const tail = m.slice(cut.index + cut[0].length).trim()
  if (!tail) return null
  return tail.split(/\s+[-–—]\s+/)[0]!.trim() || null
}

/** A spot sold as a bare number is a trade spot (a numbered slot, not a team). */
export function streamIsTradeSpot(spot: string | null | undefined): boolean {
  const v = String(spot ?? '').trim()
  return v !== '' && /^#?\s*\d{1,3}$/.test(v)
}

/** The catalog product a title names, by shared words; null on a tie or no match. */
export function streamMatchBoxCost(title: string, costs: readonly StreamBoxCost[]): StreamBoxCost | null {
  if (!costs.length) return null
  if (costs.length === 1) return costs[0]!
  const hay = ` ${(title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `
  let best: StreamBoxCost | null = null
  let bestScore = 0
  let tied = false
  for (const c of costs) {
    const words = c.productName.toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter(Boolean)
    const score = words.filter((w) => hay.includes(` ${w} `)).length
    if (score === 0) continue
    if (score > bestScore) {
      bestScore = score
      best = c
      tied = false
    } else if (score === bestScore) tied = true
  }
  return tied ? null : best
}

const CASE_SHARES: ReadonlyArray<{ re: string; num: number; den: number }> = [
  { re: String.raw`\bhalf[\s-]*case\b|\b1\s*\/\s*2\s*case\b`, num: 1, den: 2 },
  { re: String.raw`\bquarter[\s-]*case\b|\b1\s*\/\s*4\s*case\b`, num: 1, den: 4 },
  { re: String.raw`\b(?:full|whole)[\s-]*case\b`, num: 1, den: 1 }
]
const BOX_COUNT = String.raw`\b(\d{1,2})\s+boxes\b`

/** "Half case Demo Hobby and 3 boxes Sample Blaster - Break #2": each part's boxes and cost, or null. */
export function streamReadListingCost(title: string, costs: readonly StreamBoxCost[]): { boxes: number; costCents: number; productName: string } | null {
  if (streamParseBreakBoxes(title) !== null) return null
  const head = listingHead(title)
  let boxes = 0
  let cost = 0
  const names: string[] = []
  const parts = head.split(/\s+(?:and|&|\+)\s+/i)
  for (const part of parts) {
    let words = part
    const shares: Array<{ num: number; den: number }> = []
    for (const s of CASE_SHARES) {
      if (new RegExp(s.re, 'i').test(part)) shares.push(s)
      words = words.replace(new RegExp(s.re, 'gi'), ' ')
    }
    if (shares.length > 1) return null
    const counted = new RegExp(BOX_COUNT, 'i').exec(part)
    const count = counted ? Number(counted[1]) : null
    if (count !== null && !(count >= 1 && count <= 60)) return null
    words = words.replace(new RegExp(BOX_COUNT, 'gi'), ' ')
    const share = shares[0] ?? null
    if (count === null && share === null) return null
    const hit = streamMatchBoxCost(words, costs)
    if (!hit || !(hit.perBoxCents > 0)) return null
    if (count !== null) {
      boxes += count
      cost += count * hit.perBoxCents
    } else {
      if (!hit.boxesPerCase || !hit.caseCents || !share) return null
      boxes += (share.num * hit.boxesPerCase) / share.den
      cost += Math.round((share.num * hit.caseCents) / share.den)
    }
    names.push(hit.productName)
  }
  if (names.length === 0 || new Set(names).size !== names.length) return null
  return { boxes, costCents: cost, productName: names.join(' + ') }
}

export function streamSplitByBreak(sales: readonly StreamBreakSale[], costs: readonly StreamBreakCost[], boxCosts: readonly StreamBoxCost[] = []): StreamBreakSplit {
  const saleGroups = new Map<number | null, StreamBreakSale[]>()
  for (const s of sales) {
    const list = saleGroups.get(s.breakNumber) ?? []
    list.push(s)
    saleGroups.set(s.breakNumber, list)
  }
  const costGroups = new Map<number | null, { total: number; products: string[] }>()
  for (const c of costs) {
    const e = costGroups.get(c.breakNumber) ?? { total: 0, products: [] }
    e.total += c.costCents
    const name = c.productName.trim()
    if (name && !e.products.includes(name)) e.products.push(name)
    costGroups.set(c.breakNumber, e)
  }
  const keys = new Set<number | null>([...saleGroups.keys(), ...costGroups.keys()])
  const rows: StreamBreakRow[] = []
  let derivedTotal = 0
  for (const key of keys) {
    const group = saleGroups.get(key) ?? []
    const fees = streamComputeFees(group)
    const title = group.find((r) => r.message.trim())?.message ?? ''
    let boxes = key === null ? null : streamParseBreakBoxes(title)
    const trades = group.filter((r) => streamIsTradeSpot(streamParseBreakSpot(r.message)))
    const tradeFees = trades.length ? streamComputeFees(trades) : null
    const cost = costGroups.get(key)
    let costSource: StreamBreakCostSource = 'unknown'
    let costCents = 0
    let productName: string | null = null
    if (cost && cost.total !== 0) {
      costSource = 'recorded'
      costCents = cost.total
      productName = cost.products.join(' + ') || null
    } else if (boxes !== null) {
      const per = streamMatchBoxCost(title, boxCosts)
      if (per && per.perBoxCents > 0) {
        costSource = 'derived'
        costCents = boxes * per.perBoxCents
        productName = per.productName
        derivedTotal += costCents
      }
    } else if (key !== null) {
      const read = streamReadListingCost(title, boxCosts)
      if (read && read.costCents > 0) {
        costSource = 'derived'
        costCents = read.costCents
        boxes = read.boxes
        productName = read.productName
        derivedTotal += costCents
      }
    }
    const known = costSource !== 'unknown'
    rows.push({
      breakNumber: key,
      label: streamBreakLabel(key),
      title,
      saleCount: fees.saleCount,
      netCents: fees.netCents,
      grossCents: fees.grossCents,
      feesCents: fees.feesCents,
      costCents,
      costSource,
      boxes,
      productName,
      tradeCount: tradeFees?.saleCount ?? 0,
      tradeGrossCents: tradeFees?.grossCents ?? 0,
      grossProfitCents: known ? fees.grossCents - costCents : null,
      netProfitCents: known ? fees.grossCents - costCents + fees.feesCents : null
    })
  }
  // Cost recorded with no break number, when some breaks were costed from
  // their titles instead, would count those boxes twice.
  const loose = rows.find((r) => r.breakNumber === null)
  if (loose && loose.costSource === 'recorded' && derivedTotal !== 0) {
    loose.costCents -= derivedTotal
    loose.grossProfitCents = loose.grossCents - loose.costCents
    loose.netProfitCents = loose.grossProfitCents + loose.feesCents
  }
  rows.sort((a, b) => (a.breakNumber === null ? (b.breakNumber === null ? 0 : 1) : b.breakNumber === null ? -1 : a.breakNumber - b.breakNumber))
  const shown = rows.filter((r) => r.breakNumber !== null || r.saleCount > 0 || r.costCents !== 0)
  const sum = (f: (r: StreamBreakRow) => number): number => shown.reduce((s, r) => s + f(r), 0)
  return {
    rows: shown,
    netCents: sum((r) => r.netCents),
    grossCents: sum((r) => r.grossCents),
    feesCents: sum((r) => r.feesCents),
    costCents: sum((r) => r.costCents),
    uncostedBreaks: shown.filter((r) => r.costSource === 'unknown' && r.grossCents !== 0).length,
    tradeCount: sum((r) => r.tradeCount),
    tradeGrossCents: sum((r) => r.tradeGrossCents)
  }
}
