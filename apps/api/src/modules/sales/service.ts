import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm'
import {
  inventoryProducts,
  salesLineAllocations,
  salesOrderEvents,
  salesOrderLines,
  salesOrders,
  salesPayments,
  salesReturns,
  salesSettings,
  salesShipmentLines,
  salesShipments,
  salesStockMoves,
  stockLocations,
  type OrgTx
} from '@cfo/db'
import {
  SALES_CARD_FEE_BP,
  businessDateOf,
  businessToday,
  formatSeriesNumber,
  salesBoardColumn,
  salesBooksShortNote,
  salesCardFee,
  salesCoverageOf,
  salesDropUnitsOf,
  salesFirstShippedAt,
  salesFulfillmentStage,
  salesIsOnPackList,
  salesIsSettled,
  salesMoneyChip,
  salesNextStep,
  salesNextStepDetail,
  salesOrderKindOf,
  salesOverdueChip,
  salesOverdueState,
  salesOverdueWhy,
  salesOwed,
  salesPassesFilters,
  SALES_FILTERS,
  salesPackReadyMoves,
  salesPackReadyRefusal,
  salesPaidAction,
  salesPlacesOf,
  salesShipChip,
  salesShipSourceSummary,
  salesSlicesOf,
  salesStockUnitsOf,
  salesTermsChip,
  salesReadyBlockedReason,
  salesCloseOutWarning,
  salesCloseOutButtonTitle,
  salesTrackingUrl,
  salesValue,
  type SalesFacts
} from '@cfo/domain'
import type { OrgCtx } from '../../platform/orgRoute'
import { forbidden, notFound } from '../../platform/errors'
import { consumeStock, defaultLocationId, reverseTransaction, StockError } from '../inventory/stock'

export type OrderRow = typeof salesOrders.$inferSelect
export type LineRow = typeof salesOrderLines.$inferSelect
export type SplitRow = typeof salesLineAllocations.$inferSelect
export type MoveRow = typeof salesStockMoves.$inferSelect
export type PaymentRow = typeof salesPayments.$inferSelect
export type ParcelRow = typeof salesShipments.$inferSelect
export type ParcelLineRow = typeof salesShipmentLines.$inferSelect
export type ReturnRow = typeof salesReturns.$inferSelect

export interface LoadedOrder {
  order: OrderRow
  lines: LineRow[]
  splits: SplitRow[]
  moves: MoveRow[]
  payments: PaymentRow[]
  parcels: ParcelRow[]
  parcelLines: ParcelLineRow[]
}

/* ------------------------------------------------------------------------- */
/* WHO MAY SEE AND CHANGE AN ORDER                                            */
/* ------------------------------------------------------------------------- */

/** orders.view (or writing any order) sees every order; orders.writeOwn alone sees its own. */
export function seesAllOrders(ctx: Pick<OrgCtx, 'can'>): boolean {
  return ctx.can('orders.view') || ctx.can('orders.write') || ctx.can('payments.manage')
}

export function canWriteOrder(ctx: Pick<OrgCtx, 'can' | 'user'>, order: Pick<OrderRow, 'createdBy'>): boolean {
  if (ctx.can('orders.write')) return true
  return ctx.can('orders.writeOwn') && order.createdBy === ctx.user.id
}

export function canSeeOrder(ctx: Pick<OrgCtx, 'can' | 'user'>, order: Pick<OrderRow, 'createdBy'>): boolean {
  return seesAllOrders(ctx) || order.createdBy === ctx.user.id
}

/** The order, or 404 when it is not this person's to see; 403 when they may see but not change it. */
export async function requireOrder(ctx: OrgCtx, id: string, mode: 'view' | 'write' | 'pay' = 'view', lock = false): Promise<OrderRow> {
  const q = ctx.tx.select().from(salesOrders).where(eq(salesOrders.id, id))
  const [o] = lock ? await q.for('update') : await q
  if (!o || !canSeeOrder(ctx, o)) throw notFound('That order')
  if (mode === 'write' && !canWriteOrder(ctx, o)) throw forbidden('You can change only the orders you wrote.')
  if (mode === 'pay' && !ctx.can('payments.manage')) throw forbidden('Recording payments needs the payments permission.')
  return o
}

/* ------------------------------------------------------------------------- */
/* LOADING                                                                    */
/* ------------------------------------------------------------------------- */

export async function loadChildren(tx: OrgTx, orders: OrderRow[]): Promise<LoadedOrder[]> {
  if (orders.length === 0) return []
  const ids = orders.map((o) => o.id)
  // One connection per transaction: these run one after another, never in parallel.
  const lines = await tx.select().from(salesOrderLines).where(inArray(salesOrderLines.orderId, ids)).orderBy(asc(salesOrderLines.position))
  const splits = await tx.select().from(salesLineAllocations).where(inArray(salesLineAllocations.orderId, ids)).orderBy(asc(salesLineAllocations.position))
  const moves = await tx.select().from(salesStockMoves).where(inArray(salesStockMoves.orderId, ids))
  const payments = await tx.select().from(salesPayments).where(inArray(salesPayments.orderId, ids)).orderBy(asc(salesPayments.createdAt))
  const parcels = await tx.select().from(salesShipments).where(inArray(salesShipments.orderId, ids)).orderBy(asc(salesShipments.position), asc(salesShipments.createdAt))
  const parcelLines = await tx.select().from(salesShipmentLines).where(inArray(salesShipmentLines.orderId, ids))
  const by = <T extends { orderId: string }>(rows: T[]) => {
    const m = new Map<string, T[]>()
    for (const r of rows) m.set(r.orderId, [...(m.get(r.orderId) ?? []), r])
    return m
  }
  const L = by(lines)
  const S = by(splits)
  const M = by(moves)
  const P = by(payments)
  const R = by(parcels)
  const RL = by(parcelLines)
  return orders.map((order) => ({
    order,
    lines: L.get(order.id) ?? [],
    splits: S.get(order.id) ?? [],
    moves: M.get(order.id) ?? [],
    payments: P.get(order.id) ?? [],
    parcels: R.get(order.id) ?? [],
    parcelLines: RL.get(order.id) ?? []
  }))
}

export async function loadOrder(tx: OrgTx, order: OrderRow): Promise<LoadedOrder> {
  const [o] = await loadChildren(tx, [order])
  return o!
}

/** A line with its splits, in the shape the domain reads. */
export function lineShape(l: LineRow, splits: SplitRow[]) {
  return {
    ...l,
    splits: splits
      .filter((s) => s.lineId === l.id)
      .map((s) => ({ quantity: s.quantity, source: s.source as 'stock' | 'dropship' | 'service', locationId: s.locationId, supplierName: s.supplierName, supplierId: s.supplierId, sourcePoId: s.sourcePoId }))
  }
}

export function factsOf(o: LoadedOrder): SalesFacts & { paidCents: number; totalCents: number; allowCard: boolean; cardFeeBp: number | null } {
  const shapes = o.lines.map((l) => lineShape(l, o.splits))
  const stockUnits = shapes.reduce((n, l) => n + salesStockUnitsOf(l), 0)
  const dropshipUnits = shapes.reduce((n, l) => n + salesDropUnitsOf(l), 0)
  const drawnUnits = o.moves.reduce((n, m) => n + m.quantity, 0)
  const flat = shapes.flatMap((l) => salesSlicesOf(l).map((s) => ({ ...s, hasProduct: !!l.productId })))
  const shelfLines = shapes
    .filter((l) => !!l.productId)
    .map((l) => ({ lineId: l.id, quantity: salesSlicesOf(l).filter((s) => s.source === 'stock').reduce((n, s) => n + s.quantity, 0) }))
    .filter((l) => l.quantity > 0)
  return {
    status: o.order.status,
    paymentTiming: o.order.paymentTiming,
    paidAt: o.order.paidAt,
    paidCents: o.payments.reduce((n, p) => n + p.amountCents, 0),
    totalCents: o.order.totalCents,
    allowCard: o.order.allowCard,
    cardFeeBp: o.order.cardFeeBp,
    stockUnits,
    drawnUnits,
    dropshipUnits,
    itemsInHandAt: o.order.itemsInHandAt,
    forceReadyAt: o.order.forceReadyAt,
    shippingDoneAt: o.order.shippingDoneAt,
    packReadyAt: o.order.packReadyAt,
    places: salesPlacesOf(flat),
    shelfLines,
    parcels: o.parcels.map((p) => ({
      carrier: p.carrier,
      trackingNumber: p.trackingNumber,
      shipsFrom: p.shipsFrom,
      shippedAt: p.shippedAt,
      lines: o.parcelLines.filter((x) => x.shipmentId === p.id).map((x) => ({ lineId: x.lineId, quantity: x.quantity }))
    }))
  }
}

/* ------------------------------------------------------------------------- */
/* WHAT A PERSON IS SHOWN                                                     */
/* ------------------------------------------------------------------------- */

const COST_KEYS = new Set(['costCents', 'profitCents', 'marginBp', 'unitCostCents', 'lots', 'costOutCents', 'cogsCents'])

/** Cost and profit never leave the server for somebody without costs.view. */
export function withoutSalesCosts<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => withoutSalesCosts(v)) as T
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (COST_KEYS.has(k)) continue
      out[k] = withoutSalesCosts(v)
    }
    return out as T
  }
  return value
}

export function forSalesViewer<T>(ctx: Pick<OrgCtx, 'can'>, value: T): T {
  return ctx.can('costs.view') ? value : withoutSalesCosts(value)
}

export const orderLabel = (o: Pick<OrderRow, 'number'>) => formatSeriesNumber('sales_order', o.number)
export const invoiceLabel = (o: Pick<OrderRow, 'invoiceNumber'>) => (o.invoiceNumber === null ? null : formatSeriesNumber('invoice', o.invoiceNumber))

/** The card / list shape: the order plus every derived fact a screen needs. */
export function orderSummary(ctx: OrgCtx, o: LoadedOrder, cardFeeFallbackBp: number, now = Date.now()) {
  const f = factsOf(o)
  const zone = ctx.org.timeZone
  const today = businessToday(zone, now)
  const first = salesFirstShippedAt(f)
  const money = { ...f, cardFeeBp: o.order.allowCard ? (o.order.cardFeeBp ?? cardFeeFallbackBp) : null }
  const overdue = salesOverdueState({ ...money, invoiceDate: o.order.invoiceDate, dueDate: o.order.dueDate, firstShippedDay: first === null ? null : businessDateOf(first, zone) }, today)
  const coverage = salesCoverageOf(f)
  const column = salesBoardColumn(f)
  const costCents = o.moves.reduce((n, m) => n + m.costCents, 0)
  const tracked = o.parcels.find((p) => (p.trackingNumber ?? '').trim())
  return {
    id: o.order.id,
    number: o.order.number,
    label: orderLabel(o.order),
    invoiceNumber: invoiceLabel(o.order),
    customerId: o.order.customerId,
    customerName: o.order.customerName,
    email: o.order.email,
    status: o.order.status,
    column,
    invoiceDate: o.order.invoiceDate,
    dueDate: o.order.dueDate,
    terms: o.order.terms,
    paymentTiming: o.order.paymentTiming,
    paidUpFront: o.order.paidUpFront,
    paidAt: o.order.paidAt,
    memo: o.order.memo,
    createdBy: o.order.createdBy,
    createdByName: o.order.createdByName,
    kind: salesOrderKindOf(o.lines.map((l) => lineShape(l, o.splits))),
    lineCount: o.lines.length,
    itemsText: o.lines.map((l) => `${l.quantity} × ${l.item}`).join(', '),
    totalCents: o.order.totalCents,
    cardFeeCents: salesCardFee(money, cardFeeFallbackBp),
    chargeTotalCents: salesValue({ ...money, status: 'draft' }),
    paidCents: f.paidCents,
    owedCents: salesOwed(money),
    costCents,
    profitCents: o.order.totalCents - costCents,
    chips: [salesMoneyChip(money), salesShipChip(f), salesTermsChip({ paymentTiming: o.order.paymentTiming, paidUpFront: o.order.paidUpFront })],
    overdue: { kind: overdue.kind, chip: salesOverdueChip(overdue), why: salesOverdueWhy(overdue) },
    stage: salesFulfillmentStage(f),
    nextStep: salesNextStep(f),
    nextStepDetail: salesNextStepDetail(f),
    booksShortNote: salesBooksShortNote(f),
    readyBlocked: salesReadyBlockedReason(f),
    stockUnits: f.stockUnits,
    drawnUnits: f.drawnUnits,
    dropshipUnits: f.dropshipUnits,
    itemsInHandAt: o.order.itemsInHandAt,
    forceReadyAt: o.order.forceReadyAt,
    shippingDoneAt: o.order.shippingDoneAt,
    buyerLabelAt: o.order.buyerLabelAt,
    packReadyAt: o.order.packReadyAt,
    onPackList: salesIsOnPackList(f),
    packReadyRefusal: salesPackReadyRefusal(f),
    packReadyMoves: salesPackReadyMoves(f),
    coverage: { ...coverage, summary: salesShipSourceSummary(coverage), closeOutWarning: salesCloseOutWarning(coverage), closeOutTitle: salesCloseOutButtonTitle(coverage) },
    places: f.places,
    parcelCount: o.parcels.length,
    tracking: tracked ? { carrier: tracked.carrier, number: tracked.trackingNumber, url: salesTrackingUrl(tracked.carrier, tracked.trackingNumber) } : null,
    paidAction: salesPaidAction(o.order),
    settled: salesIsSettled(f, now),
    lastRemindedAt: o.order.lastRemindedAt,
    sourcePoId: o.order.sourcePoId,
    filters: SALES_FILTERS.map((x) => x.id).filter((id) =>
      salesPassesFilters({ ...money, readyToPack: salesIsOnPackList(f), overdue: overdue.kind === 'overdue', sourcePoId: o.order.sourcePoId }, new Set([id]))
    ),
    updatedAt: o.order.updatedAt
  }
}

/* ------------------------------------------------------------------------- */
/* SETTINGS, EVENTS                                                           */
/* ------------------------------------------------------------------------- */

export async function getSettings(tx: OrgTx): Promise<{ paymentInstructions: string | null; cardFeeBp: number }> {
  const [s] = await tx.select().from(salesSettings).limit(1)
  return { paymentInstructions: s?.paymentInstructions ?? null, cardFeeBp: s?.cardFeeBp ?? SALES_CARD_FEE_BP }
}

export interface Actor {
  orgId: string
  userId: string | null
  name: string | null
}

export const actorOf = (ctx: OrgCtx): Actor => ({ orgId: ctx.org.id, userId: ctx.user.id, name: ctx.user.name ?? null })

export async function addEvent(tx: OrgTx, actor: Actor, orderId: string, kind: string, detail: string | null, stages: { from?: string | null; to?: string | null } = {}, orderKind: 'so' | 'cons' = 'so'): Promise<void> {
  await tx.insert(salesOrderEvents).values({ orgId: actor.orgId, orderKind, orderId, kind, detail, fromStage: stages.from ?? null, toStage: stages.to ?? null, actorId: actor.userId, actorName: actor.name })
}

export async function touchOrder(tx: OrgTx, id: string, set: Partial<typeof salesOrders.$inferInsert> = {}): Promise<void> {
  await tx.update(salesOrders).set({ ...set, updatedAt: new Date() }).where(eq(salesOrders.id, id))
}

/* ------------------------------------------------------------------------- */
/* STOCK                                                                      */
/* ------------------------------------------------------------------------- */

/*
 * WHILE AN ORDER MOVES ITS OWN STOCK, the fill hook stands aside: releasing a
 * slice puts units back on a shelf, inventory calls every landed hook, and the
 * hook must not hand those units to some order halfway through this save. The
 * flag is transaction-local, so it cannot leak to another request.
 */
async function setBusy(tx: OrgTx, on: boolean): Promise<void> {
  await tx.execute(sql`select set_config('cfo.sales_stock_busy', ${on ? '1' : ''}, true)`)
}

async function firstValue(tx: OrgTx, q: ReturnType<typeof sql>): Promise<string | null> {
  const res = (await tx.execute(q)) as unknown as { rows?: Array<{ v: string | null }> } | Array<{ v: string | null }>
  const rows = Array.isArray(res) ? res : (res.rows ?? [])
  return rows[0]?.v ?? null
}

async function isBusy(tx: OrgTx): Promise<boolean> {
  return (await firstValue(tx, sql`select current_setting('cfo.sales_stock_busy', true) as v`)) === '1'
}

/** The name inventory stamped on this transaction (stampActor), for events written by the fill hook. */
export async function stampedActorName(tx: OrgTx): Promise<string | null> {
  return firstValue(tx, sql`select nullif(current_setting('cfo.actor_name', true), '') as v`)
}

interface Want {
  lineId: string
  productId: string
  locationId: string
  units: number
}

const keyOf = (w: { lineId: string | null; productId: string; locationId: string }) => `${w.lineId}|${w.productId}|${w.locationId}`

async function desiredStock(tx: OrgTx, o: LoadedOrder, fallbackLoc: () => Promise<string>): Promise<Map<string, Want>> {
  const want = new Map<string, Want>()
  if (o.order.status === 'void') return want
  for (const l of o.lines) {
    if (!l.productId) continue
    for (const s of salesSlicesOf(lineShape(l, o.splits))) {
      if (s.source !== 'stock' || s.quantity <= 0) continue
      const locationId = s.locationId ?? o.order.locationId ?? (await fallbackLoc())
      const w = { lineId: l.id, productId: l.productId, locationId, units: s.quantity * Math.max(1, l.unitsPer) }
      const k = keyOf(w)
      const had = want.get(k)
      if (had) had.units += w.units
      else want.set(k, w)
    }
  }
  return want
}

async function releaseMoves(tx: OrgTx, orgId: string, moves: MoveRow[], reason: string): Promise<void> {
  for (const m of moves) {
    if (m.transactionId) {
      try {
        await reverseTransaction(tx, orgId, { transactionId: m.transactionId, reason })
      } catch (e) {
        if (!(e instanceof StockError && (e.code === 'already_reversed' || e.code === 'not_reversible'))) throw e
      }
    }
    await tx.delete(salesStockMoves).where(eq(salesStockMoves.id, m.id))
  }
}

async function takeFor(tx: OrgTx, actor: Actor, order: OrderRow, w: Want, units: number, reason: string): Promise<number> {
  const res = await consumeStock(tx, actor.orgId, {
    productId: w.productId,
    locationId: w.locationId,
    quantity: units,
    sourceKind: 'sales_order',
    sourceId: order.id,
    reason,
    ifShort: 'take_available',
    type: 'sale',
    counterparty: order.customerName,
    contactId: order.customerId
  })
  if (res.transactionId && res.quantity > 0) {
    await tx.insert(salesStockMoves).values({
      orgId: actor.orgId,
      orderId: order.id,
      lineId: w.lineId,
      productId: w.productId,
      locationId: res.locationId,
      quantity: res.quantity,
      costCents: res.costCents,
      transactionId: res.transactionId,
      lots: res.lots
    })
  }
  return res.quantity
}

/**
 * Bring what the order has taken off the shelves in line with what it sells:
 * a slice that shrank or went is released (an exact reversal) and taken again;
 * a slice short of stock takes whatever is there now and waits for the rest.
 * Released units then go to the oldest order waiting for them.
 */
export async function syncOrderStock(tx: OrgTx, actor: Actor, orderId: string, opts: { retake?: boolean } = {}): Promise<{ released: number; taken: number }> {
  const [order] = await tx.select().from(salesOrders).where(eq(salesOrders.id, orderId))
  if (!order) return { released: 0, taken: 0 }
  const o = await loadOrder(tx, order)
  let fallback: string | null = null
  const fallbackLoc = async () => (fallback ??= await defaultLocationId(tx, actor.orgId))
  const want = await desiredStock(tx, o, fallbackLoc)
  const taken = new Map<string, MoveRow[]>()
  for (const m of o.moves) taken.set(keyOf(m), [...(taken.get(keyOf(m)) ?? []), m])
  const label = orderLabel(order)
  const freed: Array<{ productId: string; locationId: string }> = []
  let released = 0
  let took = 0
  await setBusy(tx, true)
  try {
    for (const [k, moves] of taken) {
      const had = moves.reduce((n, m) => n + m.quantity, 0)
      const need = want.get(k)?.units ?? 0
      if (need < had || (opts.retake && need > had)) {
        await releaseMoves(tx, actor.orgId, moves, order.status === 'void' ? `${label} voided` : `${label} changed`)
        released += had
        taken.set(k, [])
        if (need < had) freed.push({ productId: moves[0]!.productId, locationId: moves[0]!.locationId })
      }
    }
    for (const [k, w] of want) {
      const had = (taken.get(k) ?? []).reduce((n, m) => n + m.quantity, 0)
      if (w.units > had) took += await takeFor(tx, actor, order, w, w.units - had, `Sold on ${label} to ${order.customerName}`)
    }
  } finally {
    await setBusy(tx, false)
  }
  for (const f of freed) await fillWaitingOrders(tx, actor, f.productId, f.locationId)
  return { released, taken: took }
}

/** Release everything the order took (void, delete). */
export async function releaseAllStock(tx: OrgTx, actor: Actor, orderId: string, reason: string): Promise<void> {
  const moves = await tx.select().from(salesStockMoves).where(eq(salesStockMoves.orderId, orderId))
  await setBusy(tx, true)
  try {
    await releaseMoves(tx, actor.orgId, moves, reason)
  } finally {
    await setBusy(tx, false)
  }
  const seen = new Set<string>()
  for (const m of moves) {
    const k = `${m.productId}|${m.locationId}`
    if (seen.has(k)) continue
    seen.add(k)
    await fillWaitingOrders(tx, actor, m.productId, m.locationId)
  }
}

/**
 * Stock just landed on a shelf: hand it to the orders waiting for it, oldest
 * invoice date first. Finished (settled) orders are skipped.
 */
export async function fillWaitingOrders(tx: OrgTx, actor: Actor, productId: string, locationId: string): Promise<void> {
  if (await isBusy(tx)) return
  const lineRows = await tx
    .select({ orderId: salesOrderLines.orderId })
    .from(salesOrderLines)
    .innerJoin(salesOrders, eq(salesOrders.id, salesOrderLines.orderId))
    .where(and(eq(salesOrderLines.productId, productId), ne(salesOrders.status, 'void')))
  const ids = [...new Set(lineRows.map((r) => r.orderId))]
  if (ids.length === 0) return
  const orders = await tx.select().from(salesOrders).where(inArray(salesOrders.id, ids)).orderBy(asc(salesOrders.invoiceDate), asc(salesOrders.number))
  const loaded = await loadChildren(tx, orders)
  let fallback: string | null = null
  const fallbackLoc = async () => (fallback ??= await defaultLocationId(tx, actor.orgId))
  const [loc] = await tx.select({ name: stockLocations.name }).from(stockLocations).where(eq(stockLocations.id, locationId))
  const [prod] = await tx.select({ name: inventoryProducts.name }).from(inventoryProducts).where(eq(inventoryProducts.id, productId))
  await setBusy(tx, true)
  try {
    for (const o of loaded) {
      if (salesIsSettled(factsOf(o))) continue
      const want = await desiredStock(tx, o, fallbackLoc)
      let filled = 0
      for (const w of want.values()) {
        if (w.productId !== productId || w.locationId !== locationId) continue
        const had = o.moves.filter((m) => keyOf(m) === keyOf(w)).reduce((n, m) => n + m.quantity, 0)
        if (w.units <= had) continue
        filled += await takeFor(tx, actor, o.order, w, w.units - had, `Sold on ${orderLabel(o.order)} to ${o.order.customerName}`)
      }
      if (filled > 0) {
        await addEvent(
          tx,
          actor,
          o.order.id,
          'stock_filled',
          `${filled} of ${prod?.name ?? 'the product'} came off ${loc?.name ?? 'the shelf'}: they landed there after this order was written, and the order had been waiting for them.`
        )
        await touchOrder(tx, o.order.id)
      }
    }
  } finally {
    await setBusy(tx, false)
  }
}
