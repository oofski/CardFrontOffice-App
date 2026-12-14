import { and, eq, inArray, max, or } from 'drizzle-orm'
import { z } from 'zod'
import {
  formatCents,
  invDescribeQty,
  invUnitsPerStockUnit,
  poAsCarrier,
  poBuyerLabelRefusal,
  poCanTransition,
  poLabelPages,
  poPaidBetweenRange,
  PO_BUYER_LABEL_OFF_EVENT,
  PO_BUYER_LABEL_ON_EVENT,
  PO_STATUS_LABELS,
  type PoStatus
} from '@cfo/domain'
import {
  nextNumber,
  poLineReceipts,
  purchaseOrderAdjustments,
  purchaseOrderLines,
  purchaseOrderParcels,
  purchaseOrderPayments,
  purchaseOrders,
  receivingLabelBatches,
  receivingLabelUnits,
  type OrgTx
} from '@cfo/db'
import type { OrgCtx, OrgRouter } from '../../platform/orgRoute'
import type { ModuleDeps } from '..'
import { HttpError, badRequest, conflict, notFound } from '../../platform/errors'
import { parse, uuidOrNil } from '../../platform/validate'
import { getContact, registerContactReferences } from '../contacts/service'
import { registerProductDeleteGuard } from '../inventory/products'
import { getStockProduct, stampActor } from '../inventory/stock'
import {
  checkBasis,
  completeIfFullyReceived,
  coverBalance,
  forMoneyViewer,
  instantOfBusinessDate,
  lineBasis,
  lineIsDrop,
  loadLines,
  loadProductUnits,
  orderKind,
  paidSoFarCents,
  poLabel,
  receiptsOf,
  receiveLine,
  recordEvent,
  recostLineReceipts,
  reopenIfOutstanding,
  requireCosts,
  requireLine,
  requireLocation,
  requirePo,
  restatePaidStamp,
  restateTotal,
  supplierNameOf,
  undoAllReceipts,
  undoReceipt,
  type PoRow
} from './service'
import { loadBoard, loadDetail, loadHistory, loadInTransit, loadIncoming, loadLabelOrders, loadPaidBetween } from './views'

/**
 * PURCHASE ORDERS (RM's Purchase Orders module): what we ordered from
 * suppliers, receiving it at the right cost, and what we owe them.
 *
 * Every route is under /purchasing. Quantities are units (boxes for a case
 * product with boxes per case); prices are cents per stock unit. Stock moves
 * only through the inventory services. People without costs.view never get a
 * cost back (forMoneyViewer) and cannot change one.
 */

const ORDERS = 'purchasing.orders' as const
const RECEIVING = 'purchasing.receiving' as const
const PAYMENTS = 'purchasing.supplierPayments' as const

const id = z.uuid()
const cents = z.number().int().min(0).max(1_000_000_000_00)
const signedCents = z.number().int().min(-1_000_000_000_00).max(1_000_000_000_00)
const units = z.number().int().min(1).max(1_000_000)
const text = (n: number) => z.string().trim().max(n)

const lineInput = z.object({
  productId: id,
  quantity: units,
  looseUnits: z.number().int().min(0).max(1_000_000).nullish(),
  /** Per stock unit. Null or absent: no price yet. */
  unitPriceCents: cents.nullish(),
  locationId: id.nullish(),
  dropContactId: id.nullish()
})

const parcelInput = z.object({
  trackingNumber: text(80).nullish(),
  carrier: text(20).nullish(),
  service: text(60).nullish(),
  labelCostCents: cents.nullish()
})

const createBody = z.object({
  supplierId: id.nullish(),
  locationId: id.nullish(),
  dropContactId: id.nullish(),
  notes: text(4000).nullish(),
  shippingCostCents: cents.nullish(),
  paymentTiming: z.enum(['front', 'delivery']).nullish(),
  orderedOn: z.string().nullish(),
  lines: z.array(lineInput).min(1).max(200),
  parcels: z.array(parcelInput).max(20).optional()
})

const headerBody = z.object({
  supplierId: id.nullish(),
  locationId: id.nullish(),
  dropContactId: id.nullish(),
  notes: text(4000).nullish(),
  shippingCostCents: cents.nullish(),
  paymentTiming: z.enum(['front', 'delivery']).nullish(),
  orderedOn: z.string().optional(),
  buyerLabel: z.boolean().optional()
})

const lineEditBody = z.object({
  quantity: units.optional(),
  looseUnits: z.number().int().min(0).max(1_000_000).nullish(),
  unitPriceCents: cents.nullish(),
  locationId: id.nullish(),
  dropContactId: id.nullish()
})

const receiveBody = z.object({ items: z.array(z.object({ lineId: id, quantity: units })).max(200).optional() })
const statusBody = z.object({ to: z.enum(['ordered', 'paid', 'received', 'cancelled']) })
const paidBody = z.object({ paid: z.boolean() })
const paymentBody = z.object({ amountCents: cents.min(1), note: text(500).nullish() })
const adjustmentBody = z.object({ amountCents: signedCents.refine((v) => v !== 0, 'Enter an amount other than zero.'), note: text(500).nullish(), lineId: id.nullish(), quantity: units.nullish() })
const forceDeleteBody = z.object({ removeStock: z.boolean() })
const labelsBody = z.object({ serials: z.array(z.string().trim().min(1).max(80)).min(1).max(500) })

async function snapshot(tx: OrgTx, po: PoRow) {
  const [fresh] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, po.id))
  return fresh ? { number: poLabel(fresh), status: fresh.status, totalCents: fresh.totalCents, paidAt: fresh.paidAt, receivedAt: fresh.receivedAt, cancelledAt: fresh.cancelledAt } : null
}

async function detail(ctx: OrgCtx, poId: string) {
  const d = await loadDetail(ctx, poId)
  if (!d) throw notFound('That purchase order')
  return forMoneyViewer(ctx, d)
}

async function checkContact(tx: OrgTx, contactId: string | null | undefined): Promise<string | null> {
  if (!contactId) return null
  return (await getContact(tx, contactId)).id
}

async function insertLines(ctx: OrgCtx, po: PoRow, input: Array<z.infer<typeof lineInput>>, startAt: number): Promise<string[]> {
  const canPrice = ctx.can('costs.view')
  const names: string[] = []
  let position = startAt
  for (const l of input) {
    const product = await getStockProduct(ctx.tx, l.productId)
    if (l.locationId) await requireLocation(ctx.tx, l.locationId)
    const dropContactId = await checkContact(ctx.tx, l.dropContactId)
    const priced = canPrice && l.unitPriceCents !== null && l.unitPriceCents !== undefined
    const loose = l.looseUnits && invUnitsPerStockUnit(product) > 1 ? Math.min(l.looseUnits, l.quantity) : null
    await ctx.tx.insert(purchaseOrderLines).values({
      orgId: ctx.org.id,
      poId: po.id,
      productId: product.id,
      position: position++,
      quantity: l.quantity,
      looseUnits: loose,
      unitPriceCents: priced ? l.unitPriceCents! : 0,
      pricePending: !priced,
      locationId: dropContactId ? null : (l.locationId ?? null),
      dropContactId
    })
    names.push(`${invDescribeQty(product, l.quantity, loose)} of ${product.name}`)
  }
  return names
}

/** Move an order between stages the way RM's setPurchaseOrderStatus does. */
async function moveTo(ctx: OrgCtx, po: PoRow, to: PoStatus): Promise<void> {
  const from = po.status as PoStatus
  if (from === to) return
  if (!poCanTransition(from, to)) throw conflict(`A ${PO_STATUS_LABELS[from].toLowerCase()} order can't move to ${PO_STATUS_LABELS[to]}.`, 'bad_transition')
  const label = poLabel(po)
  if (to === 'paid' || (from === 'paid' && to === 'ordered')) requireCosts(ctx)
  // Leaving Received (or cancelling) hands the stock back first; refused if any of it has gone.
  if (from === 'received' || to === 'cancelled') await undoAllReceipts(ctx, po, to === 'cancelled' ? `${label} cancelled` : `${label} moved back from Received`)
  const now = new Date()
  if (to === 'ordered') {
    const undoingReceipt = from === 'received'
    await ctx.tx
      .update(purchaseOrders)
      .set(undoingReceipt ? { status: 'ordered', receivedAt: null, cancelledAt: null, updatedAt: now } : { status: 'ordered', paidAt: null, receivedAt: null, cancelledAt: null, updatedAt: now })
      .where(eq(purchaseOrders.id, po.id))
    if (!undoingReceipt) await ctx.tx.delete(purchaseOrderPayments).where(eq(purchaseOrderPayments.poId, po.id))
    await recordEvent(ctx, po, { kind: 'stage', fromStage: from, toStage: to })
    if (undoingReceipt) await restatePaidStamp(ctx, po.id)
    return
  }
  if (to === 'paid') {
    await ctx.tx.update(purchaseOrders).set({ status: 'paid', paidAt: now, receivedAt: null, updatedAt: now }).where(eq(purchaseOrders.id, po.id))
    await recordEvent(ctx, po, { kind: 'stage', fromStage: from, toStage: to })
    await coverBalance(ctx, po, 'Moved to Paid')
    return
  }
  if (to === 'cancelled') {
    await ctx.tx.update(purchaseOrders).set({ status: 'cancelled', cancelledAt: now, updatedAt: now }).where(eq(purchaseOrders.id, po.id))
    await recordEvent(ctx, po, { kind: 'stage', fromStage: from, toStage: to })
    return
  }
  // Received: everything still due comes in at its cost, then the order closes.
  await stampActor(ctx.tx, ctx.user.name)
  const lines = await loadLines(ctx.tx, po.id)
  const products = await loadProductUnits(ctx.tx, lines.map((l) => l.productId))
  const vendor = await supplierNameOf(ctx.tx, po.supplierId)
  for (const l of lines) {
    if (lineIsDrop(po, l) || l.qtyReceived >= l.quantity) continue
    await receiveLine(ctx, po, l, products.get(l.productId)!, l.quantity - l.qtyReceived, vendor)
  }
  await ctx.tx.update(purchaseOrders).set({ status: 'received', receivedAt: now, cancelledAt: null, updatedAt: now }).where(eq(purchaseOrders.id, po.id))
  await recordEvent(ctx, po, { kind: 'stage', fromStage: from, toStage: to })
}

export function registerPurchasingRoutes(r: OrgRouter, _deps: ModuleDeps): void {
  registerContactReferences({
    label: 'purchase orders',
    count: async (tx, contactIds) => {
      const out = new Map<string, number>()
      if (!contactIds.length) return out
      const heads = await tx
        .select({ s: purchaseOrders.supplierId, d: purchaseOrders.dropContactId })
        .from(purchaseOrders)
        .where(or(inArray(purchaseOrders.supplierId, contactIds), inArray(purchaseOrders.dropContactId, contactIds)))
      for (const h of heads) for (const c of new Set([h.s, h.d])) if (c && contactIds.includes(c)) out.set(c, (out.get(c) ?? 0) + 1)
      return out
    },
    repoint: async (tx, fromIds, toId) => {
      await tx.update(purchaseOrders).set({ supplierId: toId }).where(inArray(purchaseOrders.supplierId, fromIds))
      await tx.update(purchaseOrders).set({ dropContactId: toId }).where(inArray(purchaseOrders.dropContactId, fromIds))
      await tx.update(purchaseOrderLines).set({ supplierId: toId }).where(inArray(purchaseOrderLines.supplierId, fromIds))
      await tx.update(purchaseOrderLines).set({ dropContactId: toId }).where(inArray(purchaseOrderLines.dropContactId, fromIds))
    }
  })

  registerProductDeleteGuard(async (tx, productId) => {
    const [hit] = await tx
      .select({ number: purchaseOrders.number })
      .from(purchaseOrderLines)
      .innerJoin(purchaseOrders, eq(purchaseOrders.id, purchaseOrderLines.poId))
      .where(eq(purchaseOrderLines.productId, productId))
      .limit(1)
    return hit ? `It is on purchase order ${poLabel(hit)}. Take it off the order (or delete the order) first.` : null
  })

  // -------------------------------------------------------------------------
  // Reading
  // -------------------------------------------------------------------------

  r.route({
    method: 'GET',
    url: '/purchasing/orders',
    feature: ORDERS,
    permission: 'purchasing.view',
    handler: async (ctx) => forMoneyViewer(ctx, await loadBoard(ctx))
  })

  r.route({
    method: 'GET',
    url: '/purchasing/history',
    feature: ORDERS,
    permission: 'purchasing.view',
    handler: async (ctx, req) => {
      const q = parse(z.object({ q: text(100).optional() }), req.query).q
      return forMoneyViewer(ctx, await loadHistory(ctx, q || null))
    }
  })

  r.route({
    method: 'GET',
    url: '/purchasing/orders/:poId',
    feature: ORDERS,
    permission: ['purchasing.view', 'inventory.receive'],
    handler: async (ctx, req) => detail(ctx, uuidOrNil((req.params as { poId: string }).poId))
  })

  r.route({
    method: 'GET',
    url: '/purchasing/incoming',
    feature: ORDERS,
    permission: ['purchasing.view', 'inventory.receive'],
    handler: async (ctx) => loadIncoming(ctx)
  })

  r.route({
    method: 'GET',
    url: '/purchasing/in-transit',
    feature: ORDERS,
    permission: ['purchasing.view', 'inventory.receive'],
    handler: async (ctx) => loadInTransit(ctx)
  })

  r.route({
    method: 'GET',
    url: '/purchasing/paid-between',
    feature: PAYMENTS,
    permission: 'purchasing.view',
    handler: async (ctx, req) => {
      requireCosts(ctx)
      const q = req.query as { from?: string; to?: string }
      const range = poPaidBetweenRange(q.from, q.to)
      if (!range) throw badRequest('Pick two real days, at most a year apart.', 'invalid_range')
      return loadPaidBetween(ctx, range)
    }
  })

  r.route({
    method: 'GET',
    url: '/purchasing/labels',
    feature: RECEIVING,
    permission: ['purchasing.view', 'inventory.receive'],
    handler: async (ctx) => loadLabelOrders(ctx)
  })

  // -------------------------------------------------------------------------
  // Raising and editing
  // -------------------------------------------------------------------------

  r.route({
    method: 'POST',
    url: '/purchasing/orders',
    feature: ORDERS,
    permission: 'purchasing.manage',
    handler: async (ctx, req) => {
      const body = parse(createBody, req.body)
      const canPrice = ctx.can('costs.view')
      const supplierId = await checkContact(ctx.tx, body.supplierId)
      const dropContactId = await checkContact(ctx.tx, body.dropContactId)
      const locationId = !dropContactId && body.locationId ? (await requireLocation(ctx.tx, body.locationId)).id : null
      const number = await nextNumber(ctx.tx, 'purchase_order')
      const [po] = await ctx.tx
        .insert(purchaseOrders)
        .values({
          orgId: ctx.org.id,
          number,
          supplierId,
          locationId,
          dropContactId,
          notes: body.notes || null,
          shippingCostCents: canPrice ? (body.shippingCostCents ?? null) : null,
          paymentTiming: body.paymentTiming ?? null,
          orderedAt: body.orderedOn ? instantOfBusinessDate(body.orderedOn, ctx.org.timeZone) : new Date(),
          createdBy: ctx.user.id
        })
        .returning()
      const names = await insertLines(ctx, po!, body.lines, 0)
      let position = 0
      for (const p of body.parcels ?? []) {
        if (!p.trackingNumber && !p.carrier) continue
        await ctx.tx.insert(purchaseOrderParcels).values({
          orgId: ctx.org.id,
          poId: po!.id,
          trackingNumber: p.trackingNumber || null,
          carrier: poAsCarrier(p.carrier),
          service: p.service || null,
          labelCostCents: canPrice ? (p.labelCostCents ?? null) : null,
          position: position++
        })
      }
      await restateTotal(ctx, po!.id)
      await recordEvent(ctx, po!, { kind: 'created', detail: `Raised with ${names.join(', ')}` })
      await ctx.audit({ action: 'purchasing.order.create', entity: 'purchase_order', entityId: po!.id, after: { ...(await snapshot(ctx.tx, po!)), lines: names } })
      return detail(ctx, po!.id)
    }
  })

  r.route({
    method: 'PATCH',
    url: '/purchasing/orders/:poId',
    feature: ORDERS,
    permission: 'purchasing.manage',
    handler: async (ctx, req) => {
      const po = await requirePo(ctx.tx, (req.params as { poId: string }).poId)
      const body = parse(headerBody, req.body)
      const before = { supplierId: po.supplierId, locationId: po.locationId, dropContactId: po.dropContactId, notes: po.notes, shippingCostCents: po.shippingCostCents, paymentTiming: po.paymentTiming, orderedAt: po.orderedAt, buyerLabelAt: po.buyerLabelAt }
      const set: Partial<typeof purchaseOrders.$inferInsert> = { updatedAt: new Date() }
      if (body.supplierId !== undefined) {
        set.supplierId = await checkContact(ctx.tx, body.supplierId)
        if (set.supplierId !== po.supplierId) await recordEvent(ctx, po, { kind: 'supplier', detail: `Supplier changed to ${(await supplierNameOf(ctx.tx, set.supplierId)) ?? 'nobody'}` })
      }
      if (body.locationId !== undefined || body.dropContactId !== undefined) {
        const dropId = body.dropContactId !== undefined ? await checkContact(ctx.tx, body.dropContactId) : po.dropContactId
        const locId = dropId ? null : body.locationId !== undefined ? (body.locationId ? (await requireLocation(ctx.tx, body.locationId)).id : null) : po.locationId
        if (dropId !== po.dropContactId || locId !== po.locationId) {
          if ((await receiptsOf(ctx.tx, po.id)).length) throw conflict('Some of this order has been received already, so where it goes can no longer change. Undo the receipts first.', 'already_received')
          set.dropContactId = dropId
          set.locationId = locId
          await recordEvent(ctx, po, { kind: 'routing', detail: dropId ? 'Now ships straight to a customer' : 'Now comes here' })
        }
      }
      if (body.notes !== undefined) set.notes = body.notes || null
      if (body.paymentTiming !== undefined) set.paymentTiming = body.paymentTiming ?? null
      if (body.orderedOn !== undefined) set.orderedAt = instantOfBusinessDate(body.orderedOn, ctx.org.timeZone)
      if (body.shippingCostCents !== undefined && (body.shippingCostCents ?? null) !== po.shippingCostCents) {
        requireCosts(ctx)
        set.shippingCostCents = body.shippingCostCents ?? null
        await recordEvent(ctx, po, { kind: 'freight', detail: set.shippingCostCents === null ? 'Shipping cleared' : `Shipping set to ${formatCents(set.shippingCostCents)}`, amountCents: set.shippingCostCents })
      }
      if (body.buyerLabel !== undefined && body.buyerLabel !== !!po.buyerLabelAt) {
        const lines = await loadLines(ctx.tx, po.id)
        const products = await loadProductUnits(ctx.tx, lines.map((l) => l.productId))
        const why = body.buyerLabel ? poBuyerLabelRefusal({ orderKind: orderKind({ ...po, ...set } as PoRow, lines, products).kind, status: po.status }) : null
        if (why) throw conflict(why, 'buyer_label')
        set.buyerLabelAt = body.buyerLabel ? new Date() : null
        set.buyerLabelBy = body.buyerLabel ? ctx.user.name : null
        await recordEvent(ctx, po, { kind: 'label', detail: body.buyerLabel ? PO_BUYER_LABEL_ON_EVENT : PO_BUYER_LABEL_OFF_EVENT })
      }
      await ctx.tx.update(purchaseOrders).set(set).where(eq(purchaseOrders.id, po.id))
      await restateTotal(ctx, po.id)
      await ctx.audit({ action: 'purchasing.order.update', entity: 'purchase_order', entityId: po.id, before, after: set })
      return detail(ctx, po.id)
    }
  })

  r.route({
    method: 'POST',
    url: '/purchasing/orders/:poId/lines',
    feature: ORDERS,
    permission: 'purchasing.manage',
    handler: async (ctx, req) => {
      const po = await requirePo(ctx.tx, (req.params as { poId: string }).poId)
      if (po.status === 'cancelled') throw conflict(`${poLabel(po)} was cancelled. Reopen it first.`, 'cancelled')
      const body = parse(lineInput, req.body)
      const [last] = await ctx.tx.select({ m: max(purchaseOrderLines.position) }).from(purchaseOrderLines).where(eq(purchaseOrderLines.poId, po.id))
      const names = await insertLines(ctx, po, [body], (last?.m ?? -1) + 1)
      await recordEvent(ctx, po, { kind: 'line', detail: `Added ${names[0]}` })
      await restateTotal(ctx, po.id)
      await reopenIfOutstanding(ctx, po.id)
      await ctx.audit({ action: 'purchasing.line.create', entity: 'purchase_order', entityId: po.id, after: { line: names[0] } })
      return detail(ctx, po.id)
    }
  })

  r.route({
    method: 'PATCH',
    url: '/purchasing/orders/:poId/lines/:lineId',
    feature: ORDERS,
    permission: 'purchasing.manage',
    handler: async (ctx, req) => {
      const params = req.params as { poId: string; lineId: string }
      const po = await requirePo(ctx.tx, params.poId)
      const line = await requireLine(ctx.tx, po, params.lineId)
      const body = parse(lineEditBody, req.body)
      if (po.status === 'cancelled') throw conflict(`${poLabel(po)} was cancelled. Reopen it first.`, 'cancelled')
      await stampActor(ctx.tx, ctx.user.name)
      const product = (await loadProductUnits(ctx.tx, [line.productId])).get(line.productId)!
      const before = { quantity: line.quantity, looseUnits: line.looseUnits, unitPriceCents: line.unitPriceCents, pricePending: line.pricePending, locationId: line.locationId, dropContactId: line.dropContactId }
      const next = { ...line }
      const words: string[] = []
      if (body.quantity !== undefined && body.quantity !== line.quantity) {
        if (body.quantity < line.qtyReceived) throw conflict(`${invDescribeQty(product, line.qtyReceived)} of ${product.name} has been received already, so the line can't be smaller than that. Undo a receipt first.`, 'below_received')
        const adjUnits = (await ctx.tx.select({ q: purchaseOrderAdjustments.quantity }).from(purchaseOrderAdjustments).where(eq(purchaseOrderAdjustments.poLineId, line.id))).reduce((n, a) => Math.max(n, a.q ?? 0), 0)
        if (body.quantity < adjUnits) throw conflict('An adjustment on this line covers more than that. Take the adjustment off first.', 'below_adjustment')
        next.quantity = body.quantity
        words.push(`quantity ${invDescribeQty(product, line.quantity)} → ${invDescribeQty(product, body.quantity)}`)
      }
      if (body.looseUnits !== undefined) next.looseUnits = body.looseUnits && invUnitsPerStockUnit(product) > 1 ? Math.min(body.looseUnits, next.quantity) : null
      if (body.unitPriceCents !== undefined) {
        requireCosts(ctx)
        const pending = body.unitPriceCents === null
        if (pending !== line.pricePending || (!pending && body.unitPriceCents !== line.unitPriceCents)) {
          next.pricePending = pending
          next.unitPriceCents = pending ? 0 : body.unitPriceCents!
          words.push(pending ? 'price cleared' : `price ${formatCents(next.unitPriceCents)}`)
        }
      }
      if (body.locationId !== undefined || body.dropContactId !== undefined) {
        const dropId = body.dropContactId !== undefined ? await checkContact(ctx.tx, body.dropContactId) : line.dropContactId
        const locId = dropId ? null : body.locationId !== undefined ? (body.locationId ? (await requireLocation(ctx.tx, body.locationId)).id : null) : line.locationId
        if (dropId !== line.dropContactId || locId !== line.locationId) {
          if (line.qtyReceived > 0) throw conflict('Some of this line has been received already, so where it goes can no longer change.', 'already_received')
          next.dropContactId = dropId
          next.locationId = locId
          words.push(dropId ? 'ships straight to a customer' : 'comes here')
        }
      }
      const basis = await lineBasis(ctx.tx, next, product)
      checkBasis(basis, product)
      await ctx.tx
        .update(purchaseOrderLines)
        .set({ quantity: next.quantity, looseUnits: next.looseUnits, unitPriceCents: next.unitPriceCents, pricePending: next.pricePending, locationId: next.locationId, dropContactId: next.dropContactId, receivedAt: next.qtyReceived >= next.quantity ? (line.receivedAt ?? new Date()) : null })
        .where(eq(purchaseOrderLines.id, line.id))
      if (line.qtyReceived > 0 && (next.quantity !== line.quantity || next.unitPriceCents !== line.unitPriceCents || next.pricePending !== line.pricePending)) {
        await recostLineReceipts(ctx, po, next, product)
      }
      if (words.length) await recordEvent(ctx, po, { kind: body.unitPriceCents !== undefined ? 'price' : 'line', detail: `${product.name}: ${words.join(', ')}` })
      await restateTotal(ctx, po.id)
      await reopenIfOutstanding(ctx, po.id)
      await completeIfFullyReceived(ctx, po.id)
      await ctx.audit({ action: 'purchasing.line.update', entity: 'purchase_order', entityId: po.id, before: { lineId: line.id, ...before }, after: { lineId: line.id, quantity: next.quantity, looseUnits: next.looseUnits, unitPriceCents: next.unitPriceCents, pricePending: next.pricePending, locationId: next.locationId, dropContactId: next.dropContactId } })
      return detail(ctx, po.id)
    }
  })

  r.route({
    method: 'DELETE',
    url: '/purchasing/orders/:poId/lines/:lineId',
    feature: ORDERS,
    permission: 'purchasing.manage',
    handler: async (ctx, req) => {
      const params = req.params as { poId: string; lineId: string }
      const po = await requirePo(ctx.tx, params.poId)
      const line = await requireLine(ctx.tx, po, params.lineId)
      const product = (await loadProductUnits(ctx.tx, [line.productId])).get(line.productId)!
      if (line.qtyReceived > 0) throw conflict(`Some of the ${product.name} on this line has been received. Undo its receipts before taking it off.`, 'already_received')
      const all = await loadLines(ctx.tx, po.id)
      if (all.length <= 1) throw conflict('That is the only line on the order. Delete the order instead.', 'last_line')
      await ctx.tx.delete(purchaseOrderLines).where(eq(purchaseOrderLines.id, line.id))
      await recordEvent(ctx, po, { kind: 'line', detail: `Removed ${invDescribeQty(product, line.quantity, line.looseUnits)} of ${product.name}` })
      await restateTotal(ctx, po.id)
      await completeIfFullyReceived(ctx, po.id)
      await ctx.audit({ action: 'purchasing.line.delete', entity: 'purchase_order', entityId: po.id, before: { lineId: line.id, productId: line.productId, quantity: line.quantity, unitPriceCents: line.unitPriceCents } })
      return detail(ctx, po.id)
    }
  })

  // -------------------------------------------------------------------------
  // Stages, receiving, paying
  // -------------------------------------------------------------------------

  r.route({
    method: 'POST',
    url: '/purchasing/orders/:poId/status',
    feature: ORDERS,
    permission: 'purchasing.manage',
    handler: async (ctx, req) => {
      const po = await requirePo(ctx.tx, (req.params as { poId: string }).poId)
      const { to } = parse(statusBody, req.body)
      await stampActor(ctx.tx, ctx.user.name)
      const before = await snapshot(ctx.tx, po)
      await moveTo(ctx, po, to)
      await ctx.audit({ action: 'purchasing.order.status', entity: 'purchase_order', entityId: po.id, before, after: await snapshot(ctx.tx, po) })
      return detail(ctx, po.id)
    }
  })

  r.route({
    method: 'POST',
    url: '/purchasing/orders/:poId/receive',
    feature: RECEIVING,
    permission: ['purchasing.manage', 'inventory.receive'],
    handler: async (ctx, req) => {
      const po = await requirePo(ctx.tx, (req.params as { poId: string }).poId)
      const body = parse(receiveBody, req.body)
      await stampActor(ctx.tx, ctx.user.name)
      const before = await snapshot(ctx.tx, po)
      const lines = await loadLines(ctx.tx, po.id)
      const products = await loadProductUnits(ctx.tx, lines.map((l) => l.productId))
      const vendor = await supplierNameOf(ctx.tx, po.supplierId)
      const items = body.items ?? lines.filter((l) => !lineIsDrop(po, l) && l.qtyReceived < l.quantity).map((l) => ({ lineId: l.id, quantity: l.quantity - l.qtyReceived }))
      if (!items.length) throw conflict(`Nothing on ${poLabel(po)} is still due here.`, 'nothing_due')
      const done: Array<{ lineId: string; quantity: number; costCents: number }> = []
      for (const it of items) {
        const line = lines.find((l) => l.id === it.lineId)
        if (!line) throw notFound('That line')
        const receipt = await receiveLine(ctx, po, line, products.get(line.productId)!, it.quantity, vendor)
        done.push({ lineId: line.id, quantity: it.quantity, costCents: receipt.costCents })
      }
      await completeIfFullyReceived(ctx, po.id)
      await ctx.audit({ action: 'purchasing.order.receive', entity: 'purchase_order', entityId: po.id, before, after: { ...(await snapshot(ctx.tx, po)), received: done } })
      return detail(ctx, po.id)
    }
  })

  r.route({
    method: 'DELETE',
    url: '/purchasing/orders/:poId/receipts/:receiptId',
    feature: RECEIVING,
    permission: ['purchasing.manage', 'inventory.receive'],
    handler: async (ctx, req) => {
      const params = req.params as { poId: string; receiptId: string }
      const po = await requirePo(ctx.tx, params.poId)
      const [receipt] = await ctx.tx.select().from(poLineReceipts).where(and(eq(poLineReceipts.id, uuidOrNil(params.receiptId)), eq(poLineReceipts.poId, po.id)))
      if (!receipt) throw notFound('That receipt')
      await stampActor(ctx.tx, ctx.user.name)
      const before = await snapshot(ctx.tx, po)
      await undoReceipt(ctx, po, receipt, `Receipt undone on ${poLabel(po)}`)
      await reopenIfOutstanding(ctx, po.id)
      await ctx.audit({ action: 'purchasing.receipt.undo', entity: 'purchase_order', entityId: po.id, before: { ...before, receipt: { id: receipt.id, lineId: receipt.poLineId, quantity: receipt.quantity, costCents: receipt.costCents } }, after: await snapshot(ctx.tx, po) })
      return detail(ctx, po.id)
    }
  })

  r.route({
    method: 'POST',
    url: '/purchasing/orders/:poId/paid',
    feature: PAYMENTS,
    permission: 'purchasing.manage',
    handler: async (ctx, req) => {
      requireCosts(ctx)
      const po = await requirePo(ctx.tx, (req.params as { poId: string }).poId)
      const { paid } = parse(paidBody, req.body)
      if (po.status === 'cancelled') throw conflict(`${poLabel(po)} was cancelled, so it can't be marked paid.`, 'cancelled')
      const before = await snapshot(ctx.tx, po)
      if (paid && !po.paidAt) {
        await coverBalance(ctx, po, 'Marked paid in full')
        await ctx.tx.update(purchaseOrders).set({ paidAt: new Date(), updatedAt: new Date() }).where(eq(purchaseOrders.id, po.id))
        await recordEvent(ctx, po, { kind: 'paid', detail: 'Marked paid' })
      } else if (!paid && po.paidAt) {
        await ctx.tx.delete(purchaseOrderPayments).where(eq(purchaseOrderPayments.poId, po.id))
        await ctx.tx
          .update(purchaseOrders)
          .set({ paidAt: null, status: po.status === 'paid' ? 'ordered' : po.status, updatedAt: new Date() })
          .where(eq(purchaseOrders.id, po.id))
        await recordEvent(ctx, po, { kind: 'unpaid', detail: 'Payment un-marked', fromStage: po.status === 'paid' ? 'paid' : null, toStage: po.status === 'paid' ? 'ordered' : null })
      }
      await ctx.audit({ action: 'purchasing.order.paid', entity: 'purchase_order', entityId: po.id, before, after: await snapshot(ctx.tx, po) })
      return detail(ctx, po.id)
    }
  })

  r.route({
    method: 'POST',
    url: '/purchasing/orders/:poId/payments',
    feature: PAYMENTS,
    permission: 'purchasing.manage',
    handler: async (ctx, req) => {
      requireCosts(ctx)
      const po = await requirePo(ctx.tx, (req.params as { poId: string }).poId)
      const body = parse(paymentBody, req.body)
      if (po.status === 'cancelled') throw conflict(`${poLabel(po)} was cancelled, so there is nothing left to pay.`, 'cancelled')
      const paid = await paidSoFarCents(ctx.tx, po.id)
      const outstanding = po.totalCents - paid
      if (body.amountCents > outstanding + 1) {
        throw conflict(
          `${poLabel(po)} has ${formatCents(Math.max(0, outstanding))} outstanding and this is ${formatCents(body.amountCents)}. If more was actually sent, add an adjustment for the difference first, so the order's cost and the payments agree.`,
          'overpaid'
        )
      }
      const [payment] = await ctx.tx
        .insert(purchaseOrderPayments)
        .values({ orgId: ctx.org.id, poId: po.id, amountCents: body.amountCents, note: body.note || null, createdBy: ctx.user.id, createdByName: ctx.user.name })
        .returning()
      await recordEvent(ctx, po, { kind: 'payment', detail: `Paid ${formatCents(body.amountCents)}${body.note ? ` — ${body.note}` : ''}`, amountCents: body.amountCents })
      await restatePaidStamp(ctx, po.id)
      await ctx.audit({ action: 'purchasing.payment.create', entity: 'purchase_order_payment', entityId: payment!.id, after: { poId: po.id, amountCents: body.amountCents, note: body.note ?? null } })
      return detail(ctx, po.id)
    }
  })

  r.route({
    method: 'DELETE',
    url: '/purchasing/orders/:poId/payments/:paymentId',
    feature: PAYMENTS,
    permission: 'purchasing.manage',
    handler: async (ctx, req) => {
      requireCosts(ctx)
      const params = req.params as { poId: string; paymentId: string }
      const po = await requirePo(ctx.tx, params.poId)
      const [payment] = await ctx.tx.select().from(purchaseOrderPayments).where(and(eq(purchaseOrderPayments.id, uuidOrNil(params.paymentId)), eq(purchaseOrderPayments.poId, po.id)))
      if (!payment) throw notFound('That payment')
      await ctx.tx.delete(purchaseOrderPayments).where(eq(purchaseOrderPayments.id, payment.id))
      await recordEvent(ctx, po, { kind: 'payment_removed', detail: `Payment of ${formatCents(payment.amountCents)} removed`, amountCents: payment.amountCents })
      await restatePaidStamp(ctx, po.id)
      await ctx.audit({ action: 'purchasing.payment.delete', entity: 'purchase_order_payment', entityId: payment.id, before: { poId: po.id, amountCents: payment.amountCents, note: payment.note } })
      return detail(ctx, po.id)
    }
  })

  r.route({
    method: 'POST',
    url: '/purchasing/orders/:poId/adjustments',
    feature: ORDERS,
    permission: 'purchasing.manage',
    handler: async (ctx, req) => {
      requireCosts(ctx)
      const po = await requirePo(ctx.tx, (req.params as { poId: string }).poId)
      const body = parse(adjustmentBody, req.body)
      if (po.status === 'cancelled') throw conflict(`${poLabel(po)} was cancelled.`, 'cancelled')
      let quantity: number | null = null
      let on = ''
      if (body.lineId) {
        await stampActor(ctx.tx, ctx.user.name)
        const line = await requireLine(ctx.tx, po, body.lineId)
        const product = (await loadProductUnits(ctx.tx, [line.productId])).get(line.productId)!
        if (line.pricePending) throw conflict(`${product.name} has no price on this order yet. Enter what it cost first, then take the adjustment off it.`, 'price_pending')
        if (lineIsDrop(po, line)) throw conflict(`${product.name} ships straight to the customer, so it never sits on the shelf. Put the adjustment on the whole order instead.`, 'drop_ship')
        const per = invUnitsPerStockUnit(product)
        quantity = Math.min(line.quantity, (body.quantity ?? 1) * per)
        const basis = await lineBasis(ctx.tx, line, product)
        checkBasis({ ...basis, adjustments: [...basis.adjustments, { amountCents: body.amountCents, units: quantity }] }, product)
        const [adj] = await ctx.tx.insert(purchaseOrderAdjustments).values({ orgId: ctx.org.id, poId: po.id, amountCents: body.amountCents, note: body.note || null, poLineId: line.id, quantity, createdBy: ctx.user.id }).returning()
        await recostLineReceipts(ctx, po, line, product)
        on = ` on ${invDescribeQty(product, quantity)} of ${product.name}`
        await recordEvent(ctx, po, { kind: 'adjustment', detail: `Adjustment ${formatCents(body.amountCents)}${on}${body.note ? ` — ${body.note}` : ''}`, amountCents: body.amountCents })
        await restateTotal(ctx, po.id)
        await ctx.audit({ action: 'purchasing.adjustment.create', entity: 'purchase_order_adjustment', entityId: adj!.id, after: { poId: po.id, amountCents: body.amountCents, lineId: line.id, quantity, note: body.note ?? null } })
        return detail(ctx, po.id)
      }
      const [adj] = await ctx.tx.insert(purchaseOrderAdjustments).values({ orgId: ctx.org.id, poId: po.id, amountCents: body.amountCents, note: body.note || null, createdBy: ctx.user.id }).returning()
      await recordEvent(ctx, po, { kind: 'adjustment', detail: `Adjustment ${formatCents(body.amountCents)}${body.note ? ` — ${body.note}` : ''}`, amountCents: body.amountCents })
      await restateTotal(ctx, po.id)
      await ctx.audit({ action: 'purchasing.adjustment.create', entity: 'purchase_order_adjustment', entityId: adj!.id, after: { poId: po.id, amountCents: body.amountCents, note: body.note ?? null } })
      return detail(ctx, po.id)
    }
  })

  r.route({
    method: 'DELETE',
    url: '/purchasing/orders/:poId/adjustments/:adjustmentId',
    feature: ORDERS,
    permission: 'purchasing.manage',
    handler: async (ctx, req) => {
      requireCosts(ctx)
      const params = req.params as { poId: string; adjustmentId: string }
      const po = await requirePo(ctx.tx, params.poId)
      const [adj] = await ctx.tx.select().from(purchaseOrderAdjustments).where(and(eq(purchaseOrderAdjustments.id, uuidOrNil(params.adjustmentId)), eq(purchaseOrderAdjustments.poId, po.id)))
      if (!adj) throw notFound('That adjustment')
      await ctx.tx.delete(purchaseOrderAdjustments).where(eq(purchaseOrderAdjustments.id, adj.id))
      if (adj.poLineId) {
        await stampActor(ctx.tx, ctx.user.name)
        const line = await requireLine(ctx.tx, po, adj.poLineId)
        const product = (await loadProductUnits(ctx.tx, [line.productId])).get(line.productId)!
        await recostLineReceipts(ctx, po, line, product)
      }
      await recordEvent(ctx, po, { kind: 'adjustment', detail: `Adjustment of ${formatCents(adj.amountCents)} removed`, amountCents: -adj.amountCents })
      await restateTotal(ctx, po.id)
      await ctx.audit({ action: 'purchasing.adjustment.delete', entity: 'purchase_order_adjustment', entityId: adj.id, before: { poId: po.id, amountCents: adj.amountCents, lineId: adj.poLineId, quantity: adj.quantity, note: adj.note } })
      return detail(ctx, po.id)
    }
  })

  // -------------------------------------------------------------------------
  // Parcels
  // -------------------------------------------------------------------------

  r.route({
    method: 'POST',
    url: '/purchasing/orders/:poId/parcels',
    feature: ORDERS,
    permission: 'purchasing.manage',
    handler: async (ctx, req) => {
      const po = await requirePo(ctx.tx, (req.params as { poId: string }).poId)
      const body = parse(parcelInput, req.body)
      if (!body.trackingNumber && !body.carrier) throw badRequest('Add a tracking number or a carrier.')
      const [last] = await ctx.tx.select({ m: max(purchaseOrderParcels.position) }).from(purchaseOrderParcels).where(eq(purchaseOrderParcels.poId, po.id))
      const [parcel] = await ctx.tx
        .insert(purchaseOrderParcels)
        .values({
          orgId: ctx.org.id,
          poId: po.id,
          trackingNumber: body.trackingNumber || null,
          carrier: poAsCarrier(body.carrier),
          service: body.service || null,
          labelCostCents: ctx.can('costs.view') ? (body.labelCostCents ?? null) : null,
          position: (last?.m ?? -1) + 1
        })
        .returning()
      await recordEvent(ctx, po, { kind: 'parcel', detail: `Parcel added${body.trackingNumber ? `: ${body.trackingNumber}` : ''}` })
      await ctx.audit({ action: 'purchasing.parcel.create', entity: 'purchase_order_parcel', entityId: parcel!.id, after: { poId: po.id, trackingNumber: parcel!.trackingNumber, carrier: parcel!.carrier, service: parcel!.service } })
      return detail(ctx, po.id)
    }
  })

  r.route({
    method: 'PATCH',
    url: '/purchasing/orders/:poId/parcels/:parcelId',
    feature: ORDERS,
    permission: 'purchasing.manage',
    handler: async (ctx, req) => {
      const params = req.params as { poId: string; parcelId: string }
      const po = await requirePo(ctx.tx, params.poId)
      const [parcel] = await ctx.tx.select().from(purchaseOrderParcels).where(and(eq(purchaseOrderParcels.id, uuidOrNil(params.parcelId)), eq(purchaseOrderParcels.poId, po.id)))
      if (!parcel) throw notFound('That parcel')
      const body = parse(parcelInput, req.body)
      const set: Partial<typeof purchaseOrderParcels.$inferInsert> = {}
      if (body.trackingNumber !== undefined) set.trackingNumber = body.trackingNumber || null
      if (body.carrier !== undefined) set.carrier = poAsCarrier(body.carrier)
      if (body.service !== undefined) set.service = body.service || null
      if (body.labelCostCents !== undefined && ctx.can('costs.view')) set.labelCostCents = body.labelCostCents ?? null
      if (Object.keys(set).length) await ctx.tx.update(purchaseOrderParcels).set(set).where(eq(purchaseOrderParcels.id, parcel.id))
      await ctx.audit({ action: 'purchasing.parcel.update', entity: 'purchase_order_parcel', entityId: parcel.id, before: { trackingNumber: parcel.trackingNumber, carrier: parcel.carrier, service: parcel.service, labelCostCents: parcel.labelCostCents }, after: set })
      return detail(ctx, po.id)
    }
  })

  r.route({
    method: 'DELETE',
    url: '/purchasing/orders/:poId/parcels/:parcelId',
    feature: ORDERS,
    permission: 'purchasing.manage',
    handler: async (ctx, req) => {
      const params = req.params as { poId: string; parcelId: string }
      const po = await requirePo(ctx.tx, params.poId)
      const [parcel] = await ctx.tx.select().from(purchaseOrderParcels).where(and(eq(purchaseOrderParcels.id, uuidOrNil(params.parcelId)), eq(purchaseOrderParcels.poId, po.id)))
      if (!parcel) throw notFound('That parcel')
      await ctx.tx.delete(purchaseOrderParcels).where(eq(purchaseOrderParcels.id, parcel.id))
      await recordEvent(ctx, po, { kind: 'parcel', detail: `Parcel removed${parcel.trackingNumber ? `: ${parcel.trackingNumber}` : ''}` })
      await ctx.audit({ action: 'purchasing.parcel.delete', entity: 'purchase_order_parcel', entityId: parcel.id, before: { poId: po.id, trackingNumber: parcel.trackingNumber, carrier: parcel.carrier } })
      return detail(ctx, po.id)
    }
  })

  // -------------------------------------------------------------------------
  // Deleting
  // -------------------------------------------------------------------------

  r.route({
    method: 'DELETE',
    url: '/purchasing/orders/:poId',
    feature: ORDERS,
    permission: 'purchasing.manage',
    handler: async (ctx, req) => {
      const po = await requirePo(ctx.tx, (req.params as { poId: string }).poId)
      const receipts = await receiptsOf(ctx.tx, po.id)
      if (receipts.length) {
        throw new HttpError(409, 'has_receipts', `${poLabel(po)} has stock checked in against it. Choose whether that stock stays or goes.`, { units: receipts.reduce((n, r) => n + r.quantity, 0) })
      }
      const before = await snapshot(ctx.tx, po)
      await ctx.tx.delete(purchaseOrders).where(eq(purchaseOrders.id, po.id))
      await recordEvent(ctx, po, { kind: 'deleted', detail: `${poLabel(po)} deleted` })
      await ctx.audit({ action: 'purchasing.order.delete', entity: 'purchase_order', entityId: po.id, before })
      return { ok: true }
    }
  })

  r.route({
    method: 'POST',
    url: '/purchasing/orders/:poId/force-delete',
    feature: ORDERS,
    permission: 'purchasing.manage',
    handler: async (ctx, req) => {
      const po = await requirePo(ctx.tx, (req.params as { poId: string }).poId)
      const { removeStock } = parse(forceDeleteBody, req.body)
      await stampActor(ctx.tx, ctx.user.name)
      const before = await snapshot(ctx.tx, po)
      const units = (await receiptsOf(ctx.tx, po.id)).reduce((n, r) => n + r.quantity, 0)
      if (removeStock) await undoAllReceipts(ctx, po, `${poLabel(po)} deleted`)
      await ctx.tx.delete(purchaseOrders).where(eq(purchaseOrders.id, po.id))
      await recordEvent(ctx, po, { kind: 'deleted', detail: removeStock ? `${poLabel(po)} deleted, its stock taken back off the shelf` : `${poLabel(po)} deleted; its ${units} received units stay on the shelf` })
      await ctx.audit({ action: 'purchasing.order.delete', entity: 'purchase_order', entityId: po.id, before: { ...before, removeStock, units } })
      return { ok: true }
    }
  })

  // -------------------------------------------------------------------------
  // Case labels
  // -------------------------------------------------------------------------

  r.route({
    method: 'POST',
    url: '/purchasing/labels/print',
    feature: RECEIVING,
    permission: ['purchasing.manage', 'inventory.receive'],
    handler: async (ctx, req) => {
      const { serials } = parse(labelsBody, req.body)
      const { orders } = await loadLabelOrders(ctx)
      const wanted = new Set(serials)
      const groups = orders
        .map((o) => ({ ...o, cases: o.cases.filter((c) => wanted.has(c.serial)) }))
        .filter((o) => o.cases.length)
      const count = groups.reduce((n, g) => n + g.cases.length, 0)
      if (!count) throw notFound('Those case labels')
      const [batch] = await ctx.tx.insert(receivingLabelBatches).values({ orgId: ctx.org.id, labelCount: count, printedBy: ctx.user.id, printedByName: ctx.user.name }).returning()
      await ctx.tx.insert(receivingLabelUnits).values(
        groups.flatMap((g) => g.cases.map((c) => ({ orgId: ctx.org.id, batchId: batch!.id, serial: c.serial, productId: c.productId, productName: c.productName, sku: c.sku, poId: g.poId, poNumber: g.number })))
      )
      await ctx.audit({ action: 'purchasing.labels.print', entity: 'receiving_label_batch', entityId: batch!.id, after: { labels: count, orders: groups.map((g) => g.number) } })
      return {
        batchId: batch!.id,
        pages: poLabelPages(groups.map((g) => ({ poNumber: g.number, supplier: g.supplier, orderedDay: g.orderedDay, units: g.cases.map((c) => ({ productId: c.productId, productName: c.productName, sku: c.sku, serial: c.serial })) })))
      }
    }
  })

}
