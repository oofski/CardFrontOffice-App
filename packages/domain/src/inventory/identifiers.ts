/**
 * BARCODES, SKUS, CATEGORIES AND PRICE BANDS (RM's upc.ts, identifiers.ts,
 * productCategories.ts and priceBands.ts).
 */

/** A handheld scanner types like a very fast keyboard: keys within 80 ms, the whole burst within 800 ms. */
export const INV_WEDGE_GAP_MS = 80
export const INV_WEDGE_MAX_TOTAL_MS = 800
export const INV_SCAN_MIN_LENGTH = 6
export const INV_SCAN_MAX_LENGTH = 48

/** Spaces, dashes, underscores and control characters out; upper case. */
export function invCleanScan(raw: string): string {
  if (typeof raw !== 'string' || !raw) return ''
  return raw.replace(/[\p{C}\s_-]/gu, '').toUpperCase()
}

/** An 8-digit UPC-E expanded to its 12-digit UPC-A form, or null. */
export function invExpandUpcE(digits: string): string | null {
  if (!/^\d{8}$/.test(digits)) return null
  const ns = digits[0]!
  if (ns !== '0' && ns !== '1') return null
  const d = digits.slice(1, 7)
  const c = digits[7]!
  switch (d[5]) {
    case '0':
    case '1':
    case '2':
      return `${ns}${d[0]}${d[1]}${d[5]}0000${d[2]}${d[3]}${d[4]}${c}`
    case '3':
      return `${ns}${d[0]}${d[1]}${d[2]}00000${d[3]}${d[4]}${c}`
    case '4':
      return `${ns}${d[0]}${d[1]}${d[2]}${d[3]}00000${d[4]}${c}`
    default:
      return `${ns}${d[0]}${d[1]}${d[2]}${d[3]}${d[4]}0000${d[5]}${c}`
  }
}

/**
 * The form a barcode is matched in: tidied, UPC-E expanded, and numeric codes
 * padded to 14 digits so UPC-A, EAN-13 and GTIN-14 of one product are one code.
 */
export function invNormalizeUpc(raw: string | null | undefined): string | null {
  const cleaned = invCleanScan(typeof raw === 'string' ? raw : '')
  if (!cleaned) return null
  if (!/^\d+$/.test(cleaned)) return cleaned
  const digits = cleaned.length === 8 ? (invExpandUpcE(cleaned) ?? cleaned) : cleaned
  return digits.replace(/^0+/, '').padStart(14, '0')
}

export function invIsLikelyScan(value: string): boolean {
  const len = invCleanScan(value).length
  return len >= INV_SCAN_MIN_LENGTH && len <= INV_SCAN_MAX_LENGTH
}

/** SKUs that identify nothing. */
export const INV_PLACEHOLDER_SKUS = new Set(['BOX', 'N/A', 'NA', 'NONE', '-'])
export const INV_MIN_SKU_LENGTH = 3

export type InvSkuGap = 'blank' | 'placeholder'
export function invSkuGap(sku: string | null | undefined): InvSkuGap | null {
  const s = (sku ?? '').trim().toUpperCase()
  if (s === '') return 'blank'
  if (s.length < INV_MIN_SKU_LENGTH || INV_PLACEHOLDER_SKUS.has(s)) return 'placeholder'
  return null
}

export function invHasUpc(upc: string | null | undefined): boolean {
  return (upc ?? '').trim() !== ''
}

export type InvIdentifierGap = 'sku' | 'upc' | 'both'
export function invIdentifierGap(p: { sku?: string | null; upc?: string | null }): InvIdentifierGap | null {
  const noSku = invSkuGap(p.sku) !== null
  const noUpc = !invHasUpc(p.upc)
  if (noSku && noUpc) return 'both'
  if (noSku) return 'sku'
  if (noUpc) return 'upc'
  return null
}

export function invCountIdentifierGaps(products: readonly { sku?: string | null; upc?: string | null }[]): { sku: number; upc: number; both: number; total: number } {
  const counts = { sku: 0, upc: 0, both: 0, total: 0 }
  for (const p of products) {
    const gap = invIdentifierGap(p)
    if (!gap) continue
    counts[gap]++
    counts.total++
  }
  return counts
}

/** Why a SKU counts as missing, in words for the row. */
export function invSkuGapWords(sku: string | null | undefined): string | null {
  const gap = invSkuGap(sku)
  if (gap === 'blank') return 'No SKU'
  if (gap === 'placeholder') return `'${(sku ?? '').trim()}' identifies nothing`
  return null
}

/** The default category list a new workspace starts with (RM's list, in its order). Free text is allowed too. */
export const INV_PRODUCT_CATEGORIES: readonly string[] = [
  'Baseball',
  'Basketball',
  'Combat Sports',
  'Entertainment',
  'Football',
  'Golf',
  'Hockey',
  'Lacrosse',
  'Other Sports',
  'Racing',
  'Soccer',
  'Tennis',
  'Multi-Sport',
  'Disney Lorcana',
  'Magic: The Gathering',
  'One Piece',
  'Pokemon',
  'Yu-Gi-Oh!',
  'Other',
  'Graded Cards',
  'Collectible Toys',
  'Precious Metals'
]

const fold = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')

const BY_FOLDED = new Map<string, string>(INV_PRODUCT_CATEGORIES.map((c) => [fold(c), c]))

/** Names that file under one combined category, so one category cannot split into two cards. */
const COMBINED: Readonly<Record<string, string>> = {
  basketballwnba: 'Basketball',
  wnba: 'Basketball',
  soccersplityear: 'Soccer',
  soccersingleyear: 'Soccer',
  combat: 'Combat Sports',
  ufc: 'Combat Sports',
  mma: 'Combat Sports',
  boxing: 'Combat Sports',
  wrestling: 'Combat Sports',
  multisports: 'Multi-Sport',
  mtg: 'Magic: The Gathering',
  magicthegathering: 'Magic: The Gathering',
  lorcana: 'Disney Lorcana',
  yugioh: 'Yu-Gi-Oh!'
}

/** A typed category, tidied: a known name in its listed spelling, an old name under its combined one, else as typed. */
export function invTidyCategory(category: string | null | undefined): string {
  const text = String(category ?? '').trim().replace(/\s+/g, ' ')
  if (!text) return ''
  const key = fold(text)
  return COMBINED[key] ?? BY_FOLDED.get(key) ?? text
}

/** Price bands for the "Market value" chips, in cents of high bid per stock unit. */
export interface InvPriceBand {
  id: string
  label: string
  min?: number
  max?: number
  unpriced?: boolean
}

export const INV_PRICE_BANDS: readonly InvPriceBand[] = [
  { id: 'unpriced', label: 'Unpriced', unpriced: true },
  { id: 'under100', label: 'Under $100', min: 0, max: 10_000 },
  { id: '100to500', label: '$100 – $499', min: 10_000, max: 50_000 },
  { id: '500to2000', label: '$500 – $1,999', min: 50_000, max: 200_000 },
  { id: 'over2000', label: '$2,000+', min: 200_000 }
]

export function invMatchesPriceBand(highBidCents: number | null | undefined, bandId: string | null): boolean {
  const band = INV_PRICE_BANDS.find((b) => b.id === bandId)
  if (!band) return true
  const priced = highBidCents !== null && highBidCents !== undefined && Number.isFinite(highBidCents) && highBidCents > 0
  if (band.unpriced) return !priced
  if (!priced) return false
  const v = Number(highBidCents)
  if (band.min !== undefined && v < band.min) return false
  if (band.max !== undefined && v >= band.max) return false
  return true
}

export function invCountByPriceBand<T>(rows: readonly T[], highBidOf: (row: T) => number | null | undefined): Record<string, number> {
  const out: Record<string, number> = {}
  for (const band of INV_PRICE_BANDS) out[band.id] = 0
  for (const row of rows) {
    const bid = highBidOf(row)
    for (const band of INV_PRICE_BANDS) if (invMatchesPriceBand(bid, band.id)) out[band.id]! += 1
  }
  return out
}

/** Quick search: every word must appear somewhere in the name, SKU, barcode, category, set or year. */
export function invProductMatches(query: string, p: { name: string; sku?: string | null; upc?: string | null; category?: string | null; setName?: string | null; year?: string | null }): boolean {
  const words = String(query ?? '')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
  if (!words.length) return true
  const hay = [p.name, p.sku, p.upc, p.category, p.setName, p.year].map((v) => String(v ?? '').toLowerCase()).join(' ')
  const upcQuery = invNormalizeUpc(query)
  if (upcQuery && p.upc && invNormalizeUpc(p.upc) === upcQuery) return true
  return words.every((w) => hay.includes(w))
}
