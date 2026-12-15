import { and, desc, eq, ne } from 'drizzle-orm'
import { z } from 'zod'
import { pricingEbayPrices, pricingMatches, pricingQuotes, pricingRuns, pricingStoreReads, pricingStoreRuns, pricingWebPrices, pricingWebRuns } from '@cfo/db'
import {
  PRICING_RECENT_RUNS,
  PRICING_SOURCE_LABEL,
  PRICING_SUGGEST_AT,
  businessToday,
  isPricingStoreSource,
  pricingBuildBuyers,
  pricingBuyersFrom,
  pricingCatalogVocabulary,
  pricingCheckSettings,
  pricingCleanStoreUrl,
  pricingCleanUpc,
  pricingMatchScore,
  pricingParseTitle,
  pricingReadProductPage,
  pricingRunOutcome,
  pricingStoreSourceOf,
  type PricingSettings
} from '@cfo/domain'
import type { OrgRouter } from '../../platform/orgRoute'
import type { ModuleDeps } from '../index'
import { badRequest, notFound } from '../../platform/errors'
import { parse, uuidOrNil } from '../../platform/validate'
import { forViewer, loadProducts } from '../inventory/view'
import { buildPricingPage, cleanAvailability, loadSettings, quoteView, saveSettings, suggestionFor, titleKey } from './data'
import { ebayConnected } from './ebay'
import { applyWebsitePrices, openScan, openStoreRun, openWebRun, setWebPrice, startScan, startStoreRun, startWebRun, work } from './engine'
import { incomingSupply, pricingBuyerProvider } from './hooks'
import { outside } from './outside'
import { readStorePage } from './reader'

/**
 * PRICING: what each product should sell for on eBay and the website, against
 * the market and our cost. Products are read from the inventory catalog and
 * never written; the prices people apply are kept in pricing_web_prices and
 * pricing_ebay_prices (see CONTRACT.md). Costs, minimums and suggestions go
 * only to people who may see costs.
 */

const FEATURE = 'pricing.soldPrices' as const
const USE = 'pricing.use' as const
const MANAGE = 'pricing.manage' as const

const channelBody = z.object({ channel: z.enum(['web', 'ebay']) })
const applyBody = z.object({ channel: z.enum(['web', 'ebay']), productIds: z.array(z.string().uuid()).max(5000).optional() })
const sourceBody = z.object({ source: z.enum(['dacardworld', 'steelcity', 'burbank']) })
const urlBody = z.object({ url: z.string().trim().min(1).max(2000) })
const readBody = z.object({ url: z.string().trim().min(1).max(2000), title: z.string().max(1000).optional(), html: z.string().max(200_000).default('') })
const captureBody = z.object({
  productId: z.string().uuid(),
  url: z.string().trim().min(1).max(2000),
  priceCents: z.number().int().min(1).max(100_000_000),
  availability: z.enum(['in_stock', 'preorder', 'out_of_stock', 'unknown']).default('in_stock'),
  title: z.string().trim().max(300).optional(),
  how: z.enum(['browser', 'typed']).default('browser')
})

function runView<T extends { startedAt: Date; finishedAt: Date | null; updatedAt: Date }>(r: T | null) {
  if (!r) return null
  return { ...r, queue: undefined, startedAt: r.startedAt.toISOString(), finishedAt: r.finishedAt?.toISOString() ?? null, updatedAt: r.updatedAt.toISOString() }
}

function webRunView(r: typeof pricingWebRuns.$inferSelect) {
  const detail = (r.detail ?? {}) as { changes?: unknown[]; belowNames?: string[]; noPriceNames?: string[] }
  return {
    id: r.id,
    trigger: r.trigger,
    startedAt: r.startedAt.toISOString(),
    finishedAt: r.finishedAt?.toISOString() ?? null,
    startedByName: r.startedByName,
    changed: r.changed,
    unchanged: r.unchanged,
    below: r.below,
    noPrice: r.noPrice,
    changes: detail.changes ?? [],
    belowNames: detail.belowNames ?? [],
    noPriceNames: detail.noPriceNames ?? [],
    storeRead: r.storeRead ?? null,
    error: r.error,
    outcome: pricingRunOutcome({ finishedAt: r.finishedAt?.toISOString() ?? null, error: r.error, applied: r.applied, runningNow: !r.finishedAt })
  }
}

function settingsView(s: PricingSettings) {
  return s
}

export function registerPricingRoutes(r: OrgRouter, _deps: ModuleDeps): void {
  // -------------------------------------------------------------------------
  // The Prices tab

  r.route({
    method: 'GET',
    url: '/pricing',
    feature: FEATURE,
    permission: USE,
    handler: async (ctx) => {
      const s = await loadSettings(ctx.tx)
      const nowMs = outside.now()
      const costs = ctx.can('costs.view')
      const [page, scan, lastScan, storeRun, lastStoreRun, webRun] = await Promise.all([
        buildPricingPage(ctx.tx, s, { costs, nowMs }),
        openScan(ctx.tx),
        ctx.tx.select().from(pricingRuns).orderBy(desc(pricingRuns.startedAt)).limit(1),
        openStoreRun(ctx.tx),
        ctx.tx.select().from(pricingStoreRuns).orderBy(desc(pricingStoreRuns.startedAt)).limit(1),
        openWebRun(ctx.tx)
      ])
      return {
        connected: { ebay: ebayConnected() },
        can: { manage: ctx.can(MANAGE), costs, editBids: ctx.can('inventory.manage') },
        settings: settingsView(s),
        scan: { running: runView(scan), last: runView(lastScan[0] ?? null) },
        stores: { running: runView(storeRun), last: runView(lastStoreRun[0] ?? null) },
        website: { running: webRun ? webRunView(webRun) : null },
        timeZone: ctx.org.timeZone,
        ...page
      }
    }
  })

  r.route({
    method: 'GET',
    url: '/pricing/products/:productId',
    feature: FEATURE,
    permission: USE,
    handler: async (ctx, req) => {
      const { productId } = req.params as { productId: string }
      const [p] = await loadProducts(ctx.tx, { ids: [uuidOrNil(productId)] })
      if (!p) throw notFound('That product')
      const nowMs = outside.now()
      const quotes = await ctx.tx.select().from(pricingQuotes).where(eq(pricingQuotes.productId, p.id)).orderBy(desc(pricingQuotes.seenAt)).limit(200)
      const matches = await ctx.tx.select().from(pricingMatches).where(eq(pricingMatches.productId, p.id))
      const reads = await ctx.tx.select().from(pricingStoreReads).where(eq(pricingStoreReads.productId, p.id)).orderBy(desc(pricingStoreReads.readAt)).limit(30)
      return {
        product: { id: p.id, name: p.name, qtyText: p.qtyText, category: p.category, year: p.year, unitType: p.unitType },
        quotes: quotes.map((q) => quoteView(q, nowMs)),
        matches: matches.map((m) => ({ source: m.source, url: m.url, title: m.title, confirmedAt: m.confirmedAt.toISOString(), confirmedByName: m.confirmedByName })),
        reads: reads.map((x) => ({ ...x, readAt: x.readAt.toISOString() }))
      }
    }
  })

  r.route({
    method: 'PATCH',
    url: '/pricing/settings',
    feature: FEATURE,
    permission: MANAGE,
    handler: async (ctx, req) => {
      const before = await loadSettings(ctx.tx)
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>
      const checked = pricingCheckSettings({ ...before, ...body, dailyPricingFrom: before.dailyPricingFrom })
      if (!checked.ok) throw badRequest(checked.error, 'invalid_settings')
      const next = checked.settings
      // Daily pricing only counts times after it was turned on, so turning it on at 9:00 does not price at once for 7:30.
      if (next.dailyPricing && !before.dailyPricing) next.dailyPricingFrom = new Date(outside.now()).toISOString()
      if (!next.dailyPricing) next.dailyPricingFrom = null
      await saveSettings(ctx.tx, ctx.org.id, ctx.user.id, next)
      await ctx.audit({ action: 'pricing.settings.update', entity: 'pricing_settings', entityId: null, before, after: next })
      return { settings: next }
    }
  })

  // -------------------------------------------------------------------------
  // Runs

  r.route({
    method: 'POST',
    url: '/pricing/scan',
    feature: FEATURE,
    permission: USE,
    handler: async (ctx) => {
      const run = await startScan(ctx.tx, ctx.org.id, 'manual', { id: ctx.user.id, name: ctx.user.name })
      await ctx.audit({ action: 'pricing.scan.start', entity: 'pricing_run', entityId: run.id, after: { trigger: 'manual', products: run.queue.length } })
      return { run: runView(run) }
    }
  })

  r.route({
    method: 'POST',
    url: '/pricing/store-read',
    feature: FEATURE,
    permission: USE,
    handler: async (ctx) => {
      const run = await startStoreRun(ctx.tx, ctx.org.id, 'manual', { id: ctx.user.id, name: ctx.user.name })
      await ctx.audit({ action: 'pricing.storeRead.start', entity: 'pricing_store_run', entityId: run.id, after: { trigger: 'manual', pages: run.queue.length } })
      return { run: runView(run) }
    }
  })

  r.route({
    method: 'POST',
    url: '/pricing/website-run',
    feature: FEATURE,
    permission: MANAGE,
    handler: async (ctx) => {
      if (!ctx.can('costs.view')) throw badRequest('Website pricing works from our cost, so it needs permission to see costs.', 'needs_costs')
      const run = await startWebRun(ctx.tx, ctx.org.id, 'manual', { id: ctx.user.id, name: ctx.user.name })
      await ctx.audit({ action: 'pricing.websiteRun.start', entity: 'pricing_web_run', entityId: run.id, after: { trigger: 'manual' } })
      return { run: webRunView(run) }
    }
  })

  r.route({
    method: 'POST',
    url: '/pricing/work',
    feature: FEATURE,
    permission: USE,
    noAuditBecause: 'It only carries on runs already started; each start and each finish is audited inside.',
    handler: async (ctx) => work(ctx)
  })

  r.route({
    method: 'GET',
    url: '/pricing/website-runs',
    feature: FEATURE,
    permission: USE,
    handler: async (ctx) => {
      const rows = await ctx.tx.select().from(pricingWebRuns).orderBy(desc(pricingWebRuns.startedAt)).limit(PRICING_RECENT_RUNS)
      const s = await loadSettings(ctx.tx)
      return { runs: rows.map(webRunView), daily: s.dailyPricing, at: s.dailyPricingAt, timeZone: ctx.org.timeZone }
    }
  })

  // -------------------------------------------------------------------------
  // Store prices: the bookmark, typed prices, the matches

  r.route({
    method: 'POST',
    url: '/pricing/capture/read',
    feature: FEATURE,
    permission: USE,
    noAuditBecause: 'It only reads the page the browser sent and suggests products; nothing is saved.',
    handler: async (ctx, req) => {
      const body = parse(readBody, req.body)
      const source = pricingStoreSourceOf(body.url)
      if (!source) throw badRequest('That page is not on Dave & Adams, Steel City or Burbank.', 'not_a_store')
      const clean = pricingCleanStoreUrl(source, body.url)
      if (!clean.ok) throw badRequest(clean.error, 'bad_url')
      const read = pricingReadProductPage(body.html)
      const title = read.title ?? (body.title?.trim() || null)
      const products = await loadProducts(ctx.tx)
      const keys = products.map((p) => ({ p, key: titleKey(p) }))
      const vocabulary = pricingCatalogVocabulary(keys.map((k) => k.key))
      const theirs = pricingParseTitle(title ?? '')
      const upc = read.upc
      const suggestions = keys
        .map(({ p, key }) => {
          const same = upc && pricingCleanUpc(p.upc) === upc
          const v = same ? { score: 100, refused: null } : pricingMatchScore(key, theirs, vocabulary)
          return { productId: p.id, name: p.name, qtyText: p.qtyText, score: v.refused ? 0 : v.score, byUpc: !!same }
        })
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
        .slice(0, 8)
      const [matched] = await ctx.tx.select().from(pricingMatches).where(and(eq(pricingMatches.source, source), eq(pricingMatches.url, clean.url)))
      return {
        source,
        sourceLabel: PRICING_SOURCE_LABEL[source],
        url: clean.url,
        title,
        priceCents: read.priceCents,
        availability: read.availability,
        suggestions,
        suggestAt: PRICING_SUGGEST_AT,
        matchedProductId: matched?.productId ?? null
      }
    }
  })

  r.route({
    method: 'POST',
    url: '/pricing/capture',
    feature: FEATURE,
    permission: USE,
    handler: async (ctx, req) => {
      const body = parse(captureBody, req.body)
      const source = pricingStoreSourceOf(body.url)
      if (!source) throw badRequest('That page is not on Dave & Adams, Steel City or Burbank.', 'not_a_store')
      const clean = pricingCleanStoreUrl(source, body.url)
      if (!clean.ok) throw badRequest(clean.error, 'bad_url')
      const [p] = await loadProducts(ctx.tx, { ids: [body.productId] })
      if (!p) throw notFound('That product')
      const nowMs = outside.now()
      const at = new Date(nowMs)
      // A page is one product: if it was matched to another, that match and its prices from the page go.
      const others = await ctx.tx
        .select()
        .from(pricingMatches)
        .where(and(eq(pricingMatches.source, source), eq(pricingMatches.url, clean.url), ne(pricingMatches.productId, p.id)))
      for (const o of others) {
        await ctx.tx.delete(pricingQuotes).where(and(eq(pricingQuotes.productId, o.productId), eq(pricingQuotes.source, source), eq(pricingQuotes.url, clean.url)))
        await ctx.tx.delete(pricingMatches).where(eq(pricingMatches.id, o.id))
      }
      const [before] = await ctx.tx.select().from(pricingMatches).where(and(eq(pricingMatches.productId, p.id), eq(pricingMatches.source, source)))
      const title = body.title?.trim() || before?.title || null
      if (before && before.url === clean.url) {
        await ctx.tx.update(pricingMatches).set({ title }).where(eq(pricingMatches.id, before.id))
      } else if (before) {
        await ctx.tx
          .update(pricingMatches)
          .set({ url: clean.url, title, confirmedAt: at, confirmedBy: ctx.user.id, confirmedByName: ctx.user.name })
          .where(eq(pricingMatches.id, before.id))
      } else {
        await ctx.tx.insert(pricingMatches).values({ orgId: ctx.org.id, productId: p.id, source, url: clean.url, title, confirmedAt: at, confirmedBy: ctx.user.id, confirmedByName: ctx.user.name })
      }
      const [q] = await ctx.tx
        .insert(pricingQuotes)
        .values({
          orgId: ctx.org.id,
          productId: p.id,
          source,
          priceCents: body.priceCents,
          availability: cleanAvailability(body.availability, 'in_stock'),
          url: clean.url,
          title,
          how: body.how,
          seenAt: at,
          seenBy: ctx.user.id,
          seenByName: ctx.user.name
        })
        .returning()
      await ctx.audit({
        action: 'pricing.quote.save',
        entity: 'pricing_quote',
        entityId: q!.id,
        before: before ? { url: before.url } : null,
        after: { productId: p.id, product: p.name, source, url: clean.url, priceCents: body.priceCents, availability: q!.availability, how: body.how, unmatched: others.map((o) => o.productId) }
      })
      return { quote: quoteView(q!, nowMs), product: { id: p.id, name: p.name } }
    }
  })

  r.route({
    method: 'POST',
    url: '/pricing/products/:productId/forget',
    feature: FEATURE,
    permission: USE,
    handler: async (ctx, req) => {
      const { productId } = req.params as { productId: string }
      const body = parse(sourceBody, req.body)
      const [p] = await loadProducts(ctx.tx, { ids: [uuidOrNil(productId)] })
      if (!p) throw notFound('That product')
      const [m] = await ctx.tx.select().from(pricingMatches).where(and(eq(pricingMatches.productId, p.id), eq(pricingMatches.source, body.source)))
      if (!m) throw notFound(`A ${PRICING_SOURCE_LABEL[body.source]} page for that product`)
      await ctx.tx.delete(pricingQuotes).where(and(eq(pricingQuotes.productId, p.id), eq(pricingQuotes.source, body.source)))
      await ctx.tx.delete(pricingMatches).where(eq(pricingMatches.id, m.id))
      await ctx.audit({ action: 'pricing.match.forget', entity: 'pricing_match', entityId: m.id, before: { productId: p.id, product: p.name, source: m.source, url: m.url } })
      return { ok: true }
    }
  })

  r.route({
    method: 'POST',
    url: '/pricing/store-test',
    feature: FEATURE,
    permission: MANAGE,
    handler: async (ctx, req) => {
      const body = parse(urlBody, req.body)
      const source = pricingStoreSourceOf(body.url)
      if (!source || !isPricingStoreSource(source)) throw badRequest('That page is not on Dave & Adams, Steel City or Burbank.', 'not_a_store')
      const clean = pricingCleanStoreUrl(source, body.url)
      if (!clean.ok) throw badRequest(clean.error, 'bad_url')
      const read = await readStorePage(clean.url, PRICING_SOURCE_LABEL[source])
      const [m] = await ctx.tx.select().from(pricingMatches).where(and(eq(pricingMatches.source, source), eq(pricingMatches.url, clean.url)))
      const [p] = m ? await loadProducts(ctx.tx, { ids: [m.productId] }) : []
      const [log] = await ctx.tx
        .insert(pricingStoreReads)
        .values({
          orgId: ctx.org.id,
          productId: m?.productId ?? null,
          source,
          url: clean.url,
          kind: 'test',
          ok: read.ok,
          blocked: read.blocked,
          priceCents: read.priceCents,
          availability: read.ok ? read.availability : null,
          title: read.title?.slice(0, 300) ?? null,
          error: read.error,
          readAt: new Date(outside.now())
        })
        .returning()
      await ctx.audit({ action: 'pricing.storeRead.test', entity: 'pricing_store_read', entityId: log!.id, after: { source, url: clean.url, ok: read.ok, error: read.error } })
      return { source, url: clean.url, ...read, matched: p ? { productId: p.id, name: p.name } : null }
    }
  })

  // -------------------------------------------------------------------------
  // Applying prices

  r.route({
    method: 'POST',
    url: '/pricing/apply',
    feature: FEATURE,
    permission: MANAGE,
    handler: async (ctx, req) => {
      const body = parse(applyBody, req.body)
      if (!ctx.can('costs.view')) throw badRequest('Prices are worked out from our cost, so applying them needs permission to see costs.', 'needs_costs')
      const actor = { id: ctx.user.id, name: ctx.user.name }
      const nowMs = outside.now()
      if (body.channel === 'web') {
        const r = await applyWebsitePrices(ctx.tx, ctx.org.id, actor, body.productIds)
        await ctx.audit({ action: 'pricing.web.apply', entity: 'pricing_web_price', entityId: null, after: { changes: r.changes, below: r.belowNames.length, noPrice: r.noPriceNames.length } })
        return { applied: r.changes.length, unchanged: r.unchanged, below: r.belowNames, noPrice: r.noPriceNames }
      }
      const s = await loadSettings(ctx.tx)
      const page = await buildPricingPage(ctx.tx, s, { costs: true, nowMs, productIds: body.productIds })
      const changes: Array<{ productId: string; name: string; fromCents: number | null; toCents: number }> = []
      let unchanged = 0
      for (const row of page.rows) {
        const sug = row.ebay.suggestion
        if (!sug?.viable || sug.priceCents === null) continue
        if (row.ebay.applied?.priceCents === sug.priceCents) {
          unchanged++
          continue
        }
        await setEbayPrice(ctx, row.productId, sug.priceCents, nowMs)
        changes.push({ productId: row.productId, name: row.name, fromCents: row.ebay.applied?.priceCents ?? null, toCents: sug.priceCents })
      }
      await ctx.audit({ action: 'pricing.ebay.apply', entity: 'pricing_ebay_price', entityId: null, after: { changes } })
      return { applied: changes.length, unchanged }
    }
  })

  r.route({
    method: 'POST',
    url: '/pricing/products/:productId/apply',
    feature: FEATURE,
    permission: MANAGE,
    handler: async (ctx, req) => {
      const { productId } = req.params as { productId: string }
      const body = parse(channelBody, req.body)
      if (!ctx.can('costs.view')) throw badRequest('Prices are worked out from our cost, so applying them needs permission to see costs.', 'needs_costs')
      const [p] = await loadProducts(ctx.tx, { ids: [uuidOrNil(productId)] })
      if (!p) throw notFound('That product')
      const s = await loadSettings(ctx.tx)
      const nowMs = outside.now()
      const page = await buildPricingPage(ctx.tx, s, { costs: true, nowMs, productIds: [p.id] })
      const row = page.rows[0]
      if (!row) throw badRequest('That product is not on a shelf or on its way, so pricing does not price it.', 'not_priced')
      const sug = suggestionFor(row, body.channel)
      if (!sug || sug.priceCents === null) {
        throw badRequest(sug?.rule === 'no_cost' ? 'That product has no cost recorded, so there is no price to apply.' : 'There is no market price for that product yet, so there is nothing to apply.', 'nothing_to_apply')
      }
      const before = body.channel === 'web' ? row.web.applied : row.ebay.applied
      if (body.channel === 'web') await setWebPrice(ctx.tx, ctx.org.id, p.id, sug.priceCents, sug.market?.source ?? null, { id: ctx.user.id, name: ctx.user.name }, nowMs)
      else await setEbayPrice(ctx, p.id, sug.priceCents, nowMs)
      await ctx.audit({
        action: body.channel === 'web' ? 'pricing.web.apply' : 'pricing.ebay.apply',
        entity: body.channel === 'web' ? 'pricing_web_price' : 'pricing_ebay_price',
        entityId: p.id,
        before: before ? { priceCents: before.priceCents } : null,
        after: { product: p.name, priceCents: sug.priceCents, rule: sug.rule }
      })
      return { priceCents: sug.priceCents, rule: sug.rule }
    }
  })

  for (const channel of ['ebay', 'web'] as const) {
    const table = channel === 'ebay' ? pricingEbayPrices : pricingWebPrices
    r.route({
      method: 'DELETE',
      url: `/pricing/products/:productId/${channel}-price`,
      feature: FEATURE,
      permission: MANAGE,
      handler: async (ctx, req) => {
        const { productId } = req.params as { productId: string }
        const [before] = await ctx.tx.select().from(table).where(eq(table.productId, uuidOrNil(productId)))
        if (!before) throw notFound(channel === 'ebay' ? 'An applied eBay price for that product' : 'An applied website price for that product')
        await ctx.tx.delete(table).where(eq(table.id, before.id))
        await ctx.audit({
          action: channel === 'ebay' ? 'pricing.ebay.clear' : 'pricing.web.clear',
          entity: channel === 'ebay' ? 'pricing_ebay_price' : 'pricing_web_price',
          entityId: before.productId,
          before: { priceCents: before.priceCents }
        })
        return { ok: true }
      }
    })
  }

  // -------------------------------------------------------------------------
  // The daily pricing tab: high bids against cost, now and for what is coming

  r.route({
    method: 'GET',
    url: '/pricing/daily',
    feature: FEATURE,
    permission: USE,
    handler: async (ctx) => {
      const [products, supply] = await Promise.all([loadProducts(ctx.tx), incomingSupply(ctx.tx)])
      const pending = new Map<string, number>()
      for (const l of supply) pending.set(l.productId, (pending.get(l.productId) ?? 0) + l.units)
      const rows = products
        .filter((p) => p.onHand > 0 || (pending.get(p.id) ?? 0) > 0)
        .map((p) => ({
          id: p.id,
          name: p.name,
          sku: p.sku,
          category: p.category,
          unitType: p.unitType,
          boxesPerCase: p.boxesPerCase,
          packsPerBox: p.packsPerBox,
          onHand: p.onHand,
          looseUnits: p.looseUnits,
          qtyText: p.qtyText,
          pending: pending.get(p.id) ?? 0,
          highBidCents: p.highBidCents,
          highBidAt: p.highBidAt,
          marketCents: p.marketCents,
          avgCostCents: p.avgCostCents,
          costCents: p.costCents,
          uncostedUnits: p.uncostedUnits,
          spreadCents: p.spreadCents,
          spreadPercent: p.spreadPercent
        }))
      let buyers = null
      const provider = pricingBuyerProvider()
      if (provider && ctx.can('orders.view')) {
        const to = businessToday(ctx.org.timeZone, outside.now())
        const window = { from: pricingBuyersFrom(to), to }
        buyers = pricingBuildBuyers(await provider(ctx.tx, window), window)
      }
      return {
        rows: forViewer(ctx, rows),
        buyers,
        buyersNote: provider ? (ctx.can('orders.view') ? null : 'Top buyers need permission to see orders.') : 'Top buyers appear once sales orders are recorded here.',
        can: { editBids: ctx.can('inventory.manage'), costs: ctx.can('costs.view') }
      }
    }
  })

  r.route({
    method: 'GET',
    url: '/pricing/applied',
    feature: FEATURE,
    permission: USE,
    handler: async (ctx) => {
      const [web, ebay] = await Promise.all([ctx.tx.select().from(pricingWebPrices), ctx.tx.select().from(pricingEbayPrices)])
      const ids = [...new Set([...web.map((w) => w.productId), ...ebay.map((e) => e.productId)])]
      const names = new Map((ids.length ? await loadProducts(ctx.tx, { ids }) : []).map((p) => [p.id, p.name]))
      return {
        web: web.map((w) => ({ productId: w.productId, name: names.get(w.productId) ?? '', priceCents: w.priceCents, source: w.source, appliedAt: w.appliedAt.toISOString(), appliedByName: w.appliedByName })),
        ebay: ebay.map((e) => ({ productId: e.productId, name: names.get(e.productId) ?? '', priceCents: e.priceCents, appliedAt: e.appliedAt.toISOString(), appliedByName: e.appliedByName }))
      }
    }
  })

}

async function setEbayPrice(ctx: { tx: import('@cfo/db').OrgTx; org: { id: string }; user: { id: string; name: string } }, productId: string, priceCents: number, nowMs: number) {
  const at = new Date(nowMs)
  await ctx.tx
    .insert(pricingEbayPrices)
    .values({ orgId: ctx.org.id, productId, priceCents, appliedAt: at, appliedBy: ctx.user.id, appliedByName: ctx.user.name })
    .onConflictDoUpdate({
      target: [pricingEbayPrices.orgId, pricingEbayPrices.productId],
      set: { priceCents, appliedAt: at, appliedBy: ctx.user.id, appliedByName: ctx.user.name, updatedAt: at }
    })
}
