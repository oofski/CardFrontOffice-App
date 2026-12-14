import { and, asc, desc, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { consignmentItems, consignmentOrders, inventoryProducts, nextNumber, salesOrderEvents, stockLocations } from '@cfo/db'
import {
  businessToday,
  formatCents,
  formatSeriesNumber,
  salesConsignmentBadge,
  salesConsignmentIsOpen,
  salesConsignmentOrderProblem,
  salesConsignmentOutcomeProblem,
  salesConsignmentProceeds,
  salesConsignmentShippingLine,
  salesSummariseConsignment
} from '@cfo/domain'
import type { OrgCtx, OrgRouter } from '../../platform/orgRoute'
import { badRequest, conflict, notFound } from '../../platform/errors'
import { parse, uuidOrNil } from '../../platform/validate'
import { consumeStock, reverseTransaction, StockError } from '../inventory/stock'
import { actorOf, addEvent, forSalesViewer } from './service'

/*
 * CONSIGNMENT: goods out with a shop that sells them for us. Sending takes the
 * units off the shelf at their FIFO cost (so nothing else can sell them); they
 * come back by reversing that exact movement. Never on the sales board.
 */

const VIEW = ['orders.view', 'orders.write', 'inventory.manage'] as const
const WRITE = ['orders.write', 'inventory.manage'] as const

type ItemRow = typeof consignmentItems.$inferSelect
type ConsRow = typeof consignmentOrders.$inferSelect

const label = (c: Pick<ConsRow, 'number'>) => formatSeriesNumber('consignment', c.number)
const nul = (v: string | null | undefined) => {
  const t = String(v ?? '').trim()
  return t ? t : null
}

function view(c: ConsRow, items: ItemRow[]) {
  const s = salesSummariseConsignment(items)
  return {
    id: c.id,
    number: c.number,
    label: label(c),
    consignee: c.consignee,
    consigneeId: c.consigneeId,
    note: c.note,
    shippingCostCents: c.shippingCostCents,
    shippingByThem: c.shippingByThem,
    shippingLine: salesConsignmentShippingLine(c),
    createdAt: c.createdAt,
    createdByName: c.createdByName,
    ...s,
    open: salesConsignmentIsOpen(s),
    badge: salesConsignmentBadge(s),
    items: items.map((i) => ({
      id: i.id,
      productId: i.productId,
      productName: i.productName,
      sku: i.sku,
      locationId: i.locationId,
      locationName: i.locationName,
      quantity: i.quantity,
      costCents: i.costCents,
      status: i.status,
      sentAt: i.sentAt,
      settledAt: i.settledAt,
      settledDay: i.settledDay,
      proceedsCents: i.proceedsCents,
      profitCents: i.status === 'sold' && i.proceedsCents !== null ? i.proceedsCents - i.costCents : null,
      paidAt: i.paidAt,
      note: i.note
    }))
  }
}

async function loadCons(ctx: OrgCtx, c: ConsRow) {
  const items = await ctx.tx.select().from(consignmentItems).where(eq(consignmentItems.consignmentId, c.id)).orderBy(asc(consignmentItems.createdAt))
  return view(c, items)
}

async function requireCons(ctx: OrgCtx, id: string): Promise<ConsRow> {
  const [c] = await ctx.tx.select().from(consignmentOrders).where(eq(consignmentOrders.id, id))
  if (!c) throw notFound('That consignment')
  return c
}

async function requireItem(ctx: OrgCtx, id: string): Promise<{ item: ItemRow; cons: ConsRow }> {
  const [item] = await ctx.tx.select().from(consignmentItems).where(eq(consignmentItems.id, id)).for('update')
  if (!item) throw notFound('That consignment item')
  return { item, cons: await requireCons(ctx, item.consignmentId) }
}

async function send(ctx: OrgCtx, c: ConsRow, i: { productId: string; locationId: string; quantity: number; picks?: Array<{ lotId: string; quantity: number }> | null }, why: string) {
  return consumeStock(ctx.tx, ctx.org.id, {
    productId: i.productId,
    locationId: i.locationId,
    quantity: i.quantity,
    sourceKind: 'consignment',
    sourceId: c.id,
    reason: `${why} ${label(c)} with ${c.consignee}`,
    picks: i.picks ?? null,
    counterparty: c.consignee,
    contactId: c.consigneeId
  })
}

async function undo(ctx: OrgCtx, transactionId: string | null, reason: string): Promise<void> {
  if (!transactionId) return
  try {
    await reverseTransaction(ctx.tx, ctx.org.id, { transactionId, reason })
  } catch (e) {
    if (!(e instanceof StockError && e.code === 'already_reversed')) throw e
  }
}

/** Split a list of lot slices: the first n units, and the rest. */
function takeLots(lots: Array<{ lotId: string; quantity: number }>, n: number): { head: Array<{ lotId: string; quantity: number }>; tail: Array<{ lotId: string; quantity: number }> } {
  const head: Array<{ lotId: string; quantity: number }> = []
  const tail: Array<{ lotId: string; quantity: number }> = []
  let left = n
  for (const l of lots) {
    const t = Math.min(left, l.quantity)
    if (t > 0) head.push({ lotId: l.lotId, quantity: t })
    if (l.quantity - t > 0) tail.push({ lotId: l.lotId, quantity: l.quantity - t })
    left -= t
  }
  return { head, tail }
}

export function registerConsignmentRoutes(r: OrgRouter): void {
  r.route({
    method: 'GET',
    url: '/sales/consignments',
    feature: 'sales.consignment',
    permission: [...VIEW],
    handler: async (ctx) => {
      const rows = await ctx.tx.select().from(consignmentOrders).orderBy(desc(consignmentOrders.number)).limit(500)
      const items = rows.length ? await ctx.tx.select().from(consignmentItems).where(inArray(consignmentItems.consignmentId, rows.map((c) => c.id))) : []
      return forSalesViewer(
        ctx,
        rows.map((c) => view(c, items.filter((i) => i.consignmentId === c.id)))
      )
    }
  })

  r.route({
    method: 'GET',
    url: '/sales/consignments/:consignmentId',
    feature: 'sales.consignment',
    permission: [...VIEW],
    handler: async (ctx, req) => {
      const { consignmentId } = req.params as { consignmentId: string }
      const c = await requireCons(ctx, uuidOrNil(consignmentId))
      const events = await ctx.tx.select().from(salesOrderEvents).where(and(eq(salesOrderEvents.orderKind, 'cons'), eq(salesOrderEvents.orderId, c.id))).orderBy(desc(salesOrderEvents.createdAt))
      return forSalesViewer(ctx, { ...(await loadCons(ctx, c)), events: events.map((e) => ({ id: e.id, kind: e.kind, detail: e.detail, actorName: e.actorName, createdAt: e.createdAt })) })
    }
  })

  const consBody = z.object({
    consignee: z.string().trim().max(120),
    consigneeId: z.string().uuid().nullish(),
    note: z.string().trim().max(400).nullish(),
    shippingCostCents: z.number().int().min(0).max(100_000_00).nullish(),
    shippingByThem: z.boolean().default(false),
    items: z.array(z.object({ productId: z.string().uuid(), locationId: z.string().uuid(), quantity: z.number().int() })).max(100)
  })

  r.route({
    method: 'POST',
    url: '/sales/consignments',
    feature: 'sales.consignment',
    permission: [...WRITE],
    handler: async (ctx, req) => {
      const body = parse(consBody, req.body)
      const problem = salesConsignmentOrderProblem(body)
      if (problem) throw badRequest(problem, 'invalid_input')
      const number = await nextNumber(ctx.tx, 'consignment')
      const [c] = await ctx.tx
        .insert(consignmentOrders)
        .values({
          orgId: ctx.org.id,
          number,
          consignee: body.consignee,
          consigneeId: body.consigneeId ?? null,
          note: nul(body.note),
          shippingCostCents: body.shippingCostCents ?? null,
          shippingByThem: body.shippingByThem,
          createdBy: ctx.user.id,
          createdByName: ctx.user.name ?? null
        })
        .returning()
      for (const i of body.items) {
        const [p] = await ctx.tx.select().from(inventoryProducts).where(eq(inventoryProducts.id, i.productId))
        const [loc] = await ctx.tx.select().from(stockLocations).where(eq(stockLocations.id, i.locationId))
        if (!p || !loc) throw badRequest('That product or shelf was not found.', 'invalid_input')
        const res = await send(ctx, c!, i, 'Out on consignment')
        await ctx.tx.insert(consignmentItems).values({
          orgId: ctx.org.id,
          consignmentId: c!.id,
          productId: p.id,
          productName: p.name,
          sku: p.sku ?? '',
          locationId: loc.id,
          locationName: loc.name,
          quantity: i.quantity,
          costCents: res.costCents,
          status: 'out',
          transactionId: res.transactionId,
          lots: res.lots
        })
      }
      await addEvent(ctx.tx, actorOf(ctx), c!.id, 'created', `Sent to ${c!.consignee}: ${body.items.length} item${body.items.length === 1 ? '' : 's'}`, {}, 'cons')
      const out = await loadCons(ctx, c!)
      await ctx.audit({ action: 'sales.consignment.create', entity: 'consignment', entityId: c!.id, after: { number: label(c!), consignee: c!.consignee, items: out.items.map((i) => ({ product: i.productName, quantity: i.quantity })) } })
      return forSalesViewer(ctx, out)
    }
  })

  r.route({
    method: 'PATCH',
    url: '/sales/consignments/:consignmentId',
    feature: 'sales.consignment',
    permission: [...WRITE],
    handler: async (ctx, req) => {
      const { consignmentId } = req.params as { consignmentId: string }
      const c = await requireCons(ctx, uuidOrNil(consignmentId))
      const body = parse(consBody.pick({ consignee: true, note: true, shippingCostCents: true, shippingByThem: true }).partial(), req.body)
      const set: Partial<typeof consignmentOrders.$inferInsert> = { updatedAt: new Date() }
      if (body.consignee !== undefined) {
        if (!body.consignee) throw badRequest('Say who has it.', 'invalid_input')
        set.consignee = body.consignee
      }
      if (body.note !== undefined) set.note = nul(body.note)
      if (body.shippingCostCents !== undefined) set.shippingCostCents = body.shippingCostCents ?? null
      if (body.shippingByThem !== undefined) set.shippingByThem = body.shippingByThem
      await ctx.tx.update(consignmentOrders).set(set).where(eq(consignmentOrders.id, c.id))
      await ctx.audit({ action: 'sales.consignment.update', entity: 'consignment', entityId: c.id, before: { consignee: c.consignee, note: c.note, shippingCostCents: c.shippingCostCents, shippingByThem: c.shippingByThem }, after: set })
      return forSalesViewer(ctx, await loadCons(ctx, await requireCons(ctx, c.id)))
    }
  })

  /** Delete: only while nothing has settled; everything out comes back on the shelf. */
  r.route({
    method: 'DELETE',
    url: '/sales/consignments/:consignmentId',
    feature: 'sales.consignment',
    permission: [...WRITE],
    handler: async (ctx, req) => {
      const { consignmentId } = req.params as { consignmentId: string }
      const c = await requireCons(ctx, uuidOrNil(consignmentId))
      const items = await ctx.tx.select().from(consignmentItems).where(eq(consignmentItems.consignmentId, c.id))
      if (items.some((i) => i.status !== 'out')) throw conflict('Part of this consignment is already settled, so it stays on record. Settle the rest instead.', 'has_settled')
      for (const i of items) await undo(ctx, i.transactionId, `${label(c)} deleted`)
      await ctx.tx.delete(consignmentOrders).where(eq(consignmentOrders.id, c.id))
      await ctx.audit({ action: 'sales.consignment.delete', entity: 'consignment', entityId: c.id, before: { number: label(c), consignee: c.consignee, items: items.length } })
      return { ok: true }
    }
  })

  /** Settle an item: how many sold (and for what), how many came back; the rest stays out. */
  r.route({
    method: 'POST',
    url: '/sales/consignment-items/:itemId/settle',
    feature: 'sales.consignment',
    permission: [...WRITE],
    handler: async (ctx, req) => {
      const { itemId } = req.params as { itemId: string }
      const { item, cons } = await requireItem(ctx, uuidOrNil(itemId))
      if (item.status !== 'out') throw conflict(item.status === 'returned' ? 'That item already came back; its units are on the shelf.' : 'That item was already settled as sold.', 'not_out')
      const body = parse(z.object({ sold: z.number().int(), returned: z.number().int(), unitPriceCents: z.number().int().nullish(), paid: z.boolean().default(false) }), req.body)
      const outcome = { sold: body.sold, returned: body.returned, unitPriceCents: body.unitPriceCents ?? null }
      const problem = salesConsignmentOutcomeProblem(item.quantity, outcome)
      if (problem) throw badRequest(problem, 'invalid_input')
      const rest = item.quantity - body.sold - body.returned
      const now = new Date()
      const day = businessToday(ctx.org.timeZone)
      // Put everything back exactly, then take the sold and the still-out parts off the same layers.
      await undo(ctx, item.transactionId, `${label(cons)} settled`)
      const lots = (item.lots ?? []).map((l) => ({ lotId: l.lotId, quantity: l.quantity }))
      const a = takeLots(lots, body.sold)
      const b = takeLots(a.tail, rest)
      const base = { orgId: ctx.org.id, consignmentId: cons.id, productId: item.productId, productName: item.productName, sku: item.sku, locationId: item.locationId, locationName: item.locationName, sentAt: item.sentAt, note: item.note }
      const proceeds = salesConsignmentProceeds(outcome)
      if (body.sold > 0) {
        const res = item.productId && item.locationId ? await send(ctx, cons, { productId: item.productId, locationId: item.locationId, quantity: body.sold, picks: a.head }, 'Sold on consignment') : null
        await ctx.tx.insert(consignmentItems).values({ ...base, quantity: body.sold, costCents: res?.costCents ?? 0, status: 'sold', settledAt: now, settledDay: day, proceedsCents: proceeds, paidAt: body.paid && proceeds !== null ? now : null, transactionId: res?.transactionId ?? null, lots: res?.lots ?? [] })
      }
      if (rest > 0) {
        const res = item.productId && item.locationId ? await send(ctx, cons, { productId: item.productId, locationId: item.locationId, quantity: rest, picks: b.head }, 'Out on consignment') : null
        await ctx.tx.insert(consignmentItems).values({ ...base, quantity: rest, costCents: res?.costCents ?? 0, status: 'out', transactionId: res?.transactionId ?? null, lots: res?.lots ?? [] })
      }
      if (body.returned > 0) {
        await ctx.tx.insert(consignmentItems).values({ ...base, quantity: body.returned, costCents: 0, status: 'returned', settledAt: now, settledDay: day, lots: b.tail.map((l) => ({ ...l, unitCostCents: 0, costCents: 0 })) })
      }
      await ctx.tx.delete(consignmentItems).where(eq(consignmentItems.id, item.id))
      const words = [body.sold ? `${body.sold} sold${proceeds !== null ? ` for ${formatCents(proceeds)}` : ''}` : '', body.returned ? `${body.returned} came back` : '', rest ? `${rest} still out` : ''].filter(Boolean).join(', ')
      await addEvent(ctx.tx, actorOf(ctx), cons.id, 'settled', `${item.productName}: ${words}`, {}, 'cons')
      await ctx.audit({ action: 'sales.consignment.settle', entity: 'consignment_item', entityId: item.id, before: { status: 'out', quantity: item.quantity }, after: { sold: body.sold, returned: body.returned, rest, proceedsCents: proceeds } })
      return forSalesViewer(ctx, await loadCons(ctx, cons))
    }
  })

  /** Put a settled item back out: a returned one comes off the shelf again; a sold one just loses its outcome. */
  r.route({
    method: 'POST',
    url: '/sales/consignment-items/:itemId/reopen',
    feature: 'sales.consignment',
    permission: [...WRITE],
    handler: async (ctx, req) => {
      const { itemId } = req.params as { itemId: string }
      const { item, cons } = await requireItem(ctx, uuidOrNil(itemId))
      if (item.status === 'out') throw conflict('That item is already out.', 'already_out')
      const set: Partial<typeof consignmentItems.$inferInsert> = { status: 'out', settledAt: null, settledDay: null, proceedsCents: null, paidAt: null, updatedAt: new Date() }
      if (item.status === 'returned' && item.productId && item.locationId) {
        const res = await send(ctx, cons, { productId: item.productId, locationId: item.locationId, quantity: item.quantity }, 'Back out on consignment')
        Object.assign(set, { transactionId: res.transactionId, costCents: res.costCents, lots: res.lots })
      }
      await ctx.tx.update(consignmentItems).set(set).where(eq(consignmentItems.id, item.id))
      await addEvent(ctx.tx, actorOf(ctx), cons.id, 'reopened', `${item.productName}: put back out`, {}, 'cons')
      await ctx.audit({ action: 'sales.consignment.reopen', entity: 'consignment_item', entityId: item.id, before: { status: item.status, proceedsCents: item.proceedsCents }, after: { status: 'out' } })
      return forSalesViewer(ctx, await loadCons(ctx, cons))
    }
  })

  /** They paid us for what sold (or that is taken back). */
  r.route({
    method: 'POST',
    url: '/sales/consignment-items/:itemId/paid',
    feature: 'sales.consignment',
    permission: [...WRITE],
    handler: async (ctx, req) => {
      const { itemId } = req.params as { itemId: string }
      const { item, cons } = await requireItem(ctx, uuidOrNil(itemId))
      const body = parse(z.object({ paid: z.boolean(), proceedsCents: z.number().int().min(0).nullish() }), req.body)
      if (item.status !== 'sold') throw conflict('Only an item that sold can be paid for.', 'not_sold')
      const proceeds = body.proceedsCents !== undefined ? body.proceedsCents : item.proceedsCents
      if (body.paid && proceeds === null) throw badRequest('Say what it sold for first.', 'invalid_input')
      const set = { paidAt: body.paid ? new Date() : null, proceedsCents: proceeds ?? null, updatedAt: new Date() }
      await ctx.tx.update(consignmentItems).set(set).where(eq(consignmentItems.id, item.id))
      await addEvent(ctx.tx, actorOf(ctx), cons.id, 'paid', `${item.productName}: ${body.paid ? `paid${proceeds !== null ? ` ${formatCents(proceeds ?? 0)}` : ''}` : 'marked not paid'}`, {}, 'cons')
      await ctx.audit({ action: 'sales.consignment.paid', entity: 'consignment_item', entityId: item.id, before: { paidAt: item.paidAt, proceedsCents: item.proceedsCents }, after: set })
      return forSalesViewer(ctx, await loadCons(ctx, cons))
    }
  })
}
