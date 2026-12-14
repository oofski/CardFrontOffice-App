import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import { stockLocations, streamItemLots, streamItems, whatnotLedgerRows } from '@cfo/db'
import { invDescribeQty, newId, streamCostFromPrice, streamStockReason, STREAM_BREAK_NUMBER_MAX, STREAM_ITEM_NOTE_MAX, STREAM_RECIPIENT_MAX } from '@cfo/domain'
import { can } from '@cfo/entitlements'
import type { OrgCtx, OrgRouter } from '../../platform/orgRoute'
import { badRequest, forbidden, HttpError, notFound } from '../../platform/errors'
import { parse, uuidOrNil } from '../../platform/validate'
import { consumeStock, getStockProduct, reverseTransaction, stampActor } from '../inventory/stock'
import { costsFor, requireSession } from './common'
import { showProfit } from './profit'
import { showViews } from './shows'

/**
 * WHAT WAS BROKEN OR GIVEN AWAY ON A SHOW. A product taken off the shelf
 * leaves stock only through consumeStock, so its cost is the FIFO cost of the
 * layers it came from; removing the line reverses that exact transaction.
 * A cost typed afterwards (stock already gone, or a plan without the catalog)
 * takes nothing off the shelf.
 */

const F = 'streaming.breaks' as const

const addBody = z.object({
  kind: z.enum(['break', 'giveaway']),
  productId: z.string().uuid().optional(),
  productName: z.string().trim().max(160).optional(),
  quantity: z.number().int().min(1).max(100_000),
  locationId: z.string().uuid().optional(),
  breakNumber: z.number().int().min(1).max(STREAM_BREAK_NUMBER_MAX).nullable().optional(),
  recipient: z.string().trim().max(STREAM_RECIPIENT_MAX).optional(),
  note: z.string().trim().max(STREAM_ITEM_NOTE_MAX).optional(),
  /** stock: take it off the shelf (FIFO cost) · price: cost typed per stock unit, nothing taken · none: no cost yet */
  costFrom: z.enum(['stock', 'price', 'none']).default('stock'),
  unitPriceCents: z.number().int().min(0).max(1_000_000_000).optional()
})

const patchBody = z.object({
  breakNumber: z.number().int().min(1).max(STREAM_BREAK_NUMBER_MAX).nullable().optional(),
  recipient: z.string().trim().max(STREAM_RECIPIENT_MAX).optional(),
  note: z.string().trim().max(STREAM_ITEM_NOTE_MAX).optional(),
  unitPriceCents: z.number().int().min(0).max(1_000_000_000).optional()
})

type ItemRow = typeof streamItems.$inferSelect

async function itemViews(ctx: OrgCtx, rows: ItemRow[]) {
  if (!rows.length) return []
  const lots = await ctx.tx.select().from(streamItemLots).where(inArray(streamItemLots.itemId, rows.map((r) => r.id)))
  return rows.map((i) => ({
    id: i.id,
    sessionId: i.sessionId,
    kind: i.kind,
    productId: i.productId,
    productName: i.productName,
    breakNumber: i.breakNumber,
    recipient: i.recipient,
    quantity: i.quantity,
    locationId: i.locationId,
    locationName: i.locationName,
    costFrom: i.costFrom,
    costCents: i.costCents,
    enteredUnitPriceCents: i.enteredUnitPriceCents,
    tookStock: i.transactionId !== null,
    note: i.note,
    createdAt: i.createdAt.toISOString(),
    lots: lots.filter((l) => l.itemId === i.id).map((l) => ({ lotId: l.lotId, quantity: l.quantity, unitCostCents: l.unitCostCents, costCents: l.costCents }))
  }))
}

async function requireItem(ctx: OrgCtx, id: string): Promise<ItemRow> {
  const [row] = await ctx.tx.select().from(streamItems).where(eq(streamItems.id, uuidOrNil(id)))
  if (!row) throw notFound('That line')
  return row
}

export function registerItemRoutes(r: OrgRouter): void {
  /** A show with what was broken and given away, and (for those who may see it) its money. */
  r.route({
    method: 'GET',
    url: '/streaming/shows/:sessionId',
    feature: F,
    permission: 'streaming.view',
    handler: async (ctx, req) => {
      const s = await requireSession(ctx.tx, (req.params as { sessionId: string }).sessionId)
      const rows = await ctx.tx.select().from(streamItems).where(eq(streamItems.sessionId, s.id)).orderBy(asc(streamItems.createdAt))
      let ledger: { rows: number; netCents: number } | null = null
      if (ctx.can('finance.view') && can(ctx.entitlements, 'streaming.whatnotLedger')) {
        const [l] = await ctx.tx
          .select({ n: sql<number>`count(*)::int`, cents: sql<number>`coalesce(sum(${whatnotLedgerRows.amountCents}), 0)::bigint` })
          .from(whatnotLedgerRows)
          .where(and(eq(whatnotLedgerRows.sessionId, s.id), sql`${whatnotLedgerRows.bucket} <> 'payout'`))
        ledger = { rows: l?.n ?? 0, netCents: Number(l?.cents ?? 0) }
      }
      const profit = ctx.can('finance.view') && can(ctx.entitlements, 'streaming.breakProfit') ? await showProfit(ctx, s) : null
      return costsFor(ctx, { show: (await showViews(ctx, [s]))[0], items: await itemViews(ctx, rows), ledger, profit })
    }
  })

  r.route({
    method: 'POST',
    url: '/streaming/shows/:sessionId/items',
    feature: F,
    permission: 'streaming.manage',
    handler: async (ctx, req) => {
      const s = await requireSession(ctx.tx, (req.params as { sessionId: string }).sessionId)
      const body = parse(addBody, req.body)
      if (body.kind === 'giveaway' && !can(ctx.entitlements, 'streaming.giveaways')) throw new HttpError(403, 'not_in_plan', 'Giveaways are not in this plan.')
      if (body.costFrom === 'price' && !ctx.can('costs.view')) throw forbidden('Typing a cost needs permission to see costs.', 'no_costs')
      if (body.costFrom === 'price' && body.unitPriceCents === undefined) throw badRequest('Enter what it cost.', 'no_price')
      const id = newId()
      const base = {
        id,
        orgId: ctx.org.id,
        sessionId: s.id,
        kind: body.kind,
        breakNumber: body.kind === 'break' ? (body.breakNumber ?? null) : (body.breakNumber ?? null),
        recipient: body.recipient ?? '',
        quantity: body.quantity,
        note: body.note ?? '',
        costFrom: body.costFrom,
        createdBy: ctx.user.id
      }
      let row: ItemRow
      if (body.productId) {
        if (!can(ctx.entitlements, 'inventory.catalog')) throw new HttpError(403, 'not_in_plan', 'Products from the catalog need the Inventory feature.')
        const p = await getStockProduct(ctx.tx, body.productId)
        if (body.costFrom === 'stock') {
          await stampActor(ctx.tx, ctx.user.name)
          const taken = await consumeStock(ctx.tx, ctx.org.id, {
            productId: p.id,
            locationId: body.locationId ?? null,
            quantity: body.quantity,
            sourceKind: body.kind,
            sourceId: id,
            reason: streamStockReason(body.kind, s.title, body.breakNumber ?? null, body.recipient ?? ''),
            serialKind: body.kind === 'break' ? 'broken' : 'given'
          })
          const [loc] = await ctx.tx.select({ name: stockLocations.name }).from(stockLocations).where(eq(stockLocations.id, taken.locationId))
          ;[row] = (await ctx.tx
            .insert(streamItems)
            .values({ ...base, productId: p.id, productName: p.name, locationId: taken.locationId, locationName: loc?.name ?? '', costCents: taken.costCents, transactionId: taken.transactionId })
            .returning()) as [ItemRow]
          if (taken.lots.length) await ctx.tx.insert(streamItemLots).values(taken.lots.map((l) => ({ orgId: ctx.org.id, itemId: id, lotId: l.lotId, quantity: l.quantity, unitCostCents: l.unitCostCents, costCents: l.costCents })))
        } else {
          const cost = body.costFrom === 'price' ? streamCostFromPrice(body.quantity, body.unitPriceCents!, p) : null
          ;[row] = (await ctx.tx
            .insert(streamItems)
            .values({ ...base, productId: p.id, productName: p.name, costCents: cost, enteredUnitPriceCents: body.costFrom === 'price' ? body.unitPriceCents! : null })
            .returning()) as [ItemRow]
        }
        const after = { ...row, describe: invDescribeQty(p, body.quantity) }
        await ctx.audit({ action: `streaming.${body.kind}.add`, entity: 'stream_item', entityId: id, before: null, after })
      } else {
        // Plans without the catalog type the product; nothing is taken off a shelf.
        if (can(ctx.entitlements, 'inventory.catalog')) throw badRequest('Choose the product from the catalog.', 'no_product')
        if (!body.productName) throw badRequest('Name the product.', 'no_product')
        if (body.costFrom === 'stock') throw badRequest('Enter what it cost.', 'no_price')
        ;[row] = (await ctx.tx
          .insert(streamItems)
          .values({ ...base, productName: body.productName, costCents: body.costFrom === 'price' ? body.quantity * body.unitPriceCents! : null, enteredUnitPriceCents: body.costFrom === 'price' ? body.unitPriceCents! : null })
          .returning()) as [ItemRow]
        await ctx.audit({ action: `streaming.${body.kind}.add`, entity: 'stream_item', entityId: id, before: null, after: row })
      }
      return costsFor(ctx, (await itemViews(ctx, [row]))[0])
    }
  })

  r.route({
    method: 'PATCH',
    url: '/streaming/items/:itemId',
    feature: F,
    permission: 'streaming.manage',
    handler: async (ctx, req) => {
      const before = await requireItem(ctx, (req.params as { itemId: string }).itemId)
      const body = parse(patchBody, req.body)
      const set: Partial<typeof streamItems.$inferInsert> = {}
      if (body.breakNumber !== undefined) set.breakNumber = body.breakNumber
      if (body.recipient !== undefined) set.recipient = body.recipient
      if (body.note !== undefined) set.note = body.note
      if (body.unitPriceCents !== undefined) {
        if (!ctx.can('costs.view')) throw forbidden('Typing a cost needs permission to see costs.', 'no_costs')
        if (before.transactionId) throw badRequest('This line was taken off the shelf at its real cost. Remove it and add it again to change it.', 'cost_from_stock')
        set.enteredUnitPriceCents = body.unitPriceCents
        set.costFrom = 'price'
        if (before.productId) {
          const p = await getStockProduct(ctx.tx, before.productId)
          set.costCents = streamCostFromPrice(before.quantity, body.unitPriceCents, p)
        } else set.costCents = before.quantity * body.unitPriceCents
      }
      const [row] = await ctx.tx.update(streamItems).set(set).where(eq(streamItems.id, before.id)).returning()
      await ctx.audit({ action: `streaming.${before.kind}.update`, entity: 'stream_item', entityId: before.id, before, after: row })
      return costsFor(ctx, (await itemViews(ctx, [row!]))[0])
    }
  })

  r.route({
    method: 'DELETE',
    url: '/streaming/items/:itemId',
    feature: F,
    permission: 'streaming.manage',
    handler: async (ctx, req) => {
      const before = await requireItem(ctx, (req.params as { itemId: string }).itemId)
      let restocked = false
      if (before.transactionId) {
        await stampActor(ctx.tx, ctx.user.name)
        try {
          await reverseTransaction(ctx.tx, ctx.org.id, { transactionId: before.transactionId, reason: 'Removed from a show' })
          restocked = true
        } catch (e) {
          // Already undone from the stock screens: the line can still go.
          if (!(e instanceof HttpError && e.code === 'already_reversed')) throw e
        }
      }
      await ctx.tx.delete(streamItems).where(eq(streamItems.id, before.id))
      await ctx.audit({ action: `streaming.${before.kind}.remove`, entity: 'stream_item', entityId: before.id, before, after: { restocked } })
      return { ok: true, restocked }
    }
  })
}
