import { and, asc, eq, gt, inArray, sql } from 'drizzle-orm'
import {
  invBoxesPerCase,
  invDescribeQty,
  invIdentifierGap,
  invIsLowStock,
  invSealedAndLoose,
  invTracksLoose,
  invValuation,
  invSpreadPercent
} from '@cfo/domain'
import { inventoryLots, inventoryProductImages, inventoryProducts, inventoryStock, stockLocations, type OrgTx } from '@cfo/db'
import type { OrgCtx } from '../../platform/orgRoute'

/**
 * What the inventory API sends back, and the one rule about costs: a person
 * without `costs.view` never receives a cost field. Every response that could
 * carry one is built here and passed through `withoutCosts` for them.
 */

export type ProductRecord = typeof inventoryProducts.$inferSelect

export interface ShelfCount {
  locationId: string
  quantity: number
  looseUnits: number
}

export interface ProductRow {
  id: string
  name: string
  sku: string
  upc: string | null
  category: string
  brand: string
  setName: string
  year: string
  unitType: string
  boxesPerCase: number | null
  packsPerBox: number | null
  reorderPoint: number
  salePriceCents: number | null
  highBidCents: number | null
  highBidAt: string | null
  notes: string | null
  serial: string | null
  onHand: number
  looseUnits: number
  sealedCases: number | null
  qtyText: string
  byLocation: ShelfCount[]
  lowStock: boolean
  identifierGap: string | null
  photoId: string | null
  photoCount: number
  /** Market value of what is on hand (high bid, or cost when unpriced). Stripped without costs.view only when it falls back to cost. */
  marketCents: number | null
  createdAt: string
  updatedAt: string
  // Cost fields: only for people with costs.view.
  avgCostCents?: number
  costCents?: number
  uncostedUnits?: number
  spreadCents?: number
  spreadPercent?: string | null
}

export const COST_KEYS = ['avgCostCents', 'costCents', 'uncostedUnits', 'spreadCents', 'spreadPercent', 'unitCostCents', 'costRemainingCents', 'costReceivedCents', 'totalCostCents', 'valueCents', 'costChangeCents'] as const

/** Remove every cost field, at any depth, for a person who may not see costs. */
export function withoutCosts<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => withoutCosts(v)) as T
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if ((COST_KEYS as readonly string[]).includes(k)) continue
      out[k] = withoutCosts(v)
    }
    return out as T
  }
  return value
}

/** The response as this person may see it. */
export function forViewer<T>(ctx: Pick<OrgCtx, 'can'>, value: T): T {
  return ctx.can('costs.view') ? value : withoutCosts(value)
}

export interface LoadProductsOptions {
  ids?: string[]
  /** Only products with stock on hand (anywhere, or at locationId). */
  inStockOnly?: boolean
  locationId?: string | null
}

/** Products with their shelves, layer costs and first photo, in name order. */
export async function loadProducts(tx: OrgTx, opts: LoadProductsOptions = {}): Promise<ProductRow[]> {
  const where = opts.ids ? (opts.ids.length ? inArray(inventoryProducts.id, opts.ids) : sql`false`) : undefined
  const products = await tx.select().from(inventoryProducts).where(where).orderBy(asc(sql`lower(${inventoryProducts.name})`), asc(inventoryProducts.id))
  if (!products.length) return []
  const ids = opts.ids ? products.map((p) => p.id) : null
  const stock = await tx
    .select({ productId: inventoryStock.productId, locationId: inventoryStock.locationId, quantity: inventoryStock.quantity, looseUnits: inventoryStock.looseUnits })
    .from(inventoryStock)
    .where(and(gt(inventoryStock.quantity, 0), ids ? inArray(inventoryStock.productId, ids) : undefined))
  const costs = await tx
    .select({
      productId: inventoryLots.productId,
      locationId: inventoryLots.locationId,
      cost: sql<string>`sum(${inventoryLots.costRemainingCents})::text`,
      uncosted: sql<number>`coalesce(sum(${inventoryLots.qtyRemaining}) filter (where ${inventoryLots.costRemainingCents} = 0), 0)::int`
    })
    .from(inventoryLots)
    .where(and(gt(inventoryLots.qtyRemaining, 0), ids ? inArray(inventoryLots.productId, ids) : undefined))
    .groupBy(inventoryLots.productId, inventoryLots.locationId)
  const photos = await tx
    .select({ productId: inventoryProductImages.productId, id: sql<string>`(array_agg(${inventoryProductImages.id} order by ${inventoryProductImages.position}, ${inventoryProductImages.id}))[1]`, n: sql<number>`count(*)::int` })
    .from(inventoryProductImages)
    .where(ids ? inArray(inventoryProductImages.productId, ids) : undefined)
    .groupBy(inventoryProductImages.productId)

  const shelves = new Map<string, ShelfCount[]>()
  for (const s of stock) {
    const list = shelves.get(s.productId) ?? []
    list.push({ locationId: s.locationId, quantity: s.quantity, looseUnits: s.looseUnits })
    shelves.set(s.productId, list)
  }
  const costBy = new Map<string, { cost: number; uncosted: number; at: Map<string, { cost: number; uncosted: number }> }>()
  for (const c of costs) {
    const e = costBy.get(c.productId) ?? { cost: 0, uncosted: 0, at: new Map() }
    e.cost += Number(c.cost)
    e.uncosted += c.uncosted
    e.at.set(c.locationId, { cost: Number(c.cost), uncosted: c.uncosted })
    costBy.set(c.productId, e)
  }
  const photoBy = new Map(photos.map((p) => [p.productId, p]))
  const rows: ProductRow[] = []
  for (const p of products) {
    let byLocation = shelves.get(p.id) ?? []
    let cost = costBy.get(p.id)?.cost ?? 0
    let uncosted = costBy.get(p.id)?.uncosted ?? 0
    if (opts.locationId) {
      byLocation = byLocation.filter((s) => s.locationId === opts.locationId)
      const at = costBy.get(p.id)?.at.get(opts.locationId)
      cost = at?.cost ?? 0
      uncosted = at?.uncosted ?? 0
    }
    const onHand = byLocation.reduce((n, s) => n + s.quantity, 0)
    if (opts.inStockOnly && onHand <= 0) continue
    rows.push(productRow(p, byLocation, cost, uncosted, photoBy.get(p.id) ?? null))
  }
  return rows
}

export function productRow(p: ProductRecord, byLocation: ShelfCount[], cost: number, uncosted: number, photo: { id: string; n: number } | null): ProductRow {
  const onHand = byLocation.reduce((n, s) => n + s.quantity, 0)
  const looseUnits = invTracksLoose(p) ? byLocation.reduce((n, s) => n + s.looseUnits, 0) : 0
  const per = invBoxesPerCase(p)
  const v = invValuation(p, { units: onHand, costCents: cost, uncostedUnits: uncosted, highBidCents: p.highBidCents })
  const priced = p.highBidCents !== null && p.highBidCents > 0
  return {
    id: p.id,
    name: p.name,
    sku: p.sku,
    upc: p.upc,
    category: p.category,
    brand: p.brand,
    setName: p.setName,
    year: p.year,
    unitType: p.unitType,
    boxesPerCase: p.boxesPerCase,
    packsPerBox: p.packsPerBox,
    reorderPoint: p.reorderPoint,
    salePriceCents: p.salePriceCents,
    highBidCents: p.highBidCents,
    highBidAt: p.highBidAt ? p.highBidAt.toISOString() : null,
    notes: p.notes,
    serial: p.serial,
    onHand,
    looseUnits,
    sealedCases: per > 1 ? invSealedAndLoose(onHand, looseUnits, per).sealedCases : null,
    qtyText: invDescribeQty(p, onHand, invTracksLoose(p) ? looseUnits : null),
    byLocation,
    lowStock: invIsLowStock(p, onHand),
    identifierGap: invIdentifierGap(p),
    photoId: photo?.id ?? null,
    photoCount: photo?.n ?? 0,
    marketCents: priced ? v.marketCents : null,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    avgCostCents: p.avgCostCents,
    costCents: cost,
    uncostedUnits: uncosted,
    spreadCents: v.spreadCents,
    spreadPercent: invSpreadPercent(v.spreadCents, v.costCents)
  }
}

export async function loadProduct(tx: OrgTx, id: string): Promise<ProductRow | null> {
  const [row] = await loadProducts(tx, { ids: [id] })
  return row ?? null
}

export interface LocationRow {
  id: string
  name: string
  pinned: boolean
  retired: boolean
  position: number
}

export async function loadLocations(tx: OrgTx, includeRetired = true): Promise<LocationRow[]> {
  const rows = await tx
    .select({ id: stockLocations.id, name: stockLocations.name, pinned: stockLocations.pinned, retired: stockLocations.retired, position: stockLocations.position })
    .from(stockLocations)
    .where(includeRetired ? undefined : eq(stockLocations.retired, false))
    .orderBy(sql`${stockLocations.pinned} desc`, asc(stockLocations.position), asc(stockLocations.createdAt))
  return rows
}
