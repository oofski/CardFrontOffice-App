import { and, asc, eq, gt, inArray, sql } from 'drizzle-orm'
import {
  invArrivalLoose,
  invAvgStockUnitCost,
  invBoxesPerCase,
  invDescribeQty,
  invNormalLoose,
  invPlanFormTake,
  invProrateCents,
  invReconcileForms,
  invSliceCost,
  invTracksLoose,
  invUnitsPerStockUnit,
  invValidatePicks,
  newId,
  type InvLotPick,
  type InvLotSource
} from '@cfo/domain'
import { inventoryLots, inventoryProducts, inventoryStock, inventoryTransactions, inventoryTxnLots, stockLocations, type OrgTx } from '@cfo/db'
import { HttpError, notFound } from '../../platform/errors'
import { assignSerials, dropLotSerials, mintSerialsForLot, relocateSerials, restoreSerials } from './serials'

/**
 * THE STOCK SERVICES: the one place stock and its cost move. Ported from RM's
 * db/lots.ts and db/inventory.ts. Read CONTRACT.md beside this file.
 *
 * Every function takes the route's (or job's) `tx`, already scoped to one
 * workspace by withOrg, and that workspace's id. Every movement:
 *
 *   - locks the shelf's stock row first, so two people taking the last box at
 *     once cannot both have it;
 *   - moves FIFO cost layers (oldest first; sealed cases and loose boxes kept
 *     apart, see invPlanFormTake), never a count times an average;
 *   - writes a ledger row in inventory_transactions and the exact layers it
 *     touched in inventory_txn_lots, so it can be reversed exactly;
 *   - keeps Σ layers == the shelf count, and the product's average cost.
 *
 * Callers do their own ctx.audit. Quantities are UNITS (boxes for a case
 * product with boxes per case, otherwise the stock unit). Money is cents.
 */

export class StockError extends HttpError {
  constructor(message: string, code = 'stock_conflict', details?: Record<string, unknown>) {
    super(409, code, message, details)
  }
}

const ACTOR = sql`nullif(current_setting('app.user_id', true), '')::uuid`
export const ACTOR_NAME = sql`nullif(current_setting('cfo.actor_name', true), '')`

/**
 * Record the person's name for the history rows this request writes. Call it
 * once at the top of a handler (`await stampActor(ctx.tx, ctx.user.name)`);
 * without it the history says "Someone". Module code never reads the
 * platform's user table, so the name is written down at the time.
 */
export async function stampActor(tx: OrgTx, name: string | null | undefined): Promise<void> {
  await tx.execute(sql`select set_config('cfo.actor_name', ${String(name ?? '').slice(0, 200)}, true)`)
}

export interface StockProduct {
  id: string
  name: string
  unitType: string
  boxesPerCase: number | null
  packsPerBox: number | null
  avgCostCents: number
}

export interface LotSlice {
  lotId: string
  quantity: number
  /** Cost of the units this slice took, exactly. */
  costCents: number
  /** Cost of one unit of the layer, to the cent (display). */
  unitCostCents: number
  looseUnits: number | null
}

/** What a waiting sale does when units land on a shelf. Registered by the module that has waiting sales. */
export type StockLandedHook = (tx: OrgTx, orgId: string, landed: { productId: string; locationId: string; sourceKind: string; sourceId: string | null }) => Promise<void>
const landedHooks: StockLandedHook[] = []

/**
 * Register a hook run after units land on a shelf (a receipt, found stock, a
 * transfer in, a reversal that puts stock back). NOT after a stock count. A
 * hook failure is swallowed (inside a savepoint): the stock is on the shelf
 * either way, as in RM.
 */
export function onStockLanded(fn: StockLandedHook): void {
  if (!landedHooks.includes(fn)) landedHooks.push(fn)
}

async function stockLanded(tx: OrgTx, orgId: string, landed: { productId: string; locationId: string; sourceKind: string; sourceId: string | null }): Promise<void> {
  for (const hook of landedHooks) {
    try {
      await tx.transaction(async (sp) => hook(sp as unknown as OrgTx, orgId, landed))
    } catch {
      /* the arrival stands; see onStockLanded */
    }
  }
}

// ---------------------------------------------------------------------------
// Lookups
// ---------------------------------------------------------------------------

export async function getStockProduct(tx: OrgTx, productId: string): Promise<StockProduct> {
  const [p] = await tx
    .select({
      id: inventoryProducts.id,
      name: inventoryProducts.name,
      unitType: inventoryProducts.unitType,
      boxesPerCase: inventoryProducts.boxesPerCase,
      packsPerBox: inventoryProducts.packsPerBox,
      avgCostCents: inventoryProducts.avgCostCents
    })
    .from(inventoryProducts)
    .where(eq(inventoryProducts.id, productId))
  if (!p) throw notFound('That product')
  return p
}

/**
 * The workspace's default stock location: pinned first, then by position. A
 * workspace with none gets "Main" the first time stock moves.
 */
export async function defaultLocationId(tx: OrgTx, orgId: string): Promise<string> {
  const [loc] = await tx
    .select({ id: stockLocations.id })
    .from(stockLocations)
    .where(eq(stockLocations.retired, false))
    .orderBy(sql`${stockLocations.pinned} desc`, asc(stockLocations.position), asc(stockLocations.createdAt))
    .limit(1)
  if (loc) return loc.id
  const [made] = await tx
    .insert(stockLocations)
    .values({ orgId, name: 'Main', pinned: true, createdBy: ACTOR })
    .onConflictDoNothing()
    .returning({ id: stockLocations.id })
  if (made) return made.id
  const [again] = await tx.select({ id: stockLocations.id }).from(stockLocations).where(sql`lower(${stockLocations.name}) = 'main'`)
  return again!.id
}

async function resolveLocation(tx: OrgTx, orgId: string, locationId: string | null | undefined, opts: { allowRetired?: boolean } = {}): Promise<{ id: string; name: string }> {
  if (!locationId) {
    const id = await defaultLocationId(tx, orgId)
    const [l] = await tx.select({ id: stockLocations.id, name: stockLocations.name }).from(stockLocations).where(eq(stockLocations.id, id))
    return l!
  }
  const [l] = await tx.select({ id: stockLocations.id, name: stockLocations.name, retired: stockLocations.retired }).from(stockLocations).where(eq(stockLocations.id, locationId))
  if (!l) throw notFound('That stock location')
  if (l.retired && !opts.allowRetired) throw new StockError(`${l.name} is retired. Bring it back before moving stock onto it.`, 'location_retired')
  return { id: l.id, name: l.name }
}

/** Lock the shelf row (creating it at zero), so movements on one shelf queue behind each other. */
async function lockShelf(tx: OrgTx, orgId: string, productId: string, locationId: string): Promise<{ quantity: number; looseUnits: number }> {
  await tx.insert(inventoryStock).values({ orgId, productId, locationId, quantity: 0, looseUnits: 0 }).onConflictDoNothing()
  const [row] = await tx
    .select({ quantity: inventoryStock.quantity, looseUnits: inventoryStock.looseUnits })
    .from(inventoryStock)
    .where(and(eq(inventoryStock.productId, productId), eq(inventoryStock.locationId, locationId)))
    .for('update')
  return row ?? { quantity: 0, looseUnits: 0 }
}

interface OpenLot {
  id: string
  qtyRemaining: number
  costRemainingCents: number
  looseUnits: number | null
  receivedAt: Date
  sourceLabel: string | null
  vendor: string | null
  source: string
}

async function openLots(tx: OrgTx, productId: string, locationId: string, lock: boolean): Promise<OpenLot[]> {
  const q = tx
    .select({
      id: inventoryLots.id,
      qtyRemaining: inventoryLots.qtyRemaining,
      costRemainingCents: inventoryLots.costRemainingCents,
      looseUnits: inventoryLots.looseUnits,
      receivedAt: inventoryLots.receivedAt,
      sourceLabel: inventoryLots.sourceLabel,
      vendor: inventoryLots.vendor,
      source: inventoryLots.source
    })
    .from(inventoryLots)
    .where(and(eq(inventoryLots.productId, productId), eq(inventoryLots.locationId, locationId), gt(inventoryLots.qtyRemaining, 0)))
    .orderBy(asc(inventoryLots.receivedAt), asc(inventoryLots.id))
  return lock ? q.for('update') : q
}

/** The open cost layers on one shelf, oldest first: what the "which cost layer" picker shows. */
export async function listOpenLots(tx: OrgTx, productId: string, locationId: string): Promise<Array<OpenLot & { unitCostCents: number }>> {
  const lots = await openLots(tx, productId, locationId, false)
  return lots.map((l) => ({ ...l, unitCostCents: l.qtyRemaining ? Math.round(l.costRemainingCents / l.qtyRemaining) : 0 }))
}

/** Rewrite the shelf row from its layers (the cache), and the product's average cost. */
async function settleShelf(tx: OrgTx, product: StockProduct, locationId: string): Promise<{ quantity: number; looseUnits: number }> {
  const [sum] = await tx
    .select({
      q: sql<number>`coalesce(sum(${inventoryLots.qtyRemaining}), 0)::int`,
      l: sql<number>`coalesce(sum(coalesce(${inventoryLots.looseUnits}, 0)), 0)::int`
    })
    .from(inventoryLots)
    .where(and(eq(inventoryLots.productId, product.id), eq(inventoryLots.locationId, locationId), gt(inventoryLots.qtyRemaining, 0)))
  const quantity = sum?.q ?? 0
  const looseUnits = invTracksLoose(product) ? (sum?.l ?? 0) : 0
  await tx
    .update(inventoryStock)
    .set({ quantity, looseUnits, updatedAt: new Date() })
    .where(and(eq(inventoryStock.productId, product.id), eq(inventoryStock.locationId, locationId)))
  await syncAvgCost(tx, product)
  return { quantity, looseUnits }
}

/** The product's average cost per stock unit, worked out from the layers on hand. Kept as it was when nothing is on hand. */
async function syncAvgCost(tx: OrgTx, product: StockProduct): Promise<void> {
  const [sum] = await tx
    .select({ q: sql<number>`coalesce(sum(${inventoryLots.qtyRemaining}), 0)::int`, c: sql<string>`coalesce(sum(${inventoryLots.costRemainingCents}), 0)::text` })
    .from(inventoryLots)
    .where(and(eq(inventoryLots.productId, product.id), gt(inventoryLots.qtyRemaining, 0)))
  const units = sum?.q ?? 0
  if (units <= 0) return
  const avg = invAvgStockUnitCost(product, Number(sum?.c ?? 0), units)
  if (avg !== product.avgCostCents) {
    await tx.update(inventoryProducts).set({ avgCostCents: avg }).where(eq(inventoryProducts.id, product.id))
    product.avgCostCents = avg
  }
}

function positiveUnits(n: unknown, what = 'Quantity'): number {
  const v = Number(n)
  if (!Number.isInteger(v) || v <= 0) throw new StockError(`${what} must be a whole number of at least 1.`, 'invalid_quantity')
  return v
}

async function insertTxn(
  tx: OrgTx,
  orgId: string,
  row: {
    productId: string
    locationId: string | null
    type: string
    quantityChange: number
    looseChange?: number | null
    costCents?: number | null
    unitPriceCents?: number | null
    counterparty?: string | null
    contactId?: string | null
    sourceKind?: string | null
    sourceId?: string | null
    reason?: string | null
    groupId?: string | null
    reversesId?: string | null
  }
): Promise<string> {
  const id = newId()
  await tx.insert(inventoryTransactions).values({
    id,
    orgId,
    productId: row.productId,
    locationId: row.locationId,
    type: row.type,
    quantityChange: row.quantityChange,
    looseChange: row.looseChange ?? null,
    costCents: row.costCents ?? null,
    unitPriceCents: row.unitPriceCents ?? null,
    counterparty: row.counterparty ?? null,
    contactId: row.contactId ?? null,
    sourceKind: row.sourceKind ?? null,
    sourceId: row.sourceId ?? null,
    reason: row.reason ?? null,
    groupId: row.groupId ?? null,
    reversesId: row.reversesId ?? null,
    actorId: ACTOR,
    actorName: ACTOR_NAME
  })
  return id
}

async function recordSlices(tx: OrgTx, orgId: string, txnId: string, slices: LotSlice[], picked: boolean): Promise<void> {
  if (!slices.length) return
  await tx.insert(inventoryTxnLots).values(
    slices.map((s) => ({ orgId, txnId, lotId: s.lotId, quantity: s.quantity, costCents: s.costCents, looseUnits: s.looseUnits, picked }))
  )
}

// ---------------------------------------------------------------------------
// Layers: open one, take from them, put back
// ---------------------------------------------------------------------------

async function createLot(
  tx: OrgTx,
  orgId: string,
  product: StockProduct,
  args: {
    locationId: string
    units: number
    costCents: number
    receivedAt?: Date
    source: InvLotSource
    sourceKind?: string | null
    sourceId?: string | null
    sourceLabel?: string | null
    vendor?: string | null
    supplierId?: string | null
    note?: string | null
    looseUnits?: number | null
  }
): Promise<{ lotId: string; looseUnits: number | null }> {
  const per = invTracksLoose(product) ? invBoxesPerCase(product) : 0
  const loose = per ? invArrivalLoose(args.units, args.looseUnits ?? null, per) : null
  const id = newId()
  await tx.insert(inventoryLots).values({
    id,
    orgId,
    productId: product.id,
    locationId: args.locationId,
    qtyReceived: args.units,
    qtyRemaining: args.units,
    costReceivedCents: Math.max(0, args.costCents),
    costRemainingCents: Math.max(0, args.costCents),
    looseUnits: loose,
    receivedAt: args.receivedAt ?? new Date(),
    source: args.source,
    sourceKind: args.sourceKind ?? null,
    sourceId: args.sourceId ?? null,
    sourceLabel: args.sourceLabel ?? null,
    vendor: (args.vendor ?? '').trim() || null,
    supplierId: args.supplierId ?? null,
    note: args.note ?? null
  })
  return { lotId: id, looseUnits: loose }
}

/**
 * Take `units` off a shelf's layers: the ones a person picked, or oldest first
 * with sealed cases and loose boxes kept apart. Returns the slices and what
 * the layers could not cover.
 */
async function takeFromLots(tx: OrgTx, product: StockProduct, locationId: string, units: number, picks: InvLotPick[] | null): Promise<{ slices: LotSlice[]; short: number }> {
  const lots = await openLots(tx, product.id, locationId, true)
  const per = invTracksLoose(product) ? invBoxesPerCase(product) : 0
  const layer = (l: OpenLot) => ({ id: l.id, boxes: l.qtyRemaining, loose: per ? invNormalLoose(l.qtyRemaining, l.looseUnits, per) : 0 })
  const takes: Array<{ id: string; boxes: number; looseBoxes: number; looseAfter: number }> = []
  let short = 0
  if (picks && picks.length) {
    const problem = invValidatePicks(
      lots.map((l) => ({ id: l.id, qtyRemaining: l.qtyRemaining, costRemainingCents: l.costRemainingCents, receivedAt: l.receivedAt.toISOString(), sourceLabel: l.sourceLabel, vendor: l.vendor })),
      picks,
      units
    )
    if (problem) throw new StockError(problem, 'bad_lot_picks')
    for (const p of picks) {
      if (p.quantity <= 0) continue
      const l = lots.find((x) => x.id === p.lotId)!
      const plan = invPlanFormTake([layer(l)], per, p.quantity)
      for (const t of plan.takes) takes.push({ ...t, looseAfter: plan.after[0]?.loose ?? 0 })
    }
  } else {
    const plan = invPlanFormTake(lots.map(layer), per, units)
    for (const t of plan.takes) takes.push({ ...t, looseAfter: plan.after.find((a) => a.id === t.id)?.loose ?? 0 })
    short = plan.short
  }
  const slices: LotSlice[] = []
  for (const t of takes) {
    const l = lots.find((x) => x.id === t.id)!
    const cost = invSliceCost(l.costRemainingCents, l.qtyRemaining, t.boxes)
    const left = l.qtyRemaining - t.boxes
    await tx
      .update(inventoryLots)
      .set({ qtyRemaining: left, costRemainingCents: l.costRemainingCents - cost, looseUnits: per ? invNormalLoose(left, t.looseAfter, per) : l.looseUnits })
      .where(eq(inventoryLots.id, l.id))
    slices.push({ lotId: l.id, quantity: t.boxes, costCents: cost, unitCostCents: Math.round(cost / t.boxes), looseUnits: per ? t.looseBoxes : null })
  }
  return { slices, short }
}

/** Put slices back on the exact layers they came off (a reversal). */
async function restoreSlices(tx: OrgTx, product: StockProduct, slices: Array<{ lotId: string; quantity: number; costCents: number; looseUnits: number | null }>): Promise<void> {
  const per = invTracksLoose(product) ? invBoxesPerCase(product) : 0
  for (const s of slices) {
    const [l] = await tx.select().from(inventoryLots).where(eq(inventoryLots.id, s.lotId)).for('update')
    if (!l) throw new StockError('A cost layer that movement used no longer exists, so it cannot be put back exactly. Adjust the stock instead.', 'lot_gone')
    const qty = l.qtyRemaining + s.quantity
    const loose = per ? invNormalLoose(qty, invNormalLoose(l.qtyRemaining, l.looseUnits, per) + (s.looseUnits ?? 0), per) : l.looseUnits
    await tx
      .update(inventoryLots)
      .set({ qtyRemaining: qty, costRemainingCents: l.costRemainingCents + s.costCents, looseUnits: loose })
      .where(eq(inventoryLots.id, l.id))
  }
}

/** Take a receipt's units back off its own layer (a reversal). Refuses when some have already left. */
async function unreceiveSlices(tx: OrgTx, product: StockProduct, slices: Array<{ lotId: string; quantity: number; costCents: number; looseUnits: number | null }>): Promise<void> {
  const per = invTracksLoose(product) ? invBoxesPerCase(product) : 0
  for (const s of slices) {
    const [l] = await tx.select().from(inventoryLots).where(eq(inventoryLots.id, s.lotId)).for('update')
    if (!l || l.qtyRemaining < s.quantity || l.costRemainingCents < s.costCents) {
      throw new StockError('Some of that stock has already left the shelf, so it cannot be undone. Adjust it instead.', 'already_used')
    }
    const left = l.qtyRemaining - s.quantity
    await tx
      .update(inventoryLots)
      .set({
        qtyReceived: Math.max(0, l.qtyReceived - s.quantity),
        qtyRemaining: left,
        costReceivedCents: Math.max(0, l.costReceivedCents - s.costCents),
        costRemainingCents: l.costRemainingCents - s.costCents,
        looseUnits: per ? invNormalLoose(left, invNormalLoose(l.qtyRemaining, l.looseUnits, per) - (s.looseUnits ?? 0), per) : l.looseUnits
      })
      .where(eq(inventoryLots.id, l.id))
  }
}

function sumCost(slices: LotSlice[]): number {
  return slices.reduce((n, s) => n + s.costCents, 0)
}

// ---------------------------------------------------------------------------
// THE CONTRACT
// ---------------------------------------------------------------------------

export interface ReceiveStockInput {
  productId: string
  /** Default: the workspace's default location. */
  locationId?: string | null
  /** Units (boxes for a case product with boxes per case). */
  quantity: number
  /** Cost of one unit. Omit (and totalCostCents) to value at the product's average cost. */
  unitCostCents?: number | null
  /** Exact total cost of all the units; wins over unitCostCents (use it for a case price over boxes). */
  totalCostCents?: number | null
  /** Who is bringing it in, e.g. 'purchase_order', 'incoming', 'manual', 'scan'. */
  sourceKind: string
  /** Their record id (a PO line id …). */
  sourceId: string | null
  /** A short label people read: "PO-1001". */
  sourceLabel?: string | null
  note?: string | null
  vendor?: string | null
  supplierId?: string | null
  /** How many of the units arrive as loose boxes, when the caller knows (a PO line bought as boxes). */
  looseUnits?: number | null
  /** Number each case and box (default true). */
  mintSerials?: boolean
  /** 'receipt' (default) or 'opening' for opening stock (no serials). */
  lotSource?: 'receipt' | 'opening'
}

export interface ReceiveStockResult {
  lotId: string
  transactionId: string
  locationId: string
  costCents: number
  serials: string[]
}

/** Stock arrives on a shelf: a new FIFO layer at what it cost, a ledger row, numbers for each case and box. */
export async function receiveStock(tx: OrgTx, orgId: string, input: ReceiveStockInput): Promise<ReceiveStockResult> {
  const product = await getStockProduct(tx, input.productId)
  const units = positiveUnits(input.quantity)
  const loc = await resolveLocation(tx, orgId, input.locationId)
  for (const v of [input.unitCostCents, input.totalCostCents]) {
    if (v !== null && v !== undefined && (!Number.isSafeInteger(v) || v < 0)) throw new StockError('A cost is a whole number of cents, zero or more.', 'invalid_cost')
  }
  const costCents =
    input.totalCostCents !== null && input.totalCostCents !== undefined
      ? input.totalCostCents
      : input.unitCostCents !== null && input.unitCostCents !== undefined
        ? input.unitCostCents * units
        : invProrateCents(product.avgCostCents, units, invUnitsPerStockUnit(product))
  if (!Number.isSafeInteger(costCents)) throw new StockError('That cost is too large.', 'invalid_cost')
  await lockShelf(tx, orgId, product.id, loc.id)
  const source = input.lotSource ?? 'receipt'
  const lot = await createLot(tx, orgId, product, {
    locationId: loc.id,
    units,
    costCents,
    source,
    sourceKind: input.sourceKind,
    sourceId: input.sourceId,
    sourceLabel: input.sourceLabel ?? null,
    vendor: input.vendor ?? null,
    supplierId: input.supplierId ?? null,
    note: input.note ?? null,
    looseUnits: input.looseUnits ?? null
  })
  await settleShelf(tx, product, loc.id)
  const transactionId = await insertTxn(tx, orgId, {
    productId: product.id,
    locationId: loc.id,
    type: 'receive',
    quantityChange: units,
    looseChange: lot.looseUnits,
    costCents,
    sourceKind: input.sourceKind,
    sourceId: input.sourceId,
    reason: input.note ?? null
  })
  await recordSlices(tx, orgId, transactionId, [{ lotId: lot.lotId, quantity: units, costCents, unitCostCents: Math.round(costCents / units), looseUnits: lot.looseUnits }], false)
  const serials =
    input.mintSerials === false || source !== 'receipt'
      ? []
      : await mintSerialsForLot(tx, orgId, {
          lotId: lot.lotId,
          productId: product.id,
          product,
          locationId: loc.id,
          units,
          looseUnits: lot.looseUnits ?? 0,
          receivedAt: new Date(),
          label: input.sourceLabel ?? input.vendor ?? null
        })
  await stockLanded(tx, orgId, { productId: product.id, locationId: loc.id, sourceKind: input.sourceKind, sourceId: input.sourceId })
  return { lotId: lot.lotId, transactionId, locationId: loc.id, costCents, serials }
}

export interface ConsumeStockInput {
  productId: string
  locationId?: string | null
  quantity: number
  /** Who is taking it: 'sales_order', 'break', 'giveaway', 'counter_sale', 'scan' … */
  sourceKind: string
  sourceId: string | null
  /** In words, for the ledger: "Sold on SO-1001". */
  reason: string
  /** The layers a person chose in the cost-layer picker; omit for oldest first. */
  picks?: InvLotPick[] | null
  /**
   * RM's rule is to refuse a movement the shelf cannot cover ("Only 3 at Main.").
   * A sales order that "takes what is there and waits for the rest" passes
   * 'take_available' and reads `short`.
   */
  ifShort?: 'refuse' | 'take_available'
  /** 'consume' (default) or 'sale' for a counter sale. */
  type?: 'consume' | 'sale'
  unitPriceCents?: number | null
  counterparty?: string | null
  contactId?: string | null
  /** The serial event kind: 'sold' (default for a sale), 'used' otherwise. */
  serialKind?: string
}

export interface ConsumeStockResult {
  /** Null only when ifShort is 'take_available' and nothing was there. */
  transactionId: string | null
  locationId: string
  /** The cost of exactly the layers taken (COGS). */
  costCents: number
  quantity: number
  /** Units asked for that were not there (always 0 when ifShort is 'refuse'). */
  short: number
  lots: Array<{ lotId: string; quantity: number; unitCostCents: number; costCents: number }>
}

/** Stock leaves a shelf, oldest layer first (or the layers picked). Its cost is the cost of those layers. */
export async function consumeStock(tx: OrgTx, orgId: string, input: ConsumeStockInput): Promise<ConsumeStockResult> {
  const product = await getStockProduct(tx, input.productId)
  const units = positiveUnits(input.quantity)
  const loc = await resolveLocation(tx, orgId, input.locationId, { allowRetired: true })
  const shelf = await lockShelf(tx, orgId, product.id, loc.id)
  const mode = input.ifShort ?? 'refuse'
  if (shelf.quantity < units && mode === 'refuse') {
    throw new StockError(`Only ${invDescribeQty(product, shelf.quantity, shelf.looseUnits)} of ${product.name} at ${loc.name}.`, 'not_enough_stock', {
      available: shelf.quantity,
      wanted: units
    })
  }
  const want = Math.min(units, Math.max(0, shelf.quantity))
  if (want === 0) return { transactionId: null, locationId: loc.id, costCents: 0, quantity: 0, short: units, lots: [] }
  const { slices, short } = await takeFromLots(tx, product, loc.id, want, input.picks ?? null)
  if (short > 0) throw new StockError(`The cost layers at ${loc.name} do not cover ${want} of ${product.name}.`, 'layers_short')
  const before = shelf.looseUnits
  const after = await settleShelf(tx, product, loc.id)
  const costCents = sumCost(slices)
  const type = input.type ?? 'consume'
  const transactionId = await insertTxn(tx, orgId, {
    productId: product.id,
    locationId: loc.id,
    type,
    quantityChange: -want,
    looseChange: invTracksLoose(product) ? after.looseUnits - before : null,
    costCents,
    unitPriceCents: input.unitPriceCents ?? null,
    counterparty: input.counterparty ?? null,
    contactId: input.contactId ?? null,
    sourceKind: input.sourceKind,
    sourceId: input.sourceId,
    reason: input.reason
  })
  await recordSlices(tx, orgId, transactionId, slices, !!input.picks?.length)
  await assignSerials(tx, orgId, slices, { kind: input.serialKind ?? (type === 'sale' ? 'sold' : 'used'), txnId: transactionId, label: input.reason })
  return {
    transactionId,
    locationId: loc.id,
    costCents,
    quantity: want,
    short: units - want,
    lots: slices.map((s) => ({ lotId: s.lotId, quantity: s.quantity, unitCostCents: s.unitCostCents, costCents: s.costCents }))
  }
}

export interface AdjustStockInput {
  productId: string
  locationId?: string | null
  /** Units to add (found stock) or take away (negative). */
  change: number
  reason: string
  picks?: InvLotPick[] | null
  /** Found stock's cost each; default what this shelf already carries on average. */
  unitCostCents?: number | null
  sourceKind?: string
  sourceId?: string | null
}

/**
 * Correct a count. Down consumes layers like a sale but books no sale; it
 * never takes a shelf below zero ("Adjustment would make stock negative.").
 * Up opens a layer at what THIS shelf already costs on average, falling back
 * to the product's average (RM's shelfBasis rule).
 */
export async function adjustStock(tx: OrgTx, orgId: string, input: AdjustStockInput): Promise<{ transactionId: string; costCents: number; locationId: string; lotId: string | null }> {
  const product = await getStockProduct(tx, input.productId)
  const change = Number(input.change)
  if (!Number.isInteger(change) || change === 0) throw new StockError('Enter a non-zero whole number.', 'invalid_quantity')
  const loc = await resolveLocation(tx, orgId, input.locationId, { allowRetired: change < 0 })
  const shelf = await lockShelf(tx, orgId, product.id, loc.id)
  if (shelf.quantity + change < 0) throw new StockError('Adjustment would make stock negative.', 'not_enough_stock', { available: shelf.quantity })
  let slices: LotSlice[] = []
  let lotId: string | null = null
  if (change < 0) {
    const taken = await takeFromLots(tx, product, loc.id, -change, input.picks ?? null)
    if (taken.short > 0) throw new StockError(`The cost layers at ${loc.name} do not cover that.`, 'layers_short')
    slices = taken.slices
  } else {
    let cost: number
    if (input.unitCostCents !== null && input.unitCostCents !== undefined) {
      if (!Number.isSafeInteger(input.unitCostCents) || input.unitCostCents < 0) throw new StockError('A cost is a whole number of cents, zero or more.', 'invalid_cost')
      cost = input.unitCostCents * change
    } else {
      const lots = await openLots(tx, product.id, loc.id, false)
      const q = lots.reduce((n, l) => n + l.qtyRemaining, 0)
      const c = lots.reduce((n, l) => n + l.costRemainingCents, 0)
      cost = q > 0 ? invProrateCents(c, change, q) : invProrateCents(product.avgCostCents, change, invUnitsPerStockUnit(product))
    }
    const lot = await createLot(tx, orgId, product, { locationId: loc.id, units: change, costCents: cost, source: 'adjustment', sourceKind: input.sourceKind ?? 'manual', sourceId: input.sourceId ?? null, sourceLabel: 'Found stock', note: input.reason })
    lotId = lot.lotId
    slices = [{ lotId: lot.lotId, quantity: change, costCents: cost, unitCostCents: Math.round(cost / change), looseUnits: lot.looseUnits }]
  }
  const after = await settleShelf(tx, product, loc.id)
  const costCents = sumCost(slices)
  const transactionId = await insertTxn(tx, orgId, {
    productId: product.id,
    locationId: loc.id,
    type: 'adjust',
    quantityChange: change,
    looseChange: invTracksLoose(product) ? after.looseUnits - shelf.looseUnits : null,
    costCents,
    sourceKind: input.sourceKind ?? 'manual',
    sourceId: input.sourceId ?? null,
    reason: input.reason
  })
  await recordSlices(tx, orgId, transactionId, slices, !!input.picks?.length && change < 0)
  if (change < 0) await assignSerials(tx, orgId, slices, { kind: 'adjusted', txnId: transactionId, label: input.reason || 'Stock adjustment' })
  else await stockLanded(tx, orgId, { productId: product.id, locationId: loc.id, sourceKind: input.sourceKind ?? 'manual', sourceId: input.sourceId ?? null })
  return { transactionId, costCents, locationId: loc.id, lotId }
}

export interface TransferStockInput {
  productId: string
  fromLocationId: string
  toLocationId: string
  quantity: number
  reason?: string | null
}

/**
 * Move stock between locations. The units carry their own layers across
 * unchanged (cost, date received, loose boxes stay loose), as RM's moveStock.
 * Two ledger rows sharing a group id: out of one shelf, onto the other.
 */
export async function transferStock(tx: OrgTx, orgId: string, input: TransferStockInput): Promise<{ outTransactionId: string; inTransactionId: string; groupId: string; costCents: number }> {
  const product = await getStockProduct(tx, input.productId)
  const units = positiveUnits(input.quantity)
  if (input.fromLocationId === input.toLocationId) throw new StockError('Pick a different location to move it to.', 'same_location')
  const from = await resolveLocation(tx, orgId, input.fromLocationId, { allowRetired: true })
  const to = await resolveLocation(tx, orgId, input.toLocationId)
  // Lock both shelves in one order, so two opposite moves cannot deadlock.
  const [first, second] = from.id < to.id ? [from.id, to.id] : [to.id, from.id]
  const shelves = new Map<string, { quantity: number; looseUnits: number }>()
  shelves.set(first, await lockShelf(tx, orgId, product.id, first))
  shelves.set(second, await lockShelf(tx, orgId, product.id, second))
  const fromShelf = shelves.get(from.id)!
  if (fromShelf.quantity < units) throw new StockError(`Only ${invDescribeQty(product, fromShelf.quantity, fromShelf.looseUnits)} of ${product.name} at ${from.name}.`, 'not_enough_stock', { available: fromShelf.quantity })
  const { slices, short } = await takeFromLots(tx, product, from.id, units, null)
  if (short > 0) throw new StockError(`The cost layers at ${from.name} do not cover that.`, 'layers_short')
  const srcLots = await tx.select({ id: inventoryLots.id, receivedAt: inventoryLots.receivedAt, vendor: inventoryLots.vendor, supplierId: inventoryLots.supplierId, sourceLabel: inventoryLots.sourceLabel }).from(inventoryLots).where(inArray(inventoryLots.id, slices.map((s) => s.lotId)))
  const groupId = newId()
  const reason = (input.reason ?? '').trim() || `Moved from ${from.name} to ${to.name}`
  const inSlices: LotSlice[] = []
  const moves: Array<{ fromLotId: string; toLotId: string; toLocationId: string; quantity: number; looseUnits: number | null }> = []
  for (const s of slices) {
    const src = srcLots.find((l) => l.id === s.lotId)
    const lot = await createLot(tx, orgId, product, {
      locationId: to.id,
      units: s.quantity,
      costCents: s.costCents,
      receivedAt: src?.receivedAt ?? new Date(),
      source: 'transfer',
      sourceKind: 'transfer',
      sourceId: groupId,
      sourceLabel: src?.sourceLabel ?? `Moved from ${from.name}`,
      vendor: src?.vendor ?? null,
      supplierId: src?.supplierId ?? null,
      looseUnits: s.looseUnits
    })
    inSlices.push({ ...s, lotId: lot.lotId, looseUnits: lot.looseUnits })
    moves.push({ fromLotId: s.lotId, toLotId: lot.lotId, toLocationId: to.id, quantity: s.quantity, looseUnits: s.looseUnits })
  }
  const outAfter = await settleShelf(tx, product, from.id)
  const inAfter = await settleShelf(tx, product, to.id)
  const costCents = sumCost(slices)
  const tracks = invTracksLoose(product)
  const outTransactionId = await insertTxn(tx, orgId, { productId: product.id, locationId: from.id, type: 'transfer_out', quantityChange: -units, looseChange: tracks ? outAfter.looseUnits - fromShelf.looseUnits : null, costCents, sourceKind: 'transfer', sourceId: groupId, reason, groupId })
  const inTransactionId = await insertTxn(tx, orgId, { productId: product.id, locationId: to.id, type: 'transfer_in', quantityChange: units, looseChange: tracks ? inAfter.looseUnits - shelves.get(to.id)!.looseUnits : null, costCents, sourceKind: 'transfer', sourceId: groupId, reason, groupId })
  await recordSlices(tx, orgId, outTransactionId, slices, false)
  await recordSlices(tx, orgId, inTransactionId, inSlices, false)
  await relocateSerials(tx, orgId, moves, outTransactionId, reason)
  await stockLanded(tx, orgId, { productId: product.id, locationId: to.id, sourceKind: 'transfer', sourceId: groupId })
  return { outTransactionId, inTransactionId, groupId, costCents }
}

export interface ReverseResult {
  /** The reversal rows written (two for a move). */
  transactionIds: string[]
  reversedIds: string[]
}

const INBOUND = new Set(['receive', 'transfer_in'])

/**
 * Undo one movement exactly: a departure puts its units back on the very
 * layers it took them from, at the cost they left at; an arrival takes its
 * units back off its own layer, and refuses if any have since left. A move is
 * reversed as a pair. The original row stays (the ledger is append-only); a
 * reversal row points at it.
 */
export async function reverseTransaction(tx: OrgTx, orgId: string, input: { transactionId: string; reason: string }): Promise<ReverseResult> {
  const [orig] = await tx.select().from(inventoryTransactions).where(eq(inventoryTransactions.id, input.transactionId)).for('update')
  if (!orig) throw notFound('That stock movement')
  if (orig.type === 'reversal') throw new StockError('That row is itself a reversal.', 'not_reversible')
  if (orig.reversedById) throw new StockError('That movement has already been reversed.', 'already_reversed')
  const group = orig.groupId
    ? await tx.select().from(inventoryTransactions).where(eq(inventoryTransactions.groupId, orig.groupId)).orderBy(asc(inventoryTransactions.quantityChange)).for('update')
    : [orig]
  if (group.some((g) => g.reversedById)) throw new StockError('That movement has already been reversed.', 'already_reversed')
  const product = await getStockProduct(tx, orig.productId)
  const out: ReverseResult = { transactionIds: [], reversedIds: [] }
  // Arrivals first: a move takes its units back off the far shelf before putting them back on the near one.
  const ordered = [...group].sort((a, b) => Number(INBOUND.has(b.type) || b.quantityChange > 0) - Number(INBOUND.has(a.type) || a.quantityChange > 0))
  for (const t of ordered) {
    const locationId = t.locationId
    if (locationId) await lockShelf(tx, orgId, product.id, locationId)
    const slices = await tx.select().from(inventoryTxnLots).where(eq(inventoryTxnLots.txnId, t.id))
    const before = locationId ? (await tx.select({ l: inventoryStock.looseUnits }).from(inventoryStock).where(and(eq(inventoryStock.productId, product.id), eq(inventoryStock.locationId, locationId))))[0]?.l ?? 0 : 0
    if (t.type === 'open_case') {
      if (locationId) await applyOpenCase(tx, product, locationId, -(t.looseChange ?? 0))
    } else if (t.quantityChange > 0) {
      await unreceiveSlices(tx, product, slices)
      if (t.type === 'receive' || t.type === 'adjust' || t.type === 'count') {
        for (const s of slices) await dropLotSerials(tx, s.lotId)
      }
    } else if (t.quantityChange < 0) {
      await restoreSlices(tx, product, slices)
    }
    const after = locationId ? await settleShelf(tx, product, locationId) : { looseUnits: 0 }
    const id = await insertTxn(tx, orgId, {
      productId: product.id,
      locationId,
      type: 'reversal',
      quantityChange: -t.quantityChange,
      looseChange: invTracksLoose(product) ? after.looseUnits - before : null,
      costCents: t.costCents,
      sourceKind: t.sourceKind,
      sourceId: t.sourceId,
      reason: input.reason,
      groupId: t.groupId ? orig.groupId : null,
      reversesId: t.id
    })
    if (slices.length && t.type !== 'open_case') {
      await recordSlices(tx, orgId, id, slices.map((s) => ({ lotId: s.lotId, quantity: s.quantity, costCents: s.costCents, unitCostCents: Math.round(s.costCents / Math.max(1, s.quantity)), looseUnits: s.looseUnits })), false)
    }
    await tx.update(inventoryTransactions).set({ reversedById: id }).where(eq(inventoryTransactions.id, t.id))
    if (t.quantityChange < 0) await restoreSerials(tx, orgId, t.id, id)
    out.transactionIds.push(id)
    out.reversedIds.push(t.id)
  }
  // Serials a move relocated go back with it.
  if (orig.groupId) {
    const outRow = group.find((g) => g.type === 'transfer_out')
    const inRow = group.find((g) => g.type === 'transfer_in')
    if (outRow && inRow) {
      const outSlices = await tx.select().from(inventoryTxnLots).where(eq(inventoryTxnLots.txnId, outRow.id)).orderBy(asc(inventoryTxnLots.createdAt), asc(inventoryTxnLots.id))
      const inSlices = await tx.select().from(inventoryTxnLots).where(eq(inventoryTxnLots.txnId, inRow.id)).orderBy(asc(inventoryTxnLots.createdAt), asc(inventoryTxnLots.id))
      await relocateSerials(
        tx,
        orgId,
        inSlices.map((s, i) => ({ fromLotId: s.lotId, toLotId: outSlices[i]?.lotId ?? s.lotId, toLocationId: outRow.locationId!, quantity: s.quantity, looseUnits: s.looseUnits })),
        out.transactionIds[0]!,
        input.reason
      )
    }
  }
  for (const t of group) {
    if (t.quantityChange < 0 && t.locationId) await stockLanded(tx, orgId, { productId: product.id, locationId: t.locationId, sourceKind: 'reversal', sourceId: t.id })
  }
  return out
}

export interface OnHand {
  quantity: number
  looseUnits: number
  costCents: number
}

/** Units on hand (one location, or every location), with loose boxes and the cost of the layers. */
export async function onHand(tx: OrgTx, _orgId: string, productId: string, locationId?: string | null): Promise<OnHand> {
  const conds = [eq(inventoryLots.productId, productId), gt(inventoryLots.qtyRemaining, 0)]
  if (locationId) conds.push(eq(inventoryLots.locationId, locationId))
  const [r] = await tx
    .select({
      q: sql<number>`coalesce(sum(${inventoryLots.qtyRemaining}), 0)::int`,
      l: sql<number>`coalesce(sum(coalesce(${inventoryLots.looseUnits}, 0)), 0)::int`,
      c: sql<string>`coalesce(sum(${inventoryLots.costRemainingCents}), 0)::text`
    })
    .from(inventoryLots)
    .where(and(...conds))
  return { quantity: r?.q ?? 0, looseUnits: r?.l ?? 0, costCents: Number(r?.c ?? 0) }
}

/** Every shelf's count for some products: productId -> locationId -> { quantity, looseUnits }. */
export async function onHandByLocation(tx: OrgTx, productIds?: string[]): Promise<Map<string, Map<string, { quantity: number; looseUnits: number }>>> {
  const rows = await tx
    .select({ productId: inventoryStock.productId, locationId: inventoryStock.locationId, quantity: inventoryStock.quantity, looseUnits: inventoryStock.looseUnits })
    .from(inventoryStock)
    .where(productIds ? (productIds.length ? inArray(inventoryStock.productId, productIds) : sql`false`) : undefined)
  const out = new Map<string, Map<string, { quantity: number; looseUnits: number }>>()
  for (const r of rows) {
    if (!r.quantity && !r.looseUnits) continue
    const m = out.get(r.productId) ?? new Map()
    m.set(r.locationId, { quantity: r.quantity, looseUnits: r.looseUnits })
    out.set(r.productId, m)
  }
  return out
}

async function applyOpenCase(tx: OrgTx, product: StockProduct, locationId: string, looseChange: number): Promise<void> {
  const lots = await openLots(tx, product.id, locationId, true)
  const per = invBoxesPerCase(product)
  const layers = lots.map((l) => ({ id: l.id, boxes: l.qtyRemaining, loose: invNormalLoose(l.qtyRemaining, l.looseUnits, per) }))
  const current = layers.reduce((n, l) => n + l.loose, 0)
  const fixed = invReconcileForms(layers, per, current + looseChange)
  for (const l of fixed) {
    const was = layers.find((x) => x.id === l.id)
    if (was && was.loose !== l.loose) await tx.update(inventoryLots).set({ looseUnits: l.loose }).where(eq(inventoryLots.id, l.id))
  }
}

/**
 * "A case was opened": one sealed case's boxes count loose from now on. Nothing
 * leaves and no cost moves. `reseal` is the reverse ("These boxes are a sealed
 * case"), which RM allows the Owner only; the route checks that.
 */
export async function openCase(tx: OrgTx, orgId: string, input: { productId: string; locationId: string; reseal?: boolean }): Promise<{ transactionId: string }> {
  const product = await getStockProduct(tx, input.productId)
  const per = invBoxesPerCase(product)
  if (per < 2) throw new StockError(`${product.name} has no boxes per case set, so there are no boxes to count loose. Set boxes per case first.`, 'no_boxes_per_case')
  const loc = await resolveLocation(tx, orgId, input.locationId, { allowRetired: true })
  const shelf = await lockShelf(tx, orgId, product.id, loc.id)
  const loose = shelf.looseUnits
  const sealed = Math.floor((shelf.quantity - loose) / per)
  if (!input.reseal && sealed < 1) throw new StockError(`There is no sealed case of ${product.name} at ${loc.name} to open.`, 'nothing_to_open')
  if (input.reseal && loose < per) throw new StockError(`There are not a case's worth of loose boxes of ${product.name} at ${loc.name} to count as a sealed case.`, 'nothing_to_seal')
  const change = input.reseal ? -per : per
  await applyOpenCase(tx, product, loc.id, change)
  const after = await settleShelf(tx, product, loc.id)
  const transactionId = await insertTxn(tx, orgId, {
    productId: product.id,
    locationId: loc.id,
    type: 'open_case',
    quantityChange: 0,
    looseChange: after.looseUnits - loose,
    sourceKind: 'manual',
    sourceId: null,
    reason: input.reseal ? 'These loose boxes are one sealed case' : 'Case opened — its boxes are loose now'
  })
  return { transactionId }
}

/**
 * Set a shelf to exactly what was counted (a stock count). Going down consumes
 * oldest first; going up opens a layer at the shelf's average (or the given
 * cost). Does NOT wake waiting sales: a count says what is there.
 */
export async function setCount(tx: OrgTx, orgId: string, input: { productId: string; locationId: string; counted: number; reason: string; unitCostCents?: number | null; resetId?: string | null }): Promise<{ transactionId: string | null; change: number }> {
  const product = await getStockProduct(tx, input.productId)
  const counted = Number(input.counted)
  if (!Number.isInteger(counted) || counted < 0) throw new StockError('A count is a whole number, zero or more.', 'invalid_quantity')
  const loc = await resolveLocation(tx, orgId, input.locationId, { allowRetired: true })
  const shelf = await lockShelf(tx, orgId, product.id, loc.id)
  const change = counted - shelf.quantity
  if (change === 0) return { transactionId: null, change: 0 }
  let slices: LotSlice[] = []
  if (change < 0) slices = (await takeFromLots(tx, product, loc.id, -change, null)).slices
  else {
    const lots = await openLots(tx, product.id, loc.id, false)
    const q = lots.reduce((n, l) => n + l.qtyRemaining, 0)
    const c = lots.reduce((n, l) => n + l.costRemainingCents, 0)
    const cost =
      input.unitCostCents !== null && input.unitCostCents !== undefined
        ? input.unitCostCents * change
        : q > 0
          ? invProrateCents(c, change, q)
          : invProrateCents(product.avgCostCents, change, invUnitsPerStockUnit(product))
    const lot = await createLot(tx, orgId, product, { locationId: loc.id, units: change, costCents: cost, source: 'count', sourceKind: 'count', sourceId: input.resetId ?? null, sourceLabel: 'Stock count', note: input.reason })
    slices = [{ lotId: lot.lotId, quantity: change, costCents: cost, unitCostCents: Math.round(cost / change), looseUnits: lot.looseUnits }]
  }
  const after = await settleShelf(tx, product, loc.id)
  const transactionId = await insertTxn(tx, orgId, {
    productId: product.id,
    locationId: loc.id,
    type: 'count',
    quantityChange: change,
    looseChange: invTracksLoose(product) ? after.looseUnits - shelf.looseUnits : null,
    costCents: sumCost(slices),
    sourceKind: 'count',
    sourceId: input.resetId ?? null,
    reason: input.reason
  })
  await recordSlices(tx, orgId, transactionId, slices, false)
  if (change < 0) await assignSerials(tx, orgId, slices, { kind: 'counted', txnId: transactionId, label: input.reason })
  return { transactionId, change }
}

/**
 * Fill in the cost of layers carrying nothing (a $0.00 layer), at `unitCostCents`
 * per stock unit. A layer bought at a real price is never repriced (RM's
 * "typing a cost only fills in blanks"). Returns how many layers changed.
 */
export async function fillZeroCostLayers(tx: OrgTx, _orgId: string, productId: string, perStockUnitCents: number): Promise<number> {
  const product = await getStockProduct(tx, productId)
  if (!(perStockUnitCents > 0)) return 0
  const lots = await tx
    .select()
    .from(inventoryLots)
    .where(and(eq(inventoryLots.productId, productId), gt(inventoryLots.qtyRemaining, 0), eq(inventoryLots.costRemainingCents, 0)))
    .for('update')
  const per = invUnitsPerStockUnit(product)
  for (const l of lots) {
    const remaining = invProrateCents(perStockUnitCents, l.qtyRemaining, per)
    const received = invProrateCents(perStockUnitCents, l.qtyReceived, per)
    await tx.update(inventoryLots).set({ costRemainingCents: remaining, costReceivedCents: Math.max(received, remaining) }).where(eq(inventoryLots.id, l.id))
  }
  if (lots.length) await syncAvgCost(tx, product)
  return lots.length
}

/**
 * After a product's boxes per case changes: every layer's loose count made to
 * fit the new case size, and each shelf's cache rewritten.
 */
export async function resettleProduct(tx: OrgTx, productId: string): Promise<void> {
  const product = await getStockProduct(tx, productId)
  const per = invTracksLoose(product) ? invBoxesPerCase(product) : 0
  const shelves = await tx.select({ locationId: inventoryStock.locationId, orgId: inventoryStock.orgId }).from(inventoryStock).where(eq(inventoryStock.productId, productId))
  for (const s of shelves) {
    await lockShelf(tx, s.orgId, productId, s.locationId)
    const lots = await openLots(tx, productId, s.locationId, true)
    for (const l of lots) {
      const loose = per ? invNormalLoose(l.qtyRemaining, l.looseUnits, per) : null
      if (loose !== l.looseUnits) await tx.update(inventoryLots).set({ looseUnits: loose }).where(eq(inventoryLots.id, l.id))
    }
    await settleShelf(tx, product, s.locationId)
  }
}

/**
 * A count sheet that gives a cost: every open layer on that shelf is valued at
 * that cost per stock unit from now on (zero clears the basis). Returns how
 * many layers changed. Movements already made keep the cost they left at.
 */
export async function rebaseShelfCost(tx: OrgTx, productId: string, locationId: string, perStockUnitCents: number): Promise<number> {
  const product = await getStockProduct(tx, productId)
  if (!Number.isSafeInteger(perStockUnitCents) || perStockUnitCents < 0) throw new StockError('A cost is a whole number of cents, zero or more.', 'invalid_cost')
  const per = invUnitsPerStockUnit(product)
  const lots = await openLots(tx, productId, locationId, true)
  let changed = 0
  for (const l of lots) {
    const remaining = invProrateCents(perStockUnitCents, l.qtyRemaining, per)
    if (remaining === l.costRemainingCents) continue
    await tx.update(inventoryLots).set({ costRemainingCents: remaining }).where(eq(inventoryLots.id, l.id))
    changed++
  }
  if (changed) await syncAvgCost(tx, product)
  return changed
}
