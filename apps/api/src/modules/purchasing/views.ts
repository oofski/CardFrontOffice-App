import { and, asc, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm'
import {
  businessDateOf,
  businessToday,
  contactAddressLines,
  invDescribeQty,
  invUnitsPerStockUnit,
  poAgeDays,
  poAgeTone,
  poClassifyPaidEvent,
  poColumnOf,
  poFold,
  poIsSettled,
  poMoneySplit,
  poOwedCents,
  poPaidBetweenSummary,
  poPaymentLabel,
  poReceivableProgressOf,
  poReceiveSummary,
  poSplitLabel,
  poUnpaidAging,
  PO_PAID_EVENT_KINDS,
  type PoPaidEntry,
  type PoStatus
} from '@cfo/domain'
import {
  inventorySerials,
  poLineReceipts,
  purchaseOrderAdjustments,
  purchaseOrderEvents,
  purchaseOrderLines,
  purchaseOrderParcels,
  purchaseOrderPayments,
  purchaseOrders,
  receivingLabelUnits,
  stockLocations,
  type OrgTx
} from '@cfo/db'
import type { OrgCtx } from '../../platform/orgRoute'
import { getContacts } from '../contacts/service'
import {
  MONEY_EVENT_KINDS,
  lineIsDrop,
  lineLocationId,
  lineTotalCents,
  loadLines,
  loadProductUnits,
  orderKind,
  parcelView,
  poLabel,
  receiptsOf,
  type LineRow,
  type PoRow,
  type ProductUnitsRow
} from './service'

const SETTLE = sql`now() - interval '3 days'`

/** Live work: not cancelled and not both paid and received, or finished within the last three days. */
const ON_BOARD = sql`((${purchaseOrders.status} <> 'cancelled' and (${purchaseOrders.paidAt} is null or ${purchaseOrders.receivedAt} is null or greatest(${purchaseOrders.paidAt}, ${purchaseOrders.receivedAt}) > ${SETTLE}))
  or (${purchaseOrders.status} = 'cancelled' and coalesce(${purchaseOrders.cancelledAt}, ${purchaseOrders.updatedAt}) > ${SETTLE}))`

export function shortDay(at: Date | string | null | undefined, zone: string): string {
  if (!at) return ''
  const day = businessDateOf(at instanceof Date ? at : new Date(at), zone)
  return new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' })
}

const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null)

async function locationNames(tx: OrgTx): Promise<Map<string, string>> {
  const rows = await tx.select({ id: stockLocations.id, name: stockLocations.name }).from(stockLocations)
  return new Map(rows.map((r) => [r.id, r.name]))
}

async function paidByOrder(tx: OrgTx, ids: string[]): Promise<Map<string, number>> {
  if (!ids.length) return new Map()
  const rows = await tx
    .select({ poId: purchaseOrderPayments.poId, paid: sql<number>`coalesce(sum(${purchaseOrderPayments.amountCents}), 0)`.mapWith(Number) })
    .from(purchaseOrderPayments)
    .where(inArray(purchaseOrderPayments.poId, ids))
    .groupBy(purchaseOrderPayments.poId)
  return new Map(rows.map((r) => [r.poId, r.paid]))
}

function destinationName(po: PoRow, contacts: Map<string, { name: string }>, locations: Map<string, string>): string {
  if (po.dropContactId) return contacts.get(po.dropContactId)?.name ?? 'A customer'
  if (po.locationId) return locations.get(po.locationId) ?? 'A location'
  return 'Default location'
}

interface RowFacts {
  po: PoRow
  lines: LineRow[]
  products: Map<string, ProductUnitsRow>
  contacts: Map<string, { name: string }>
  locations: Map<string, string>
  paidCents: number
  parcels: number
  zone: string
  today: string
  showMoney: boolean
}

function orderRow(f: RowFacts) {
  const { po, lines, products } = f
  const here = lines.filter((l) => !lineIsDrop(po, l))
  const progress = poReceivableProgressOf(here.map((l) => ({ receivable: l.quantity, received: l.qtyReceived, product: products.get(l.productId)! })))
  let dropUnits = 0
  for (const l of lines) if (lineIsDrop(po, l)) dropUnits += l.quantity / invUnitsPerStockUnit(products.get(l.productId)!)
  const kind = orderKind(po, lines, products)
  const supplier = po.supplierId ? { id: po.supplierId, name: f.contacts.get(po.supplierId)?.name ?? 'A supplier' } : null
  const paidAt = iso(po.paidAt)
  const receivedAt = iso(po.receivedAt)
  const pending = lines.filter((l) => l.pricePending).length
  const facts = { status: po.status, paidAt, receivedAt, cancelledAt: iso(po.cancelledAt) }
  const owedCents = poOwedCents({ ...facts, totalCents: po.totalCents, amountPaidCents: f.paidCents })
  const ageDays = po.status === 'received' && !po.paidAt ? poAgeDays({ poNumber: poLabel(po), status: po.status, totalCents: po.totalCents, receivedAt, orderedAt: iso(po.orderedAt) }, f.today, f.zone) : null
  const destination = destinationName(po, f.contacts, f.locations)
  return {
    id: po.id,
    number: poLabel(po),
    displayNumber: kind.displayNumber,
    orderKind: kind.kind,
    status: po.status as PoStatus,
    column: poColumnOf(facts),
    supplier,
    destination,
    orderedAt: iso(po.orderedAt),
    orderedDay: businessDateOf(po.orderedAt, f.zone),
    paidAt,
    receivedAt,
    cancelledAt: facts.cancelledAt,
    totalCents: po.totalCents,
    paidCents: f.paidCents,
    owedCents,
    lineCount: lines.length,
    pendingPriceCount: pending,
    products: lines.slice(0, 3).map((l) => products.get(l.productId)?.name ?? 'A product'),
    progress: { ...progress, summary: poReceiveSummary(progress) },
    ageDays,
    ageTone: ageDays === null ? null : poAgeTone(ageDays),
    parcelCount: f.parcels,
    paymentTiming: po.paymentTiming,
    paymentLabel: poPaymentLabel(po.paymentTiming),
    buyerLabel: !!po.buyerLabelAt,
    fold: poFold({
      status: po.status as PoStatus,
      supplier: supplier?.name ?? null,
      destination,
      totalCents: f.showMoney ? po.totalCents : null,
      paidCents: f.showMoney ? f.paidCents : null,
      paidAt,
      receivedAt,
      cancelledAt: facts.cancelledAt,
      receivableUnits: progress.ordered,
      receivedUnits: progress.received,
      dropUnits,
      lineCount: lines.length,
      sizeWords: `${progress.ordered + dropUnits === 1 ? '1 unit' : `${Math.round((progress.ordered + dropUnits) * 100) / 100} units`}`,
      pendingPriceCount: pending,
      trackingCount: f.parcels,
      dayOf: (at) => shortDay(at, f.zone)
    })
  }
}

export type OrderRow = ReturnType<typeof orderRow>

async function rowsFor(ctx: OrgCtx, pos: PoRow[]): Promise<OrderRow[]> {
  const ids = pos.map((p) => p.id)
  const lines = ids.length ? await ctx.tx.select().from(purchaseOrderLines).where(inArray(purchaseOrderLines.poId, ids)).orderBy(asc(purchaseOrderLines.position), asc(purchaseOrderLines.createdAt)) : []
  const products = await loadProductUnits(ctx.tx, lines.map((l) => l.productId))
  const contactIds = pos.flatMap((p) => [p.supplierId, p.dropContactId]).filter((x): x is string => !!x)
  const contacts = await getContacts(ctx.tx, [...new Set(contactIds)])
  const locations = await locationNames(ctx.tx)
  const paid = await paidByOrder(ctx.tx, ids)
  const parcelRows = ids.length
    ? await ctx.tx.select({ poId: purchaseOrderParcels.poId, n: sql<number>`count(*)`.mapWith(Number) }).from(purchaseOrderParcels).where(inArray(purchaseOrderParcels.poId, ids)).groupBy(purchaseOrderParcels.poId)
    : []
  const parcels = new Map(parcelRows.map((r) => [r.poId, r.n]))
  const byPo = new Map<string, LineRow[]>()
  for (const l of lines) byPo.set(l.poId, [...(byPo.get(l.poId) ?? []), l])
  const zone = ctx.org.timeZone
  const today = businessToday(zone)
  return pos.map((po) =>
    orderRow({ po, lines: byPo.get(po.id) ?? [], products, contacts, locations, paidCents: paid.get(po.id) ?? 0, parcels: parcels.get(po.id) ?? 0, zone, today, showMoney: ctx.can('costs.view') })
  )
}

/** The board: every live order, with the head figures and the age bar. */
export async function loadBoard(ctx: OrgCtx) {
  const pos = await ctx.tx.select().from(purchaseOrders).where(ON_BOARD).orderBy(desc(purchaseOrders.number)).limit(500)
  const orders = (await rowsFor(ctx, pos)).filter((o) => !poIsSettled(o))
  const zone = ctx.org.timeZone
  const aging = poUnpaidAging(
    orders.map((o) => ({ poNumber: o.number, status: o.status, totalCents: o.totalCents, amountPaidCents: o.paidCents, paidAt: o.paidAt, orderedAt: o.orderedAt, receivedAt: o.receivedAt })),
    businessToday(zone),
    zone
  )
  const owed = orders.filter((o) => o.owedCents > 0)
  return {
    orders,
    figures: { openCount: orders.filter((o) => o.status !== 'cancelled' && !(o.paidAt && o.receivedAt)).length, owedCount: owed.length, owedCents: owed.reduce((n, o) => n + o.owedCents, 0) },
    aging
  }
}

/** Finished orders, newest first: off the board three days after they were done. */
export async function loadHistory(ctx: OrgCtx, q: string | null) {
  const pos = await ctx.tx.select().from(purchaseOrders).where(sql`not ${ON_BOARD}`).orderBy(desc(purchaseOrders.number)).limit(300)
  let rows = await rowsFor(ctx, pos)
  if (q) {
    const needle = q.toLowerCase()
    rows = rows.filter((r) => [r.number, r.displayNumber, r.supplier?.name ?? '', r.destination, ...r.products].some((s) => s.toLowerCase().includes(needle)))
  }
  return { orders: rows }
}

/** One order, everything on it. */
export async function loadDetail(ctx: OrgCtx, poId: string) {
  const [po] = await ctx.tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, poId))
  if (!po) return null
  const [row] = await rowsFor(ctx, [po])
  const lines = await loadLines(ctx.tx, po.id)
  const products = await loadProductUnits(ctx.tx, lines.map((l) => l.productId))
  const locations = await locationNames(ctx.tx)
  const contactIds = [po.supplierId, po.dropContactId, ...lines.map((l) => l.dropContactId), ...lines.map((l) => l.supplierId)].filter((x): x is string => !!x)
  const contacts = await getContacts(ctx.tx, [...new Set(contactIds)])
  const receipts = await receiptsOf(ctx.tx, po.id)
  const adjustments = await ctx.tx.select().from(purchaseOrderAdjustments).where(eq(purchaseOrderAdjustments.poId, po.id)).orderBy(asc(purchaseOrderAdjustments.createdAt))
  const payments = await ctx.tx.select().from(purchaseOrderPayments).where(eq(purchaseOrderPayments.poId, po.id)).orderBy(asc(purchaseOrderPayments.createdAt))
  const parcels = await ctx.tx.select().from(purchaseOrderParcels).where(eq(purchaseOrderParcels.poId, po.id)).orderBy(asc(purchaseOrderParcels.position), asc(purchaseOrderParcels.createdAt))
  let events = await ctx.tx.select().from(purchaseOrderEvents).where(eq(purchaseOrderEvents.poId, po.id)).orderBy(asc(purchaseOrderEvents.createdAt))
  const showMoney = ctx.can('costs.view')
  if (!showMoney) events = events.filter((e) => !MONEY_EVENT_KINDS.has(e.kind))
  const receiptLineIds = new Set(receipts.map((r) => r.poLineId))
  const adjustmentsCents = adjustments.reduce((n, a) => n + a.amountCents, 0)
  const supplier = po.supplierId ? contacts.get(po.supplierId) : undefined
  const drop = po.dropContactId ? contacts.get(po.dropContactId) : undefined
  const onShelf = receipts.reduce((n, r) => n + r.quantity, 0)
  const zone = ctx.org.timeZone
  return {
    ...row!,
    notes: po.notes,
    shippingCostCents: po.shippingCostCents,
    locationId: po.locationId,
    dropContactId: po.dropContactId,
    orderedDay: businessDateOf(po.orderedAt, zone),
    buyerLabelAt: iso(po.buyerLabelAt),
    buyerLabelBy: po.buyerLabelBy,
    supplierContact: supplier ? { id: supplier.id, name: supplier.name, email: supplier.email, phone: supplier.phone, addressLines: contactAddressLines(supplier.bill) } : null,
    shipTo: drop
      ? { kind: 'customer' as const, name: drop.ship.shipName || drop.name, addressLines: contactAddressLines(drop.ship.line1 ? drop.ship : drop.bill) }
      : { kind: 'location' as const, name: row!.destination, addressLines: [] as string[] },
    money: {
      ...poMoneySplit({ totalCents: po.totalCents, shippingCostCents: po.shippingCostCents, adjustmentsCents }),
      paidCents: row!.paidCents,
      owedCents: row!.owedCents,
      splitLabel: poSplitLabel({ totalCents: po.totalCents, shippingCostCents: po.shippingCostCents, adjustmentsCents })
    },
    lines: lines.map((l) => {
      const p = products.get(l.productId)!
      const isDrop = lineIsDrop(po, l)
      const locId = lineLocationId(po, l)
      return {
        id: l.id,
        productId: l.productId,
        productName: p.name,
        sku: p.sku,
        unitType: p.unitType,
        boxesPerCase: p.boxesPerCase,
        quantity: l.quantity,
        looseUnits: l.looseUnits,
        qtyText: invDescribeQty(p, l.quantity, l.looseUnits),
        unitPriceCents: l.unitPriceCents,
        pricePending: l.pricePending,
        lineTotalCents: lineTotalCents(l, p),
        qtyReceived: l.qtyReceived,
        receivedText: invDescribeQty(p, l.qtyReceived),
        outstanding: isDrop ? 0 : l.quantity - l.qtyReceived,
        outstandingText: isDrop ? '' : invDescribeQty(p, l.quantity - l.qtyReceived),
        drop: isDrop,
        dropContactId: l.dropContactId,
        locationId: l.locationId,
        destination: isDrop
          ? (contacts.get(l.dropContactId ?? po.dropContactId ?? '')?.name ?? 'A customer')
          : locId
            ? (locations.get(locId) ?? 'A location')
            : 'Default location',
        hasReceipts: receiptLineIds.has(l.id)
      }
    }),
    receipts: receipts.map((r) => {
      const line = lines.find((l) => l.id === r.poLineId)!
      const p = products.get(line.productId)!
      return {
        id: r.id,
        lineId: r.poLineId,
        productName: p.name,
        quantity: r.quantity,
        qtyText: invDescribeQty(p, r.quantity, r.looseUnits),
        costCents: r.costCents,
        location: locations.get(r.locationId) ?? 'A location',
        serials: r.serials,
        at: iso(r.createdAt)
      }
    }),
    adjustments: adjustments.map((a) => {
      const line = a.poLineId ? lines.find((l) => l.id === a.poLineId) : undefined
      const p = line ? products.get(line.productId) : undefined
      return { id: a.id, amountCents: a.amountCents, note: a.note, lineId: a.poLineId, on: p && a.quantity ? `${invDescribeQty(p, a.quantity)} of ${p.name}` : null, at: iso(a.createdAt) }
    }),
    payments: payments.map((p) => ({ id: p.id, amountCents: p.amountCents, note: p.note, by: p.createdByName, at: iso(p.createdAt), day: businessDateOf(p.createdAt, zone) })),
    parcels: parcels.map(parcelView),
    events: events.map((e) => ({ id: e.id, kind: e.kind, fromStage: e.fromStage, toStage: e.toStage, detail: e.detail, by: e.actorName, at: iso(e.createdAt) })),
    canDelete: receipts.length === 0,
    unitsOnShelf: onShelf
  }
}

/** On its way: what is still due in, per product, and on which orders. */
export async function loadIncoming(ctx: OrgCtx) {
  const pos = await ctx.tx.select().from(purchaseOrders).where(sql`${purchaseOrders.status} in ('ordered', 'paid')`)
  if (!pos.length) return { products: [] }
  const byId = new Map(pos.map((p) => [p.id, p]))
  const lines = await ctx.tx.select().from(purchaseOrderLines).where(inArray(purchaseOrderLines.poId, pos.map((p) => p.id)))
  const due = lines.filter((l) => !lineIsDrop(byId.get(l.poId)!, l) && l.qtyReceived < l.quantity)
  const products = await loadProductUnits(ctx.tx, due.map((l) => l.productId))
  const contacts = await getContacts(ctx.tx, [...new Set(pos.map((p) => p.supplierId).filter((x): x is string => !!x))])
  const locations = await locationNames(ctx.tx)
  const out = new Map<string, { productId: string; name: string; sku: string; units: number; qtyText: string; orders: Array<{ poId: string; number: string; supplier: string | null; units: number; qtyText: string; orderedDay: string; destination: string }> }>()
  for (const l of due) {
    const p = products.get(l.productId)!
    const po = byId.get(l.poId)!
    const units = l.quantity - l.qtyReceived
    const entry = out.get(p.id) ?? { productId: p.id, name: p.name, sku: p.sku, units: 0, qtyText: '', orders: [] }
    entry.units += units
    const locId = lineLocationId(po, l)
    entry.orders.push({
      poId: po.id,
      number: poLabel(po),
      supplier: po.supplierId ? (contacts.get(po.supplierId)?.name ?? null) : null,
      units,
      qtyText: invDescribeQty(p, units),
      orderedDay: businessDateOf(po.orderedAt, ctx.org.timeZone),
      destination: locId ? (locations.get(locId) ?? 'A location') : 'Default location'
    })
    out.set(p.id, entry)
  }
  const list = [...out.values()].map((e) => ({ ...e, qtyText: invDescribeQty(products.get(e.productId)!, e.units) })).sort((a, b) => a.name.localeCompare(b.name))
  return { products: list }
}

/** In transit: the parcels on orders still waiting for their goods. */
export async function loadInTransit(ctx: OrgCtx) {
  const rows = await ctx.tx
    .select({ parcel: purchaseOrderParcels, po: purchaseOrders })
    .from(purchaseOrderParcels)
    .innerJoin(purchaseOrders, eq(purchaseOrders.id, purchaseOrderParcels.poId))
    .where(sql`${purchaseOrders.status} in ('ordered', 'paid')`)
    .orderBy(desc(purchaseOrders.number), asc(purchaseOrderParcels.position))
  const contacts = await getContacts(ctx.tx, [...new Set(rows.map((r) => r.po.supplierId).filter((x): x is string => !!x))])
  return {
    parcels: rows.map((r) => ({
      ...parcelView(r.parcel),
      poId: r.po.id,
      number: poLabel(r.po),
      supplier: r.po.supplierId ? (contacts.get(r.po.supplierId)?.name ?? null) : null,
      orderedDay: businessDateOf(r.po.orderedAt, ctx.org.timeZone)
    }))
  }
}

/** Every paying and unpaying act between two business days, in the workspace's zone. */
export async function loadPaidBetween(ctx: OrgCtx, range: { from: string; to: string }) {
  const zone = ctx.org.timeZone
  const lo = new Date(Date.parse(`${range.from}T00:00:00Z`) - 2 * 86_400_000)
  const hi = new Date(Date.parse(`${range.to}T00:00:00Z`) + 3 * 86_400_000)
  const events = await ctx.tx
    .select()
    .from(purchaseOrderEvents)
    .where(and(inArray(purchaseOrderEvents.kind, [...PO_PAID_EVENT_KINDS]), gte(purchaseOrderEvents.createdAt, lo), lte(purchaseOrderEvents.createdAt, hi)))
    .orderBy(asc(purchaseOrderEvents.createdAt))
  const inRange = events.filter((e) => {
    const day = businessDateOf(e.createdAt, zone)
    return day >= range.from && day <= range.to
  })
  const ids = [...new Set(inRange.map((e) => e.poId))]
  const pos = ids.length ? await ctx.tx.select().from(purchaseOrders).where(inArray(purchaseOrders.id, ids)) : []
  const poById = new Map(pos.map((p) => [p.id, p]))
  const paid = await paidByOrder(ctx.tx, ids)
  const contacts = await getContacts(ctx.tx, [...new Set(pos.map((p) => p.supplierId).filter((x): x is string => !!x))])
  const entries: PoPaidEntry[] = []
  for (const e of inRange) {
    const c = poClassifyPaidEvent(e)
    if (!c) continue
    const po = poById.get(e.poId)
    entries.push({
      id: e.id,
      poId: e.poId,
      poNumber: e.poNumber,
      supplier: po?.supplierId ? (contacts.get(po.supplierId)?.name ?? null) : null,
      at: e.createdAt.toISOString(),
      day: businessDateOf(e.createdAt, zone),
      kind: c.kind,
      what: c.what,
      amountCents: c.amountCents,
      actorName: e.actorName,
      totalCents: po?.totalCents ?? 0,
      paidSoFarCents: paid.get(e.poId) ?? 0,
      paidNow: !!po?.paidAt,
      status: po?.status ?? 'deleted'
    })
  }
  return { ...range, entries, summary: poPaidBetweenSummary(entries) }
}

/** Orders with sealed cases on the shelf, and whether each case's label has been printed. */
export async function loadLabelOrders(ctx: OrgCtx) {
  const receipts = await ctx.tx
    .select({ r: poLineReceipts, po: purchaseOrders })
    .from(poLineReceipts)
    .innerJoin(purchaseOrders, eq(purchaseOrders.id, poLineReceipts.poId))
    .where(sql`cardinality(${poLineReceipts.serials}) > 0 and ${purchaseOrders.status} <> 'cancelled'`)
    .orderBy(desc(purchaseOrders.number), asc(poLineReceipts.createdAt))
  const allSerials = [...new Set(receipts.flatMap((x) => x.r.serials))]
  if (!allSerials.length) return { orders: [] }
  const cases = await ctx.tx
    .select({ serial: inventorySerials.serial, productId: inventorySerials.productId, status: inventorySerials.status })
    .from(inventorySerials)
    .where(and(inArray(inventorySerials.serial, allSerials), eq(inventorySerials.kind, 'case')))
  const caseBySerial = new Map(cases.map((c) => [c.serial, c]))
  const printed = await ctx.tx
    .select({ serial: receivingLabelUnits.serial, at: receivingLabelUnits.createdAt })
    .from(receivingLabelUnits)
    .where(inArray(receivingLabelUnits.serial, allSerials))
    .orderBy(desc(receivingLabelUnits.createdAt))
  const printedAt = new Map<string, Date>()
  for (const p of printed) if (!printedAt.has(p.serial)) printedAt.set(p.serial, p.at)
  const products = await loadProductUnits(ctx.tx, cases.map((c) => c.productId))
  const contacts = await getContacts(ctx.tx, [...new Set(receipts.map((x) => x.po.supplierId).filter((x): x is string => !!x))])
  const orders = new Map<string, { poId: string; number: string; supplier: string | null; orderedDay: string; cases: Array<{ serial: string; productId: string; productName: string; sku: string; onHand: boolean; printedDay: string | null }> }>()
  for (const { r, po } of receipts) {
    const o = orders.get(po.id) ?? {
      poId: po.id,
      number: poLabel(po),
      supplier: po.supplierId ? (contacts.get(po.supplierId)?.name ?? null) : null,
      orderedDay: businessDateOf(po.orderedAt, ctx.org.timeZone),
      cases: []
    }
    for (const s of r.serials) {
      const c = caseBySerial.get(s)
      if (!c) continue
      const p = products.get(c.productId)
      const at = printedAt.get(s)
      o.cases.push({ serial: s, productId: c.productId, productName: p?.name ?? 'A product', sku: p?.sku ?? '', onHand: c.status === 'on_hand', printedDay: at ? businessDateOf(at, ctx.org.timeZone) : null })
    }
    if (o.cases.length) orders.set(po.id, o)
  }
  return { orders: [...orders.values()] }
}
