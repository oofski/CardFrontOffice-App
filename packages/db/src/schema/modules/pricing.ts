import { bigint, boolean, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { idColumn, orgIdColumn, orgIsolation, timestampColumns } from '../business'
import { users } from '../platform'
import { inventoryProducts } from './inventory'

/**
 * PRICING module tables. Every table: orgIdColumn(), an org_id index,
 * org_id in every unique key, orgIsolation('<table>'), money as bigint cents,
 * quantities as integers. List each table in PRICING_TABLES.
 *
 * Products come from the inventory catalog and are only READ here. The prices
 * somebody applies are kept in this module's own tables (pricing_web_prices,
 * pricing_ebay_prices): the website and marketplace modules read them there.
 */

const cents = (name: string) => bigint(name, { mode: 'number' })
const product = () =>
  uuid('product_id')
    .notNull()
    .references(() => inventoryProducts.id, { onDelete: 'cascade' })
const by = (name: string) => uuid(name).references(() => users.id, { onDelete: 'set null' })

/** The workspace's margin, fees, sources and timings: one row, cleaned by pricingCleanSettings. */
export const pricingSettings = pgTable(
  'pricing_settings',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    /** Whole numbers only: rates in basis points, money in cents. */
    settings: jsonb('settings').notNull().default({}),
    updatedBy: by('updated_by'),
    ...timestampColumns()
  },
  (t) => [index('pricing_settings_org_id_idx').on(t.orgId), uniqueIndex('pricing_settings_org_uq').on(t.orgId), orgIsolation('pricing_settings')]
)

/** Which page on a store IS our product: confirmed by a person, never guessed. */
export const pricingMatches = pgTable(
  'pricing_matches',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    productId: product(),
    source: text('source').notNull(),
    url: text('url').notNull(),
    title: text('title'),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }).notNull().defaultNow(),
    confirmedBy: by('confirmed_by'),
    confirmedByName: text('confirmed_by_name'),
    ...timestampColumns()
  },
  (t) => [
    index('pricing_matches_org_id_idx').on(t.orgId),
    uniqueIndex('pricing_matches_org_product_source_uq').on(t.orgId, t.productId, t.source),
    uniqueIndex('pricing_matches_org_source_url_uq').on(t.orgId, t.source, t.url),
    orgIsolation('pricing_matches')
  ]
)

/** Every price seen: a store page (sent from a browser, typed, or read by the server) or eBay's cheapest matching listing. */
export const pricingQuotes = pgTable(
  'pricing_quotes',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    productId: product(),
    source: text('source').notNull(),
    priceCents: cents('price_cents').notNull(),
    availability: text('availability').notNull().default('unknown'),
    url: text('url'),
    title: text('title'),
    /** browser | typed | reader | ebay */
    how: text('how').notNull(),
    detail: jsonb('detail'),
    seenAt: timestamp('seen_at', { withTimezone: true }).notNull().defaultNow(),
    seenBy: by('seen_by'),
    seenByName: text('seen_by_name')
  },
  (t) => [
    index('pricing_quotes_org_id_idx').on(t.orgId, t.seenAt),
    index('pricing_quotes_org_product_idx').on(t.orgId, t.productId, t.source, t.seenAt),
    orgIsolation('pricing_quotes')
  ]
)

/** The last time eBay was searched for a product, found or not: "none on eBay at the last scan". */
export const pricingEbayLooks = pgTable(
  'pricing_ebay_looks',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    productId: product(),
    lookedAt: timestamp('looked_at', { withTimezone: true }).notNull().defaultNow(),
    query: text('query').notNull().default(''),
    /** Listings that passed the strict test. */
    found: integer('found').notNull().default(0),
    /** Listings eBay returned before the test. */
    returned: integer('returned').notNull().default(0),
    error: text('error'),
    runId: uuid('run_id')
  },
  (t) => [index('pricing_ebay_looks_org_id_idx').on(t.orgId), uniqueIndex('pricing_ebay_looks_org_product_uq').on(t.orgId, t.productId), orgIsolation('pricing_ebay_looks')]
)

/** The eBay price somebody applied: what the eBay listing should carry. */
export const pricingEbayPrices = pgTable(
  'pricing_ebay_prices',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    productId: product(),
    priceCents: cents('price_cents').notNull(),
    appliedAt: timestamp('applied_at', { withTimezone: true }).notNull().defaultNow(),
    appliedBy: by('applied_by'),
    appliedByName: text('applied_by_name'),
    ...timestampColumns()
  },
  (t) => [index('pricing_ebay_prices_org_id_idx').on(t.orgId), uniqueIndex('pricing_ebay_prices_org_product_uq').on(t.orgId, t.productId), orgIsolation('pricing_ebay_prices')]
)

/** The website price somebody (or daily pricing) applied: what the website should sell it for. */
export const pricingWebPrices = pgTable(
  'pricing_web_prices',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    productId: product(),
    priceCents: cents('price_cents').notNull(),
    /** Which market figure it was worked from, if any. */
    source: text('source'),
    appliedAt: timestamp('applied_at', { withTimezone: true }).notNull().defaultNow(),
    appliedBy: by('applied_by'),
    appliedByName: text('applied_by_name'),
    ...timestampColumns()
  },
  (t) => [index('pricing_web_prices_org_id_idx').on(t.orgId), uniqueIndex('pricing_web_prices_org_product_uq').on(t.orgId, t.productId), orgIsolation('pricing_web_prices')]
)

/** One eBay scan: the products to search, worked through a few at a time. */
export const pricingRuns = pgTable(
  'pricing_runs',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    /** manual | scheduled */
    trigger: text('trigger').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    startedBy: by('started_by'),
    startedByName: text('started_by_name'),
    queue: jsonb('queue').$type<string[]>().notNull().default([]),
    position: integer('position').notNull().default(0),
    products: integer('products').notNull().default(0),
    found: integer('found').notNull().default(0),
    failed: integer('failed').notNull().default(0),
    error: text('error'),
    ...timestampColumns()
  },
  (t) => [index('pricing_runs_org_id_idx').on(t.orgId, t.startedAt), orgIsolation('pricing_runs')]
)

/** One pass of the store reader over the confirmed store pages. */
export const pricingStoreRuns = pgTable(
  'pricing_store_runs',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    trigger: text('trigger').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    startedBy: by('started_by'),
    startedByName: text('started_by_name'),
    /** Match ids, stalest first. */
    queue: jsonb('queue').$type<string[]>().notNull().default([]),
    position: integer('position').notNull().default(0),
    pages: integer('pages').notNull().default(0),
    pricesRead: integer('prices_read').notNull().default(0),
    failed: integer('failed').notNull().default(0),
    firstFailure: text('first_failure'),
    /** The website-pricing run waiting on this read, if any. */
    webRunId: uuid('web_run_id'),
    error: text('error'),
    ...timestampColumns()
  },
  (t) => [index('pricing_store_runs_org_id_idx').on(t.orgId, t.startedAt), orgIsolation('pricing_store_runs')]
)

/** Each page the server tried to read, kept 100 days: what it got or why not. */
export const pricingStoreReads = pgTable(
  'pricing_store_reads',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    runId: uuid('run_id'),
    productId: uuid('product_id').references(() => inventoryProducts.id, { onDelete: 'cascade' }),
    source: text('source').notNull(),
    url: text('url').notNull(),
    /** read | test */
    kind: text('kind').notNull(),
    ok: boolean('ok').notNull(),
    blocked: boolean('blocked').notNull().default(false),
    priceCents: cents('price_cents'),
    availability: text('availability'),
    title: text('title'),
    error: text('error'),
    readAt: timestamp('read_at', { withTimezone: true }).notNull().defaultNow()
  },
  (t) => [index('pricing_store_reads_org_id_idx').on(t.orgId, t.readAt), orgIsolation('pricing_store_reads')]
)

/** One run of website pricing: read the stores, then put the prices on. */
export const pricingWebRuns = pgTable(
  'pricing_web_runs',
  {
    id: idColumn(),
    orgId: orgIdColumn(),
    trigger: text('trigger').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    startedBy: by('started_by'),
    startedByName: text('started_by_name'),
    storeRunId: uuid('store_run_id'),
    changed: integer('changed').notNull().default(0),
    unchanged: integer('unchanged').notNull().default(0),
    below: integer('below').notNull().default(0),
    noPrice: integer('no_price').notNull().default(0),
    /** { changes: [{ productId, name, fromCents, toCents, source }], belowNames, noPriceNames } */
    detail: jsonb('detail'),
    /** What the store read found: { pages, read, failed, error }. */
    storeRead: jsonb('store_read'),
    applied: boolean('applied').notNull().default(false),
    error: text('error'),
    ...timestampColumns()
  },
  (t) => [index('pricing_web_runs_org_id_idx').on(t.orgId, t.startedAt), orgIsolation('pricing_web_runs')]
)

export const PRICING_TABLES = [
  'pricing_settings',
  'pricing_matches',
  'pricing_quotes',
  'pricing_ebay_looks',
  'pricing_ebay_prices',
  'pricing_web_prices',
  'pricing_runs',
  'pricing_store_runs',
  'pricing_store_reads',
  'pricing_web_runs'
] as const
