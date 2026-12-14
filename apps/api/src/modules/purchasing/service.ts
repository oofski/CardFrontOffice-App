import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm'
import {
  formatCents,
  formatSeriesNumber,
  instantFromWallClock,
  invDescribeQty,
  invUnitsPerStockUnit,
  isBusinessDate,
  poCarrierLabel,
  poDisplayNumber,
  poLineCostRefusal,
  poLineTotalCents,
  poOrderKindOf,
  poRangeCostCents,
  poReceiptLooseUnits,
  poRestatePaid,
  poTotalCents,
  poTrackingUrl,
  type PoLineCostBasis,
  type PoStatus
} from '@cfo/domain'
import {
  inventoryProducts,
  poLineReceipts,
  purchaseOrderAdjustments,
  purchaseOrderEvents,
  purchaseOrderLines,
  purchaseOrderParcels,
  purchaseOrderPayments,
  purchaseOrders,
  stockLocations,
  type OrgTx
} from '@cfo/db'
import type { OrgCtx } from '../../platform/orgRoute'
import { HttpError, conflict, notFound } from '../../platform/errors'
import { uuidOrNil } from '../../platform/validate'
import { getContacts } from '../contacts/service'
import { StockError, fillZeroCostLayers, receiveStock, reverseTransaction } from '../inventory/stock'

/**
 * PURCHASE ORDERS: the writes every route shares. Each takes the route's ctx
 * (already scoped to one workspace) and moves stock only through the
 * inventory services: a receipt is receiveStock, undoing it is
 * reverseTransaction of the transaction it stored.
 */

export type PoRow = typeof purchaseOrders.$inferSelect
export type LineRow = typeof purchaseOrderLines.$inferSelect
export type ReceiptRow = typeof poLineReceipts.$inferSelect
export type ProductUnitsRow = { id: string; name: string; sku: string; unitType: string; boxesPerCase: number | null; packsPerBox: number | null }

export const poLabel = (po: Pick<PoRow, 'number'>): string => formatSeriesNumber('purchase_order', po.number)

export async function requirePo(tx: OrgTx, poId: string): Promise<PoRow> {
  const [po] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, uuidOrNil(poId))).for('update')
  if (!po) throw notFound('That purchase order')
  return po
}

export async function requireLine(tx: OrgTx, po: PoRow, lineId: string): Promise<LineRow> {
  const [line] = await tx
    .select()
    .from(purchaseOrderLines)
    .where(and(eq(purchaseOrderLines.id, uuidOrNil(lineId)), eq(purchaseOrderLines.poId, po.id)))
    .for('update')
  if (!line) throw notFound('That line')
  return line
}

export async function loadLines(tx: OrgTx, poId: string): Promise<LineRow[]> {
  return tx.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.poId, poId)).orderBy(asc(purchaseOrderLines.position), asc(purchaseOrderLines.createdAt))
}

export async function loadProductUnits(tx: OrgTx, ids: string[]): Promise<Map<string, ProductUnitsRow>> {
  if (!ids.length) return new Map()
  const rows = await tx
    .select({ id: inventoryProducts.id, name: inventoryProducts.name, sku: inventoryProducts.sku, unitType: inventoryProducts.unitType, boxesPerCase: inventoryProducts.boxesPerCase, packsPerBox: inventoryProducts.packsPerBox })
    .from(inventoryProducts)
    .where(inArray(inventoryProducts.id, [...new Set(ids)]))
  return new Map(rows.map((r) => [r.id, r]))
}

export async function requireLocation(tx: OrgTx, id: string): Promise<{ id: string; name: string }> {
  const [loc] = await tx.select({ id: stockLocations.id, name: stockLocations.name, retired: stockLocations.retired }).from(stockLocations).where(eq(stockLocations.id, uuidOrNil(id)))
  if (!loc) throw notFound('That location')
  if (loc.retired) throw conflict(`${loc.name} is retired. Pick another place for it to go.`, 'location_retired')
  return loc
}

/** A business date typed on a form, as the instant of local noon in the workspace's zone. */
export function instantOfBusinessDate(day: string, zone: string): Date {
  if (!isBusinessDate(day)) throw new HttpError(400, 'invalid_input', 'That date is not a real day.')
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  return new Date(instantFromWallClock({ year: y, month: m, day: d, hour: 12, minute: 0, second: 0 }, zone))
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

export async function recordEvent(
  ctx: OrgCtx,
  po: Pick<PoRow, 'id' | 'number'>,
  e: { kind: string; fromStage?: string | null; toStage?: string | null; detail?: string | null; amountCents?: number | null; byApp?: boolean }
): Promise<void> {
  await ctx.tx.insert(purchaseOrderEvents).values({
    orgId: ctx.org.id,
    poId: po.id,
    poNumber: poLabel(po),
    kind: e.kind,
    fromStage: e.fromStage ?? null,
    toStage: e.toStage ?? null,
    detail: e.detail ?? null,
    amountCents: e.amountCents ?? null,
    actorId: e.byApp ? null : ctx.user.id,
    actorName: e.byApp ? null : ctx.user.name
  })
}

// ---------------------------------------------------------------------------
// Where a line's units go
// ---------------------------------------------------------------------------

/** A line ships straight to a customer when it says so, or when it follows an order that does. */
export function lineIsDrop(po: Pick<PoRow, 'dropContactId'>, line: Pick<LineRow, 'dropContactId' | 'locationId'>): boolean {
  if (line.dropContactId) return true
  if (line.locationId) return false
  return !!po.dropContactId
}

export function lineLocationId(po: Pick<PoRow, 'locationId'>, line: Pick<LineRow, 'locationId'>): string | null {
  return line.locationId ?? po.locationId ?? null
}

// ---------------------------------------------------------------------------
// Money
// ---------------------------------------------------------------------------

export function lineTotalCents(line: Pick<LineRow, 'quantity' | 'unitPriceCents' | 'pricePending'>, product: ProductUnitsRow): number {
  if (line.pricePending) return 0
  return poLineTotalCents(line.quantity, line.unitPriceCents, invUnitsPerStockUnit(product))
}

export async function paidSoFarCents(tx: OrgTx, poId: string): Promise<number> {
  const [row] = await tx
    .select({ paid: sql<number>`coalesce(sum(${purchaseOrderPayments.amountCents}), 0)`.mapWith(Number) })
    .from(purchaseOrderPayments)
    .where(eq(purchaseOrderPayments.poId, poId))
  return row?.paid ?? 0
}

export async function lineAdjustments(tx: OrgTx, lineId: string): Promise<Array<{ amountCents: number; units: number }>> {
  const rows = await tx
    .select({ amountCents: purchaseOrderAdjustments.amountCents, quantity: purchaseOrderAdjustments.quantity })
    .from(purchaseOrderAdjustments)
    .where(eq(purchaseOrderAdjustments.poLineId, lineId))
    .orderBy(asc(purchaseOrderAdjustments.createdAt))
  return rows.map((r) => ({ amountCents: r.amountCents, units: r.quantity ?? 0 }))
}

export async function lineBasis(tx: OrgTx, line: LineRow, product: ProductUnitsRow): Promise<PoLineCostBasis> {
  return { lineTotalCents: lineTotalCents(line, product), lineUnits: line.quantity, adjustments: line.pricePending ? [] : await lineAdjustments(tx, line.id) }
}

/** Refuse a basis that would put a case on the shelf at less than nothing. */
export function checkBasis(basis: PoLineCostBasis, product: ProductUnitsRow): void {
  const why = poLineCostRefusal(basis, invUnitsPerStockUnit(product), product.name)
  if (why) throw new HttpError(409, 'adjustment_too_large', why)
}

/** Payments cover the total: stamp it paid. They no longer do: take the stamp off. */
export async function restatePaidStamp(ctx: OrgCtx, poId: string): Promise<void> {
  const [po] = await ctx.tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, poId))
  if (!po || po.status === 'cancelled') return
  const paid = await paidSoFarCents(ctx.tx, poId)
  const settled = paid > 0 && paid >= po.totalCents - 1
  if (settled === !!po.paidAt) return
  await ctx.tx
    .update(purchaseOrders)
    .set({ paidAt: settled ? new Date() : null, updatedAt: new Date() })
    .where(eq(purchaseOrders.id, poId))
}

/** Add a payment for whatever is still owed. Returns what it added. */
export async function coverBalance(ctx: OrgCtx, po: PoRow, note: string): Promise<number> {
  const [fresh] = await ctx.tx.select({ totalCents: purchaseOrders.totalCents }).from(purchaseOrders).where(eq(purchaseOrders.id, po.id))
  const owed = (fresh?.totalCents ?? 0) - (await paidSoFarCents(ctx.tx, po.id))
  if (owed <= 0) return 0
  await ctx.tx.insert(purchaseOrderPayments).values({ orgId: ctx.org.id, poId: po.id, amountCents: owed, note, createdBy: ctx.user.id, createdByName: ctx.user.name })
  await recordEvent(ctx, po, { kind: 'payment', detail: `Paid ${formatCents(owed)} — ${note}`, amountCents: owed })
  return owed
}

/**
 * The order's total from its parts: goods + freight + adjustments. When it
 * moves, the paid mark follows (RM's restatePaidForTotal): a rise past what
 * was paid takes the mark off, and a fall back under it puts back a mark the
 * app took off.
 */
export async function restateTotal(ctx: OrgCtx, poId: string): Promise<{ wasCents: number; nowCents: number }> {
  const [po] = await ctx.tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, poId))
  if (!po) throw notFound('That purchase order')
  const lines = await loadLines(ctx.tx, po.id)
  const products = await loadProductUnits(ctx.tx, lines.map((l) => l.productId))
  const adj = await ctx.tx.select({ a: purchaseOrderAdjustments.amountCents }).from(purchaseOrderAdjustments).where(eq(purchaseOrderAdjustments.poId, po.id))
  const nowCents = poTotalCents(
    lines.map((l) => lineTotalCents(l, products.get(l.productId)!)),
    po.shippingCostCents,
    adj.map((a) => a.a)
  )
  const wasCents = po.totalCents
  if (nowCents === wasCents) return { wasCents, nowCents }
  await ctx.tx.update(purchaseOrders).set({ totalCents: nowCents, updatedAt: new Date() }).where(eq(purchaseOrders.id, po.id))
  const paidCents = await paidSoFarCents(ctx.tx, po.id)
  const [last] = await ctx.tx
    .select()
    .from(purchaseOrderEvents)
    .where(and(eq(purchaseOrderEvents.poId, po.id), inArray(purchaseOrderEvents.kind, ['paid', 'unpaid', 'payment_removed'])))
    .orderBy(desc(purchaseOrderEvents.createdAt))
    .limit(1)
  const r = poRestatePaid({
    status: po.status,
    paid: !!po.paidAt,
    wasCents,
    nowCents,
    paidCents,
    lastMarkEvent: last ? { kind: last.kind, detail: last.detail, fromStage: last.fromStage, toStage: last.toStage } : null
  })
  if (r.action === 'unmark') {
    await ctx.tx
      .update(purchaseOrders)
      .set({ paidAt: null, status: r.backToOrdered ? 'ordered' : po.status, updatedAt: new Date() })
      .where(eq(purchaseOrders.id, po.id))
    await recordEvent(ctx, po, { kind: 'unpaid', detail: r.detail, fromStage: r.backToOrdered ? 'paid' : null, toStage: r.backToOrdered ? 'ordered' : null, byApp: true })
  } else if (r.action === 'remark') {
    await ctx.tx
      .update(purchaseOrders)
      .set({ paidAt: new Date(), status: r.backToPaid ? 'paid' : po.status, updatedAt: new Date() })
      .where(eq(purchaseOrders.id, po.id))
    await recordEvent(ctx, po, { kind: 'paid', detail: r.detail, byApp: true })
  } else {
    await restatePaidStamp(ctx, po.id)
  }
  return { wasCents, nowCents }
}

// ---------------------------------------------------------------------------
// Receiving
// ---------------------------------------------------------------------------

function usedUp(product: ProductUnitsRow, po: PoRow): HttpError {
  return new HttpError(
    409,
    'already_used',
    `Some of the ${product.name} received on ${poLabel(po)} has already left the shelf, so that receipt can't be undone. Put the shelf right with a stock adjustment first.`
  )
}

export async function supplierNameOf(tx: OrgTx, supplierId: string | null): Promise<string | null> {
  if (!supplierId) return null
  return (await getContacts(tx, [supplierId])).get(supplierId)?.name ?? null
}

/** Check `quantity` units of one line in: a cost layer at its slice of the line, a receipt row pointing at it. */
export async function receiveLine(ctx: OrgCtx, po: PoRow, line: LineRow, product: ProductUnitsRow, quantity: number, vendor: string | null): Promise<ReceiptRow> {
  if (po.status === 'cancelled') throw conflict(`${poLabel(po)} was cancelled. Reopen it before receiving against it.`, 'cancelled')
  if (lineIsDrop(po, line)) throw conflict(`${product.name} on ${poLabel(po)} ships straight to the customer, so nothing arrives here to receive.`, 'drop_ship')
  const outstanding = line.quantity - line.qtyReceived
  if (!Number.isInteger(quantity) || quantity <= 0) throw new HttpError(400, 'invalid_input', 'Say how many arrived.')
  if (quantity > outstanding) {
    throw conflict(
      outstanding > 0
        ? `Only ${invDescribeQty(product, outstanding)} of ${product.name} is still due on ${poLabel(po)}. If more came, add it to the order first.`
        : `All of the ${product.name} on ${poLabel(po)} has been received already.`,
      'over_count'
    )
  }
  const basis = await lineBasis(ctx.tx, line, product)
  const cost = line.pricePending ? 0 : poRangeCostCents(basis, line.qtyReceived, quantity)
  const loose = poReceiptLooseUnits({ product, lineQuantity: line.quantity, lineLoose: line.looseUnits, receivedBefore: line.qtyReceived, receiving: quantity })
  const landed = await receiveStock(ctx.tx, ctx.org.id, {
    productId: product.id,
    locationId: lineLocationId(po, line),
    quantity,
    totalCostCents: Math.max(0, cost),
    sourceKind: 'purchase_order',
    sourceId: line.id,
    sourceLabel: poLabel(po),
    vendor,
    supplierId: line.supplierId ?? po.supplierId,
    looseUnits: loose
  })
  const [receipt] = await ctx.tx
    .insert(poLineReceipts)
    .values({
      orgId: ctx.org.id,
      poId: po.id,
      poLineId: line.id,
      locationId: landed.locationId,
      quantity,
      looseUnits: loose,
      costCents: landed.costCents,
      transactionId: landed.transactionId,
      lotId: landed.lotId,
      serials: landed.serials
    })
    .returning()
  const received = line.qtyReceived + quantity
  await ctx.tx
    .update(purchaseOrderLines)
    .set({ qtyReceived: received, receivedAt: received >= line.quantity ? new Date() : null })
    .where(eq(purchaseOrderLines.id, line.id))
  line.qtyReceived = received
  await recordEvent(ctx, po, { kind: 'received', detail: `Received ${invDescribeQty(product, quantity, loose)} of ${product.name}` })
  return receipt!
}

/** Every unit coming here is in: close it to Received on its own. */
export async function completeIfFullyReceived(ctx: OrgCtx, poId: string): Promise<boolean> {
  const [po] = await ctx.tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, poId))
  if (!po || po.status === 'cancelled' || po.status === 'received') return false
  const lines = await loadLines(ctx.tx, po.id)
  const coming = lines.filter((l) => !lineIsDrop(po, l))
  if (!coming.length || coming.some((l) => l.qtyReceived < l.quantity)) return false
  await ctx.tx.update(purchaseOrders).set({ status: 'received', receivedAt: new Date(), updatedAt: new Date() }).where(eq(purchaseOrders.id, po.id))
  await recordEvent(ctx, po, { kind: 'stage', fromStage: po.status, toStage: 'received', detail: 'Closed automatically — every unit coming here was checked in', byApp: true })
  return true
}

/** Something is due again (a receipt undone, a line added): it is no longer received. */
export async function reopenIfOutstanding(ctx: OrgCtx, poId: string): Promise<void> {
  const [po] = await ctx.tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, poId))
  if (!po || po.status !== 'received') return
  const lines = await loadLines(ctx.tx, po.id)
  if (!lines.some((l) => !lineIsDrop(po, l) && l.qtyReceived < l.quantity)) return
  const to: PoStatus = po.paidAt ? 'paid' : 'ordered'
  await ctx.tx.update(purchaseOrders).set({ status: to, receivedAt: null, updatedAt: new Date() }).where(eq(purchaseOrders.id, po.id))
  await recordEvent(ctx, po, { kind: 'stage', fromStage: 'received', toStage: to, detail: 'Back from Received — something on it is due again', byApp: true })
}

/** Undo one receipt exactly: its own stock movement reversed, its units due again. */
export async function undoReceipt(ctx: OrgCtx, po: PoRow, receipt: ReceiptRow, reason: string): Promise<void> {
  const [line] = await ctx.tx.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.id, receipt.poLineId)).for('update')
  const product = (await loadProductUnits(ctx.tx, [line!.productId])).get(line!.productId)!
  try {
    await reverseTransaction(ctx.tx, ctx.org.id, { transactionId: receipt.transactionId, reason })
  } catch (err) {
    if (err instanceof StockError && err.code === 'already_used') throw usedUp(product, po)
    if (!(err instanceof StockError && err.code === 'already_reversed')) throw err
  }
  await ctx.tx.delete(poLineReceipts).where(eq(poLineReceipts.id, receipt.id))
  await ctx.tx
    .update(purchaseOrderLines)
    .set({ qtyReceived: Math.max(0, line!.qtyReceived - receipt.quantity), receivedAt: null })
    .where(eq(purchaseOrderLines.id, line!.id))
  await recordEvent(ctx, po, { kind: 'received', detail: `Receipt undone: ${invDescribeQty(product, receipt.quantity, receipt.looseUnits)} of ${product.name} taken back off the shelf` })
}

export async function receiptsOf(tx: OrgTx, poId: string): Promise<ReceiptRow[]> {
  return tx.select().from(poLineReceipts).where(eq(poLineReceipts.poId, poId)).orderBy(asc(poLineReceipts.createdAt), asc(poLineReceipts.id))
}

/** Hand every receipt back (newest first). Refused, and nothing changes, if any of it has left the shelf. */
export async function undoAllReceipts(ctx: OrgCtx, po: PoRow, reason: string): Promise<number> {
  const receipts = (await receiptsOf(ctx.tx, po.id)).reverse()
  for (const r of receipts) await undoReceipt(ctx, po, r, reason)
  return receipts.length
}

/**
 * A line's cost basis changed (its price, or an adjustment on it) after some
 * of it was received: re-cost those receipts. A receipt whose stock is all
 * still on the shelf is handed back and received again at the new cost
 * (inventory has no service to re-price a layer). One received at no cost
 * whose stock has partly gone is filled in the way inventory fills blanks.
 * Anything else is refused: that stock left at the old cost.
 */
export async function recostLineReceipts(ctx: OrgCtx, po: PoRow, line: LineRow, product: ProductUnitsRow): Promise<number> {
  const receipts = await ctx.tx.select().from(poLineReceipts).where(eq(poLineReceipts.poLineId, line.id)).orderBy(asc(poLineReceipts.createdAt), asc(poLineReceipts.id))
  if (!receipts.length) return 0
  const basis = await lineBasis(ctx.tx, line, product)
  let at = 0
  let changed = 0
  for (const r of receipts) {
    const want = line.pricePending ? 0 : Math.max(0, poRangeCostCents(basis, at, r.quantity))
    at += r.quantity
    if (want === r.costCents) continue
    try {
      await reverseTransaction(ctx.tx, ctx.org.id, { transactionId: r.transactionId, reason: `Re-costed on ${poLabel(po)}` })
    } catch (err) {
      if (err instanceof StockError && err.code === 'already_used') {
        if (r.costCents === 0 && want > 0 && !line.pricePending) {
          await fillZeroCostLayers(ctx.tx, ctx.org.id, product.id, line.unitPriceCents)
          await ctx.tx.update(poLineReceipts).set({ costCents: want }).where(eq(poLineReceipts.id, r.id))
          changed++
          continue
        }
        throw new HttpError(
          409,
          'already_used',
          `Some of the ${product.name} received on ${poLabel(po)} has already left the shelf at its old cost, so this change can't reach it. Put the difference on the whole order instead.`
        )
      }
      throw err
    }
    const landed = await receiveStock(ctx.tx, ctx.org.id, {
      productId: product.id,
      locationId: r.locationId,
      quantity: r.quantity,
      totalCostCents: want,
      sourceKind: 'purchase_order',
      sourceId: line.id,
      sourceLabel: poLabel(po),
      supplierId: line.supplierId ?? po.supplierId,
      looseUnits: r.looseUnits
    })
    await ctx.tx
      .update(poLineReceipts)
      .set({ costCents: landed.costCents, transactionId: landed.transactionId, lotId: landed.lotId, serials: landed.serials })
      .where(eq(poLineReceipts.id, r.id))
    changed++
  }
  return changed
}

// ---------------------------------------------------------------------------
// Cost hiding
// ---------------------------------------------------------------------------

const MONEY_KEYS = new Set(['payments', 'adjustments', 'splitLabel', 'money'])

function strip(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(strip)
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      if (k.endsWith('Cents') || MONEY_KEYS.has(k)) continue
      out[k] = strip(v)
    }
    return out
  }
  return value
}

/** People without costs.view never receive a cost, a price, a payment or a total. */
export function forMoneyViewer<T>(ctx: Pick<OrgCtx, 'can'>, value: T): T {
  return ctx.can('costs.view') ? value : (strip(value) as T)
}

export const MONEY_EVENT_KINDS = new Set(['paid', 'unpaid', 'payment', 'payment_removed', 'price', 'freight', 'adjustment'])

export function requireCosts(ctx: OrgCtx): void {
  if (!ctx.can('costs.view')) throw new HttpError(403, 'forbidden', 'Seeing and changing what things cost needs the "See purchase costs" permission.')
}

// ---------------------------------------------------------------------------
// Small views
// ---------------------------------------------------------------------------

export function parcelView(p: typeof purchaseOrderParcels.$inferSelect) {
  return {
    id: p.id,
    trackingNumber: p.trackingNumber,
    carrier: p.carrier,
    carrierLabel: poCarrierLabel(p.carrier),
    service: p.service,
    labelCostCents: p.labelCostCents,
    trackingUrl: poTrackingUrl(p.carrier, p.trackingNumber)
  }
}

export function orderKind(po: PoRow, lines: LineRow[], products: Map<string, ProductUnitsRow>) {
  let here = 0
  let drop = 0
  for (const l of lines) {
    const p = products.get(l.productId)
    const units = p ? l.quantity / invUnitsPerStockUnit(p) : l.quantity
    if (lineIsDrop(po, l)) drop += units
    else here += units
  }
  const kind = poOrderKindOf(here, drop, !!po.dropContactId)
  return { kind, displayNumber: poDisplayNumber(poLabel(po), kind) }
}

