import { and, asc, desc, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { businessDateOf, invProrateCents, invUnitsPerStockUnit } from '@cfo/domain'
import { inventoryIncoming, inventoryProducts, stockLocations } from '@cfo/db'
import type { OrgCtx, OrgRouter } from '../../platform/orgRoute'
import type { ModuleDeps } from '..'
import { badRequest, notFound } from '../../platform/errors'
import { parse, uuidOrNil } from '../../platform/validate'
import { receiveStock, StockError, stampActor } from './stock'
import { forViewer } from './view'

/**
 * SHIPMENTS LOGGED BY HAND (RM's "Log a shipment"): stock on its way that is
 * not on a purchase order. Expected until it is received (which adds it to
 * the shelf like Add stock, at the cost given) or cancelled (kept, marked
 * cancelled, never deleted).
 */

const cents = z.number().int().min(0).max(1_000_000_000_00)
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-03-31.')
  .nullable()
  .optional()

const body = z.object({
  productId: z.string().min(1, 'Pick a product.'),
  locationId: z.string().min(1, 'Pick where it is going.'),
  quantity: z.number().int().min(1, 'Quantity must be at least 1.').max(1_000_000),
  /** Per stock unit: a case for a case product, as a person types it. */
  unitCostCents: cents.nullable().optional(),
  reference: z.string().trim().max(120).nullable().optional(),
  expectedDate: day,
  note: z.string().trim().max(2000).nullable().optional()
})

async function requireIncoming(ctx: OrgCtx, id: string) {
  const [row] = await ctx.tx.select().from(inventoryIncoming).where(eq(inventoryIncoming.id, uuidOrNil(id))).for('update')
  if (!row) throw notFound('That shipment')
  return row
}

export async function listIncoming(ctx: OrgCtx, status: 'expected' | 'received' | 'cancelled' | 'all') {
  const rows = await ctx.tx
    .select({
      i: inventoryIncoming,
      productName: inventoryProducts.name,
      sku: inventoryProducts.sku,
      unitType: inventoryProducts.unitType,
      boxesPerCase: inventoryProducts.boxesPerCase,
      locationName: stockLocations.name
    })
    .from(inventoryIncoming)
    .innerJoin(inventoryProducts, eq(inventoryProducts.id, inventoryIncoming.productId))
    .innerJoin(stockLocations, eq(stockLocations.id, inventoryIncoming.locationId))
    .where(status === 'all' ? undefined : eq(inventoryIncoming.status, status))
    .orderBy(status === 'expected' ? asc(inventoryIncoming.expectedDate) : desc(inventoryIncoming.createdAt), asc(inventoryIncoming.createdAt))
    .limit(500)
  return rows.map(({ i, ...rest }) => ({
    id: i.id,
    productId: i.productId,
    locationId: i.locationId,
    quantity: i.quantity,
    unitCostCents: i.unitCostCents,
    totalCostCents: i.unitCostCents === null ? null : invProrateCents(i.unitCostCents, i.quantity, invUnitsPerStockUnit(rest)),
    reference: i.reference,
    expectedDate: i.expectedDate,
    status: i.status,
    note: i.note,
    receivedAt: i.receivedAt,
    createdAt: i.createdAt,
    ...rest
  }))
}

export function registerIncomingRoutes(r: OrgRouter, _deps: ModuleDeps): void {
  r.route({
    method: 'GET',
    url: '/inventory/incoming',
    feature: 'inventory.catalog',
    permission: ['inventory.view', 'inventory.receive'],
    handler: async (ctx, req) => {
      const { status } = parse(z.object({ status: z.enum(['expected', 'received', 'cancelled', 'all']).default('expected') }), req.query)
      const today = businessDateOf(new Date(), ctx.org.timeZone)
      const rows = await listIncoming(ctx, status)
      return forViewer(ctx, { incoming: rows.map((x) => ({ ...x, late: x.status === 'expected' && !!x.expectedDate && x.expectedDate < today })), today })
    }
  })

  r.route({
    method: 'POST',
    url: '/inventory/incoming',
    feature: 'inventory.catalog',
    permission: 'inventory.manage',
    handler: async (ctx, req) => {
      const b = parse(body, req.body)
      if (b.unitCostCents !== null && b.unitCostCents !== undefined && !ctx.can('costs.view')) throw badRequest('You cannot set costs.', 'costs_hidden')
      const [p] = await ctx.tx.select({ id: inventoryProducts.id, name: inventoryProducts.name }).from(inventoryProducts).where(eq(inventoryProducts.id, uuidOrNil(b.productId)))
      if (!p) throw notFound('That product')
      const [l] = await ctx.tx.select().from(stockLocations).where(eq(stockLocations.id, uuidOrNil(b.locationId)))
      if (!l) throw notFound('That stock location')
      if (l.retired) throw badRequest(`${l.name} is retired. Pick another location.`, 'location_retired')
      const [row] = await ctx.tx
        .insert(inventoryIncoming)
        .values({
          orgId: ctx.org.id,
          productId: p.id,
          locationId: l.id,
          quantity: b.quantity,
          unitCostCents: b.unitCostCents ?? null,
          reference: b.reference || null,
          expectedDate: b.expectedDate || null,
          note: b.note || null,
          createdBy: ctx.user.id
        })
        .returning()
      await ctx.audit({ action: 'inventory.incoming.create', entity: 'inventory_incoming', entityId: row!.id, after: { productId: p.id, locationId: l.id, quantity: b.quantity, reference: row!.reference, expectedDate: row!.expectedDate } })
      return { id: row!.id, message: `Logged ${b.quantity} incoming to ${l.name}.` }
    }
  })

  r.route({
    method: 'PATCH',
    url: '/inventory/incoming/:incomingId',
    feature: 'inventory.catalog',
    permission: 'inventory.manage',
    handler: async (ctx, req) => {
      const { incomingId } = req.params as { incomingId: string }
      const row = await requireIncoming(ctx, incomingId)
      if (row.status !== 'expected') throw new StockError('Only a shipment still on its way can be changed.', 'not_expected')
      const b = parse(body.partial(), req.body)
      if (b.unitCostCents !== undefined && !ctx.can('costs.view')) throw badRequest('You cannot set costs.', 'costs_hidden')
      const patch: Partial<typeof inventoryIncoming.$inferInsert> = { updatedAt: new Date() }
      if (b.quantity !== undefined) patch.quantity = b.quantity
      if (b.unitCostCents !== undefined) patch.unitCostCents = b.unitCostCents
      if (b.reference !== undefined) patch.reference = b.reference || null
      if (b.expectedDate !== undefined) patch.expectedDate = b.expectedDate || null
      if (b.note !== undefined) patch.note = b.note || null
      if (b.locationId !== undefined) {
        const [l] = await ctx.tx.select().from(stockLocations).where(eq(stockLocations.id, uuidOrNil(b.locationId)))
        if (!l) throw notFound('That stock location')
        if (l.retired) throw badRequest(`${l.name} is retired. Pick another location.`, 'location_retired')
        patch.locationId = l.id
      }
      const [after] = await ctx.tx.update(inventoryIncoming).set(patch).where(eq(inventoryIncoming.id, row.id)).returning()
      await ctx.audit({
        action: 'inventory.incoming.update',
        entity: 'inventory_incoming',
        entityId: row.id,
        before: { quantity: row.quantity, locationId: row.locationId, expectedDate: row.expectedDate, reference: row.reference },
        after: { quantity: after!.quantity, locationId: after!.locationId, expectedDate: after!.expectedDate, reference: after!.reference }
      })
      return { ok: true }
    }
  })

  r.route({
    method: 'POST',
    url: '/inventory/incoming/:incomingId/receive',
    feature: 'inventory.catalog',
    permission: ['inventory.manage', 'inventory.receive'],
    handler: async (ctx, req) => {
      const { incomingId } = req.params as { incomingId: string }
      const row = await requireIncoming(ctx, incomingId)
      if (row.status !== 'expected') throw new StockError(row.status === 'received' ? 'That shipment has already been received.' : 'That shipment was cancelled.', 'not_expected')
      const b = parse(z.object({ quantity: z.number().int().min(1).max(1_000_000).optional() }), req.body ?? {})
      const qty = b.quantity ?? row.quantity
      const [p] = await ctx.tx.select({ unitType: inventoryProducts.unitType, boxesPerCase: inventoryProducts.boxesPerCase }).from(inventoryProducts).where(eq(inventoryProducts.id, row.productId))
      if (!p) throw notFound('That product')
      await stampActor(ctx.tx, ctx.user.name)
      const res = await receiveStock(ctx.tx, ctx.org.id, {
        productId: row.productId,
        locationId: row.locationId,
        quantity: qty,
        // The cost on a shipment is per case (per stock unit); the layer carries the exact total.
        totalCostCents: row.unitCostCents === null ? null : invProrateCents(row.unitCostCents, qty, invUnitsPerStockUnit(p)),
        sourceKind: 'incoming',
        sourceId: row.id,
        sourceLabel: row.reference ? `Shipment ${row.reference}` : 'Logged shipment',
        note: row.note
      })
      await ctx.tx.update(inventoryIncoming).set({ status: 'received', quantity: qty, receivedAt: new Date(), receivedTxnId: res.transactionId, updatedAt: new Date() }).where(eq(inventoryIncoming.id, row.id))
      await ctx.audit({ action: 'inventory.incoming.receive', entity: 'inventory_incoming', entityId: row.id, before: { status: row.status, quantity: row.quantity }, after: { status: 'received', quantity: qty, transactionId: res.transactionId } })
      return forViewer(ctx, { ok: true, transactionId: res.transactionId, serials: res.serials, costCents: res.costCents })
    }
  })

  r.route({
    method: 'POST',
    url: '/inventory/incoming/:incomingId/cancel',
    feature: 'inventory.catalog',
    permission: 'inventory.manage',
    handler: async (ctx, req) => {
      const { incomingId } = req.params as { incomingId: string }
      const row = await requireIncoming(ctx, incomingId)
      if (row.status !== 'expected') throw new StockError('Only a shipment still on its way can be cancelled.', 'not_expected')
      await ctx.tx.update(inventoryIncoming).set({ status: 'cancelled', updatedAt: new Date() }).where(eq(inventoryIncoming.id, row.id))
      await ctx.audit({ action: 'inventory.incoming.cancel', entity: 'inventory_incoming', entityId: row.id, before: { status: row.status }, after: { status: 'cancelled' } })
      return { ok: true }
    }
  })
}

/** Units on their way per product (expected shipments), for the overview and the catalog. */
export async function incomingByProduct(ctx: OrgCtx, productIds?: string[]): Promise<Map<string, number>> {
  const rows = await ctx.tx
    .select({ productId: inventoryIncoming.productId, quantity: inventoryIncoming.quantity })
    .from(inventoryIncoming)
    .where(and(eq(inventoryIncoming.status, 'expected'), productIds ? inArray(inventoryIncoming.productId, productIds) : undefined))
  const out = new Map<string, number>()
  for (const r0 of rows) out.set(r0.productId, (out.get(r0.productId) ?? 0) + r0.quantity)
  return out
}
