import { must, type ModuleFixture } from './types'

/** A 1x1 PNG, enough for the image sniffer. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

/** One upload as multipart/form-data, built by hand so the real upload path runs. */
export function multipartImage(name = 'photo.png', bytes: Buffer = PNG): { payload: Buffer; headers: Record<string, string> } {
  const boundary = '----cfo-fixture-boundary'
  const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: image/png\r\n\r\n`)
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`)
  return { payload: Buffer.concat([head, bytes, tail]), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } }
}

/** Inventory: a product with stock, a second location, a photo and a ledger row in workspace A. */
export const inventoryFixture: ModuleFixture = async ({ A, ids, bodies }) => {
  const base = `/api/o/${A.slug}/inventory`
  const loc = must(await A.client.post(`${base}/locations`, { name: 'Alpha Back Room' }), 'location')
  ids.locationId = loc.body.id
  const p = must(
    await A.client.post(`${base}/products`, { name: 'Alpha Hobby Case', sku: 'ALPHA-01', upc: '012345678905', unitType: 'case', boxesPerCase: 12, avgCostCents: 120000, opening: { quantity: 24, locationId: ids.locationId } }),
    'product'
  )
  ids.productId = p.body.id
  const up = multipartImage()
  const ph = must(await A.client.req('POST', `${base}/products/${ids.productId}/photos`, undefined, { payload: up.payload, headers: up.headers }), 'photo')
  ids.photoId = ph.body.id
  const txns = must(await A.client.get(`${base}/transactions?productId=${ids.productId}`), 'transactions')
  ids.transactionId = txns.body.transactions[0].id

  // A receipt numbers its cases and boxes.
  must(await A.client.post(`${base}/products/${ids.productId}/receive`, { quantity: 12, locationId: ids.locationId, unitCostCents: 10000 }), 'receive')
  const serials = must(await A.client.get(`${base}/serials?productId=${ids.productId}`), 'serials')
  ids.serialId = serials.body.serials.find((s: { kind: string }) => s.kind === 'box').id
  const scan = must(await A.client.post(`${base}/scans`, { direction: 'in', clientToken: 'fixture-scan-0001', lines: [{ productId: ids.productId, quantity: 1, locationId: ids.locationId, rawCode: '012345678905' }] }), 'scan')
  ids.scanId = scan.body.scans[0]
  const inc = must(await A.client.post(`${base}/incoming`, { productId: ids.productId, locationId: ids.locationId, quantity: 2, reference: 'TRACK-0001' }), 'incoming')
  ids.incomingId = inc.body.id
  const count = must(await A.client.post(`${base}/counts/apply`, { text: 'SKU\tLocation\tQuantity\nALPHA-01\tAlpha Back Room\t3\n' }), 'count')
  ids.resetId = count.body.reset.id

  bodies['PATCH /inventory/products/:productId'] = { name: 'Renamed by the wrong workspace' }
  bodies['PATCH /inventory/incoming/:incomingId'] = { quantity: 9 }
  bodies['POST /inventory/serials/:serialId/correct'] = { swapWithId: ids.serialId }
  bodies['POST /inventory/products/:productId/recost'] = { unitCostCents: 100 }
  bodies['POST /inventory/products/:productId/receive'] = { quantity: 1 }
  bodies['POST /inventory/products/:productId/adjust'] = { change: 1, reason: 'wrong workspace' }
  bodies['POST /inventory/products/:productId/sell'] = { quantity: 1, unitPriceCents: 100 }
  bodies['POST /inventory/products/:productId/transfer'] = { fromLocationId: ids.locationId, toLocationId: ids.locationId, quantity: 1 }
  bodies['POST /inventory/products/:productId/open-case'] = { locationId: ids.locationId }
  bodies['POST /inventory/transactions/:transactionId/reverse'] = { reason: 'wrong workspace' }
  bodies['PATCH /inventory/locations/:locationId'] = { name: 'Renamed by the wrong workspace' }
}
