import { desc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { shipSupplies, shipSupplyOrders, shipSupplyTransactions } from '@cfo/db'
import {
  SHIP_SUPPLY_ROLES,
  businessDateOf,
  businessToday,
  shipBreakSummaries,
  shipCostSupplyPlan,
  shipOrderRows,
  shipSupplyIsLow,
  shipSupplyOrderMoveRefusal,
  shipSupplyPlan,
  shipSupplyPurchase,
  type ShipSupplyOrderStatus,
  type ShipSupplyRole
} from '@cfo/domain'
import type { OrgCtx, OrgRouter } from '../../platform/orgRoute'
import { badRequest, notFound } from '../../platform/errors'
import { parse, uuidOrNil } from '../../platform/validate'
import { loadFloor, memberNames } from './store'

/**
 * Packing supplies: what tonight's floor will use (one label per pack, a
 * sleeve for most cards, two mailers for most packages), what is on the
 * shelf, and what is on order. Costs are whole cents per item; stock is a
 * whole number of items.
 */

type Tx = OrgCtx['tx']
type SupplyRow = typeof shipSupplies.$inferSelect

const role = z.enum(SHIP_SUPPLY_ROLES as [ShipSupplyRole, ...ShipSupplyRole[]])
const supplyBody = z.object({
  name: z.string().trim().min(1, 'Give the supply a name.').max(120),
  unit: z.string().trim().max(40).optional(),
  unitCostCents: z.number().int().min(0).max(100_000_000).optional(),
  itemsPerUnit: z.number().int().min(1).max(100_000).optional(),
  reorderPoint: z.number().int().min(0).max(10_000_000).optional(),
  recurring: z.boolean().optional(),
  reorderUrl: z.string().trim().max(500).url('That is not a web address.').nullable().optional().or(z.literal('')),
  notes: z.string().trim().max(2000).nullable().optional(),
  shipRole: role.nullable().optional()
})
const purchaseBody = z.object({ units: z.number().int().min(1).max(100_000), itemsPerUnit: z.number().int().min(1).max(100_000), totalCents: z.number().int().min(0).max(1_000_000_000), note: z.string().trim().max(500).optional() })
const useBody = z.object({ quantity: z.number().int().min(1).max(10_000_000), note: z.string().trim().max(500).optional() })
const adjustBody = z.object({ quantityChange: z.number().int().min(-10_000_000).max(10_000_000), note: z.string().trim().max(500).optional() })
const orderBody = z.object({ supplyId: z.string(), units: z.number().int().min(1).max(100_000), itemsPerUnit: z.number().int().min(1).max(100_000), totalCents: z.number().int().min(0).max(1_000_000_000), note: z.string().trim().max(500).optional() })
const orderStatusBody = z.object({ status: z.enum(['ordered', 'in_transit', 'delivered', 'cancelled']) })

function view(s: SupplyRow) {
  return { ...s, createdAt: s.createdAt.toISOString(), updatedAt: s.updatedAt.toISOString(), low: shipSupplyIsLow(s), stockValueCents: s.quantity * s.unitCostCents }
}

async function requireSupply(tx: Tx, id: string): Promise<SupplyRow> {
  const [s] = await tx.select().from(shipSupplies).where(eq(shipSupplies.id, uuidOrNil(id)))
  if (!s) throw notFound('That supply')
  return s
}

/** Stock arriving: add the items and fold their cost into the average cost per item. */
async function receive(ctx: OrgCtx, s: SupplyRow, units: number, itemsPerUnit: number, totalCents: number, note: string | null) {
  const { items, unitCostCents } = shipSupplyPurchase(units, itemsPerUnit, totalCents)
  const newQty = s.quantity + items
  const avg = newQty > 0 ? Math.round((Math.max(0, s.quantity) * s.unitCostCents + totalCents) / newQty) : unitCostCents
  await ctx.tx.update(shipSupplies).set({ quantity: newQty, unitCostCents: avg, itemsPerUnit }).where(eq(shipSupplies.id, s.id))
  await ctx.tx.insert(shipSupplyTransactions).values({
    orgId: ctx.org.id,
    supplyId: s.id,
    type: 'purchase',
    quantityChange: items,
    units,
    itemsPerUnit,
    unitCostCents,
    totalCents,
    note,
    actorId: ctx.user.id
  })
  return { before: { quantity: s.quantity, unitCostCents: s.unitCostCents }, after: { quantity: newQty, unitCostCents: avg, items, totalCents } }
}

export function registerSupplyRoutes(r: OrgRouter): void {
  /** "What it takes": supplies for everything on the floor, costed for people who manage shipping. */
  r.route({
    method: 'GET',
    url: '/shipping/supply-plan',
    feature: 'shipping.packingSlips',
    permission: 'shipping.view',
    handler: async (ctx) => {
      const floor = await loadFloor(ctx)
      const plan = shipSupplyPlan({
        breaks: shipBreakSummaries(floor).map((b) => ({ slateSize: b.audit?.maxTeams || b.totalTeams })),
        orders: shipOrderRows(floor).map((o) => ({ cardCount: o.cardCount, giveawayCount: o.giveawayCount }))
      })
      if (!ctx.can('shipping.manage')) return { plan, costed: null }
      const byRole = new Map((await ctx.tx.select().from(shipSupplies)).filter((s) => s.shipRole).map((s) => [s.shipRole!, s]))
      const costed = shipCostSupplyPlan(plan, (role) => {
        const s = byRole.get(role)
        return s ? { id: s.id, name: s.name, quantity: s.quantity, unitCostCents: s.unitCostCents } : null
      })
      return { plan, costed }
    }
  })

  r.route({
    method: 'GET',
    url: '/shipping/supplies',
    feature: 'shipping.packingSlips',
    permission: 'shipping.view',
    handler: async (ctx) => {
      const rows = (await ctx.tx.select().from(shipSupplies)).sort((a, b) => a.name.localeCompare(b.name)).map(view)
      const txns = await ctx.tx.select().from(shipSupplyTransactions).orderBy(desc(shipSupplyTransactions.createdAt)).limit(200)
      const orders = await ctx.tx.select().from(shipSupplyOrders).orderBy(desc(shipSupplyOrders.createdAt)).limit(200)
      const names = await memberNames(ctx)
      const supplyName = new Map(rows.map((s) => [s.id, s.name]))
      const monthStart = `${businessToday(ctx.org.timeZone).slice(0, 7)}-01`
      const spendThisMonth = txns.filter((t) => t.type === 'purchase' && businessDateOf(t.createdAt, ctx.org.timeZone) >= monthStart).reduce((n, t) => n + (t.totalCents ?? 0), 0)
      const manage = ctx.can('shipping.manage')
      return {
        supplies: rows.map((s) => (manage ? s : { ...s, unitCostCents: null, stockValueCents: null })),
        stats: {
          itemCount: rows.length,
          unitsOnHand: rows.reduce((n, s) => n + s.quantity, 0),
          stockValueCents: manage ? rows.reduce((n, s) => n + s.stockValueCents, 0) : null,
          lowStockCount: rows.filter((s) => s.low).length,
          recurringCount: rows.filter((s) => s.recurring).length,
          spendThisMonthCents: manage ? spendThisMonth : null
        },
        transactions: txns.map((t) => ({
          id: t.id,
          supplyId: t.supplyId,
          supplyName: supplyName.get(t.supplyId) ?? '',
          type: t.type,
          quantityChange: t.quantityChange,
          totalCents: manage ? t.totalCents : null,
          note: t.note,
          actorName: t.actorId ? (names[t.actorId] ?? 'Former member') : null,
          createdAt: t.createdAt.toISOString()
        })),
        orders: orders.map((o) => ({
          id: o.id,
          supplyId: o.supplyId,
          supplyName: supplyName.get(o.supplyId) ?? '',
          units: o.units,
          itemsPerUnit: o.itemsPerUnit,
          totalCents: manage ? o.totalCents : null,
          status: o.status as ShipSupplyOrderStatus,
          note: o.note,
          orderedAt: o.orderedAt?.toISOString() ?? null,
          inTransitAt: o.inTransitAt?.toISOString() ?? null,
          deliveredAt: o.deliveredAt?.toISOString() ?? null,
          cancelledAt: o.cancelledAt?.toISOString() ?? null
        }))
      }
    }
  })

  r.route({
    method: 'POST',
    url: '/shipping/supplies',
    feature: 'shipping.packingSlips',
    permission: 'shipping.manage',
    handler: async (ctx, req) => {
      const body = parse(supplyBody, req.body)
      if (body.shipRole) await ctx.tx.update(shipSupplies).set({ shipRole: null }).where(eq(shipSupplies.shipRole, body.shipRole))
      const [row] = await ctx.tx
        .insert(shipSupplies)
        .values({
          orgId: ctx.org.id,
          name: body.name,
          unit: body.unit || 'each',
          unitCostCents: body.unitCostCents ?? 0,
          itemsPerUnit: body.itemsPerUnit ?? 1,
          reorderPoint: body.reorderPoint ?? 0,
          recurring: body.recurring ?? false,
          reorderUrl: body.reorderUrl || null,
          notes: body.notes || null,
          shipRole: body.shipRole ?? null
        })
        .returning()
      await ctx.audit({ action: 'shipping.supply.create', entity: 'ship_supply', entityId: row!.id, after: body })
      return view(row!)
    }
  })

  r.route({
    method: 'PATCH',
    url: '/shipping/supplies/:shipSupplyId',
    feature: 'shipping.packingSlips',
    permission: 'shipping.manage',
    handler: async (ctx, req) => {
      const { shipSupplyId } = req.params as { shipSupplyId: string }
      const s = await requireSupply(ctx.tx, shipSupplyId)
      const body = parse(supplyBody.partial(), req.body)
      const set: Partial<typeof shipSupplies.$inferInsert> = {}
      if (body.name !== undefined) set.name = body.name
      if (body.unit !== undefined) set.unit = body.unit || 'each'
      if (body.unitCostCents !== undefined) set.unitCostCents = body.unitCostCents
      if (body.itemsPerUnit !== undefined) set.itemsPerUnit = body.itemsPerUnit
      if (body.reorderPoint !== undefined) set.reorderPoint = body.reorderPoint
      if (body.recurring !== undefined) set.recurring = body.recurring
      if (body.reorderUrl !== undefined) set.reorderUrl = body.reorderUrl || null
      if (body.notes !== undefined) set.notes = body.notes || null
      if (body.shipRole !== undefined) {
        // One supply answers each line of the plan; linking it here unlinks the last one.
        if (body.shipRole && body.shipRole !== s.shipRole) await ctx.tx.update(shipSupplies).set({ shipRole: null }).where(eq(shipSupplies.shipRole, body.shipRole))
        set.shipRole = body.shipRole
      }
      if (!Object.keys(set).length) throw badRequest('Nothing to change.', 'empty_patch')
      const [row] = await ctx.tx.update(shipSupplies).set(set).where(eq(shipSupplies.id, s.id)).returning()
      const before = Object.fromEntries(Object.keys(set).map((k) => [k, (s as Record<string, unknown>)[k]]))
      await ctx.audit({ action: 'shipping.supply.update', entity: 'ship_supply', entityId: s.id, before, after: set })
      return view(row!)
    }
  })

  r.route({
    method: 'DELETE',
    url: '/shipping/supplies/:shipSupplyId',
    feature: 'shipping.packingSlips',
    permission: 'shipping.manage',
    handler: async (ctx, req) => {
      const { shipSupplyId } = req.params as { shipSupplyId: string }
      const s = await requireSupply(ctx.tx, shipSupplyId)
      await ctx.tx.delete(shipSupplies).where(eq(shipSupplies.id, s.id))
      await ctx.audit({ action: 'shipping.supply.delete', entity: 'ship_supply', entityId: s.id, before: { name: s.name, quantity: s.quantity } })
      return { ok: true }
    }
  })

  r.route({
    method: 'POST',
    url: '/shipping/supplies/:shipSupplyId/purchase',
    feature: 'shipping.packingSlips',
    permission: 'shipping.manage',
    handler: async (ctx, req) => {
      const { shipSupplyId } = req.params as { shipSupplyId: string }
      const s = await requireSupply(ctx.tx, shipSupplyId)
      const body = parse(purchaseBody, req.body)
      const change = await receive(ctx, s, body.units, body.itemsPerUnit, body.totalCents, body.note || null)
      await ctx.audit({ action: 'shipping.supply.purchase', entity: 'ship_supply', entityId: s.id, ...change })
      return view(await requireSupply(ctx.tx, s.id))
    }
  })

  r.route({
    method: 'POST',
    url: '/shipping/supplies/:shipSupplyId/use',
    feature: 'shipping.packingSlips',
    permission: 'shipping.pack',
    handler: async (ctx, req) => {
      const { shipSupplyId } = req.params as { shipSupplyId: string }
      const s = await requireSupply(ctx.tx, shipSupplyId)
      const body = parse(useBody, req.body)
      if (s.quantity - body.quantity < 0) throw badRequest(`Only ${s.quantity} on hand.`, 'not_enough')
      await ctx.tx.update(shipSupplies).set({ quantity: s.quantity - body.quantity }).where(eq(shipSupplies.id, s.id))
      await ctx.tx.insert(shipSupplyTransactions).values({ orgId: ctx.org.id, supplyId: s.id, type: 'use', quantityChange: -body.quantity, note: body.note || null, actorId: ctx.user.id })
      await ctx.audit({ action: 'shipping.supply.use', entity: 'ship_supply', entityId: s.id, before: { quantity: s.quantity }, after: { quantity: s.quantity - body.quantity } })
      return view(await requireSupply(ctx.tx, s.id))
    }
  })

  r.route({
    method: 'POST',
    url: '/shipping/supplies/:shipSupplyId/adjust',
    feature: 'shipping.packingSlips',
    permission: 'shipping.manage',
    handler: async (ctx, req) => {
      const { shipSupplyId } = req.params as { shipSupplyId: string }
      const s = await requireSupply(ctx.tx, shipSupplyId)
      const body = parse(adjustBody, req.body)
      if (body.quantityChange === 0) throw badRequest('Enter a quantity other than zero.', 'zero')
      if (s.quantity + body.quantityChange < 0) throw badRequest('That would make the stock negative.', 'negative')
      await ctx.tx.update(shipSupplies).set({ quantity: s.quantity + body.quantityChange }).where(eq(shipSupplies.id, s.id))
      await ctx.tx.insert(shipSupplyTransactions).values({ orgId: ctx.org.id, supplyId: s.id, type: 'adjust', quantityChange: body.quantityChange, note: body.note || null, actorId: ctx.user.id })
      await ctx.audit({ action: 'shipping.supply.adjust', entity: 'ship_supply', entityId: s.id, before: { quantity: s.quantity }, after: { quantity: s.quantity + body.quantityChange, note: body.note ?? null } })
      return view(await requireSupply(ctx.tx, s.id))
    }
  })

  r.route({
    method: 'POST',
    url: '/shipping/supply-orders',
    feature: 'shipping.packingSlips',
    permission: 'shipping.manage',
    handler: async (ctx, req) => {
      const body = parse(orderBody, req.body)
      const s = await requireSupply(ctx.tx, body.supplyId)
      const [row] = await ctx.tx
        .insert(shipSupplyOrders)
        .values({ orgId: ctx.org.id, supplyId: s.id, units: body.units, itemsPerUnit: body.itemsPerUnit, totalCents: body.totalCents, status: 'ordered', note: body.note || null, actorId: ctx.user.id, orderedAt: new Date() })
        .returning({ id: shipSupplyOrders.id })
      await ctx.audit({ action: 'shipping.supply_order.create', entity: 'ship_supply_order', entityId: row!.id, after: { supplyId: s.id, units: body.units, itemsPerUnit: body.itemsPerUnit, totalCents: body.totalCents } })
      return { id: row!.id }
    }
  })

  /** Move an order along. Delivered puts the items on the shelf at the order's price. */
  r.route({
    method: 'POST',
    url: '/shipping/supply-orders/:shipSupplyOrderId/status',
    feature: 'shipping.packingSlips',
    permission: 'shipping.manage',
    handler: async (ctx, req) => {
      const { shipSupplyOrderId } = req.params as { shipSupplyOrderId: string }
      const [o] = await ctx.tx.select().from(shipSupplyOrders).where(eq(shipSupplyOrders.id, uuidOrNil(shipSupplyOrderId)))
      if (!o) throw notFound('That supply order')
      const { status } = parse(orderStatusBody, req.body)
      const refusal = shipSupplyOrderMoveRefusal(o.status as ShipSupplyOrderStatus, status)
      if (refusal) throw badRequest(refusal, 'bad_move')
      const now = new Date()
      let stocked: unknown = null
      if (status === 'delivered') {
        const s = await requireSupply(ctx.tx, o.supplyId)
        stocked = (await receive(ctx, s, o.units, o.itemsPerUnit, o.totalCents, o.note)).after
        await ctx.tx.update(shipSupplyOrders).set({ status, deliveredAt: now, inTransitAt: o.inTransitAt ?? now }).where(eq(shipSupplyOrders.id, o.id))
      } else if (status === 'in_transit') {
        await ctx.tx.update(shipSupplyOrders).set({ status, inTransitAt: o.inTransitAt ?? now }).where(eq(shipSupplyOrders.id, o.id))
      } else if (status === 'cancelled') {
        await ctx.tx.update(shipSupplyOrders).set({ status, cancelledAt: now }).where(eq(shipSupplyOrders.id, o.id))
      } else {
        throw badRequest('An order cannot go back to ordered.', 'bad_move')
      }
      await ctx.audit({ action: 'shipping.supply_order.status', entity: 'ship_supply_order', entityId: o.id, before: { status: o.status }, after: { status, stocked } })
      return { ok: true }
    }
  })

  r.route({
    method: 'DELETE',
    url: '/shipping/supply-orders/:shipSupplyOrderId',
    feature: 'shipping.packingSlips',
    permission: 'shipping.manage',
    handler: async (ctx, req) => {
      const { shipSupplyOrderId } = req.params as { shipSupplyOrderId: string }
      const [o] = await ctx.tx.select().from(shipSupplyOrders).where(eq(shipSupplyOrders.id, uuidOrNil(shipSupplyOrderId)))
      if (!o) throw notFound('That supply order')
      await ctx.tx.delete(shipSupplyOrders).where(eq(shipSupplyOrders.id, o.id))
      await ctx.audit({ action: 'shipping.supply_order.delete', entity: 'ship_supply_order', entityId: o.id, before: { supplyId: o.supplyId, units: o.units, status: o.status, totalCents: o.totalCents } })
      return { ok: true }
    }
  })
}
