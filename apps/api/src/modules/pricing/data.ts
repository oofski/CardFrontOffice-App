import { and, asc, desc, gt, inArray, lt } from 'drizzle-orm'
import {
  inventoryLots,
  pricingEbayLooks,
  pricingEbayPrices,
  pricingMatches,
  pricingQuotes,
  pricingSettings,
  pricingWebPrices,
  type OrgTx
} from '@cfo/db'
import {
  PRICING_KEEP_QUOTES_DAYS,
  PRICING_STORE_PRICE_DAYS,
  PRICING_STORE_SOURCES,
  invAvgStockUnitCost,
  invDescribeQty,
  invUnitsPerStockUnit,
  isPricingAvailability,
  pricingCatalogVocabulary,
  pricingCleanSettings,
  pricingFindUrl,
  pricingParseTitle,
  pricingSuggestEbayPrice,
  pricingSuggestWebPrice,
  type PricingAvailability,
  type PricingEbayListing,
  type PricingQuoteInput,
  type PricingSettings,
  type PricingSource,
  type PricingStoreSource,
  type PricingSuggestion,
  type PricingTitleKey
} from '@cfo/domain'
import { loadProducts, type ProductRow } from '../inventory/view'
import { incomingSupply, type PricingSupplyLine } from './hooks'

const DAY = 86_400_000

// ---------------------------------------------------------------------------
// Settings

export async function loadSettings(tx: OrgTx): Promise<PricingSettings> {
  const [row] = await tx.select({ settings: pricingSettings.settings }).from(pricingSettings).limit(1)
  return pricingCleanSettings(row?.settings ?? {})
}

export async function saveSettings(tx: OrgTx, orgId: string, userId: string, next: PricingSettings): Promise<void> {
  await tx
    .insert(pricingSettings)
    .values({ orgId, settings: next, updatedBy: userId })
    .onConflictDoUpdate({ target: [pricingSettings.orgId], set: { settings: next, updatedBy: userId, updatedAt: new Date() } })
}

// ---------------------------------------------------------------------------
// The products pricing looks at: on a shelf, or on the way.

export interface PricingProduct {
  row: ProductRow
  incoming: number
  key: PricingTitleKey
}

export function titleKey(p: Pick<ProductRow, 'name' | 'year' | 'category' | 'unitType'>): PricingTitleKey {
  return pricingParseTitle(p.name, { year: p.year, category: p.category, unit: p.unitType })
}

export async function pricingProducts(tx: OrgTx, supply?: PricingSupplyLine[]): Promise<PricingProduct[]> {
  const [all, lines] = await Promise.all([loadProducts(tx), supply ? Promise.resolve(supply) : incomingSupply(tx)])
  const incoming = new Map<string, number>()
  for (const l of lines) incoming.set(l.productId, (incoming.get(l.productId) ?? 0) + l.units)
  return all.filter((p) => p.onHand > 0 || (incoming.get(p.id) ?? 0) > 0).map((p) => ({ row: p, incoming: incoming.get(p.id) ?? 0, key: titleKey(p) }))
}

/**
 * OUR COST IS THE NEXT UNIT OUT: what the books will charge when one sells,
 * the oldest layer on each shelf. Shelves can disagree, so the dearer one
 * stands (a price that keeps the margin on the dearer keeps it on both). An
 * oldest layer with no cost is no answer at all. Nothing on a shelf: the
 * oldest incoming line's cost.
 */
export async function nextOutCosts(tx: OrgTx, products: readonly PricingProduct[], supply: readonly PricingSupplyLine[]): Promise<Map<string, number | null>> {
  const ids = products.map((p) => p.row.id)
  const out = new Map<string, number | null>()
  if (!ids.length) return out
  const lots = await tx
    .select({ productId: inventoryLots.productId, locationId: inventoryLots.locationId, qty: inventoryLots.qtyRemaining, cost: inventoryLots.costRemainingCents })
    .from(inventoryLots)
    .where(and(gt(inventoryLots.qtyRemaining, 0), inArray(inventoryLots.productId, ids)))
    .orderBy(asc(inventoryLots.productId), asc(inventoryLots.locationId), asc(inventoryLots.receivedAt), asc(inventoryLots.id))
  const byId = new Map(products.map((p) => [p.row.id, p.row]))
  const seen = new Set<string>()
  for (const l of lots) {
    const shelf = `${l.productId}:${l.locationId}`
    if (seen.has(shelf)) continue
    seen.add(shelf)
    const p = byId.get(l.productId)!
    const cost = l.cost > 0 ? invAvgStockUnitCost(p, l.cost, l.qty) : null
    if (!out.has(l.productId)) out.set(l.productId, cost)
    else {
      const was = out.get(l.productId) ?? null
      out.set(l.productId, was === null || cost === null ? null : Math.max(was, cost))
    }
  }
  for (const p of products) {
    if (out.has(p.row.id)) continue
    const first = supply.find((s) => s.productId === p.row.id && s.units > 0)
    out.set(p.row.id, first && first.unitCostCents !== null && first.unitCostCents > 0 ? first.unitCostCents * invUnitsPerStockUnit(p.row) : null)
  }
  return out
}

// ---------------------------------------------------------------------------
// What the market says

export interface QuoteView {
  id: string
  source: PricingSource
  priceCents: number
  availability: PricingAvailability
  url: string | null
  title: string | null
  how: string
  seenAt: string
  seenByName: string | null
  /** Older than the store-price window: shown struck through, no longer counted. */
  stale: boolean
  /** eBay: the next cheapest matching listings. Stores: availability carried from the last read. */
  detail: unknown
}

export function quoteView(q: typeof pricingQuotes.$inferSelect, nowMs: number): QuoteView {
  return {
    id: q.id,
    source: q.source as PricingSource,
    priceCents: q.priceCents,
    availability: isPricingAvailability(q.availability) ? q.availability : 'unknown',
    url: q.url,
    title: q.title,
    how: q.how,
    seenAt: q.seenAt.toISOString(),
    seenByName: q.seenByName,
    stale: q.source !== 'ebay' && nowMs - q.seenAt.getTime() > PRICING_STORE_PRICE_DAYS * DAY,
    detail: q.detail ?? null
  }
}

/** The latest price per product and source. */
export async function latestQuotes(tx: OrgTx, ids: readonly string[], nowMs: number): Promise<Map<string, Map<PricingSource, QuoteView>>> {
  const out = new Map<string, Map<PricingSource, QuoteView>>()
  if (!ids.length) return out
  const rows = await tx
    .selectDistinctOn([pricingQuotes.productId, pricingQuotes.source])
    .from(pricingQuotes)
    .where(inArray(pricingQuotes.productId, [...ids]))
    .orderBy(pricingQuotes.productId, pricingQuotes.source, desc(pricingQuotes.seenAt), desc(pricingQuotes.id))
  for (const q of rows) {
    const m = out.get(q.productId) ?? new Map<PricingSource, QuoteView>()
    out.set(q.productId, m)
    m.set(q.source as PricingSource, quoteView(q, nowMs))
  }
  return out
}

/** Quotes past the keeping window go, except each product's latest per source. */
export async function pruneQuotes(tx: OrgTx, nowMs: number): Promise<void> {
  const before = new Date(nowMs - PRICING_KEEP_QUOTES_DAYS * DAY)
  const old = await tx.select({ id: pricingQuotes.id, productId: pricingQuotes.productId, source: pricingQuotes.source }).from(pricingQuotes).where(lt(pricingQuotes.seenAt, before))
  if (!old.length) return
  const keep = new Set<string>()
  const latest = await latestQuotes(tx, [...new Set(old.map((o) => o.productId))], nowMs)
  for (const m of latest.values()) for (const q of m.values()) keep.add(q.id)
  const drop = old.filter((o) => !keep.has(o.id)).map((o) => o.id)
  for (let i = 0; i < drop.length; i += 500) await tx.delete(pricingQuotes).where(inArray(pricingQuotes.id, drop.slice(i, i + 500)))
}

// ---------------------------------------------------------------------------
// The page

export interface StoreCell {
  source: PricingStoreSource
  match: { url: string; title: string | null; confirmedAt: string; confirmedByName: string | null } | null
  quote: QuoteView | null
  findUrl: string
}

export interface PricingRow {
  productId: string
  name: string
  sku: string
  category: string
  year: string
  unitType: string
  qtyText: string
  onHand: number
  incoming: number
  incomingText: string
  /** Our cost, the next one out (costs.view only). */
  costCents?: number | null
  stores: StoreCell[]
  web: {
    suggestion?: PricingSuggestion | null
    applied: { priceCents: number; source: string | null; appliedAt: string; appliedByName: string | null } | null
  }
  ebay: {
    quote: QuoteView | null
    lookedAt: string | null
    /** The last scan found it: a newer look that found nothing makes the old price history. */
    current: boolean
    lookError: string | null
    suggestion?: PricingSuggestion | null
    applied: { priceCents: number; appliedAt: string; appliedByName: string | null } | null
  }
}

export interface PricingPage {
  rows: PricingRow[]
  summary: { products: number; makesMargin: number; belowMargin: number; noCost: number; noMarket: number; storePrices: number; ebayFound: number }
  vocabularySize: number
}

/** The website suggestion's inputs: the switched-on stores' current prices, and eBay's when eBay is switched on as a source. */
export function webQuotes(stores: StoreCell[], ebay: { quote: QuoteView | null; current: boolean }, s: PricingSettings): PricingQuoteInput[] {
  const out: PricingQuoteInput[] = []
  for (const c of stores) if (c.quote && !c.quote.stale && s.sources[c.source]) out.push({ source: c.source, priceCents: c.quote.priceCents, availability: c.quote.availability })
  if (s.sources.ebay && ebay.quote && ebay.current) out.push({ source: 'ebay', priceCents: ebay.quote.priceCents, availability: 'in_stock' })
  return out
}

export function ebayListingsOf(ebay: { quote: QuoteView | null; current: boolean }): PricingEbayListing[] {
  if (!ebay.quote || !ebay.current) return []
  return [{ itemId: '', title: ebay.quote.title ?? '', totalCents: ebay.quote.priceCents, url: ebay.quote.url ?? '' }]
}

export async function buildPricingPage(tx: OrgTx, s: PricingSettings, opts: { costs: boolean; nowMs: number; productIds?: string[] }): Promise<PricingPage> {
  const supply = await incomingSupply(tx)
  let products = await pricingProducts(tx, supply)
  if (opts.productIds) {
    const want = new Set(opts.productIds)
    products = products.filter((p) => want.has(p.row.id))
  }
  const ids = products.map((p) => p.row.id)
  const [costs, quotes, matches, looks, ebayApplied, webApplied] = await Promise.all([
    nextOutCosts(tx, products, supply),
    latestQuotes(tx, ids, opts.nowMs),
    ids.length ? tx.select().from(pricingMatches).where(inArray(pricingMatches.productId, ids)) : Promise.resolve([]),
    ids.length ? tx.select().from(pricingEbayLooks).where(inArray(pricingEbayLooks.productId, ids)) : Promise.resolve([]),
    ids.length ? tx.select().from(pricingEbayPrices).where(inArray(pricingEbayPrices.productId, ids)) : Promise.resolve([]),
    ids.length ? tx.select().from(pricingWebPrices).where(inArray(pricingWebPrices.productId, ids)) : Promise.resolve([])
  ])
  const matchOf = new Map(matches.map((m) => [`${m.productId}:${m.source}`, m]))
  const lookOf = new Map(looks.map((l) => [l.productId, l]))
  const ebayOf = new Map(ebayApplied.map((a) => [a.productId, a]))
  const webOf = new Map(webApplied.map((a) => [a.productId, a]))
  const summary = { products: products.length, makesMargin: 0, belowMargin: 0, noCost: 0, noMarket: 0, storePrices: 0, ebayFound: 0 }
  const rows: PricingRow[] = products.map(({ row: p, incoming }) => {
    const q = quotes.get(p.id)
    const stores: StoreCell[] = PRICING_STORE_SOURCES.map((source) => {
      const m = matchOf.get(`${p.id}:${source}`)
      return {
        source,
        match: m ? { url: m.url, title: m.title, confirmedAt: m.confirmedAt.toISOString(), confirmedByName: m.confirmedByName } : null,
        quote: q?.get(source) ?? null,
        findUrl: pricingFindUrl(source, p.name)
      }
    })
    const look = lookOf.get(p.id)
    const eq = q?.get('ebay') ?? null
    const current = !!eq && (!look || look.lookedAt.getTime() <= Date.parse(eq.seenAt))
    const ebay = { quote: eq, current }
    const cost = costs.get(p.id) ?? null
    const web = pricingSuggestWebPrice(cost, webQuotes(stores, ebay, s), s)
    const eb = pricingSuggestEbayPrice(cost, ebayListingsOf(ebay), s)
    if (web.rule === 'no_cost') summary.noCost++
    else if (web.rule === 'no_market') summary.noMarket++
    else if (web.viable) summary.makesMargin++
    else summary.belowMargin++
    if (stores.some((c) => c.quote && !c.quote.stale)) summary.storePrices++
    if (current) summary.ebayFound++
    const wa = webOf.get(p.id)
    const ea = ebayOf.get(p.id)
    const out: PricingRow = {
      productId: p.id,
      name: p.name,
      sku: p.sku,
      category: p.category,
      year: p.year,
      unitType: p.unitType,
      qtyText: p.qtyText,
      onHand: p.onHand,
      incoming,
      incomingText: incoming > 0 ? invDescribeQty(p, incoming) : '',
      stores,
      web: {
        applied: wa ? { priceCents: wa.priceCents, source: wa.source, appliedAt: wa.appliedAt.toISOString(), appliedByName: wa.appliedByName } : null
      },
      ebay: {
        quote: eq,
        lookedAt: look ? look.lookedAt.toISOString() : null,
        current,
        lookError: look?.error ?? null,
        applied: ea ? { priceCents: ea.priceCents, appliedAt: ea.appliedAt.toISOString(), appliedByName: ea.appliedByName } : null
      }
    }
    if (opts.costs) {
      out.costCents = cost
      out.web.suggestion = web
      out.ebay.suggestion = eb
    }
    return out
  })
  if (!opts.costs) {
    // Whether a product makes the margin says something about its cost.
    summary.makesMargin = 0
    summary.belowMargin = 0
    summary.noCost = 0
  }
  return { rows, summary, vocabularySize: pricingCatalogVocabulary(products.map((p) => p.key)).size }
}

/** A row's suggestion for one channel, worked out with costs (for applying). */
export function suggestionFor(row: PricingRow, channel: 'web' | 'ebay'): PricingSuggestion | null {
  return (channel === 'web' ? row.web.suggestion : row.ebay.suggestion) ?? null
}

export function cleanAvailability(v: unknown, fallback: PricingAvailability = 'unknown'): PricingAvailability {
  return isPricingAvailability(v) ? v : fallback
}

