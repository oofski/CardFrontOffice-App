import { inArray, sql } from 'drizzle-orm'
import { inventoryLots, inventoryTransactions } from '@cfo/db'
import type { OrgRouter } from '../../platform/orgRoute'
import type { ModuleDeps } from '..'
import { registerContactReferences } from '../contacts/service'
import { registerProductRoutes } from './products'
import { registerStockRoutes } from './stockRoutes'
import { registerScanRoutes } from './scanRoutes'
import { registerIncomingRoutes } from './incomingRoutes'
import { registerSerialRoutes } from './serialRoutes'
import { registerCountRoutes } from './countRoutes'
import { registerOverviewRoutes } from './overviewRoutes'

/**
 * Inventory module routes: the catalog, stock by location, cost layers, the
 * ledger, scanning, incoming shipments, counts, serial numbers and labels.
 * The stock services other modules call are in stock.ts (see CONTRACT.md).
 */
export function registerInventoryRoutes(r: OrgRouter, deps: ModuleDeps): void {
  registerProductRoutes(r, deps)
  registerStockRoutes(r, deps)
  registerScanRoutes(r, deps)
  registerIncomingRoutes(r, deps)
  registerSerialRoutes(r, deps)
  registerCountRoutes(r, deps)
  registerOverviewRoutes(r, deps)

  // When contacts are combined, the suppliers on cost layers and the buyers on
  // counter sales follow the record kept.
  registerContactReferences({
    label: 'stock movements',
    count: async (tx, ids) => {
      const rows = await tx
        .select({ id: inventoryTransactions.contactId, n: sql<number>`count(*)::int` })
        .from(inventoryTransactions)
        .where(inArray(inventoryTransactions.contactId, ids))
        .groupBy(inventoryTransactions.contactId)
      return new Map(rows.map((r0) => [r0.id!, r0.n]))
    },
    repoint: async (tx, fromIds, toId) => {
      await tx.update(inventoryTransactions).set({ contactId: toId }).where(inArray(inventoryTransactions.contactId, fromIds))
    }
  })
  registerContactReferences({
    label: 'stock layers bought from them',
    count: async (tx, ids) => {
      const rows = await tx
        .select({ id: inventoryLots.supplierId, n: sql<number>`count(*)::int` })
        .from(inventoryLots)
        .where(inArray(inventoryLots.supplierId, ids))
        .groupBy(inventoryLots.supplierId)
      return new Map(rows.map((r0) => [r0.id!, r0.n]))
    },
    repoint: async (tx, fromIds, toId) => {
      await tx.update(inventoryLots).set({ supplierId: toId }).where(inArray(inventoryLots.supplierId, fromIds))
    }
  })
}
