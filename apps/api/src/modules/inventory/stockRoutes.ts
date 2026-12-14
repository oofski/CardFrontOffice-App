import { and, asc, count, desc, eq, gt, lt, sql } from 'drizzle-orm'
import { z } from 'zod'
import { limit as planLimit } from '@cfo/entitlements'
import { INV_TXN_LABELS, invDescribeQty, invSourceKindLabel, invTracksLoose } from '@cfo/domain'
import { contacts, inventoryLots, inventoryProducts, inventoryStock, inventoryTransactions, inventoryTxnLots, stockLocations } from '@cfo/db'
import type { OrgCtx, OrgRouter } from '../../platform/orgRoute'
import type { ModuleDeps } from '..'
import { HttpError, badRequest, forbidden, notFound } from '../../platform/errors'
import { parse, uuidOrNil } from '../../platform/validate'
import { requireProduct } from './products'
import { adjustStock, consumeStock, listOpenLots, openCase, receiveStock, reverseTransaction, stampActor, transferStock } from './stock'
import { forViewer, loadLocations, loadProduct } from './view'

/**
 * STOCK: locations, and every way stock moves by hand: add received stock,
 * correct a count, a counter sale, a move between locations, opening a case,
 * reversing a movement. Plus the cost layers on a shelf and the ledger.
 */

const cents = z.number().int().min(0).max(1_000_000_000_00)
const picks = z.array(z.object({ lotId: z.string(), quantity: z.number().int().min(0) })).max(200).nullable().optional()
const optId = z.string().nullable().optional()

const LOCATION_FEATURE = 'inventory.locations' as const

async function requireLocation(ctx: OrgCtx, id: string) {
  const [l] = await ctx.tx.select().from(stockLocations).where(eq(stockLocations.id, uuidOrNil(id)))
  if (!l) throw notFound('That stock location')
  return l
}

/** A contact id from the body, checked against this workspace (another's id is simply not found). */
async function contactRef(ctx: OrgCtx, id: string | null | undefined): Promise<{ id: string; name: string } | null> {
  if (!id) return null
  const [c] = await ctx.tx.select({ id: contacts.id, name: contacts.name }).from(contacts).where(eq(contacts.id, uuidOrNil(id)))
  if (!c) throw notFound('That contact')
  return c
}

const locBody = z.object({
  name: z.string().trim().min(1, 'Give the location a name.').max(80),
  pinned: z.boolean().optional(),
  position: z.number().int().min(0).max(10_000).optional()
})

export function registerStockRoutes(r: OrgRouter, _deps: ModuleDeps): void {
  // Locations ----------------------------------------------------------------

  r.route({
    method: 'GET',
    url: '/inventory/locations',
    feature: 'inventory.catalog',
    permission: ['inventory.view', 'inventory.receive'],
    handler: async (ctx) => {
      const rows = await loadLocations(ctx.tx)
      const held = await ctx.tx
        .select({ locationId: inventoryStock.locationId, units: sql<number>`sum(${inventoryStock.quantity})::int`, products: sql<number>`count(*) filter (where ${inventoryStock.quantity} > 0)::int` })
        .from(inventoryStock)
        .groupBy(inventoryStock.locationId)
      const cost = await ctx.tx
        .select({ locationId: inventoryLots.locationId, c: sql<string>`sum(${inventoryLots.costRemainingCents})::text` })
        .from(inventoryLots)
        .where(gt(inventoryLots.qtyRemaining, 0))
        .groupBy(inventoryLots.locationId)
      const max = planLimit(ctx.entitlements, 'stock_locations')
      return forViewer(ctx, {
        locations: rows.map((l) => ({
          ...l,
          units: held.find((h) => h.locationId === l.id)?.units ?? 0,
          products: held.find((h) => h.locationId === l.id)?.products ?? 0,
          valueCents: Number(cost.find((c) => c.locationId === l.id)?.c ?? 0)
        })),
        limit: max,
        active: rows.filter((l) => !l.retired).length
      })
    }
  })

  r.route({
    method: 'POST',
    url: '/inventory/locations',
    feature: LOCATION_FEATURE,
    permission: 'inventory.manage',
    handler: async (ctx, req) => {
      const body = parse(locBody, req.body)
      const [n] = await ctx.tx.select({ n: count() }).from(stockLocations).where(eq(stockLocations.retired, false))
      const max = planLimit(ctx.entitlements, 'stock_locations')
      if (max !== null && Number(n?.n ?? 0) + 1 > max) {
        throw new HttpError(403, 'limit_reached', `This plan allows ${max} stock location${max === 1 ? '' : 's'}. Retire one or upgrade to add more.`, { limit: 'stock_locations', max })
      }
      const [clash] = await ctx.tx.select({ id: stockLocations.id }).from(stockLocations).where(sql`lower(${stockLocations.name}) = ${body.name.toLowerCase()}`)
      if (clash) throw new HttpError(409, 'name_taken', `There is already a location called ${body.name}.`)
      const [l] = await ctx.tx
        .insert(stockLocations)
        .values({ orgId: ctx.org.id, name: body.name, pinned: body.pinned ?? false, position: body.position ?? Number(n?.n ?? 0), createdBy: ctx.user.id })
        .returning()
      await ctx.audit({ action: 'inventory.location.create', entity: 'stock_location', entityId: l!.id, after: { name: l!.name, pinned: l!.pinned } })
      return l
    }
  })

  r.route({
    method: 'PATCH',
    url: '/inventory/locations/:locationId',
    feature: 'inventory.catalog',
    permission: 'inventory.manage',
    handler: async (ctx, req) => {
      const { locationId } = req.params as { locationId: string }
      const before = await requireLocation(ctx, locationId)
      const body = parse(locBody.partial().extend({ retired: z.boolean().optional() }), req.body)
      const set: Partial<typeof stockLocations.$inferInsert> = { updatedAt: new Date() }
      if (body.name !== undefined && body.name.toLowerCase() !== before.name.toLowerCase()) {
        const [clash] = await ctx.tx.select({ id: stockLocations.id }).from(stockLocations).where(sql`lower(${stockLocations.name}) = ${body.name.toLowerCase()}`)
        if (clash) throw new HttpError(409, 'name_taken', `There is already a location called ${body.name}.`)
      }
      if (body.name !== undefined) set.name = body.name
      if (body.pinned !== undefined) set.pinned = body.pinned
      if (body.position !== undefined) set.position = body.position
      if (body.retired !== undefined && body.retired !== before.retired) {
        if (body.retired) {
          const [held] = await ctx.tx.select({ n: sql<number>`coalesce(sum(${inventoryStock.quantity}), 0)::int` }).from(inventoryStock).where(eq(inventoryStock.locationId, before.id))
          if ((held?.n ?? 0) > 0) throw new HttpError(409, 'location_has_stock', `${before.name} still holds stock. Move or count it to zero first.`)
        } else {
          const [n] = await ctx.tx.select({ n: count() }).from(stockLocations).where(eq(stockLocations.retired, false))
          const max = planLimit(ctx.entitlements, 'stock_locations')
          if (max !== null && Number(n?.n ?? 0) + 1 > max) throw new HttpError(403, 'limit_reached', `This plan allows ${max} stock location${max === 1 ? '' : 's'}.`, { limit: 'stock_locations', max })
        }
        set.retired = body.retired
      }
      if (set.pinned) await ctx.tx.update(stockLocations).set({ pinned: false }).where(eq(stockLocations.pinned, true))
      const [after] = await ctx.tx.update(stockLocations).set(set).where(eq(stockLocations.id, before.id)).returning()
      await ctx.audit({ action: 'inventory.location.update', entity: 'stock_location', entityId: before.id, before: { name: before.name, pinned: before.pinned, retired: before.retired }, after: { name: after!.name, pinned: after!.pinned, retired: after!.retired } })
      return after
    }
  })

  // Moving stock ---------------------------------------------------------------

  const receiveBody = z.object({
    locationId: optId,
    quantity: z.number().int().min(1).max(1_000_000),
    unitCostCents: cents.nullable().optional(),
    totalCostCents: cents.nullable().optional(),
    vendor: z.string().trim().max(200).nullable().optional(),
    supplierId: optId,
    note: z.string().trim().max(500).nullable().optional(),
    looseUnits: z.number().int().min(0).nullable().optional()
  })

  r.route({
    method: 'POST',
    url: '/inventory/products/:productId/receive',
    feature: 'inventory.catalog',
    permission: ['inventory.manage', 'inventory.receive'],
    handler: async (ctx, req) => {
      const { productId } = req.params as { productId: string }
      const p = await requireProduct(ctx.tx, productId)
      const body = parse(receiveBody, req.body)
      if ((body.unitCostCents != null || body.totalCostCents != null) && !ctx.can('costs.view')) throw badRequest('You cannot set costs.', 'costs_hidden')
      const supplier = await contactRef(ctx, body.supplierId)
      await stampActor(ctx.tx, ctx.user.name)
      const res = await receiveStock(ctx.tx, ctx.org.id, {
        productId: p.id,
        locationId: body.locationId ? uuidOrNil(body.locationId) : null,
        quantity: body.quantity,
        unitCostCents: body.unitCostCents ?? null,
        totalCostCents: body.totalCostCents ?? null,
        sourceKind: 'manual',
        sourceId: null,
        sourceLabel: body.vendor || supplier?.name || 'Added by hand',
        vendor: body.vendor || supplier?.name || null,
        supplierId: supplier?.id ?? null,
        note: body.note ?? null,
        looseUnits: body.looseUnits ?? null
      })
      await ctx.audit({ action: 'inventory.stock.receive', entity: 'inventory_product', entityId: p.id, after: { quantity: body.quantity, locationId: res.locationId, costCents: res.costCents, lotId: res.lotId, transactionId: res.transactionId, serials: res.serials } })
      return forViewer(ctx, { ...res, product: await loadProduct(ctx.tx, p.id) })
    }
  })

  const adjustBody = z.object({
    locationId: optId,
    change: z.number().int().min(-1_000_000).max(1_000_000).refine((v) => v !== 0, 'Enter how many to add or take away.'),
    reason: z.string().trim().min(1, 'Say why.').max(500),
    picks,
    unitCostCents: cents.nullable().optional()
  })

  r.route({
    method: 'POST',
    url: '/inventory/products/:productId/adjust',
    feature: 'inventory.catalog',
    permission: 'inventory.manage',
    handler: async (ctx, req) => {
      const { productId } = req.params as { productId: string }
      const p = await requireProduct(ctx.tx, productId)
      const body = parse(adjustBody, req.body)
      if ((body.unitCostCents != null || body.picks?.length) && !ctx.can('costs.view')) throw badRequest('You cannot see costs, so the oldest layer is used.', 'costs_hidden')
      await stampActor(ctx.tx, ctx.user.name)
      const res = await adjustStock(ctx.tx, ctx.org.id, {
        productId: p.id,
        locationId: body.locationId ? uuidOrNil(body.locationId) : null,
        change: body.change,
        reason: body.reason,
        picks: body.picks?.map((x) => ({ lotId: uuidOrNil(x.lotId), quantity: x.quantity })) ?? null,
        unitCostCents: body.unitCostCents ?? null
      })
      await ctx.audit({ action: 'inventory.stock.adjust', entity: 'inventory_product', entityId: p.id, after: { change: body.change, reason: body.reason, locationId: res.locationId, costCents: res.costCents, transactionId: res.transactionId } })
      return forViewer(ctx, { ...res, product: await loadProduct(ctx.tx, p.id) })
    }
  })

  const sellBody = z.object({
    locationId: optId,
    quantity: z.number().int().min(1).max(1_000_000),
    unitPriceCents: cents,
    contactId: optId,
    counterparty: z.string().trim().max(200).nullable().optional(),
    note: z.string().trim().max(500).nullable().optional(),
    picks
  })

  /** A quick counter sale straight off a shelf (no sales order). */
  r.route({
    method: 'POST',
    url: '/inventory/products/:productId/sell',
    feature: 'inventory.catalog',
    permission: 'inventory.manage',
    handler: async (ctx, req) => {
      const { productId } = req.params as { productId: string }
      const p = await requireProduct(ctx.tx, productId)
      const body = parse(sellBody, req.body)
      if (body.picks?.length && !ctx.can('costs.view')) throw badRequest('You cannot see costs, so the oldest layer is used.', 'costs_hidden')
      const buyer = await contactRef(ctx, body.contactId)
      const who = buyer?.name ?? (body.counterparty || null)
      await stampActor(ctx.tx, ctx.user.name)
      const res = await consumeStock(ctx.tx, ctx.org.id, {
        productId: p.id,
        locationId: body.locationId ? uuidOrNil(body.locationId) : null,
        quantity: body.quantity,
        sourceKind: 'counter_sale',
        sourceId: null,
        reason: body.note || (who ? `Counter sale to ${who}` : 'Counter sale'),
        type: 'sale',
        unitPriceCents: body.unitPriceCents,
        counterparty: who,
        contactId: buyer?.id ?? null,
        picks: body.picks?.map((x) => ({ lotId: uuidOrNil(x.lotId), quantity: x.quantity })) ?? null
      })
      await ctx.audit({ action: 'inventory.stock.sell', entity: 'inventory_product', entityId: p.id, after: { quantity: res.quantity, unitPriceCents: body.unitPriceCents, counterparty: who, locationId: res.locationId, costCents: res.costCents, transactionId: res.transactionId } })
      return forViewer(ctx, { ...res, product: await loadProduct(ctx.tx, p.id) })
    }
  })

  r.route({
    method: 'POST',
    url: '/inventory/products/:productId/transfer',
    feature: LOCATION_FEATURE,
    permission: 'inventory.manage',
    handler: async (ctx, req) => {
      const { productId } = req.params as { productId: string }
      const p = await requireProduct(ctx.tx, productId)
      const body = parse(z.object({ fromLocationId: z.string(), toLocationId: z.string(), quantity: z.number().int().min(1).max(1_000_000), reason: z.string().trim().max(500).nullable().optional() }), req.body)
      await stampActor(ctx.tx, ctx.user.name)
      const res = await transferStock(ctx.tx, ctx.org.id, { productId: p.id, fromLocationId: uuidOrNil(body.fromLocationId), toLocationId: uuidOrNil(body.toLocationId), quantity: body.quantity, reason: body.reason ?? null })
      await ctx.audit({ action: 'inventory.stock.transfer', entity: 'inventory_product', entityId: p.id, after: { ...body, costCents: res.costCents, groupId: res.groupId } })
      return forViewer(ctx, { ...res, product: await loadProduct(ctx.tx, p.id) })
    }
  })

  r.route({
    method: 'POST',
    url: '/inventory/products/:productId/open-case',
    feature: 'inventory.catalog',
    permission: 'inventory.manage',
    handler: async (ctx, req) => {
      const { productId } = req.params as { productId: string }
      const p = await requireProduct(ctx.tx, productId)
      const body = parse(z.object({ locationId: z.string(), reseal: z.boolean().optional() }), req.body)
      // Saying loose boxes are a sealed case again is the owner's call, as in RM.
      if (body.reseal && ctx.member.role !== 'owner') throw forbidden('Only the workspace owner can say loose boxes are a sealed case.')
      await stampActor(ctx.tx, ctx.user.name)
      const res = await openCase(ctx.tx, ctx.org.id, { productId: p.id, locationId: uuidOrNil(body.locationId), reseal: body.reseal })
      await ctx.audit({ action: body.reseal ? 'inventory.stock.reseal_case' : 'inventory.stock.open_case', entity: 'inventory_product', entityId: p.id, after: { locationId: body.locationId, transactionId: res.transactionId } })
      return forViewer(ctx, { ...res, product: await loadProduct(ctx.tx, p.id) })
    }
  })

  /** The open cost layers of a product on one shelf (or every shelf), oldest first. */
  r.route({
    method: 'GET',
    url: '/inventory/products/:productId/lots',
    feature: 'inventory.catalog',
    permission: 'inventory.view',
    handler: async (ctx, req) => {
      const { productId } = req.params as { productId: string }
      const p = await requireProduct(ctx.tx, productId)
      const { locationId } = req.query as { locationId?: string }
      const locations = locationId ? [uuidOrNil(locationId)] : (await ctx.tx.select({ id: inventoryStock.locationId }).from(inventoryStock).where(and(eq(inventoryStock.productId, p.id), gt(inventoryStock.quantity, 0)))).map((l) => l.id)
      const names = new Map((await loadLocations(ctx.tx)).map((l) => [l.id, l.name]))
      const lots = []
      for (const loc of locations) {
        for (const l of await listOpenLots(ctx.tx, p.id, loc)) {
          lots.push({
            id: l.id,
            locationId: loc,
            locationName: names.get(loc) ?? '',
            qtyRemaining: l.qtyRemaining,
            qtyText: invDescribeQty(p, l.qtyRemaining, invTracksLoose(p) ? l.looseUnits : null),
            looseUnits: l.looseUnits,
            receivedAt: l.receivedAt.toISOString(),
            sourceLabel: l.sourceLabel,
            vendor: l.vendor,
            source: l.source,
            costRemainingCents: l.costRemainingCents,
            unitCostCents: l.unitCostCents
          })
        }
      }
      lots.sort((a, b) => a.receivedAt.localeCompare(b.receivedAt) || a.id.localeCompare(b.id))
      return forViewer(ctx, { lots })
    }
  })

  r.route({
    method: 'POST',
    url: '/inventory/transactions/:transactionId/reverse',
    feature: 'inventory.catalog',
    permission: 'inventory.manage',
    handler: async (ctx, req) => {
      const { transactionId } = req.params as { transactionId: string }
      const body = parse(z.object({ reason: z.string().trim().min(1, 'Say why.').max(500) }), req.body)
      const [t] = await ctx.tx.select().from(inventoryTransactions).where(eq(inventoryTransactions.id, uuidOrNil(transactionId)))
      if (!t) throw notFound('That stock movement')
      // Movements another module made (a sales order, a purchase order) are undone there, so its records stay right.
      if (t.sourceKind && !['manual', 'counter_sale', 'transfer', 'scan', 'opening', 'count', 'incoming'].includes(t.sourceKind)) {
        throw new HttpError(409, 'owned_elsewhere', `This movement belongs to ${invSourceKindLabel(t.sourceKind).toLowerCase()}. Undo it there.`)
      }
      await stampActor(ctx.tx, ctx.user.name)
      const res = await reverseTransaction(ctx.tx, ctx.org.id, { transactionId: t.id, reason: body.reason })
      await ctx.audit({ action: 'inventory.stock.reverse', entity: 'inventory_transaction', entityId: t.id, before: { type: t.type, quantityChange: t.quantityChange, costCents: t.costCents }, after: { reversalIds: res.transactionIds, reason: body.reason } })
      return res
    }
  })

  // The ledger -----------------------------------------------------------------

  const txnQuery = z.object({
    productId: z.string().optional(),
    locationId: z.string().optional(),
    type: z.string().max(30).optional(),
    q: z.string().max(200).optional(),
    before: z.string().optional(),
    limit: z.coerce.number().int().min(1).max(500).optional()
  })

  r.route({
    method: 'GET',
    url: '/inventory/transactions',
    feature: 'inventory.catalog',
    permission: 'inventory.view',
    handler: async (ctx, req) => {
      const q = parse(txnQuery, req.query)
      const conds = []
      if (q.productId) conds.push(eq(inventoryTransactions.productId, uuidOrNil(q.productId)))
      if (q.locationId) conds.push(eq(inventoryTransactions.locationId, uuidOrNil(q.locationId)))
      if (q.type) conds.push(eq(inventoryTransactions.type, q.type))
      if (q.before) conds.push(lt(inventoryTransactions.id, uuidOrNil(q.before)))
      if (q.q) conds.push(sql`(${inventoryProducts.name} ilike ${'%' + q.q.replace(/[%_\\]/g, (m) => '\\' + m) + '%'} or ${inventoryTransactions.reason} ilike ${'%' + q.q.replace(/[%_\\]/g, (m) => '\\' + m) + '%'})`)
      const lim = q.limit ?? 100
      const rows = await ctx.tx
        .select({
          t: inventoryTransactions,
          productName: inventoryProducts.name,
          unitType: inventoryProducts.unitType,
          boxesPerCase: inventoryProducts.boxesPerCase,
          locationName: stockLocations.name
        })
        .from(inventoryTransactions)
        .innerJoin(inventoryProducts, eq(inventoryProducts.id, inventoryTransactions.productId))
        .leftJoin(stockLocations, eq(stockLocations.id, inventoryTransactions.locationId))
        .where(conds.length ? and(...conds) : undefined)
        .orderBy(desc(inventoryTransactions.id))
        .limit(lim + 1)
      const page = rows.slice(0, lim)
      return forViewer(ctx, {
        transactions: page.map((r0) => ({
          id: r0.t.id,
          createdAt: r0.t.createdAt.toISOString(),
          type: r0.t.type,
          typeLabel: INV_TXN_LABELS[r0.t.type as keyof typeof INV_TXN_LABELS] ?? r0.t.type,
          productId: r0.t.productId,
          productName: r0.productName,
          locationId: r0.t.locationId,
          locationName: r0.locationName,
          quantityChange: r0.t.quantityChange,
          qtyText: invDescribeQty({ unitType: r0.unitType, boxesPerCase: r0.boxesPerCase }, r0.t.quantityChange),
          looseChange: r0.t.looseChange,
          costCents: r0.t.costCents,
          unitPriceCents: r0.t.unitPriceCents,
          counterparty: r0.t.counterparty,
          contactId: r0.t.contactId,
          sourceKind: r0.t.sourceKind,
          sourceLabel: r0.t.sourceKind ? invSourceKindLabel(r0.t.sourceKind) : null,
          sourceId: r0.t.sourceId,
          reason: r0.t.reason,
          groupId: r0.t.groupId,
          reversesId: r0.t.reversesId,
          reversedById: r0.t.reversedById,
          actorName: r0.t.actorName
        })),
        next: rows.length > lim ? page[page.length - 1]!.t.id : null
      })
    }
  })

  /** Which layers one movement touched (the "where did this come from" line). */
  r.route({
    method: 'GET',
    url: '/inventory/transactions/:transactionId',
    feature: 'inventory.catalog',
    permission: 'inventory.view',
    handler: async (ctx, req) => {
      const { transactionId } = req.params as { transactionId: string }
      const [t] = await ctx.tx.select().from(inventoryTransactions).where(eq(inventoryTransactions.id, uuidOrNil(transactionId)))
      if (!t) throw notFound('That stock movement')
      const slices = await ctx.tx
        .select({ lotId: inventoryTxnLots.lotId, quantity: inventoryTxnLots.quantity, costCents: inventoryTxnLots.costCents, looseUnits: inventoryTxnLots.looseUnits, receivedAt: inventoryLots.receivedAt, sourceLabel: inventoryLots.sourceLabel, vendor: inventoryLots.vendor })
        .from(inventoryTxnLots)
        .leftJoin(inventoryLots, eq(inventoryLots.id, inventoryTxnLots.lotId))
        .where(eq(inventoryTxnLots.txnId, t.id))
        .orderBy(asc(inventoryTxnLots.id))
      const product = await loadProduct(ctx.tx, t.productId)
      return forViewer(ctx, {
        transaction: { ...t, createdAt: t.createdAt.toISOString(), typeLabel: INV_TXN_LABELS[t.type as keyof typeof INV_TXN_LABELS] ?? t.type },
        productName: product?.name ?? '',
        lots: slices.map((s) => ({ ...s, receivedAt: s.receivedAt ? s.receivedAt.toISOString() : null }))
      })
    }
  })

}
