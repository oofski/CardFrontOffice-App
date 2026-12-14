import { must, type ModuleFixture } from './types'

/** Purchasing: an order in workspace A with a line, a receipt, a payment, an adjustment and a parcel. */
export const purchasingFixture: ModuleFixture = async ({ A, ids, bodies }) => {
  const base = `/api/o/${A.slug}/purchasing`
  const po = must(
    await A.client.post(`${base}/orders`, {
      supplierId: ids.contactId,
      locationId: ids.locationId,
      lines: [{ productId: ids.productId, quantity: 24, unitPriceCents: 120000 }],
      parcels: [{ trackingNumber: '1Z999AA10123456784', carrier: 'ups' }]
    }),
    'purchase order'
  )
  ids.poId = po.body.id
  ids.lineId = po.body.lines[0].id
  ids.parcelId = po.body.parcels[0].id
  const received = must(await A.client.post(`${base}/orders/${ids.poId}/receive`, { items: [{ lineId: ids.lineId, quantity: 12 }] }), 'receipt')
  ids.receiptId = received.body.receipts[0].id
  const paid = must(await A.client.post(`${base}/orders/${ids.poId}/payments`, { amountCents: 50000, note: 'Deposit' }), 'payment')
  ids.paymentId = paid.body.payments[0].id
  const adj = must(await A.client.post(`${base}/orders/${ids.poId}/adjustments`, { amountCents: -1000, note: 'Credit' }), 'adjustment')
  ids.adjustmentId = adj.body.adjustments[0].id

  bodies['PATCH /purchasing/orders/:poId'] = { notes: 'Edited by the wrong workspace' }
  bodies['POST /purchasing/orders/:poId/lines'] = { productId: ids.productId, quantity: 1, unitPriceCents: 100 }
  bodies['PATCH /purchasing/orders/:poId/lines/:lineId'] = { quantity: 13 }
  bodies['POST /purchasing/orders/:poId/status'] = { to: 'cancelled' }
  bodies['POST /purchasing/orders/:poId/receive'] = { items: [{ lineId: ids.lineId, quantity: 1 }] }
  bodies['POST /purchasing/orders/:poId/paid'] = { paid: true }
  bodies['POST /purchasing/orders/:poId/payments'] = { amountCents: 100 }
  bodies['POST /purchasing/orders/:poId/adjustments'] = { amountCents: -100 }
  bodies['POST /purchasing/orders/:poId/parcels'] = { trackingNumber: '123456789012' }
  bodies['PATCH /purchasing/orders/:poId/parcels/:parcelId'] = { service: 'Ground' }
  bodies['POST /purchasing/orders/:poId/force-delete'] = { removeStock: true }
}
