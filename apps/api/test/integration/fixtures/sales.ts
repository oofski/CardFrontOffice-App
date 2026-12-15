import { must, type ModuleFixture } from './types'

/** Sales: an order with a parcel, and a consignment with an item, in workspace A. */
export const salesFixture: ModuleFixture = async ({ A, ids, bodies }) => {
  const base = `/api/o/${A.slug}/sales`
  const order = must(
    await A.client.post(`${base}/orders`, {
      customerName: 'Alpha Buyer',
      invoiceDate: '2026-03-02',
      paymentTiming: 'delivery',
      lines: [{ productId: ids.productId, sellUnit: 'box', quantity: 1, rateCents: 15000 }]
    }),
    'sales order'
  )
  ids.orderId = order.body.id
  const parcel = must(await A.client.post(`${base}/orders/${ids.orderId}/parcels`, { carrier: 'usps', trackingNumber: '9400100000000000000000' }), 'parcel')
  ids.parcelId = parcel.body.parcels[0].id
  const cons = must(
    await A.client.post(`${base}/consignments`, { consignee: 'Alpha Shop', items: [{ productId: ids.productId, locationId: ids.locationId, quantity: 1 }] }),
    'consignment'
  )
  ids.consignmentId = cons.body.id
  ids.itemId = cons.body.items[0].id

  const line = { productId: ids.productId, sellUnit: 'box', quantity: 1, rateCents: 100 }
  bodies['PUT /sales/orders/:orderId'] = { customerName: 'Wrong workspace', invoiceDate: '2026-03-02', lines: [line] }
  bodies['POST /sales/orders/:orderId/status'] = { to: 'void' }
  bodies['POST /sales/orders/:orderId/payments'] = { amountCents: 100 }
  bodies['POST /sales/orders/:orderId/mark-paid'] = {}
  bodies['POST /sales/orders/:orderId/flag'] = { flag: 'inHand', on: true }
  bodies['PATCH /sales/orders/:orderId/shipping'] = { weightOz: 10 }
  bodies['POST /sales/orders/:orderId/parcels'] = { carrier: 'local' }
  bodies['POST /sales/orders/:orderId/returns'] = { lineId: ids.orderId, quantity: 1, refundCents: 0, restock: true }
  bodies['PATCH /sales/parcels/:parcelId'] = { trackingNumber: 'WRONG-WORKSPACE' }
  bodies['PATCH /sales/consignments/:consignmentId'] = { note: 'wrong workspace' }
  bodies['POST /sales/consignment-items/:itemId/settle'] = { sold: 1, returned: 0 }
  bodies['POST /sales/consignment-items/:itemId/paid'] = { paid: false }
}
