import { instantFromWallClock, wallClockOf } from '../time'

/**
 * THE PRICING AGENT: every rule, no I/O. Ported from RM's pricingAgent.ts.
 *
 * It compares every product we stock against eBay and three hobby stores, works
 * out the least each product can sell for and still keep the margin after the
 * channel's fees, and suggests the price it should go up at on eBay and on the
 * website. Nothing changes until somebody presses Apply.
 *
 *   - The minimum is a margin ON TOP of our cost, after the channel's fees.
 *   - Our cost is what the books will charge: the next unit out, oldest first.
 *   - The WEBSITE price is a little under the cheapest store (rounded down);
 *     failing that, the same as the cheapest; failing that, it is below the
 *     margin and the suggestion is the least we can take.
 *   - The EBAY price is the cheapest matching listing, shipping in, as long as
 *     it keeps the margin.
 *
 * MONEY IS IN CENTS and RATES IN BASIS POINTS (1% = 100), whole numbers: a fee
 * worked out in floating dollars drifts by a cent, and a minimum a cent short
 * misses the margin.
 */

// ---------------------------------------------------------------------------
// Sources

export type PricingStoreSource = 'dacardworld' | 'steelcity' | 'burbank'
export type PricingSource = 'ebay' | PricingStoreSource

export const PRICING_STORE_SOURCES: readonly PricingStoreSource[] = ['dacardworld', 'steelcity', 'burbank']
export const PRICING_SOURCES: readonly PricingSource[] = ['ebay', ...PRICING_STORE_SOURCES]

export const PRICING_SOURCE_LABEL: Record<PricingSource, string> = {
  ebay: 'eBay',
  dacardworld: 'Dave & Adams',
  steelcity: 'Steel City',
  burbank: 'Burbank'
}

/** The store's own address: a pasted link must be on it. */
export const PRICING_STORE_HOST: Record<PricingStoreSource, string> = {
  dacardworld: 'www.dacardworld.com',
  steelcity: 'www.steelcitycollectibles.com',
  burbank: 'www.burbanksportscards.com'
}

export function isPricingStoreSource(v: unknown): v is PricingStoreSource {
  return typeof v === 'string' && (PRICING_STORE_SOURCES as readonly string[]).includes(v)
}

export function isPricingSource(v: unknown): v is PricingSource {
  return typeof v === 'string' && (PRICING_SOURCES as readonly string[]).includes(v)
}

// ---------------------------------------------------------------------------
// Settings

export interface PricingSettings {
  /** The least we take home on top of our cost, after fees, in basis points (600 = 6%). */
  marginBp: number
  /** eBay's final value fee on the part of a sale up to `ebayTierTopCents`. */
  ebayFeeBp: number
  /** Where eBay's lower rate starts. */
  ebayTierTopCents: number
  /** eBay's fee on the part of a sale above `ebayTierTopCents`. */
  ebayFeeOverBp: number
  /** eBay's per-order fee. */
  ebayOrderFeeCents: number
  /**
   * Shipping eBay buyers pay us on top of the price (our eBay shipping policy;
   * 0 = free shipping). eBay's fee is on price AND shipping, and we compete on
   * what the buyer pays in all.
   */
  ebayBuyerShipCents: number
  /** What posting one eBay sale costs us: it comes out of what the buyer pays. */
  ebayShipCostCents: number
  /** The card fee on a website sale. */
  webFeeBp: number
  /** The card fee's fixed part per website sale. */
  webFeeFixedCents: number
  /** How far under the cheapest store the website price goes. */
  undercutBp: number
  /** Scan eBay by itself at these business-clock times (HH:MM). */
  runTimes: string[]
  /** The timed scans are on. */
  auto: boolean
  /** A website price is worked out from the switched-on sources only, and only switched-on stores are read. */
  sources: Record<PricingSource, boolean>
  /** Daily pricing: read the switched-on stores and put the prices on the website, once a day. */
  dailyPricing: boolean
  /** When, on the business clock. */
  dailyPricingAt: string
  /** When daily pricing was last turned on (ISO), set by the server: only a time after it is due. */
  dailyPricingFrom: string | null
  /** eBay's category numbers for sealed sports boxes, cases and packs (asked for in each search). */
  ebayBoxCategory: string
  ebayCaseCategory: string
  ebayPackCategory: string
}

/**
 * eBay US's sealed sports card categories (Sports Trading Cards > Sealed Boxes /
 * Cases / Packs). Settings rather than constants because eBay renumbers its tree
 * now and then.
 */
export const PRICING_DEFAULT_EBAY_BOX_CATEGORY = '261332'
export const PRICING_DEFAULT_EBAY_CASE_CATEGORY = '261333'
export const PRICING_DEFAULT_EBAY_PACK_CATEGORY = '261331'

export const PRICING_DEFAULT_SETTINGS: PricingSettings = {
  marginBp: 600,
  // eBay's published trading-card rate for a Store seller: 12.35% up to $2,500
  // and 2.35% above, plus 40 cents an order. Every figure is editable.
  ebayFeeBp: 1235,
  ebayTierTopCents: 250_000,
  ebayFeeOverBp: 235,
  ebayOrderFeeCents: 40,
  ebayBuyerShipCents: 0,
  ebayShipCostCents: 0,
  webFeeBp: 300,
  webFeeFixedCents: 0,
  undercutBp: 150,
  runTimes: ['07:00', '14:00'],
  auto: true,
  sources: { ebay: false, dacardworld: true, steelcity: true, burbank: false },
  dailyPricing: false,
  dailyPricingAt: '07:30',
  dailyPricingFrom: null,
  ebayBoxCategory: PRICING_DEFAULT_EBAY_BOX_CATEGORY,
  ebayCaseCategory: PRICING_DEFAULT_EBAY_CASE_CATEGORY,
  ebayPackCategory: PRICING_DEFAULT_EBAY_PACK_CATEGORY
}

export type PricingNumberKey =
  | 'marginBp'
  | 'ebayFeeBp'
  | 'ebayTierTopCents'
  | 'ebayFeeOverBp'
  | 'ebayOrderFeeCents'
  | 'ebayBuyerShipCents'
  | 'ebayShipCostCents'
  | 'webFeeBp'
  | 'webFeeFixedCents'
  | 'undercutBp'

/** What each figure may be, in its stored unit, and how it is typed and named. */
export const PRICING_NUMBER_FIELDS: Record<PricingNumberKey, { min: number; max: number; unit: 'bp' | 'cents'; label: string }> = {
  marginBp: { min: 0, max: 10_000, unit: 'bp', label: 'The least we make' },
  ebayFeeBp: { min: 0, max: 5_000, unit: 'bp', label: 'eBay fee' },
  ebayTierTopCents: { min: 0, max: 100_000_000, unit: 'cents', label: 'eBay fee up to' },
  ebayFeeOverBp: { min: 0, max: 5_000, unit: 'bp', label: 'eBay fee above that' },
  ebayOrderFeeCents: { min: 0, max: 10_000, unit: 'cents', label: 'eBay fee per order' },
  ebayBuyerShipCents: { min: 0, max: 100_000, unit: 'cents', label: 'Shipping eBay buyers pay us' },
  ebayShipCostCents: { min: 0, max: 100_000, unit: 'cents', label: 'Our postage per eBay sale' },
  webFeeBp: { min: 0, max: 5_000, unit: 'bp', label: 'Card fee' },
  webFeeFixedCents: { min: 0, max: 10_000, unit: 'cents', label: 'Card fee per sale' },
  undercutBp: { min: 0, max: 5_000, unit: 'bp', label: 'Under the cheapest store by' }
}

export const PRICING_NUMBER_KEYS = Object.keys(PRICING_NUMBER_FIELDS) as PricingNumberKey[]

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/

/** "07:00, 14:00" or a list, cleaned: valid times only, sorted, at most six. */
export function pricingCleanTimes(v: unknown): string[] {
  const list = Array.isArray(v) ? v : String(v ?? '').split(/[,\s]+/)
  const out = new Set<string>()
  for (const t of list) {
    const m = TIME.exec(String(t ?? '').trim())
    if (m) out.add(`${m[1]}:${m[2]}`)
  }
  return [...out].sort().slice(0, 6)
}

function cleanCategory(raw: unknown, fallback: string): string {
  const s = String(raw ?? '')
    .replace(/\D+/g, '')
    .slice(0, 10)
  return s || fallback
}

/** Anything stored, cleaned: never refuses. */
export function pricingCleanSettings(raw: unknown): PricingSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const out: PricingSettings = { ...PRICING_DEFAULT_SETTINGS, sources: { ...PRICING_DEFAULT_SETTINGS.sources } }
  for (const key of PRICING_NUMBER_KEYS) {
    const n = r[key]
    const { min, max } = PRICING_NUMBER_FIELDS[key]
    if (typeof n === 'number' && Number.isSafeInteger(n) && n >= min && n <= max) out[key] = n
  }
  if (r.runTimes !== undefined) out.runTimes = pricingCleanTimes(r.runTimes)
  if (typeof r.auto === 'boolean') out.auto = r.auto
  if (r.sources && typeof r.sources === 'object') {
    for (const k of PRICING_SOURCES) {
      const v = (r.sources as Record<string, unknown>)[k]
      if (typeof v === 'boolean') out.sources[k] = v
    }
  }
  if (typeof r.dailyPricing === 'boolean') out.dailyPricing = r.dailyPricing
  const at = TIME.exec(String(r.dailyPricingAt ?? '').trim())
  if (at) out.dailyPricingAt = `${at[1]}:${at[2]}`
  out.dailyPricingFrom = typeof r.dailyPricingFrom === 'string' && Number.isFinite(Date.parse(r.dailyPricingFrom)) ? r.dailyPricingFrom : null
  out.ebayBoxCategory = cleanCategory(r.ebayBoxCategory, PRICING_DEFAULT_EBAY_BOX_CATEGORY)
  out.ebayCaseCategory = cleanCategory(r.ebayCaseCategory, PRICING_DEFAULT_EBAY_CASE_CATEGORY)
  out.ebayPackCategory = cleanCategory(r.ebayPackCategory, PRICING_DEFAULT_EBAY_PACK_CATEGORY)
  return out
}

function rangeWords(key: PricingNumberKey): string {
  const f = PRICING_NUMBER_FIELDS[key]
  const shown = (n: number) => (f.unit === 'bp' ? String(n / 100) : (n / 100).toLocaleString('en-US'))
  return `${f.label} must be a number from ${shown(f.min)} to ${shown(f.max)}.`
}

/** A change somebody asked for, checked: refused in words rather than quietly changed. */
export function pricingCheckSettings(raw: unknown): { ok: true; settings: PricingSettings } | { ok: false; error: string } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  for (const key of PRICING_NUMBER_KEYS) {
    if (r[key] === undefined) continue
    const n = r[key]
    const { min, max } = PRICING_NUMBER_FIELDS[key]
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < min || n > max) return { ok: false, error: rangeWords(key) }
  }
  if (r.runTimes !== undefined) {
    const typed = (Array.isArray(r.runTimes) ? r.runTimes : String(r.runTimes ?? '').split(/[,\s]+/)).filter((t) => String(t ?? '').trim() !== '')
    const bad = typed.find((t) => !TIME.test(String(t).trim()))
    if (bad !== undefined) return { ok: false, error: `"${String(bad)}" is not a time. Write times like 07:00, 14:00.` }
    if (typed.length > 6) return { ok: false, error: 'At most 6 scans a day.' }
  }
  if (r.auto !== undefined && typeof r.auto !== 'boolean') return { ok: false, error: 'Scanning by itself is on or off.' }
  if (r.sources !== undefined) {
    const src = r.sources as Record<string, unknown> | null
    if (!src || typeof src !== 'object' || Object.entries(src).some(([k, v]) => !isPricingSource(k) || typeof v !== 'boolean')) {
      return { ok: false, error: 'Each price source is on or off.' }
    }
  }
  if (r.dailyPricing !== undefined && typeof r.dailyPricing !== 'boolean') return { ok: false, error: 'Daily pricing is on or off.' }
  if (r.dailyPricingAt !== undefined && !TIME.test(String(r.dailyPricingAt).trim())) {
    return { ok: false, error: `"${String(r.dailyPricingAt)}" is not a time. Write it like 07:30.` }
  }
  for (const k of ['ebayBoxCategory', 'ebayCaseCategory', 'ebayPackCategory'] as const) {
    if (r[k] !== undefined && !/^\d{1,10}$/.test(String(r[k]).trim())) return { ok: false, error: 'An eBay category is its number, for example 261332.' }
  }
  return { ok: true, settings: pricingCleanSettings(r) }
}

/** A percentage typed as "12.35" into basis points (1235); null when it is not one (more than two decimals included). */
export function pricingParsePercent(input: string): number | null {
  const s = String(input ?? '')
    .trim()
    .replace(/[%\s]/g, '')
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(s) ?? /^()\.(\d{1,2})$/.exec(s)
  if (!m) return null
  const bp = (m[1] ? Number(m[1]) : 0) * 100 + (m[2] ? Number(m[2].padEnd(2, '0')) : 0)
  return Number.isSafeInteger(bp) ? bp : null
}

/** Basis points as a person writes the percentage: 1235 -> "12.35", 600 -> "6". */
export function pricingPercentText(bp: number): string {
  if (!Number.isFinite(bp)) return ''
  const whole = Math.trunc(bp / 100)
  const frac = Math.abs(bp % 100)
  if (frac === 0) return String(whole)
  return `${whole}.${String(frac).padStart(2, '0').replace(/0$/, '')}`
}

// ---------------------------------------------------------------------------
// Fees and the minimum

/** round(n / d) for whole numbers, half up, exactly. */
function roundDiv(n: number, d: number): number {
  return Math.floor((2 * n + d) / (2 * d))
}

/** eBay's fees on a sale of `priceCents` (the buyer's total), in cents. */
export function pricingEbayFeeCents(priceCents: number, s: PricingSettings): number {
  if (!(priceCents > 0)) return 0
  const lower = Math.min(priceCents, s.ebayTierTopCents)
  const upper = Math.max(0, priceCents - s.ebayTierTopCents)
  return roundDiv(lower * s.ebayFeeBp + upper * s.ebayFeeOverBp, 10_000) + s.ebayOrderFeeCents
}

/**
 * What we keep from an eBay sale listed at `priceCents`: the buyer pays the
 * price plus our shipping charge, eBay's fee is on all of it, and our postage
 * comes out of it.
 */
export function pricingEbayNetCents(priceCents: number, s: PricingSettings): number {
  const total = priceCents + s.ebayBuyerShipCents
  return total - pricingEbayFeeCents(total, s) - s.ebayShipCostCents
}

/** The card fee on a website sale, in cents. */
export function pricingWebFeeCents(priceCents: number, s: PricingSettings): number {
  if (!(priceCents > 0)) return 0
  return roundDiv(priceCents * s.webFeeBp, 10_000) + s.webFeeFixedCents
}

/** What we keep from a website sale, after the card fee. */
export function pricingWebNetCents(priceCents: number, s: PricingSettings): number {
  return priceCents - pricingWebFeeCents(priceCents, s)
}

/** What we must keep: our cost plus the margin, in cents (rounded up: a cent short misses it). */
export function pricingTargetNetCents(costCents: number, s: PricingSettings): number {
  const n = costCents * (10_000 + s.marginBp)
  return Math.floor((n + 9_999) / 10_000)
}

/**
 * The smallest price, to the cent, whose net covers the target. Worked out from
 * the formula, then walked a cent at a time against the very function that
 * judges it, so rounding inside the fee can never leave it a cent short.
 */
function smallestPrice(target: number, net: (p: number) => number, guess: number): number {
  let p = Math.max(1, Math.ceil(guess))
  for (let i = 0; i < 200 && net(p) < target; i++) p++
  for (let i = 0; i < 200 && p > 1 && net(p - 1) >= target; i++) p--
  return p
}

/** The least we can list at on eBay and still make the margin. */
export function pricingMinEbayCents(costCents: number, s: PricingSettings): number {
  const target = pricingTargetNetCents(costCents, s)
  const fixed = s.ebayOrderFeeCents + s.ebayShipCostCents
  const top = s.ebayTierTopCents
  const a = s.ebayFeeBp / 10_000
  const b = s.ebayFeeOverBp / 10_000
  // The formula gives the buyer's TOTAL; the price is that less our shipping charge.
  let guess = a < 1 ? (target + fixed) / (1 - a) : target * 100
  if (guess > top && b < 1) guess = (target + fixed + top * (a - b)) / (1 - b)
  return smallestPrice(target, (p) => pricingEbayNetCents(p, s), guess - s.ebayBuyerShipCents)
}

/** The least we can sell at on the website and still make the margin. */
export function pricingMinWebCents(costCents: number, s: PricingSettings): number {
  const target = pricingTargetNetCents(costCents, s)
  const a = s.webFeeBp / 10_000
  const guess = a < 1 ? (target + s.webFeeFixedCents) / (1 - a) : target * 100
  return smallestPrice(target, (p) => pricingWebNetCents(p, s), guess)
}

/** What we make on top of our cost, in percent, to one decimal (display only). */
export function pricingMarginOnCost(netCents: number, costCents: number): number | null {
  if (!(costCents > 0)) return null
  return Math.round(((netCents - costCents) / costCents) * 1000) / 10
}

/**
 * The cheapest store's price less the undercut, rounded DOWN: to the dollar
 * from $100 up (a dollar is a fine step there), to the cent below that.
 */
export function pricingUndercutCents(cheapestCents: number, s: PricingSettings): number {
  const raw = Math.floor((cheapestCents * (10_000 - s.undercutBp)) / 10_000)
  const rounded = cheapestCents >= 10_000 ? Math.floor(raw / 100) * 100 : raw
  return Math.max(1, Math.min(rounded, cheapestCents))
}

// ---------------------------------------------------------------------------
// Suggestions

export type PricingAvailability = 'in_stock' | 'preorder' | 'out_of_stock' | 'unknown'

export const PRICING_AVAILABILITIES: readonly PricingAvailability[] = ['in_stock', 'preorder', 'out_of_stock', 'unknown']

export function isPricingAvailability(v: unknown): v is PricingAvailability {
  return typeof v === 'string' && (PRICING_AVAILABILITIES as readonly string[]).includes(v)
}

/** Can a buyer order it there today? A pre-order counts: it is an offer we compete with. */
export function pricingCanBuy(a: PricingAvailability): boolean {
  return a === 'in_stock' || a === 'preorder'
}

/** One price a website suggestion may be worked from: a store's, or eBay's cheapest matching listing. */
export interface PricingQuoteInput {
  source: PricingSource
  priceCents: number
  availability: PricingAvailability
}

export type PricingRule = 'under' | 'match' | 'below_min' | 'no_market' | 'no_cost'

export interface PricingSuggestion {
  /** The price to apply, or null when there is nothing to apply. */
  priceCents: number | null
  /** The least that still makes the margin, or null with no cost. */
  minCents: number | null
  rule: PricingRule
  /** The market figure it was worked from. */
  market: { source: PricingSource; priceCents: number } | null
  /** What we would make on top of cost at the suggested price, percent (one decimal). */
  marginPct: number | null
  /** It makes the margin at the market. */
  viable: boolean | null
}

/** THE WEBSITE PRICE: under the cheapest, else the cheapest, else not viable. */
export function pricingSuggestWebPrice(costCents: number | null, quotes: readonly PricingQuoteInput[], s: PricingSettings): PricingSuggestion {
  const live = quotes.filter((q) => pricingCanBuy(q.availability) && q.priceCents > 0)
  const cheapest = live.length ? live.reduce((a, b) => (b.priceCents < a.priceCents ? b : a)) : null
  const market = cheapest ? { source: cheapest.source, priceCents: cheapest.priceCents } : null
  if (costCents === null || !(costCents > 0)) {
    return { priceCents: null, minCents: null, rule: 'no_cost', market, marginPct: null, viable: null }
  }
  const min = pricingMinWebCents(costCents, s)
  if (!cheapest) return { priceCents: null, minCents: min, rule: 'no_market', market: null, marginPct: null, viable: null }
  const under = pricingUndercutCents(cheapest.priceCents, s)
  const pick = (price: number, rule: PricingRule, viable: boolean): PricingSuggestion => ({
    priceCents: price,
    minCents: min,
    rule,
    market,
    marginPct: pricingMarginOnCost(pricingWebNetCents(price, s), costCents),
    viable
  })
  if (under < cheapest.priceCents && under >= min) return pick(under, 'under', true)
  if (cheapest.priceCents >= min) return pick(cheapest.priceCents, 'match', true)
  return pick(min, 'below_min', false)
}

export interface PricingEbayListing {
  itemId: string
  title: string
  /** The buyer's total: price plus shipping. */
  totalCents: number
  url: string
}

/**
 * THE EBAY PRICE: the cheapest matching listing, as long as it makes the
 * margin. Compared on what the buyer pays in all, so the price suggested is the
 * cheapest's total less what we charge for shipping.
 */
export function pricingSuggestEbayPrice(costCents: number | null, listings: readonly PricingEbayListing[], s: PricingSettings): PricingSuggestion {
  const live = listings.filter((l) => l.totalCents > 0)
  const cheapest = live.length ? live.reduce((a, b) => (b.totalCents < a.totalCents ? b : a)) : null
  const market = cheapest ? { source: 'ebay' as PricingSource, priceCents: cheapest.totalCents } : null
  if (costCents === null || !(costCents > 0)) {
    return { priceCents: null, minCents: null, rule: 'no_cost', market, marginPct: null, viable: null }
  }
  const min = pricingMinEbayCents(costCents, s)
  if (!cheapest) return { priceCents: null, minCents: min, rule: 'no_market', market: null, marginPct: null, viable: null }
  const match = cheapest.totalCents - s.ebayBuyerShipCents
  const ok = match >= min
  const price = ok ? match : min
  return {
    priceCents: price,
    minCents: min,
    rule: ok ? 'match' : 'below_min',
    market,
    marginPct: pricingMarginOnCost(pricingEbayNetCents(price, s), costCents),
    viable: ok
  }
}

export const PRICING_RULE_WORDS: Record<PricingRule, string> = {
  under: 'Under the cheapest store',
  match: 'Same as the cheapest',
  below_min: 'Market is below our minimum',
  no_market: 'No price found yet',
  no_cost: 'No cost recorded'
}

// ---------------------------------------------------------------------------
// Reading a product title

export type PricingUnitKind = 'case' | 'box' | 'pack'

export interface PricingTitleKey {
  /** "2024" or "2024-25". */
  year: string | null
  brands: string[]
  sport: string | null
  unit: PricingUnitKind | null
  /** Box types and editions that make it a different product: jumbo, blaster, fotl … */
  variants: string[]
  /** Everything else that names the product: chrome, prizm, update, series1 … */
  words: string[]
}

const BRANDS: Array<[RegExp, string]> = [
  [/\btopps\b/, 'topps'],
  [/\bbowman\b/, 'bowman'],
  [/\bpanini\b/, 'panini'],
  [/\bdonruss\b/, 'donruss'],
  [/\bupper\s*deck\b|\bud\b/, 'upperdeck'],
  [/\bleaf\b/, 'leaf'],
  [/\bfleer\b/, 'fleer'],
  [/\bonyx\b/, 'onyx'],
  [/\bwild\s*card\b/, 'wildcard'],
  [/\bsage\b/, 'sage'],
  [/\bfutera\b/, 'futera'],
  [/\bpok[eé]mon\b/, 'pokemon']
]

// One maker owns another's line ("Donruss Optic" and "Panini Donruss Optic" are
// the same box), so a brand is only a CONFLICT across these families.
const FAMILY: Record<string, string> = { donruss: 'panini', bowman: 'topps', fleer: 'upperdeck' }

const SPORTS: Array<[RegExp, string]> = [
  [/\bbaseball\b|\bmlb\b/, 'baseball'],
  [/\bbasketball\b|\bnba\b|\bwnba\b/, 'basketball'],
  [/\bfootball\b|\bnfl\b/, 'football'],
  [/\bhockey\b|\bnhl\b/, 'hockey'],
  [/\bsoccer\b|\bfifa\b|\bmls\b|\bpremier\s+league\b|\buefa\b|\bfutbol\b/, 'soccer'],
  [/\bufc\b|\bmma\b|\bcombat\b|\bboxing\b/, 'combat'],
  [/\bwwe\b|\bwrestling\b/, 'wrestling'],
  [/\bf1\b|\bformula\s*1\b|\bnascar\b|\bracing\b/, 'racing'],
  [/\bgolf\b|\bpga\b/, 'golf'],
  [/\btennis\b/, 'tennis']
]

/** The app's own categories, read the same way. */
const CATEGORY_SPORT: Record<string, string> = {
  baseball: 'baseball',
  basketball: 'basketball',
  football: 'football',
  hockey: 'hockey',
  soccer: 'soccer',
  'combat sports': 'combat',
  wrestling: 'wrestling',
  racing: 'racing',
  golf: 'golf',
  tennis: 'tennis'
}

const VARIANTS: Array<[RegExp, string]> = [
  [/\bjumbo\b|\bhta\b/, 'jumbo'],
  [/\bblaster\b/, 'blaster'],
  [/\bmega\b/, 'mega'],
  [/\bhanger\b/, 'hanger'],
  [/\bcello\b/, 'cello'],
  [/\bfat\s*pack\b/, 'fat'],
  [/\bvalue\b/, 'value'],
  [/\bretail\b/, 'retail'],
  [/\bchoice\b/, 'choice'],
  [/\bfotl\b|\bfirst\s+off\s+the\s+line\b|\b1st\s+off\s+the\s+line\b/, 'fotl'],
  [/\bbreakers?'?\s*delight\b|\bbd\b/, 'delight'],
  [/\bh2\b|\bhybrid\b/, 'hybrid'],
  [/\bsuper\s*box\b|\bsuperbox\b/, 'super'],
  [/\bmonster\b/, 'monster'],
  [/\blite\b|\blight\b/, 'lite'],
  [/\bcompact\b/, 'compact'],
  [/\bsapphire\b/, 'sapphire'],
  [/\bdelight\b/, 'delight'],
  [/\binner\s+case\b/, 'inner'],
  [/\bhalf\s+case\b/, 'halfcase'],
  [/\bmini\b/, 'mini'],
  [/\bfanatics\b|\bfanatics\s+exclusive\b/, 'fanatics'],
  [/\bpreferred\b/, 'preferred'],
  [/\b1st\s+edition\b|\bfirst\s+edition\b/, 'firstedition'],
  [/\binternational\b|\bint'?l\b/, 'international'],
  [/\bjapanese\b|\bjapan\b/, 'japanese'],
  [/\belite\s+trainer\b|\betb\b/, 'etb'],
  [/\bbooster\s+bundle\b/, 'boosterbundle']
]

/** Words before "edition" that do not make it another product. */
const EDITION_PLAIN = new Set(['first', '1st', 'limited', 'special', 'collectors', "collector's", 'hobby', 'retail', 'english', 'new', 'standard'])

/** Words that say nothing about WHICH product: dropped before comparing. */
const NOISE = new Set([
  'box', 'boxes', 'case', 'cases', 'pack', 'packs', 'hobby', 'sealed', 'factory', 'new', 'brand', 'trading', 'cards',
  'card', 'sports', 'sport', 'the', 'and', 'of', 'a', 'an', 'in', 'hand', 'ships', 'ship', 'free', 'shipping',
  'fast', 'usa', 'us', 'edition', 'set', 'series', 'mlb', 'nba', 'nfl', 'nhl', 'wnba', 'with', 'per', 'w', 'x',
  'tcg', 'sealedbox', 'master', 'full', 'unopened', 'nib', 'bnib', 'lot', 'item', 'official', 'licensed', 'release',
  'pre', 'order', 'preorder', 'presale', 'ct', 'count', 'pk', 'bx', 'cs'
])

/**
 * Titles that are NOT the product itself: a single pack out of a box. Refused
 * only when OUR product is not a pack: a pack listing is a pack.
 */
const NOT_A_PACK = /\bsingle\s+pack\b|\b1\s+pack\b|\bone\s+pack\b|\bloose\s+pack\b|\bpacks?\s+from\b/

/** A break spot, an opened or empty box, a "lot": only ever used to throw eBay listings out. */
const EBAY_REFUSE =
  /\bbreak\b|\bbreaks\b|\bspots?\b|\bpyt\b|\bpick\s+your\b|\brandom\b|\brt\b|\bteam\b|\bdivision\b|\bopened\b|\bempty\b|\bno\s+cards\b|\brepack\b|\bresealed\b|\bread\b|\bproxy\b|\bcustom\b|\bdigital\b|\bcode\b|\bonline\b|\bwrapper\b|\bcardboard\b|\bdisplay\s+only\b|\blive\b|\bpersonal\b|\bphoto\b|\bpicture\b|\bimage\b/

function normalise(text: string): string {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&amp;/g, '&')
    .replace(/[\u2019`]/g, "'")
    .replace(/[^a-z0-9'&/\- ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function readYear(t: string): string | null {
  const m = /\b((?:19|20)\d{2})\s*[-/]\s*((?:19|20)?\d{2})\b/.exec(t) ?? /\b((?:19|20)\d{2})\b/.exec(t)
  if (!m) return null
  if (!m[2]) return m[1]!
  const end = m[2].slice(-2)
  // "2024-25" is a season; "2024-2025" the same season written out.
  return Number(end) === (Number(m[1]!.slice(-2)) + 1) % 100 ? `${m[1]}-${end}` : m[1]!
}

function readUnit(t: string): PricingUnitKind | null {
  // "Case fresh", "case hits", "from a sealed case" describe a BOX: they are
  // not the unit. A title naming both a box and a case is a case only when it
  // says how many boxes the case holds ("12-box case", "case of 12 boxes").
  const u = t.replace(/\bcase[\s-]+(fresh|hits?|pulls?)\b/g, ' ').replace(/\b(fresh\s+)?(from|out\s+of|off)\s+(an?\s+|the\s+)?(sealed\s+|hobby\s+|master\s+)*case\b/g, ' ')
  const hasCase = /\bcases?\b/.test(u)
  const hasBox = /\bbox(es)?\b|\bdisplay\b|\betb\b|\belite\s+trainer\b|\bbundle\b|\btin\b/.test(u)
  if (hasCase && hasBox) {
    const sized =
      /\b\d+\s*-?\s*box(es)?\s+(hobby\s+|jumbo\s+|blaster\s+|mega\s+)?(sealed\s+)?case\b/.test(u) ||
      /\bcases?\s*\(?\s*(of\s+)?\d+\s*(hobby\s+)?box(es)?\b/.test(u) ||
      /\b(master|inner|sealed|factory)\s+case\b/.test(u)
    return sized ? 'case' : 'box'
  }
  if (hasCase) return 'case'
  if (hasBox) return 'box'
  if (/\bpacks?\b|\bblister\b/.test(u)) return 'pack'
  return null
}

/**
 * A title read for comparing. `hints` are the app's own facts about OUR
 * product; they win over what the name happens to say.
 */
export function pricingParseTitle(title: string, hints: { year?: number | string | null; category?: string | null; unit?: string | null } = {}): PricingTitleKey {
  const t = normalise(title)
  const brands = new Set<string>()
  for (const [re, b] of BRANDS) if (re.test(t)) brands.add(b)
  let sport: string | null = null
  for (const [re, s] of SPORTS) {
    if (re.test(t)) {
      sport = s
      break
    }
  }
  const cat = String(hints.category ?? '')
    .trim()
    .toLowerCase()
  if (CATEGORY_SPORT[cat]) sport = CATEGORY_SPORT[cat]!
  const variants = new Set<string>()
  for (const [re, v] of VARIANTS) if (re.test(t)) variants.add(v)
  // "Logofractor Edition": an EDITION is another product unless it is one
  // already read above (Sapphire) or a word that says nothing.
  for (const m of t.matchAll(/\b([a-z0-9']+)\s+edition\b/g)) {
    const w = m[1]!
    if (EDITION_PLAIN.has(w) || [...variants].some((v) => v.startsWith(w) || w.startsWith(v))) continue
    variants.add(`edition:${w}`)
  }
  let year = readYear(t)
  if (hints.year !== undefined && hints.year !== null && String(hints.year).trim()) {
    const hy = readYear(String(hints.year))
    // The catalog keeps a season as its first year: keep the name's "2024-25"
    // when it agrees, otherwise trust the catalog.
    if (hy && !(year && year.startsWith(hy))) year = hy
  }
  let unit = readUnit(t)
  const hu = String(hints.unit ?? '')
    .trim()
    .toLowerCase()
  if (hu === 'case' || hu === 'box' || hu === 'pack') unit = hu
  const consumed = new Set<string>()
  for (const [re] of [...BRANDS, ...SPORTS, ...VARIANTS]) {
    const m = t.match(new RegExp(re.source, 'g'))
    if (m) for (const w of m) for (const part of w.split(/\s+/)) consumed.add(part)
  }
  const words = new Set<string>()
  const tokens = t
    .replace(/\b(?:19|20)\d{2}\s*[-/]\s*(?:19|20)?\d{2}\b/g, ' ')
    .replace(/\b(?:19|20)\d{2}\b/g, ' ')
    .split(/[\s/-]+/)
  for (let i = 0; i < tokens.length; i++) {
    let w = tokens[i]!.replace(/^'+|'+$/g, '')
    if (!w || consumed.has(w)) continue
    // "Series 1", "Series One": one word, so Series 1 and Series 2 never match.
    if ((w === 'series' || w === 'ser') && tokens[i + 1]) {
      const next = tokens[i + 1]!
      const n = ({ one: '1', two: '2', three: '3' } as Record<string, string>)[next] ?? next
      if (/^\d$/.test(n)) {
        words.add(`series${n}`)
        i++
        continue
      }
    }
    if (/^\d+$/.test(w) && Number(w) > 1 && tokens[i + 1] && /^(box|boxes|pack|packs|ct|count|card|cards)$/.test(tokens[i + 1]!)) {
      i++
      continue
    }
    if (NOISE.has(w) || w.length < 2) continue
    if (w.endsWith("'s")) w = w.slice(0, -2)
    words.add(w)
  }
  return { year, brands: [...brands].sort(), sport, unit, variants: [...variants].sort(), words: [...words].sort() }
}

function family(b: string): string {
  return FAMILY[b] ?? b
}

/**
 * NAMING WORDS THAT MAKE IT ANOTHER PRODUCT. "Topps Chrome" and "Topps Chrome
 * Update" share every word of the first name, so a listing's EXTRA words matter
 * too; but most extra words on a listing are a player's name or "IN HAND". An
 * extra word counts against a match when it is one of these product lines, or
 * a word from the name of any other product we stock (the `vocabulary`).
 */
const DISTINCT = new Set(
  (
    'update updates heritage finest inception archives stadium club gallery allen ginter museum tribute dynasty ' +
    'definitive sterling transcendent tier triple threads chrome draft platinum black gold cosmic optic select mosaic ' +
    'prizm contenders national treasures flawless immaculate spectra obsidian origins phoenix chronicles revolution ' +
    'hoops absolute certified crown royale illusions playoff score elite limited noir eminence impeccable luminance ' +
    'zenith recon legacy signature signatures pristine big league living now pro debut holiday opening day ' +
    'series1 series2 series3 midnight bunt clearly authentic tek high five star dime fireworks rookies prospects ' +
    'premium premier merlin chrome-update overtime megacracks match attax lux logofractor baller huddle asia tmall ' +
    'flashbacks sonic'
  ).split(/\s+/)
)

function extraDistinct(ours: PricingTitleKey, theirs: PricingTitleKey, vocabulary?: ReadonlySet<string>): string[] {
  const a = new Set(ours.words)
  return theirs.words.filter((w) => !a.has(w) && (DISTINCT.has(w) || (vocabulary?.has(w) ?? false)))
}

/** Every naming word in the products we stock: see DISTINCT. */
export function pricingCatalogVocabulary(keys: readonly PricingTitleKey[]): Set<string> {
  const out = new Set<string>()
  for (const k of keys) for (const w of k.words) out.add(w)
  return out
}

export interface PricingMatchVerdict {
  /** 0-100. */
  score: number
  /** Why it is not a match, in words; null when it may be. */
  refused: string | null
}

/**
 * HOW CLOSE a title is to our product. Anything that makes it a different
 * product (another year, sport, maker, box type, or a case against a box)
 * refuses it outright; then the naming words are compared.
 */
export function pricingMatchScore(ours: PricingTitleKey, theirs: PricingTitleKey, vocabulary?: ReadonlySet<string>): PricingMatchVerdict {
  if (ours.year && theirs.year && ours.year !== theirs.year && !theirs.year.startsWith(ours.year) && !ours.year.startsWith(theirs.year)) {
    return { score: 0, refused: `a different year (${theirs.year})` }
  }
  if (ours.sport && theirs.sport && ours.sport !== theirs.sport) return { score: 0, refused: `a different sport (${theirs.sport})` }
  if (ours.unit && theirs.unit && ours.unit !== theirs.unit) return { score: 0, refused: `a ${theirs.unit}, not a ${ours.unit}` }
  const of = new Set(ours.brands.map(family))
  const tf = new Set(theirs.brands.map(family))
  if (of.size && tf.size && ![...of].some((b) => tf.has(b))) return { score: 0, refused: 'a different maker' }
  const ov = ours.variants.join(',')
  const tv = theirs.variants.join(',')
  if (ov !== tv) return { score: 0, refused: tv ? `a different box type (${theirs.variants.join(', ')})` : 'a different box type' }
  const a = new Set(ours.words)
  const b = new Set(theirs.words)
  const shared = [...a].filter((w) => b.has(w)).length
  const union = new Set([...a, ...b]).size
  // OUR words are the product's name; a listing missing one of them is another
  // product far more often than a listing with extra words is.
  const missing = [...a].filter((w) => !b.has(w)).length
  let score = union ? Math.round((shared / union) * 70) : 35
  if (a.size && missing === 0) score += 20
  if (ours.year && theirs.year) score += 5
  if (ours.sport && theirs.sport) score += 3
  if (ours.unit && theirs.unit) score += 2
  // An extra product-line word ("Update") pulls it well under the suggestion
  // line, so the exact product, when the store has it, always wins.
  score -= 30 * extraDistinct(ours, theirs, vocabulary).length
  return { score: Math.max(0, Math.min(100, score)), refused: null }
}

/** A confirmed-quality match for a store suggestion. */
export const PRICING_SUGGEST_AT = 60

/**
 * EBAY'S STRICT TEST: nobody confirms each eBay listing, so a listing counts
 * only when every word of our product's name is in it, the year, sport and box
 * type agree, and it is not a break, a pack out of the box, or an opened box.
 */
export function pricingEbayListingMatches(ours: PricingTitleKey, title: string, vocabulary?: ReadonlySet<string>): PricingMatchVerdict {
  const t = normalise(title)
  const refuse = EBAY_REFUSE.exec(t) ?? (ours.unit === 'pack' ? null : NOT_A_PACK.exec(t))
  if (refuse) return { score: 0, refused: `it says "${refuse[0]}"` }
  const theirs = pricingParseTitle(title)
  if (ours.year && !theirs.year) return { score: 0, refused: 'no year in the title' }
  if (ours.unit && !theirs.unit) return { score: 0, refused: 'it does not say box, case or pack' }
  const v = pricingMatchScore(ours, theirs, vocabulary)
  if (v.refused) return v
  const b = new Set(theirs.words)
  const missing = ours.words.filter((w) => !b.has(w))
  if (missing.length) return { score: 0, refused: `it does not say "${missing.join(' ')}"` }
  const extra = extraDistinct(ours, theirs, vocabulary)
  if (extra.length) return { score: 0, refused: `it is another product ("${extra.join(' ')}")` }
  return v
}

/** The UPC on both sides is the surest match there is. */
export function pricingCleanUpc(v: unknown): string {
  const d = String(v ?? '').replace(/\D/g, '')
  if (d.length === 13 && d.startsWith('0')) return d.slice(1)
  return d.length === 12 ? d : ''
}

// ---------------------------------------------------------------------------
// What eBay is asked for

const QUERY_DROP = new Set(['hobby', 'sealed', 'factory', 'new', 'box', 'boxes', 'case', 'cases', 'pack', 'packs', 'the', 'and', 'of', 'a', 'an', 'trading', 'card', 'cards', 'ct', 'count', 'w', 'with', '-', '&'])

/**
 * The words eBay is asked for: the product's OWN words, as its name says them.
 * eBay matches every word asked, so a word the app filed it under ("racing"
 * for F1) would find nothing. Counts, "hobby", "sealed" and the unit's own
 * words are left out; the matcher judges what comes back.
 */
export function pricingEbayQuery(p: { name: string; unitType: string; key: PricingTitleKey }): string {
  const k = p.key
  const unit = k.unit ?? (p.unitType === 'case' || p.unitType === 'box' || p.unitType === 'pack' ? p.unitType : null)
  const words = String(p.name)
    .toLowerCase()
    .replace(/[^a-z0-9&'\- ]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !/^(19|20)\d{2}([-/]\d{2,4})?$/.test(w) && !/^\d+(-?(box|boxes|pack|packs|ct|card|cards))?$/.test(w) && !QUERY_DROP.has(w))
  return [k.year?.slice(0, 4), ...words, unit]
    .filter((w): w is string => !!w)
    .join(' ')
    .slice(0, 100)
}

/** The eBay category a search for this unit is asked in, from the settings. */
export function pricingEbayCategory(unit: string | null, s: Pick<PricingSettings, 'ebayBoxCategory' | 'ebayCaseCategory' | 'ebayPackCategory'>): string {
  return unit === 'case' ? s.ebayCaseCategory : unit === 'pack' ? s.ebayPackCategory : unit === 'box' ? s.ebayBoxCategory : ''
}

function dollarsToCents(v: unknown): number | null {
  const raw = (v as { value?: unknown } | undefined)?.value ?? v
  const s = String(raw ?? '').trim()
  if (!/^\d+(\.\d+)?$/.test(s)) return null
  const [whole, frac = ''] = s.split('.')
  const cents = Number(whole) * 100 + Number((frac + '00').slice(0, 2)) + (Number(frac.charAt(2) || '0') >= 5 ? 1 : 0)
  return Number.isSafeInteger(cents) ? cents : null
}

/** One eBay search result, read: the buyer's total is the price plus the cheapest stated shipping. */
export function pricingReadItemSummary(raw: unknown): PricingEbayListing | null {
  const it = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const price = it.price as { value?: unknown; currency?: unknown } | undefined
  if (!price || String(price.currency ?? 'USD').toUpperCase() !== 'USD') return null
  const cents = dollarsToCents(price)
  if (cents === null || cents <= 0) return null
  const options = Array.isArray(it.shippingOptions) ? (it.shippingOptions as Array<Record<string, unknown>>) : []
  let ship: number | null = null
  for (const o of options) {
    const c = dollarsToCents(o.shippingCost)
    if (c !== null && (ship === null || c < ship)) ship = c
  }
  // A listing whose shipping is worked out at checkout states none here; it is
  // counted at its price alone rather than dropped.
  const title = typeof it.title === 'string' ? it.title : ''
  if (!title) return null
  return {
    itemId: typeof it.itemId === 'string' ? it.itemId : '',
    title,
    totalCents: cents + (ship ?? 0),
    url: typeof it.itemWebUrl === 'string' ? it.itemWebUrl : ''
  }
}

// ---------------------------------------------------------------------------
// Reading a store's product page

export interface PricingPageRead {
  title: string | null
  priceCents: number | null
  availability: PricingAvailability
  upc: string
}

function decodeEntities(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, '&')
}

function moneyCents(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? Math.round(v * 100) : null
  const s = String(v ?? '').replace(/[^0-9.]/g, '')
  if (!s || !/^\d+(\.\d+)?$/.test(s)) return null
  const n = dollarsToCents(s)
  return n !== null && n > 0 ? n : null
}

function availabilityOf(v: unknown): PricingAvailability {
  const s = String(v ?? '').toLowerCase()
  if (!s) return 'unknown'
  if (/preorder|pre-order|presale|backorder/.test(s)) return 'preorder'
  if (/outofstock|soldout|sold out|out of stock|discontinued/.test(s)) return 'out_of_stock'
  if (/instock|in stock|limitedavailability|onlineonly|instoreonly/.test(s)) return 'in_stock'
  return 'unknown'
}

function jsonLdBlocks(html: string): unknown[] {
  const out: unknown[] = []
  const re = /<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(html))) {
    try {
      out.push(JSON.parse(m[1]!.trim()))
    } catch {
      // A broken block is skipped, never guessed at.
    }
  }
  return out
}

function walk(node: unknown, visit: (o: Record<string, unknown>) => void, depth = 0): void {
  if (depth > 6 || !node) return
  if (Array.isArray(node)) {
    for (const n of node) walk(n, visit, depth + 1)
    return
  }
  if (typeof node !== 'object') return
  const o = node as Record<string, unknown>
  visit(o)
  for (const k of ['@graph', 'mainEntity', 'itemListElement', 'item']) if (o[k]) walk(o[k], visit, depth + 1)
}

function isType(o: Record<string, unknown>, type: string): boolean {
  const t = o['@type']
  return Array.isArray(t) ? t.includes(type) : t === type
}

function metaContent(html: string, key: string): string | null {
  const re = new RegExp(`<meta[^>]+(?:property|name|itemprop)\\s*=\\s*["']${key.replace(/[.:]/g, (ch) => `\\${ch}`)}["'][^>]*>`, 'i')
  const tag = re.exec(html)?.[0]
  if (!tag) return null
  const m = /content\s*=\s*["']([^"']*)["']/i.exec(tag)
  return m ? decodeEntities(m[1]!).trim() : null
}

/**
 * The price on a store's product page, read from what the page states for
 * search engines (schema.org Product data first, then the product meta tags),
 * never from the page's look, which changes every redesign.
 */
export function pricingReadProductPage(html: string): PricingPageRead {
  let title: string | null = null
  let price: number | null = null
  let availability: PricingAvailability = 'unknown'
  let upc = ''
  for (const block of jsonLdBlocks(html)) {
    walk(block, (o) => {
      if (!isType(o, 'Product') || price !== null) return
      if (typeof o.name === 'string') title = decodeEntities(o.name).trim()
      for (const k of ['gtin12', 'gtin13', 'gtin', 'upc']) if (!upc && o[k]) upc = pricingCleanUpc(o[k])
      const offers = Array.isArray(o.offers) ? o.offers : o.offers ? [o.offers] : []
      for (const raw of offers) {
        const offer = raw as Record<string, unknown>
        const p = moneyCents(offer.price ?? offer.lowPrice ?? (offer.priceSpecification as Record<string, unknown> | undefined)?.price)
        if (p !== null && (offer.priceCurrency === undefined || String(offer.priceCurrency).toUpperCase() === 'USD')) {
          price = p
          availability = availabilityOf(offer.availability)
          break
        }
      }
    })
    if (price !== null) break
  }
  if (price === null) {
    price = moneyCents(metaContent(html, 'product:price:amount') ?? metaContent(html, 'og:price:amount') ?? metaContent(html, 'price'))
  }
  if (availability === 'unknown') {
    availability = availabilityOf(metaContent(html, 'product:availability') ?? metaContent(html, 'og:availability') ?? metaContent(html, 'availability'))
  }
  if (!title) title = metaContent(html, 'og:title') ?? /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? null
  if (title) title = decodeEntities(title).replace(/\s+/g, ' ').trim() || null
  if (availability === 'unknown' && price !== null) {
    const text = html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ')
    if (/\bpre-?order\b/i.test(text)) availability = 'preorder'
    else if (/\bsold out\b|\bout of stock\b/i.test(text)) availability = 'out_of_stock'
    else if (/\badd to cart\b/i.test(text)) availability = 'in_stock'
  }
  return { title, priceCents: price, availability, upc }
}

/** Which of the three stores an address is on, or null. */
export function pricingStoreSourceOf(url: string): PricingStoreSource | null {
  let host = ''
  try {
    host = new URL(url).hostname.toLowerCase()
  } catch {
    return null
  }
  for (const s of PRICING_STORE_SOURCES) if (host === PRICING_STORE_HOST[s] || host === PRICING_STORE_HOST[s].replace(/^www\./, '')) return s
  return null
}

/** A pasted link, checked: on that store, https, no stray parts. */
export function pricingCleanStoreUrl(source: PricingStoreSource, raw: unknown): { ok: true; url: string } | { ok: false; error: string } {
  const s = String(raw ?? '').trim()
  let u: URL
  try {
    u = new URL(s)
  } catch {
    return { ok: false, error: 'Paste the whole link to the product page, starting with https://.' }
  }
  const host = PRICING_STORE_HOST[source]
  if (u.protocol !== 'https:' || (u.hostname !== host && u.hostname !== host.replace(/^www\./, '')) || u.username || u.password || (u.port && u.port !== '443')) {
    return { ok: false, error: `That link is not on ${PRICING_SOURCE_LABEL[source]} (${host}).` }
  }
  u.hash = ''
  u.hostname = host
  return { ok: true, url: u.toString() }
}

/**
 * A person searching for the store's page: a web search scoped to the store
 * (the stores' own search is out of bounds to crawlers, and this finds the
 * page just as well).
 */
export function pricingFindUrl(source: PricingStoreSource, name: string): string {
  return `https://www.google.com/search?q=${encodeURIComponent(`site:${PRICING_STORE_HOST[source]} ${name}`)}`
}

// ---------------------------------------------------------------------------
// When it runs by itself

/**
 * Is a timed run due? Due when one of today's times (business clock) has
 * passed and the last run started before it. A server that was asleep at 07:00
 * runs when it wakes, once, not once for every time it missed.
 */
export function pricingScanDue(lastStartedIso: string | null, nowMs: number, s: Pick<PricingSettings, 'auto' | 'runTimes'>, zone: string): boolean {
  if (!s.auto || !s.runTimes.length) return false
  const wc = wallClockOf(nowMs, zone)
  if (!wc) return false
  const last = lastStartedIso ? Date.parse(lastStartedIso) : NaN
  let latestPassed = -Infinity
  for (const t of s.runTimes) {
    const [h, m] = t.split(':').map(Number) as [number, number]
    const at = instantFromWallClock({ year: wc.year, month: wc.month, day: wc.day, hour: h, minute: m, second: 0 }, zone)
    if (Number.isFinite(at) && at <= nowMs && at > latestPassed) latestPassed = at
  }
  if (!Number.isFinite(latestPassed)) return false
  return !(last >= latestPassed)
}

/** Is daily pricing due? Never while off; the later of the last run and when it was turned on must be before today's time. */
export function pricingDailyDue(lastRunIso: string | null, nowMs: number, s: Pick<PricingSettings, 'dailyPricing' | 'dailyPricingAt' | 'dailyPricingFrom'>, zone: string): boolean {
  if (!s.dailyPricing) return false
  const since = [lastRunIso, s.dailyPricingFrom].filter((x): x is string => !!x).sort((a, b) => Date.parse(a) - Date.parse(b)).pop() ?? null
  return pricingScanDue(since, nowMs, { auto: true, runTimes: [s.dailyPricingAt] }, zone)
}
