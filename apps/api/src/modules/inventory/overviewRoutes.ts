import { desc, eq } from 'drizzle-orm'
import { INV_TXN_LABELS, businessDateOf, invCountIdentifierGaps, invDescribeQty, invSpreadPercent, invUnitsPerStockUnit } from '@cfo/domain'
import { inventoryProducts, inventoryTransactions, stockLocations } from '@cfo/db'
import type { OrgRouter } from '../../platform/orgRoute'
import type { ModuleDeps } from '..'
import { listIncoming } from './incomingRoutes'
import { forViewer, loadLocations, loadProducts } from './view'

/**
 * THE INVENTORY OVERVIEW (RM's dashboard tiles): what is on hand, what it cost,
 * what it is worth on the market and the gap between (the spread), by category
 * and by location; what is low, unpriced, uncosted or missing a SKU or barcode;
 * what is on its way; the latest movements. Cost figures go only to people who
 * may see costs.
 */
export function registerOverviewRoutes(r: OrgRouter, _deps: ModuleDeps): void {
  r.route({
    method: 'GET',
    url: '/inventory/overview',
    feature: 'inventory.catalog',
    permission: 'inventory.view',
    handler: async (ctx) => {
      const products = await loadProducts(ctx.tx)
      const locations = await loadLocations(ctx.tx)
      const held = products.filter((p) => p.onHand > 0)

      let units = 0
      let sealedCases = 0
      let looseBoxes = 0
      let valueCents = 0
      let marketCents = 0
      let pricedCostCents = 0
      let uncostedUnits = 0
      let unpriced = 0
      const byCategory = new Map<string, { category: string; products: number; units: number; valueCents: number; marketCents: number }>()
      const byLocation = new Map<string, { locationId: string; name: string; products: number; units: number; valueCents: number }>()
      for (const l of locations) byLocation.set(l.id, { locationId: l.id, name: l.name, products: 0, units: 0, valueCents: 0 })
      for (const p of held) {
        units += p.onHand
        if (p.sealedCases !== null) {
          sealedCases += p.sealedCases
          looseBoxes += p.looseUnits
        }
        valueCents += p.costCents ?? 0
        uncostedUnits += p.uncostedUnits ?? 0
        if (p.marketCents === null) unpriced++
        else {
          marketCents += p.marketCents
          pricedCostCents += p.costCents ?? 0
        }
        const cat = byCategory.get(p.category) ?? { category: p.category, products: 0, units: 0, valueCents: 0, marketCents: 0 }
        cat.products++
        cat.units += p.onHand
        cat.valueCents += p.costCents ?? 0
        cat.marketCents += p.marketCents ?? 0
        byCategory.set(p.category, cat)
        for (const s of p.byLocation) {
          const loc = byLocation.get(s.locationId)
          if (!loc || s.quantity <= 0) continue
          loc.products++
          loc.units += s.quantity
          // A shelf's share of the product's cost, by units (exact enough for a tile).
          loc.valueCents += p.onHand ? Math.round(((p.costCents ?? 0) * s.quantity) / p.onHand) : 0
        }
      }
      const spreadCents = marketCents - pricedCostCents
      const incoming = await listIncoming(ctx, 'expected')
      const recent = await ctx.tx
        .select({
          id: inventoryTransactions.id,
          type: inventoryTransactions.type,
          createdAt: inventoryTransactions.createdAt,
          quantityChange: inventoryTransactions.quantityChange,
          reason: inventoryTransactions.reason,
          actorName: inventoryTransactions.actorName,
          productId: inventoryTransactions.productId,
          productName: inventoryProducts.name,
          unitType: inventoryProducts.unitType,
          boxesPerCase: inventoryProducts.boxesPerCase,
          locationName: stockLocations.name
        })
        .from(inventoryTransactions)
        .innerJoin(inventoryProducts, eq(inventoryProducts.id, inventoryTransactions.productId))
        .leftJoin(stockLocations, eq(stockLocations.id, inventoryTransactions.locationId))
        .orderBy(desc(inventoryTransactions.id))
        .limit(8)
      const gaps = invCountIdentifierGaps(products)
      const today = businessDateOf(new Date(), ctx.org.timeZone)
      return forViewer(ctx, {
        totals: {
          products: products.length,
          productsInStock: held.length,
          units,
          sealedCases,
          looseBoxes,
          valueCents,
          marketCents,
          spreadCents,
          spreadPercent: invSpreadPercent(spreadCents, pricedCostCents),
          unpriced,
          uncostedUnits,
          lowStock: products.filter((p) => p.lowStock).length,
          outOfStock: products.filter((p) => p.onHand <= 0).length,
          missingIdentifiers: gaps
        },
        byCategory: [...byCategory.values()].sort((a, b) => b.valueCents - a.valueCents || b.units - a.units || a.category.localeCompare(b.category)),
        byLocation: [...byLocation.values()].filter((l) => l.units > 0 || !locations.find((x) => x.id === l.locationId)?.retired),
        lowStock: products
          .filter((p) => p.lowStock)
          .sort((a, b) => a.onHand / invUnitsPerStockUnit(a) - a.reorderPoint - (b.onHand / invUnitsPerStockUnit(b) - b.reorderPoint))
          .slice(0, 12)
          .map((p) => ({ id: p.id, name: p.name, qtyText: p.qtyText, reorderPoint: p.reorderPoint, unitType: p.unitType })),
        incoming: {
          shipments: incoming.length,
          units: incoming.reduce((n, i) => n + i.quantity, 0),
          late: incoming.filter((i) => i.expectedDate && i.expectedDate < today).length,
          totalCostCents: incoming.reduce((n, i) => n + (i.totalCostCents ?? 0), 0),
          next: incoming.slice(0, 6).map((i) => ({ id: i.id, productName: i.productName, quantity: i.quantity, qtyText: invDescribeQty(i, i.quantity), locationName: i.locationName, expectedDate: i.expectedDate, reference: i.reference }))
        },
        recent: recent.map((t) => ({
          id: t.id,
          type: t.type,
          typeLabel: INV_TXN_LABELS[t.type as keyof typeof INV_TXN_LABELS] ?? t.type,
          createdAt: t.createdAt,
          productId: t.productId,
          productName: t.productName,
          qtyText: invDescribeQty(t, t.quantityChange),
          quantityChange: t.quantityChange,
          locationName: t.locationName,
          reason: t.reason,
          actorName: t.actorName
        }))
      })
    }
  })
}
