import { and, desc, eq, inArray, isNull, lt } from 'drizzle-orm'
import {
  pricingEbayLooks,
  pricingMatches,
  pricingQuotes,
  pricingRuns,
  pricingStoreReads,
  pricingStoreRuns,
  pricingWebPrices,
  pricingWebRuns,
  type OrgTx
} from '@cfo/db'
import {
  PRICING_FRESH_MS,
  PRICING_KEEP_QUOTES_DAYS,
  PRICING_KEEP_READS_DAYS,
  PRICING_SOURCE_LABEL,
  PRICING_STORE_SOURCES,
  isPricingStoreSource,
  pricingCatalogVocabulary,
  pricingDailyDue,
  pricingEbayListingMatches,
  pricingEbayQuery,
  pricingScanDue,
  type PricingSettings,
  type PricingStoreSource
} from '@cfo/domain'
import type { OrgCtx } from '../../platform/orgRoute'
import { badRequest, conflict } from '../../platform/errors'
import { buildPricingPage, latestQuotes, loadSettings, pricingProducts, pruneQuotes } from './data'
import { EBAY_NOT_CONNECTED, ebayConnected, searchEbay } from './ebay'
import { outside } from './outside'
import { readStorePage } from './reader'

/**
 * THE RUNS. An eBay scan, a store read and a website-pricing run each start as
 * a row holding the list of things to do, and are worked through a few at a
 * time by POST /pricing/work, which the Pricing screen calls while it is open.
 * A request never holds its transaction open for a whole catalog, a run
 * survives a restart where it stopped, and two screens never work the same
 * run twice (the row is taken with SKIP LOCKED).
 */

const DAY = 86_400_000
/** How long one call to /work may spend on outside requests. */
const WORK_BUDGET_MS = 8_000
const EBAY_PER_CALL = 4
const PAGES_PER_CALL = 2

type Actor = { id: string; name: string } | null
type Trigger = 'manual' | 'scheduled'

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

// ---------------------------------------------------------------------------
// eBay scans

export async function openScan(tx: OrgTx) {
  const [run] = await tx.select().from(pricingRuns).where(isNull(pricingRuns.finishedAt)).orderBy(desc(pricingRuns.startedAt)).limit(1)
  return run ?? null
}

export async function startScan(tx: OrgTx, orgId: string, trigger: Trigger, actor: Actor) {
  if (!ebayConnected()) throw badRequest(EBAY_NOT_CONNECTED, 'not_connected')
  if (await openScan(tx)) throw conflict('A scan is already running. It shows here when it finishes.', 'already_running')
  const products = await pricingProducts(tx)
  const queue = products.filter((p) => pricingEbayQuery({ name: p.row.name, unitType: p.row.unitType, key: p.key })).map((p) => p.row.id)
  const [run] = await tx
    .insert(pricingRuns)
    .values({ orgId, trigger, startedBy: actor?.id ?? null, startedByName: actor?.name ?? null, queue, startedAt: new Date(outside.now()) })
    .returning()
  return run!
}

async function finishScan(tx: OrgTx, ctx: Pick<OrgCtx, 'audit'>, run: typeof pricingRuns.$inferSelect, patch: Partial<typeof pricingRuns.$inferInsert>): Promise<void> {
  const nowMs = outside.now()
  const failed = patch.failed ?? run.failed
  const error = patch.error ?? (failed ? `eBay did not answer for ${plural(failed, 'product')}; their last prices stand.` : null)
  const [done] = await tx
    .update(pricingRuns)
    .set({ ...patch, error, finishedAt: new Date(nowMs) })
    .where(eq(pricingRuns.id, run.id))
    .returning()
  await pruneQuotes(tx, nowMs)
  await tx.delete(pricingRuns).where(lt(pricingRuns.startedAt, new Date(nowMs - PRICING_KEEP_QUOTES_DAYS * DAY)))
  await ctx.audit({
    action: 'pricing.scan.finish',
    entity: 'pricing_run',
    entityId: run.id,
    after: { trigger: done!.trigger, products: done!.products, found: done!.found, failed: done!.failed, error: done!.error }
  })
}

/** Search eBay for the next few products of the open scan. */
async function advanceScan(tx: OrgTx, ctx: Pick<OrgCtx, 'audit'>, s: PricingSettings, deadline: number): Promise<boolean> {
  const [run] = await tx.select().from(pricingRuns).where(isNull(pricingRuns.finishedAt)).orderBy(desc(pricingRuns.startedAt)).limit(1).for('update', { skipLocked: true })
  if (!run) return false
  const queue = run.queue ?? []
  let { position, products, found, failed } = run
  if (position >= queue.length) {
    await finishScan(tx, ctx, run, {})
    return false
  }
  const all = await pricingProducts(tx)
  const byId = new Map(all.map((p) => [p.row.id, p]))
  const vocabulary = pricingCatalogVocabulary(all.map((p) => p.key))
  let done = 0
  while (position < queue.length && done < EBAY_PER_CALL && outside.now() < deadline) {
    const p = byId.get(queue[position]!)
    position++
    if (!p) continue
    done++
    const query = pricingEbayQuery({ name: p.row.name, unitType: p.row.unitType, key: p.key })
    const res = await searchEbay(query, p.key.unit, s)
    if (!res.ok) {
      if (res.stop) {
        await finishScan(tx, ctx, run, { position: position - 1, products, found, failed, error: res.error })
        return false
      }
      failed++
      continue
    }
    products++
    const good = res.listings.filter((l) => l.totalCents > 0 && !pricingEbayListingMatches(p.key, l.title, vocabulary).refused).sort((a, b) => a.totalCents - b.totalCents)
    const at = new Date(outside.now())
    if (good.length) {
      found++
      const best = good[0]!
      await tx.insert(pricingQuotes).values({
        orgId: run.orgId,
        productId: p.row.id,
        source: 'ebay',
        priceCents: best.totalCents,
        availability: 'in_stock',
        title: best.title.slice(0, 300),
        url: best.url,
        how: 'ebay',
        seenAt: at,
        detail: { others: good.slice(1, 5) }
      })
    }
    await tx
      .insert(pricingEbayLooks)
      .values({ orgId: run.orgId, productId: p.row.id, lookedAt: at, query, found: good.length, returned: res.returned, runId: run.id, error: null })
      .onConflictDoUpdate({
        target: [pricingEbayLooks.orgId, pricingEbayLooks.productId],
        set: { lookedAt: at, query, found: good.length, returned: res.returned, runId: run.id, error: null }
      })
  }
  if (position >= queue.length) {
    await finishScan(tx, ctx, run, { position, products, found, failed })
    return false
  }
  await tx.update(pricingRuns).set({ position, products, found, failed }).where(eq(pricingRuns.id, run.id))
  return true
}

// ---------------------------------------------------------------------------
// Store reads

export async function openStoreRun(tx: OrgTx) {
  const [run] = await tx.select().from(pricingStoreRuns).where(isNull(pricingStoreRuns.finishedAt)).orderBy(desc(pricingStoreRuns.startedAt)).limit(1)
  return run ?? null
}

/**
 * The confirmed store pages of the products we price, for the switched-on
 * stores, the stalest price first; a page read within `freshWithinMs` is
 * skipped (a second daily run the same day re-reads nothing).
 */
async function storeTargets(tx: OrgTx, s: PricingSettings, freshWithinMs: number | null, nowMs: number): Promise<string[]> {
  const on = PRICING_STORE_SOURCES.filter((src) => s.sources[src])
  if (!on.length) return []
  const products = await pricingProducts(tx)
  const ids = products.map((p) => p.row.id)
  if (!ids.length) return []
  const matches = await tx
    .select()
    .from(pricingMatches)
    .where(and(inArray(pricingMatches.productId, ids), inArray(pricingMatches.source, on)))
  const latest = await latestQuotes(tx, ids, nowMs)
  const seen = (m: (typeof matches)[number]): number => {
    const q = latest.get(m.productId)?.get(m.source as PricingStoreSource)
    return q && q.url === m.url ? Date.parse(q.seenAt) : 0
  }
  return matches
    .filter((m) => freshWithinMs === null || nowMs - seen(m) > freshWithinMs)
    .sort((a, b) => seen(a) - seen(b) || a.id.localeCompare(b.id))
    .map((m) => m.id)
}

export async function startStoreRun(tx: OrgTx, orgId: string, trigger: Trigger, actor: Actor, opts: { freshWithinMs?: number | null; webRunId?: string | null } = {}) {
  if (await openStoreRun(tx)) throw conflict('The stores are already being read. It shows here when it finishes.', 'already_running')
  const s = await loadSettings(tx)
  const nowMs = outside.now()
  const queue = await storeTargets(tx, s, opts.freshWithinMs ?? null, nowMs)
  const [run] = await tx
    .insert(pricingStoreRuns)
    .values({ orgId, trigger, startedBy: actor?.id ?? null, startedByName: actor?.name ?? null, queue, webRunId: opts.webRunId ?? null, startedAt: new Date(nowMs) })
    .returning()
  return run!
}

function storeRunNote(r: { pages: number; pricesRead: number; failed: number; firstFailure: string | null }): string | null {
  if (!r.failed) return null
  if (!r.pricesRead) return `None of the ${plural(r.failed, 'page')} could be read. The first: ${r.firstFailure ?? 'no reason given'}`
  return `${plural(r.failed, 'page')} could not be read; their last prices stand. The first: ${r.firstFailure ?? 'no reason given'}`
}

async function finishStoreRun(tx: OrgTx, ctx: Pick<OrgCtx, 'audit'>, run: typeof pricingStoreRuns.$inferSelect, patch: Partial<typeof pricingStoreRuns.$inferInsert>) {
  const nowMs = outside.now()
  const merged = { ...run, ...patch }
  const error = patch.error ?? storeRunNote(merged)
  await tx
    .update(pricingStoreRuns)
    .set({ ...patch, error, finishedAt: new Date(nowMs) })
    .where(eq(pricingStoreRuns.id, run.id))
  await tx.delete(pricingStoreReads).where(lt(pricingStoreReads.readAt, new Date(nowMs - PRICING_KEEP_READS_DAYS * DAY)))
  await ctx.audit({
    action: 'pricing.storeRead.finish',
    entity: 'pricing_store_run',
    entityId: run.id,
    after: { trigger: run.trigger, pages: merged.pages, read: merged.pricesRead, failed: merged.failed, error }
  })
  if (run.webRunId) {
    await tx
      .update(pricingWebRuns)
      .set({ storeRead: { pages: merged.pages, read: merged.pricesRead, failed: merged.failed, error } })
      .where(eq(pricingWebRuns.id, run.webRunId))
  }
}

/** Read the next page or two of the open store run. */
async function advanceStoreRun(tx: OrgTx, ctx: Pick<OrgCtx, 'audit'>, deadline: number): Promise<boolean> {
  const [run] = await tx
    .select()
    .from(pricingStoreRuns)
    .where(isNull(pricingStoreRuns.finishedAt))
    .orderBy(desc(pricingStoreRuns.startedAt))
    .limit(1)
    .for('update', { skipLocked: true })
  if (!run) return false
  const queue = run.queue ?? []
  let { position, pages, pricesRead, failed, firstFailure } = run
  let done = 0
  while (position < queue.length && done < PAGES_PER_CALL && outside.now() < deadline) {
    const matchId = queue[position]!
    position++
    const [m] = await tx.select().from(pricingMatches).where(eq(pricingMatches.id, matchId))
    if (!m || !isPricingStoreSource(m.source)) continue
    done++
    pages++
    const read = await readStorePage(m.url, PRICING_SOURCE_LABEL[m.source])
    const at = new Date(outside.now())
    await tx.insert(pricingStoreReads).values({
      orgId: run.orgId,
      runId: run.id,
      productId: m.productId,
      source: m.source,
      url: m.url,
      kind: 'read',
      ok: read.ok,
      blocked: read.blocked,
      priceCents: read.priceCents,
      availability: read.ok ? read.availability : null,
      title: read.title?.slice(0, 300) ?? null,
      error: read.error,
      readAt: at
    })
    if (!read.ok || read.priceCents === null) {
      failed++
      firstFailure ??= read.error
      continue
    }
    // A page that does not say whether it is in stock keeps what it said last.
    let availability = read.availability
    let detail: Record<string, string> | null = null
    if (availability === 'unknown') {
      const [last] = await tx
        .select({ availability: pricingQuotes.availability })
        .from(pricingQuotes)
        .where(and(eq(pricingQuotes.productId, m.productId), eq(pricingQuotes.source, m.source), eq(pricingQuotes.url, m.url)))
        .orderBy(desc(pricingQuotes.seenAt))
        .limit(1)
      if (last && last.availability !== 'unknown') {
        availability = last.availability as typeof availability
        detail = { stock: 'as last seen' }
      }
    }
    await tx.insert(pricingQuotes).values({
      orgId: run.orgId,
      productId: m.productId,
      source: m.source,
      priceCents: read.priceCents,
      availability,
      url: m.url,
      title: read.title?.slice(0, 300) ?? m.title,
      how: 'reader',
      seenAt: at,
      detail
    })
    pricesRead++
  }
  if (position >= queue.length) {
    await finishStoreRun(tx, ctx, run, { position, pages, pricesRead, failed, firstFailure })
    return false
  }
  await tx.update(pricingStoreRuns).set({ position, pages, pricesRead, failed, firstFailure }).where(eq(pricingStoreRuns.id, run.id))
  return true
}

// ---------------------------------------------------------------------------
// Website pricing

export async function openWebRun(tx: OrgTx) {
  const [run] = await tx.select().from(pricingWebRuns).where(isNull(pricingWebRuns.finishedAt)).orderBy(desc(pricingWebRuns.startedAt)).limit(1)
  return run ?? null
}

/** Website pricing: read the switched-on stores first (when there are pages to read), then put the prices on. */
export async function startWebRun(tx: OrgTx, orgId: string, trigger: Trigger, actor: Actor) {
  if (await openWebRun(tx)) throw conflict('Website pricing is already running. It shows here when it finishes.', 'already_running')
  const nowMs = outside.now()
  const [run] = await tx
    .insert(pricingWebRuns)
    .values({ orgId, trigger, startedBy: actor?.id ?? null, startedByName: actor?.name ?? null, startedAt: new Date(nowMs) })
    .returning()
  if (!(await openStoreRun(tx))) {
    const storeRun = await startStoreRun(tx, orgId, trigger, actor, { freshWithinMs: PRICING_FRESH_MS, webRunId: run!.id })
    await tx.update(pricingWebRuns).set({ storeRunId: storeRun.id }).where(eq(pricingWebRuns.id, run!.id))
  }
  return run!
}

export interface WebChange {
  productId: string
  name: string
  fromCents: number | null
  toCents: number
  source: string | null
}

/**
 * PUT THE PRICES ON: every product whose website suggestion makes the margin
 * gets it (unless it already has it). One below the margin, or with nothing to
 * price it from, is listed by name and left alone.
 */
export async function applyWebsitePrices(tx: OrgTx, orgId: string, actor: Actor, productIds?: string[]) {
  const s = await loadSettings(tx)
  const nowMs = outside.now()
  const page = await buildPricingPage(tx, s, { costs: true, nowMs, productIds })
  const changes: WebChange[] = []
  const belowNames: string[] = []
  const noPriceNames: string[] = []
  let unchanged = 0
  for (const row of page.rows) {
    const sug = row.web.suggestion
    if (sug && sug.viable && sug.priceCents !== null) {
      const from = row.web.applied?.priceCents ?? null
      if (from === sug.priceCents) {
        unchanged++
        continue
      }
      await setWebPrice(tx, orgId, row.productId, sug.priceCents, sug.market?.source ?? null, actor, nowMs)
      changes.push({ productId: row.productId, name: row.name, fromCents: from, toCents: sug.priceCents, source: sug.market?.source ?? null })
    } else if (sug?.rule === 'below_min') belowNames.push(row.name)
    else noPriceNames.push(row.name)
  }
  return { changes, belowNames, noPriceNames, unchanged }
}

export async function setWebPrice(tx: OrgTx, orgId: string, productId: string, priceCents: number, source: string | null, actor: Actor, nowMs: number): Promise<void> {
  const at = new Date(nowMs)
  await tx
    .insert(pricingWebPrices)
    .values({ orgId, productId, priceCents, source, appliedAt: at, appliedBy: actor?.id ?? null, appliedByName: actor?.name ?? null })
    .onConflictDoUpdate({
      target: [pricingWebPrices.orgId, pricingWebPrices.productId],
      set: { priceCents, source, appliedAt: at, appliedBy: actor?.id ?? null, appliedByName: actor?.name ?? null, updatedAt: at }
    })
}

/** Once its store read is over, the web run applies the prices and closes. */
async function advanceWebRun(tx: OrgTx, ctx: Pick<OrgCtx, 'audit'>): Promise<boolean> {
  const [run] = await tx
    .select()
    .from(pricingWebRuns)
    .where(isNull(pricingWebRuns.finishedAt))
    .orderBy(desc(pricingWebRuns.startedAt))
    .limit(1)
    .for('update', { skipLocked: true })
  if (!run) return false
  if (run.storeRunId) {
    const [sr] = await tx.select({ finishedAt: pricingStoreRuns.finishedAt }).from(pricingStoreRuns).where(eq(pricingStoreRuns.id, run.storeRunId))
    if (sr && !sr.finishedAt) return true
  }
  const actor = run.startedBy ? { id: run.startedBy, name: run.startedByName ?? '' } : null
  const r = await applyWebsitePrices(tx, run.orgId, actor)
  const [fresh] = await tx.select({ storeRead: pricingWebRuns.storeRead }).from(pricingWebRuns).where(eq(pricingWebRuns.id, run.id))
  const storeError = (fresh?.storeRead as { error?: string | null } | null)?.error ?? null
  const after = {
    changed: r.changes.length,
    unchanged: r.unchanged,
    below: r.belowNames.length,
    noPrice: r.noPriceNames.length,
    detail: { changes: r.changes, belowNames: r.belowNames, noPriceNames: r.noPriceNames },
    applied: true,
    error: storeError,
    finishedAt: new Date(outside.now())
  }
  await tx.update(pricingWebRuns).set(after).where(eq(pricingWebRuns.id, run.id))
  await ctx.audit({
    action: 'pricing.websiteRun.finish',
    entity: 'pricing_web_run',
    entityId: run.id,
    after: { trigger: run.trigger, changed: after.changed, unchanged: after.unchanged, below: after.below, noPrice: after.noPrice, changes: r.changes, error: storeError }
  })
  return false
}

// ---------------------------------------------------------------------------
// The tick

export interface WorkResult {
  scanning: boolean
  readingStores: boolean
  pricingWebsite: boolean
  started: string[]
}

/**
 * One step of everything: start what the timetable says is due (an eBay scan
 * at the scan times, website pricing at its daily time), then carry each open
 * run on a little. The Pricing screen calls this while it is open.
 */
export async function work(ctx: OrgCtx): Promise<WorkResult> {
  const tx = ctx.tx
  const s = await loadSettings(tx)
  const nowMs = outside.now()
  const started: string[] = []
  const zone = ctx.org.timeZone
  if (ebayConnected() && s.auto && !(await openScan(tx))) {
    const [last] = await tx.select({ startedAt: pricingRuns.startedAt }).from(pricingRuns).orderBy(desc(pricingRuns.startedAt)).limit(1)
    if (pricingScanDue(last ? last.startedAt.toISOString() : null, nowMs, s, zone)) {
      const run = await startScan(tx, ctx.org.id, 'scheduled', null)
      await ctx.audit({ action: 'pricing.scan.start', entity: 'pricing_run', entityId: run.id, after: { trigger: 'scheduled', products: run.queue.length } })
      started.push('scan')
    }
  }
  if (s.dailyPricing && !(await openWebRun(tx))) {
    const [last] = await tx
      .select({ startedAt: pricingWebRuns.startedAt })
      .from(pricingWebRuns)
      .where(eq(pricingWebRuns.trigger, 'scheduled'))
      .orderBy(desc(pricingWebRuns.startedAt))
      .limit(1)
    if (pricingDailyDue(last ? last.startedAt.toISOString() : null, nowMs, s, zone)) {
      const run = await startWebRun(tx, ctx.org.id, 'scheduled', null)
      await ctx.audit({ action: 'pricing.websiteRun.start', entity: 'pricing_web_run', entityId: run.id, after: { trigger: 'scheduled' } })
      started.push('website')
    }
  }
  const deadline = nowMs + WORK_BUDGET_MS
  const scanning = await advanceScan(tx, ctx, s, deadline)
  const readingStores = await advanceStoreRun(tx, ctx, deadline)
  const pricingWebsite = await advanceWebRun(tx, ctx)
  return { scanning, readingStores, pricingWebsite, started }
}
