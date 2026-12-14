import type { PricingAvailability, PricingBuyersReport, PricingRunOutcome, PricingSettings, PricingSource, PricingStoreSource, PricingSuggestion } from '@cfo/domain'

/** Response shapes from apps/api/src/modules/pricing/routes.ts. */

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
  stale: boolean
  detail: { others?: Array<{ title: string; totalCents: number; url: string }>; stock?: string } | null
}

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
  costCents?: number | null
  stores: StoreCell[]
  web: { suggestion?: PricingSuggestion | null; applied: { priceCents: number; source: string | null; appliedAt: string; appliedByName: string | null } | null }
  ebay: {
    quote: QuoteView | null
    lookedAt: string | null
    current: boolean
    lookError: string | null
    suggestion?: PricingSuggestion | null
    applied: { priceCents: number; appliedAt: string; appliedByName: string | null } | null
  }
}

export interface RunView {
  id: string
  trigger: string
  startedAt: string
  finishedAt: string | null
  startedByName: string | null
  products?: number
  found?: number
  failed: number
  pages?: number
  pricesRead?: number
  position: number
  error: string | null
}

export interface WebRunView {
  id: string
  trigger: string
  startedAt: string
  finishedAt: string | null
  startedByName: string | null
  changed: number
  unchanged: number
  below: number
  noPrice: number
  changes: Array<{ productId: string; name: string; fromCents: number | null; toCents: number; source: string | null }>
  belowNames: string[]
  noPriceNames: string[]
  storeRead: { pages: number; read: number; failed: number; error: string | null } | null
  error: string | null
  outcome: PricingRunOutcome
}

export interface PricingPageData {
  connected: { ebay: boolean }
  can: { manage: boolean; costs: boolean; editBids: boolean }
  settings: PricingSettings
  scan: { running: RunView | null; last: RunView | null }
  stores: { running: RunView | null; last: RunView | null }
  website: { running: WebRunView | null }
  timeZone: string
  rows: PricingRow[]
  summary: { products: number; makesMargin: number; belowMargin: number; noCost: number; noMarket: number; storePrices: number; ebayFound: number }
}

export interface WorkResult {
  scanning: boolean
  readingStores: boolean
  pricingWebsite: boolean
  started: string[]
}

export interface CaptureRead {
  source: PricingStoreSource
  sourceLabel: string
  url: string
  title: string | null
  priceCents: number | null
  availability: PricingAvailability
  suggestions: Array<{ productId: string; name: string; qtyText: string; score: number; byUpc: boolean }>
  suggestAt: number
  matchedProductId: string | null
}

export interface DailyRow {
  id: string
  name: string
  sku: string
  category: string
  unitType: string
  boxesPerCase: number | null
  packsPerBox: number | null
  onHand: number
  looseUnits: number
  qtyText: string
  pending: number
  highBidCents: number | null
  highBidAt: string | null
  marketCents: number | null
  avgCostCents?: number
  costCents?: number
  uncostedUnits?: number
  spreadCents?: number
  spreadPercent?: string | null
}

export interface DailyData {
  rows: DailyRow[]
  buyers: PricingBuyersReport | null
  buyersNote: string | null
  can: { editBids: boolean; costs: boolean }
}

export const pricingKey = (slug: string, ...rest: string[]) => ['ws', slug, 'pricing', ...rest]
