import { desc, eq, gt, sql } from 'drizzle-orm'
import { z } from 'zod'
import {
  INV_COUNT_FIELDS,
  invBuildCountPlan,
  invCountMappingProblems,
  invCountSheetText,
  invParseCountSheet,
  type InvCountField,
  type InvCountPlan,
  type InvCountSheet
} from '@cfo/domain'
import { inventoryLots, inventoryProducts, inventoryResets, inventoryStock } from '@cfo/db'
import type { OrgCtx, OrgRouter } from '../../platform/orgRoute'
import type { ModuleDeps } from '..'
import { badRequest, notFound } from '../../platform/errors'
import { parse, uuidOrNil } from '../../platform/validate'
import { defaultLocationId, rebaseShelfCost, setCount, StockError, stampActor } from './stock'
import { loadLocations } from './view'

/**
 * STOCK COUNT FROM A SHEET (RM's inventory reset). Paste or upload a sheet of
 * counts, see exactly what would change, then apply it: each named shelf is set
 * to its count (and, when the sheet gives one, re-based at its cost). With
 * "the sheet is the whole warehouse" every shelf it does not name goes to zero.
 * Every run is kept with what it changed.
 */

const FIELD_IDS = INV_COUNT_FIELDS.map((f) => f.id) as [InvCountField, ...InvCountField[]]
const MAX_ROWS = 5000

const sheetBody = z.object({
  text: z.string().min(1, 'Paste or upload the sheet first.').max(2_000_000),
  mapping: z.array(z.enum(FIELD_IDS)).max(60).optional(),
  wholeWarehouse: z.boolean().default(false),
  source: z.string().trim().max(200).optional().default('')
})

interface Prepared {
  sheet: InvCountSheet
  mapping: InvCountField[]
  problems: string[]
  plan: InvCountPlan | null
}

async function prepare(ctx: OrgCtx, b: z.infer<typeof sheetBody>): Promise<Prepared> {
  const sheet = invParseCountSheet(b.text)
  if (sheet.rows.length > MAX_ROWS) throw badRequest(`A sheet can have at most ${MAX_ROWS} rows.`, 'too_many_rows')
  const mapping = b.mapping?.length ? b.mapping : sheet.mapping
  const problems = invCountMappingProblems(mapping)
  if (mapping.includes('costEach') && !ctx.can('costs.view')) problems.push('You cannot set costs. Set the cost column to Ignore.')
  if (problems.length) return { sheet, mapping, problems, plan: null }
  const products = await ctx.tx
    .select({ id: inventoryProducts.id, name: inventoryProducts.name, sku: inventoryProducts.sku, upc: inventoryProducts.upc, unitType: inventoryProducts.unitType, boxesPerCase: inventoryProducts.boxesPerCase })
    .from(inventoryProducts)
  const locations = await loadLocations(ctx.tx)
  const shelves = await ctx.tx.select({ productId: inventoryStock.productId, locationId: inventoryStock.locationId, quantity: inventoryStock.quantity }).from(inventoryStock)
  const onHand = new Map<string, Map<string, number>>()
  for (const s of shelves) {
    if (!onHand.has(s.productId)) onHand.set(s.productId, new Map())
    onHand.get(s.productId)!.set(s.locationId, s.quantity)
  }
  const plan = invBuildCountPlan({
    sheet,
    mapping,
    products,
    locations: locations.filter((l) => !l.retired),
    defaultLocationId: await defaultLocationId(ctx.tx, ctx.org.id),
    onHand,
    wholeWarehouse: b.wholeWarehouse
  })
  return { sheet, mapping, problems, plan }
}

async function warehouseTotals(ctx: OrgCtx): Promise<{ units: number; costCents: number }> {
  const [r0] = await ctx.tx
    .select({ u: sql<number>`coalesce(sum(${inventoryLots.qtyRemaining}), 0)::int`, c: sql<string>`coalesce(sum(${inventoryLots.costRemainingCents}), 0)::text` })
    .from(inventoryLots)
    .where(gt(inventoryLots.qtyRemaining, 0))
  return { units: r0?.u ?? 0, costCents: Number(r0?.c ?? 0) }
}

function resetView(ctx: OrgCtx, r0: typeof inventoryResets.$inferSelect, withDetail: boolean) {
  const costs = ctx.can('costs.view')
  return {
    id: r0.id,
    source: r0.source,
    rowsTotal: r0.rowsTotal,
    rowsApplied: r0.rowsApplied,
    rowsSkipped: r0.rowsSkipped,
    shelvesZeroed: r0.shelvesZeroed,
    unitsBefore: r0.unitsBefore,
    unitsAfter: r0.unitsAfter,
    ...(costs ? { costBeforeCents: r0.costBeforeCents, costAfterCents: r0.costAfterCents } : {}),
    options: r0.options,
    createdByName: r0.createdByName,
    createdAt: r0.createdAt,
    ...(withDetail ? { detail: r0.detail } : {})
  }
}

export function registerCountRoutes(r: OrgRouter, _deps: ModuleDeps): void {
  r.route({
    method: 'POST',
    url: '/inventory/counts/preview',
    feature: 'inventory.catalog',
    permission: 'inventory.manage',
    noAuditBecause: 'A preview reads the sheet and changes nothing.',
    handler: async (ctx, req) => {
      const b = parse(sheetBody, req.body)
      const p = await prepare(ctx, b)
      return {
        header: p.sheet.header,
        sample: p.sheet.rows.slice(0, 5),
        rowCount: p.sheet.rows.length,
        columns: p.mapping.length,
        mapping: p.mapping,
        problems: p.problems,
        plan: p.plan
      }
    }
  })

  r.route({
    method: 'POST',
    url: '/inventory/counts/apply',
    feature: 'inventory.catalog',
    permission: 'inventory.manage',
    handler: async (ctx, req) => {
      const b = parse(sheetBody, req.body)
      const p = await prepare(ctx, b)
      if (p.problems.length) throw badRequest(p.problems[0]!, 'bad_mapping')
      const plan = p.plan!
      if (plan.blocking.length) throw new StockError(plan.blocking[0]!, 'count_blocked')
      await stampActor(ctx.tx, ctx.user.name)
      const before = await warehouseTotals(ctx)
      const [reset] = await ctx.tx
        .insert(inventoryResets)
        .values({
          orgId: ctx.org.id,
          source: b.source || 'Pasted sheet',
          rowsTotal: plan.rows.length,
          options: { wholeWarehouse: b.wholeWarehouse, mapping: p.mapping },
          createdBy: ctx.user.id,
          createdByName: ctx.user.name
        })
        .returning({ id: inventoryResets.id })
      const resetId = reset!.id
      const detail: Array<{ product: string; location: string; before: number; after: number; costEachCents?: number | null; marketEachCents?: number | null }> = []
      let applied = 0
      let skipped = 0
      for (const row of plan.rows) {
        if (row.status !== 'change') {
          skipped++
          continue
        }
        await setCount(ctx.tx, ctx.org.id, { productId: row.productId!, locationId: row.locationId!, counted: row.units!, reason: 'Stock count', resetId })
        if (row.costEachCents !== null) await rebaseShelfCost(ctx.tx, row.productId!, row.locationId!, row.costEachCents)
        if (row.marketEachCents !== null) await ctx.tx.update(inventoryProducts).set({ highBidCents: row.marketEachCents, highBidAt: new Date(), updatedAt: new Date() }).where(eq(inventoryProducts.id, row.productId!))
        detail.push({ product: row.productName!, location: row.locationName!, before: row.beforeUnits, after: row.units!, costEachCents: row.costEachCents, marketEachCents: row.marketEachCents })
        applied++
      }
      let zeroed = 0
      if (b.wholeWarehouse) {
        for (const m of plan.missing) {
          await setCount(ctx.tx, ctx.org.id, { productId: m.productId, locationId: m.locationId, counted: 0, reason: 'Stock count: not on the sheet', resetId })
          detail.push({ product: m.productName, location: m.locationName, before: m.beforeUnits, after: 0 })
          zeroed++
        }
      }
      const after = await warehouseTotals(ctx)
      await ctx.tx
        .update(inventoryResets)
        .set({ rowsApplied: applied, rowsSkipped: skipped, shelvesZeroed: zeroed, unitsBefore: before.units, unitsAfter: after.units, costBeforeCents: before.costCents, costAfterCents: after.costCents, detail })
        .where(eq(inventoryResets.id, resetId))
      await ctx.audit({
        action: 'inventory.count.apply',
        entity: 'inventory_reset',
        entityId: resetId,
        before: { units: before.units, costCents: before.costCents },
        after: { units: after.units, costCents: after.costCents, applied, skipped, zeroed }
      })
      const [saved] = await ctx.tx.select().from(inventoryResets).where(eq(inventoryResets.id, resetId))
      return { reset: resetView(ctx, saved!, false) }
    }
  })

  r.route({
    method: 'GET',
    url: '/inventory/counts',
    feature: 'inventory.catalog',
    permission: 'inventory.view',
    handler: async (ctx) => {
      const rows = await ctx.tx.select().from(inventoryResets).orderBy(desc(inventoryResets.createdAt)).limit(100)
      return { counts: rows.map((r0) => resetView(ctx, r0, false)) }
    }
  })

  r.route({
    method: 'GET',
    url: '/inventory/counts/:resetId',
    feature: 'inventory.catalog',
    permission: 'inventory.view',
    handler: async (ctx, req) => {
      const { resetId } = req.params as { resetId: string }
      const [r0] = await ctx.tx.select().from(inventoryResets).where(eq(inventoryResets.id, uuidOrNil(resetId)))
      if (!r0) throw notFound('That stock count')
      const view = resetView(ctx, r0, true) as ReturnType<typeof resetView> & { detail?: unknown }
      if (!ctx.can('costs.view') && Array.isArray(view.detail)) {
        view.detail = (view.detail as Array<Record<string, unknown>>).map(({ costEachCents: _c, ...rest }) => rest)
      }
      return { count: view }
    }
  })

  /** Today's count as a sheet, to edit and paste back. */
  r.route({
    method: 'GET',
    url: '/inventory/counts-sheet',
    feature: 'inventory.catalog',
    permission: 'inventory.view',
    handler: async (ctx, req, reply) => {
      const q = parse(z.object({ locationId: z.string().optional(), all: z.enum(['1', '0']).optional() }), req.query)
      const products = await ctx.tx.select().from(inventoryProducts).orderBy(inventoryProducts.name)
      const locations = await loadLocations(ctx.tx)
      const shelves = await ctx.tx.select().from(inventoryStock)
      const withCost = ctx.can('costs.view')
      const lines = []
      for (const p of products) {
        const mine = shelves.filter((s) => s.productId === p.id && (!q.locationId || s.locationId === uuidOrNil(q.locationId)))
        const held = mine.filter((s) => s.quantity > 0)
        const rows = held.length ? held : q.all === '1' ? [{ locationId: q.locationId ? uuidOrNil(q.locationId) : locations[0]?.id, quantity: 0 }] : []
        for (const s of rows) {
          const loc = locations.find((l) => l.id === s.locationId)
          lines.push({ name: p.name, sku: p.sku, upc: p.upc, location: loc?.name ?? '', units: s.quantity, product: p, costEachCents: withCost ? p.avgCostCents : null })
        }
      }
      reply.header('content-type', 'text/tab-separated-values; charset=utf-8')
      reply.header('content-disposition', 'attachment; filename="stock-count.tsv"')
      return invCountSheetText(lines, withCost)
    }
  })
}
