import { and, asc, eq, gt } from 'drizzle-orm'
import { inventoryIncoming, type OrgTx } from '@cfo/db'
import type { PricingBuyerLine } from '@cfo/domain'

/**
 * WHAT PRICING ASKS OTHER MODULES FOR. Purchasing and sales are built
 * separately; each registers a provider here at start-up and pricing calls it
 * inside the request's transaction (so the workspace's row-level security
 * already applies). With nothing registered, pricing still works: incoming
 * stock comes from the inventory module's own incoming list, and the top-buyer
 * column says there is no sales history to read yet.
 */

/** Stock on its way: units (counted units) and the cost of one counted unit, oldest first. */
export interface PricingSupplyLine {
  productId: string
  units: number
  unitCostCents: number | null
  /** The business date it is due, if known. */
  expectedDate: string | null
  /** When it was ordered or logged (ISO): "oldest first" for the next-out cost. */
  since: string
}

export type PricingSupplyProvider = (tx: OrgTx) => Promise<PricingSupplyLine[]>
export type PricingBuyerProvider = (tx: OrgTx, window: { from: string; to: string }) => Promise<PricingBuyerLine[]>

const supply: PricingSupplyProvider[] = []
let buyers: PricingBuyerProvider | null = null

/** Purchasing: open purchase-order lines still to arrive. */
export function registerPricingSupply(fn: PricingSupplyProvider): void {
  supply.push(fn)
}

/** Sales: sold lines in a window of business dates, for the top-buyer column. */
export function registerPricingBuyerLines(fn: PricingBuyerProvider): void {
  buyers = fn
}

export function pricingBuyerProvider(): PricingBuyerProvider | null {
  return buyers
}

/** Everything on its way, from the inventory incoming list and every registered provider. */
export async function incomingSupply(tx: OrgTx): Promise<PricingSupplyLine[]> {
  const rows = await tx
    .select({
      productId: inventoryIncoming.productId,
      units: inventoryIncoming.quantity,
      unitCostCents: inventoryIncoming.unitCostCents,
      expectedDate: inventoryIncoming.expectedDate,
      createdAt: inventoryIncoming.createdAt
    })
    .from(inventoryIncoming)
    .where(and(eq(inventoryIncoming.status, 'expected'), gt(inventoryIncoming.quantity, 0)))
    .orderBy(asc(inventoryIncoming.createdAt), asc(inventoryIncoming.id))
  const out: PricingSupplyLine[] = rows.map((r) => ({
    productId: r.productId,
    units: r.units,
    unitCostCents: r.unitCostCents,
    expectedDate: r.expectedDate,
    since: r.createdAt.toISOString()
  }))
  for (const fn of supply) out.push(...(await fn(tx)))
  return out.sort((a, b) => (a.since < b.since ? -1 : a.since > b.since ? 1 : 0))
}
