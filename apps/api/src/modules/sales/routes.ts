import { count, inArray } from 'drizzle-orm'
import { consignmentItems, consignmentOrders, salesOrderLines, salesOrders } from '@cfo/db'
import type { OrgRouter } from '../../platform/orgRoute'
import type { ModuleDeps } from '../index'
import { registerContactReferences } from '../contacts/service'
import { registerProductDeleteGuard } from '../inventory/products'
import { onStockLanded } from '../inventory/stock'
import { registerConsignmentRoutes } from './consignment'
import { registerExtraRoutes } from './extras'
import { registerOrderRoutes } from './orders'
import { fillWaitingOrders, stampedActorName } from './service'

/*
 * SALES ORDERS: billing buyers, what they bought, who has paid. Ported from
 * RM's Sales Orders. Split across:
 *   service.ts      loading, derived facts, the stock walk, the fill hook
 *   orders.ts       the board, the order record, writing, issuing, payments
 *   extras.ts       parcels, returns, the printable invoice, reminders, settings
 *   consignment.ts  goods out with a shop on consignment
 */

let hooked = false

function registerHooks(): void {
  if (hooked) return
  hooked = true

  // Stock landed (a receipt, a transfer in, a reversal): orders waiting for it fill, oldest first.
  onStockLanded(async (tx, orgId, landed) => {
    await fillWaitingOrders(tx, { orgId, userId: null, name: await stampedActorName(tx) }, landed.productId, landed.locationId)
  })

  registerProductDeleteGuard(async (tx, productId) => {
    const [a] = await tx.select({ n: count() }).from(salesOrderLines).where(inArray(salesOrderLines.productId, [productId]))
    if ((a?.n ?? 0) > 0) return `It is on ${a!.n} sales order line${a!.n === 1 ? '' : 's'}. Retire it instead, so those orders keep their history.`
    const [b] = await tx.select({ n: count() }).from(consignmentItems).where(inArray(consignmentItems.productId, [productId]))
    if ((b?.n ?? 0) > 0) return `It is on ${b!.n} consignment item${b!.n === 1 ? '' : 's'}. Retire it instead.`
    return null
  })

  registerContactReferences({
    label: 'sales orders',
    count: async (tx, ids) => {
      const rows = await tx.select({ id: salesOrders.customerId, n: count() }).from(salesOrders).where(inArray(salesOrders.customerId, ids)).groupBy(salesOrders.customerId)
      return new Map(rows.filter((r) => r.id).map((r) => [r.id!, Number(r.n)]))
    },
    repoint: async (tx, fromIds, toId) => {
      await tx.update(salesOrders).set({ customerId: toId }).where(inArray(salesOrders.customerId, fromIds))
      await tx.update(salesOrderLines).set({ supplierId: toId }).where(inArray(salesOrderLines.supplierId, fromIds))
    }
  })

  registerContactReferences({
    label: 'consignment orders',
    count: async (tx, ids) => {
      const rows = await tx.select({ id: consignmentOrders.consigneeId, n: count() }).from(consignmentOrders).where(inArray(consignmentOrders.consigneeId, ids)).groupBy(consignmentOrders.consigneeId)
      return new Map(rows.filter((r) => r.id).map((r) => [r.id!, Number(r.n)]))
    },
    repoint: async (tx, fromIds, toId) => {
      await tx.update(consignmentOrders).set({ consigneeId: toId }).where(inArray(consignmentOrders.consigneeId, fromIds))
    }
  })
}

export function registerSalesRoutes(r: OrgRouter, _deps: ModuleDeps): void {
  registerHooks()
  registerOrderRoutes(r)
  registerExtraRoutes(r)
  registerConsignmentRoutes(r)
}
