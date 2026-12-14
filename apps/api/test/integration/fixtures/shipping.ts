import { demoSlipPdf, multipart, tinyPng } from '../../../../../tests/support/slipPdf'
import { must, type ModuleFixture, type Owner } from './types'

/** Shipping: one upload in each workspace, and one of every record a Shipping route takes an id for in A. */
export const shippingFixture: ModuleFixture = async ({ A, B, ids, bodies }) => {
  const base = (o: Owner) => `/api/o/${o.slug}/shipping`
  const upload = async (o: Owner, suffix: string) => {
    const m = multipart([{ name: 'demo-slips.pdf', type: 'application/pdf', data: demoSlipPdf(suffix, true) }], { eventDate: '2026-03-14', sport: 'nfl' })
    return must(await o.client.req('POST', `${base(o)}/imports`, undefined, { payload: m.payload, headers: m.headers }), 'shipping upload')
  }
  const a = await upload(A, '71')
  await upload(B, '72')
  ids.shipImportId = a.body.importId
  ids.shipShowId = a.body.showIds[0]

  const breaks = must(await A.client.get(`${base(A)}/breaks?showId=${ids.shipShowId}`), 'shipping breaks').body
  ids.shipBreakId = breaks.breaks[0].id
  const detail = must(await A.client.get(`${base(A)}/breaks/${ids.shipBreakId}`), 'shipping break').body
  ids.shipSlotId = detail.slots[0].id
  ids.shipmentId = detail.slots[0].shipmentId

  const photo = multipart([{ name: 'products.png', type: 'image/png', data: tinyPng() }], { kind: 'products' }, 'file')
  const photos = must(await A.client.req('POST', `${base(A)}/orders/${ids.shipmentId}/photos`, undefined, { payload: photo.payload, headers: photo.headers }), 'shipping photo').body
  ids.shipPhotoId = photos.photos[0].id

  const warnings = must(await A.client.get(`${base(A)}/warnings`), 'shipping warnings').body
  ids.shipWarningId = warnings[0].id

  ids.shipSnapshotId = must(await A.client.post(`${base(A)}/snapshots`, { name: 'Alpha mid-night report' }), 'shipping snapshot').body.id
  ids.shipAssignmentId = must(await A.client.post(`${base(A)}/breaks/${ids.shipBreakId}/crew`, { userId: A.userId, note: 'Sort first' }), 'shipping crew').body.id
  ids.shipSupplyId = must(await A.client.post(`${base(A)}/supplies`, { name: 'Bubble mailers', unitCostCents: 25, shipRole: 'bubble_mailer' }), 'shipping supply').body.id
  ids.shipSupplyOrderId = must(await A.client.post(`${base(A)}/supply-orders`, { supplyId: ids.shipSupplyId, units: 2, itemsPerUnit: 50, totalCents: 2400 }), 'shipping supply order').body.id
  await B.client.post(`${base(B)}/supplies`, { name: 'Team bags' })

  const station = { station: 'isolation-bench-1' }
  Object.assign(bodies, {
    'PATCH /shipping/imports/:shipImportId': { name: 'Renamed by the wrong workspace' },
    'PATCH /shipping/shows/:shipShowId': { name: 'Renamed by the wrong workspace' },
    'POST /shipping/breaks/:shipBreakId/step': { step: 'sleeve', done: true },
    'POST /shipping/breaks/:shipBreakId/bag': { teamName: 'Chicago Bears', bagged: true },
    'POST /shipping/breaks/:shipBreakId/bag-all': { bagged: true },
    'PATCH /shipping/breaks/:shipBreakId': { status: 'packed' },
    'POST /shipping/breaks/:shipBreakId/top-sleeve-all': { on: true },
    'POST /shipping/breaks/:shipBreakId/crew': { userId: B.userId },
    'POST /shipping/slots/:shipSlotId/top-sleeve': { on: true },
    'POST /shipping/slots/:shipSlotId/bag': { bagged: true },
    'POST /shipping/slots/:shipSlotId/pick': { picked: true },
    'PATCH /shipping/orders/:shipmentId': { notes: 'Written by the wrong workspace' },
    'POST /shipping/orders/:shipmentId/stage': { stage: 'put_together' },
    'POST /shipping/orders/:shipmentId/pick-all': { picked: true },
    'POST /shipping/orders/:shipmentId/bench-picked': station,
    'POST /shipping/orders/:shipmentId/bench-packed': station,
    'POST /shipping/orders/:shipmentId/send-back': { ...station, reason: 'Wrong card' },
    'PATCH /shipping/snapshots/:shipSnapshotId': { name: 'Renamed by the wrong workspace' },
    'PATCH /shipping/warnings/:shipWarningId': { status: 'handled' },
    'PATCH /shipping/supplies/:shipSupplyId': { name: 'Renamed by the wrong workspace' },
    'POST /shipping/supplies/:shipSupplyId/purchase': { units: 1, itemsPerUnit: 10, totalCents: 500 },
    'POST /shipping/supplies/:shipSupplyId/use': { quantity: 1 },
    'POST /shipping/supplies/:shipSupplyId/adjust': { quantityChange: 5 },
    'POST /shipping/supply-orders/:shipSupplyOrderId/status': { status: 'cancelled' }
  })
}
