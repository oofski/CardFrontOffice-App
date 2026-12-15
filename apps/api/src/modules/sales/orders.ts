import { and, asc, desc, eq, ilike, inArray, ne, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import { can } from '@cfo/entitlements'
import {
  inventoryProducts,
  nextNumber,
  salesLineAllocations,
  salesOrderEvents,
  salesOrderLines,
  salesOrders,
  salesPayments,
  salesReturns,
  stockLocations,
  type OrgTx
} from '@cfo/db'
import {
  businessToday,
  isBusinessDate,
  salesBalance,
  salesCanMove,
  salesChargeTotal,
  salesHasAddress,
  salesIssueRefusal,
  salesLineAmount,
  salesLinesVsTotal,
  salesLooksLikeEmail,
  salesOrderDueDate,
  salesOrderProblem,
  salesOrderTotal,
  salesOrdersToCsv,
  salesPaymentProblem,
  salesSameAddress,
  salesSellOptions,
  salesTermsOf,
  salesTrackingUrl,
  SALES_BUYER_LABEL_OFF_EVENT,
  SALES_BUYER_LABEL_ON_EVENT,
  SALES_PAYMENT_METHODS,
  salesPaymentLabel,
  salesBoardColumn,
  salesPackReadyMoves,
  salesPackReadyRefusal,
  salesShelfShortfall
} from '@cfo/domain'
import type { OrgCtx, OrgRouter } from '../../platform/orgRoute'
import { badRequest, conflict } from '../../platform/errors'
import { parse, uuidOrNil } from '../../platform/validate'
import { ensureContact, getContact, updateContact } from '../contacts/service'
import { formatCents } from '@cfo/domain'
import {
  actorOf,
  addEvent,
  factsOf,
  forSalesViewer,
  getSettings,
  invoiceLabel,
  loadChildren,
  loadOrder,
  orderLabel,
  orderSummary,
  releaseAllStock,
  requireOrder,
  seesAllOrders,
  syncOrderStock,
  touchOrder,
  type LoadedOrder,
  type OrderRow
} from './service'

const text = (max: number) => z.string().trim().max(max).nullish()
const addressBody = z
  .object({ line1: text(200), line2: text(200), city: text(120), region: text(120), postalCode: text(40), country: text(80) })
  .partial()
  .nullish()

const sliceBody = z.object({
  quantity: z.number().int(),
  source: z.enum(['stock', 'dropship']),
  locationId: z.string().uuid().nullish(),
  supplierName: text(200),
  supplierId: z.string().uuid().nullish()
})

const lineBody = z.object({
  id: z.string().uuid().nullish(),
  productId: z.string().uuid().nullish(),
  item: z.string().trim().max(300).default(''),
  sku: text(120),
  description: text(1000),
  sellUnit: z.string().trim().max(20).nullish(),
  quantity: z.number().int(),
  rateCents: z.number().int(),
  amountCents: z.number().int().nullish(),
  taxRate: text(40),
  className: text(120),
  source: z.enum(['stock', 'dropship', 'service']).default('stock'),
  locationId: z.string().uuid().nullish(),
  supplierName: text(200),
  supplierId: z.string().uuid().nullish(),
  splits: z.array(sliceBody).max(20).nullish()
})

export const orderBody = z.object({
  customerId: z.string().uuid().nullish(),
  customerName: z.string().trim().max(200),
  email: text(200),
  bill: addressBody,
  ship: addressBody,
  shipName: text(200),
  terms: z.string().trim().max(40).nullish(),
  invoiceDate: z.string(),
  dueDate: z.string().nullish(),
  locationId: z.string().uuid().nullish(),
  memo: text(1000),
  message: text(1000),
  className: text(120),
  allowCard: z.boolean().default(false),
  paymentTiming: z.enum(['front', 'delivery']).nullish(),
  lines: z.array(lineBody).max(200)
})
type OrderInput = z.infer<typeof orderBody>

const nul = (v: string | null | undefined) => {
  const t = String(v ?? '').trim()
  return t ? t : null
}

/* ------------------------------------------------------------------------- */
/* WRITING AN ORDER                                                           */
/* ------------------------------------------------------------------------- */

async function checkLocation(tx: OrgTx, id: string | null | undefined, what: string): Promise<string | null> {
  if (!id) return null
  const [l] = await tx.select({ id: stockLocations.id }).from(stockLocations).where(eq(stockLocations.id, id))
  if (!l) throw badRequest(`${what}: that shelf was not found.`, 'invalid_input')
  return l.id
}

interface PreparedLine {
  id: string | null
  values: Omit<typeof salesOrderLines.$inferInsert, 'orgId' | 'orderId'>
  splits: Array<z.infer<typeof sliceBody>>
}

async function prepareLines(ctx: OrgCtx, input: OrderInput): Promise<PreparedLine[]> {
  const ids = [...new Set(input.lines.map((l) => l.productId).filter((v): v is string => !!v))]
  const products = ids.length ? await ctx.tx.select().from(inventoryProducts).where(inArray(inventoryProducts.id, ids)) : []
  const byId = new Map(products.map((p) => [p.id, p]))
  const dropship = can(ctx.entitlements, 'sales.dropship')
  const out: PreparedLine[] = []
  for (const [i, l] of input.lines.entries()) {
    const n = i + 1
    const p = l.productId ? byId.get(l.productId) : null
    if (l.productId && !p) throw badRequest(`Line ${n}: that product was not found.`, 'invalid_input')
    const uses = l.source === 'dropship' || (l.splits ?? []).some((s) => s.source === 'dropship')
    if (uses && !dropship) throw badRequest('Drop-ship lines are not part of this plan.', 'feature_missing')
    let sellUnit = nul(l.sellUnit) ?? 'unit'
    let unitsPer = 1
    if (p) {
      const opts = salesSellOptions(p)
      const opt = opts.find((o) => o.unit === sellUnit) ?? opts[0]!
      sellUnit = opt.unit
      unitsPer = opt.unitsPer
    }
    const source = !p && l.source === 'stock' ? 'service' : l.source
    const item = l.item.trim() || p?.name || ''
    await checkLocation(ctx.tx, l.locationId, `Line ${n}`)
    for (const s of l.splits ?? []) await checkLocation(ctx.tx, s.locationId, `Line ${n}`)
    out.push({
      id: l.id ?? null,
      values: {
        position: i,
        productId: p?.id ?? null,
        item,
        sku: nul(l.sku) ?? p?.sku ?? null,
        description: nul(l.description),
        sellUnit,
        unitsPer,
        quantity: l.quantity,
        rateCents: l.rateCents,
        amountCents: l.amountCents ?? salesLineAmount(l.quantity, l.rateCents),
        taxRate: nul(l.taxRate),
        className: nul(l.className),
        source,
        locationId: source === 'stock' ? (l.locationId ?? null) : null,
        supplierName: source === 'dropship' ? nul(l.supplierName) : null,
        supplierId: source === 'dropship' ? (l.supplierId ?? null) : null
      },
      splits: p ? (l.splits ?? []) : []
    })
  }
  return out
}

function validate(input: OrderInput, lines: PreparedLine[]): void {
  const problem = salesOrderProblem({
    customerName: input.customerName,
    invoiceDate: input.invoiceDate,
    dueDate: input.dueDate,
    lines: lines.map((l, i) => ({ item: l.values.item, quantity: input.lines[i]!.quantity, rateCents: input.lines[i]!.rateCents, amountCents: input.lines[i]!.amountCents, splits: l.splits }))
  })
  if (problem) throw badRequest(problem, 'invalid_input')
}

async function resolveCustomer(ctx: OrgCtx, input: OrderInput) {
  if (input.customerId) {
    try {
      return { contact: await getContact(ctx.tx, input.customerId, { followMerged: true }), created: false }
    } catch {
      throw badRequest('That customer was not found.', 'invalid_input')
    }
  }
  return ensureContact(ctx.tx, ctx.org.id, input.customerName, 'customer')
}

function headerValues(input: OrderInput, customer: { id: string; name: string }) {
  const terms = salesTermsOf(input.terms)
  const timing = input.paymentTiming ?? null
  const dueDate = timing ? salesOrderDueDate(input.invoiceDate, terms, timing) : input.dueDate && isBusinessDate(input.dueDate) ? input.dueDate : salesOrderDueDate(input.invoiceDate, terms, null)
  const b = input.bill ?? {}
  const s = input.ship ?? {}
  return {
    customerId: customer.id,
    customerName: input.customerName.trim() || customer.name,
    email: nul(input.email),
    billLine1: nul(b.line1),
    billLine2: nul(b.line2),
    billCity: nul(b.city),
    billRegion: nul(b.region),
    billPostalCode: nul(b.postalCode),
    billCountry: nul(b.country),
    shipName: nul(input.shipName),
    shipLine1: nul(s.line1),
    shipLine2: nul(s.line2),
    shipCity: nul(s.city),
    shipRegion: nul(s.region),
    shipPostalCode: nul(s.postalCode),
    shipCountry: nul(s.country),
    terms,
    invoiceDate: input.invoiceDate,
    dueDate,
    locationId: input.locationId ?? null,
    memo: nul(input.memo),
    message: nul(input.message),
    className: nul(input.className),
    allowCard: input.allowCard,
    paymentTiming: timing
  }
}

/** Teach the buyer's contact record what this order knows and it does not: an email, a ship-to. */
async function learnProfile(ctx: OrgCtx, contactId: string, input: OrderInput): Promise<string[]> {
  const learned: string[] = []
  const c = await getContact(ctx.tx, contactId)
  const patch: Parameters<typeof updateContact>[2] = {}
  const email = nul(input.email)
  if (email && !c.email && salesLooksLikeEmail(email)) {
    patch.email = email
    learned.push('email')
  }
  const ship = input.ship ?? null
  if (ship && salesHasAddress(ship) && !salesHasAddress(c.ship) && !salesSameAddress(ship, c.bill)) {
    patch.ship = { ...ship, shipName: nul(input.shipName) }
    learned.push('ship-to')
  }
  if (Object.keys(patch).length) await updateContact(ctx.tx, contactId, patch)
  return learned
}

async function writeLines(ctx: OrgCtx, orderId: string, lines: PreparedLine[], existing: string[]): Promise<void> {
  const keep = new Set(lines.map((l) => l.id).filter((v): v is string => !!v && existing.includes(v)))
  const gone = existing.filter((id) => !keep.has(id))
  if (gone.length) await ctx.tx.delete(salesOrderLines).where(inArray(salesOrderLines.id, gone))
  await ctx.tx.delete(salesLineAllocations).where(eq(salesLineAllocations.orderId, orderId))
  for (const l of lines) {
    let id: string
    if (l.id && keep.has(l.id)) {
      await ctx.tx.update(salesOrderLines).set({ ...l.values, updatedAt: new Date() }).where(eq(salesOrderLines.id, l.id))
      id = l.id
    } else {
      const [row] = await ctx.tx.insert(salesOrderLines).values({ ...l.values, orgId: ctx.org.id, orderId }).returning({ id: salesOrderLines.id })
      id = row!.id
    }
    for (const [i, s] of l.splits.entries()) {
      await ctx.tx.insert(salesLineAllocations).values({
        orgId: ctx.org.id,
        orderId,
        lineId: id,
        position: i,
        quantity: s.quantity,
        source: s.source,
        locationId: s.source === 'stock' ? (s.locationId ?? null) : null,
        supplierName: s.source === 'dropship' ? nul(s.supplierName) : null,
        supplierId: s.source === 'dropship' ? (s.supplierId ?? null) : null
      })
    }
  }
}

function auditShape(o: LoadedOrder) {
  return {
    number: orderLabel(o.order),
    customer: o.order.customerName,
    status: o.order.status,
    totalCents: o.order.totalCents,
    invoiceDate: o.order.invoiceDate,
    lines: o.lines.map((l) => ({ item: l.item, quantity: l.quantity, sellUnit: l.sellUnit, rateCents: l.rateCents, amountCents: l.amountCents, source: l.source }))
  }
}

/* ------------------------------------------------------------------------- */
/* THE DETAIL VIEW                                                            */
/* ------------------------------------------------------------------------- */

export async function orderDetail(ctx: OrgCtx, order: OrderRow) {
  const o = await loadOrder(ctx.tx, order)
  const settings = await getSettings(ctx.tx)
  const events = await ctx.tx.select().from(salesOrderEvents).where(and(eq(salesOrderEvents.orderKind, 'so'), eq(salesOrderEvents.orderId, order.id))).orderBy(desc(salesOrderEvents.createdAt))
  const returns = await ctx.tx.select().from(salesReturns).where(eq(salesReturns.orderId, order.id)).orderBy(desc(salesReturns.createdAt))
  const locIds = [...new Set([order.locationId, ...o.lines.map((l) => l.locationId), ...o.splits.map((s) => s.locationId), ...o.moves.map((m) => m.locationId)].filter((v): v is string => !!v))]
  const locs = locIds.length ? await ctx.tx.select({ id: stockLocations.id, name: stockLocations.name }).from(stockLocations).where(inArray(stockLocations.id, locIds)) : []
  const locName = new Map(locs.map((l) => [l.id, l.name]))
  const summary = orderSummary(ctx, o, settings.cardFeeBp)
  return forSalesViewer(ctx, {
    ...summary,
    bill: { line1: order.billLine1, line2: order.billLine2, city: order.billCity, region: order.billRegion, postalCode: order.billPostalCode, country: order.billCountry },
    ship: { line1: order.shipLine1, line2: order.shipLine2, city: order.shipCity, region: order.shipRegion, postalCode: order.shipPostalCode, country: order.shipCountry },
    shipName: order.shipName,
    locationId: order.locationId,
    locationName: order.locationId ? (locName.get(order.locationId) ?? null) : null,
    message: order.message,
    className: order.className,
    allowCard: order.allowCard,
    cardFeeBp: order.allowCard ? (order.cardFeeBp ?? settings.cardFeeBp) : null,
    issuedAt: order.issuedAt,
    weightOz: order.weightOz,
    lengthIn: order.lengthIn,
    widthIn: order.widthIn,
    heightIn: order.heightIn,
    shippingCostCents: order.shippingCostCents,
    labelCostCents: o.parcels.reduce((n, p) => n + (p.labelCostCents ?? 0), 0),
    linesVsTotalCents: salesLinesVsTotal({ totalCents: order.totalCents, lines: o.lines }),
    canWrite: (ctx.can('orders.write') || (ctx.can('orders.writeOwn') && order.createdBy === ctx.user.id)) && order.status !== 'void',
    canPay: ctx.can('payments.manage'),
    lines: o.lines.map((l) => {
      const moves = o.moves.filter((m) => m.lineId === l.id)
      return {
        id: l.id,
        productId: l.productId,
        item: l.item,
        sku: l.sku,
        description: l.description,
        sellUnit: l.sellUnit,
        unitsPer: l.unitsPer,
        quantity: l.quantity,
        rateCents: l.rateCents,
        amountCents: l.amountCents,
        taxRate: l.taxRate,
        className: l.className,
        source: l.source,
        locationId: l.locationId,
        locationName: l.locationId ? (locName.get(l.locationId) ?? null) : null,
        supplierName: l.supplierName,
        supplierId: l.supplierId,
        splits: o.splits
          .filter((s) => s.lineId === l.id)
          .map((s) => ({ id: s.id, quantity: s.quantity, source: s.source, locationId: s.locationId, locationName: s.locationId ? (locName.get(s.locationId) ?? null) : null, supplierName: s.supplierName, supplierId: s.supplierId })),
        takenUnits: moves.reduce((n, m) => n + m.quantity, 0),
        neededUnits: l.productId ? l.quantity * l.unitsPer : 0,
        costCents: moves.reduce((n, m) => n + m.costCents, 0)
      }
    }),
    payments: o.payments.map((p) => ({ id: p.id, amountCents: p.amountCents, method: p.method, reference: p.reference, actorName: p.actorName, createdAt: p.createdAt })),
    parcels: o.parcels.map((p) => ({
      id: p.id,
      carrier: p.carrier,
      service: p.service,
      trackingNumber: p.trackingNumber,
      trackingUrl: salesTrackingUrl(p.carrier, p.trackingNumber),
      labelCostCents: p.labelCostCents,
      shipsFrom: p.shipsFrom,
      shippedAt: p.shippedAt,
      createdAt: p.createdAt,
      lines: o.parcelLines.filter((x) => x.shipmentId === p.id).map((x) => ({ lineId: x.lineId, quantity: x.quantity }))
    })),
    returns: returns.map((r) => ({ id: r.id, lineId: r.lineId, item: r.item, sellUnit: r.sellUnit, quantity: r.quantity, refundCents: r.refundCents, restocked: r.restocked, costCents: r.costCents, reason: r.reason, returnDay: r.returnDay, actorName: r.actorName, createdAt: r.createdAt })),
    events: events.map((e) => ({ id: e.id, kind: e.kind, fromStage: e.fromStage, toStage: e.toStage, detail: e.detail, actorName: e.actorName, createdAt: e.createdAt })),
    paymentInstructions: settings.paymentInstructions
  })
}

/* ------------------------------------------------------------------------- */
/* ROUTES                                                                     */
/* ------------------------------------------------------------------------- */

const VIEW = ['orders.view', 'orders.write', 'orders.writeOwn', 'payments.manage'] as const
const WRITE = ['orders.write', 'orders.writeOwn'] as const

function visibleWhere(ctx: OrgCtx) {
  return seesAllOrders(ctx) ? undefined : eq(salesOrders.createdBy, ctx.user.id)
}

const listQuery = z.object({
  q: z.string().trim().max(200).optional(),
  status: z.enum(['draft', 'invoiced', 'completed', 'void', 'open']).optional(),
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  customerId: z.string().uuid().optional()
})

function searchWhere(q: string | undefined) {
  if (!q) return undefined
  const like = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`
  const digits = q.replace(/\D/g, '')
  return or(
    ilike(salesOrders.customerName, like),
    ilike(salesOrders.memo, like),
    digits ? sql`${salesOrders.number}::text = ${digits}` : undefined,
    digits ? sql`${salesOrders.invoiceNumber}::text = ${digits}` : undefined,
    sql`exists (select 1 from sales_order_lines l where l.order_id = ${salesOrders.id} and l.item ilike ${like})`
  )
}

export function registerOrderRoutes(r: OrgRouter): void {
  /** The board: every order not void and not yet settled, with the figures above it. */
  r.route({
    method: 'GET',
    url: '/sales/board',
    feature: 'sales.orders',
    permission: [...VIEW],
    handler: async (ctx) => {
      const settings = await getSettings(ctx.tx)
      const rows = await ctx.tx
        .select()
        .from(salesOrders)
        .where(and(ne(salesOrders.status, 'void'), visibleWhere(ctx)))
        .orderBy(desc(salesOrders.invoiceDate), desc(salesOrders.number))
        .limit(1000)
      const loaded = await loadChildren(ctx.tx, rows)
      const now = Date.now()
      const cards = loaded.map((o) => orderSummary(ctx, o, settings.cardFeeBp, now)).filter((c) => !c.settled)
      let owedCount = 0
      let outstandingCents = 0
      let onBoardCents = 0
      for (const c of cards) {
        onBoardCents += c.chargeTotalCents
        outstandingCents += c.owedCents
        if (c.owedCents > 0) owedCount++
      }
      return forSalesViewer(ctx, { cards, totals: { owedCount, outstandingCents, collectedCents: onBoardCents - outstandingCents, onBoardCents }, today: businessToday(ctx.org.timeZone) })
    }
  })

  /** Every order, settled and void included: the All orders tab. */
  r.route({
    method: 'GET',
    url: '/sales/orders',
    feature: 'sales.orders',
    permission: [...VIEW],
    handler: async (ctx, req) => {
      const q = parse(listQuery, req.query)
      const settings = await getSettings(ctx.tx)
      const conds = [visibleWhere(ctx), searchWhere(q.q)]
      if (q.status && q.status !== 'open') conds.push(eq(salesOrders.status, q.status))
      if (q.status === 'open') conds.push(ne(salesOrders.status, 'void'))
      if (q.year) conds.push(sql`extract(year from ${salesOrders.invoiceDate}) = ${q.year}`)
      if (q.customerId) conds.push(eq(salesOrders.customerId, q.customerId))
      const rows = await ctx.tx
        .select()
        .from(salesOrders)
        .where(and(...conds))
        .orderBy(desc(salesOrders.invoiceDate), desc(salesOrders.number))
        .limit(500)
      const loaded = await loadChildren(ctx.tx, rows)
      return forSalesViewer(
        ctx,
        loaded.map((o) => orderSummary(ctx, o, settings.cardFeeBp))
      )
    }
  })

  r.route({
    method: 'GET',
    url: '/sales/orders/:orderId',
    feature: 'sales.orders',
    permission: [...VIEW],
    handler: async (ctx, req) => {
      const { orderId } = req.params as { orderId: string }
      const order = await requireOrder(ctx, uuidOrNil(orderId))
      return orderDetail(ctx, order)
    }
  })

  r.route({
    method: 'POST',
    url: '/sales/orders',
    feature: 'sales.orders',
    permission: [...WRITE],
    handler: async (ctx, req) => {
      const input = parse(orderBody, req.body)
      const lines = await prepareLines(ctx, input)
      validate(input, lines)
      await checkLocation(ctx.tx, input.locationId, 'The order')
      const { contact, created } = await resolveCustomer(ctx, input)
      const number = await nextNumber(ctx.tx, 'sales_order')
      const settings = await getSettings(ctx.tx)
      const total = salesOrderTotal(lines.map((l) => ({ amountCents: l.values.amountCents ?? 0 })))
      const [order] = await ctx.tx
        .insert(salesOrders)
        .values({
          ...headerValues(input, contact),
          orgId: ctx.org.id,
          number,
          status: 'draft',
          totalCents: total,
          totalChangedAt: new Date(),
          cardFeeBp: input.allowCard ? settings.cardFeeBp : null,
          createdBy: ctx.user.id,
          createdByName: ctx.user.name ?? null
        })
        .returning()
      await writeLines(ctx, order!.id, lines, [])
      const actor = actorOf(ctx)
      const learned = await learnProfile(ctx, contact.id, input)
      await addEvent(ctx.tx, actor, order!.id, 'created', `Written for ${order!.customerName}, ${formatCents(total)}${created ? ' (new customer added)' : ''}${learned.length ? `; saved their ${learned.join(' and ')} to their contact` : ''}`, { to: 'draft' })
      await syncOrderStock(ctx.tx, actor, order!.id)
      const after = await loadOrder(ctx.tx, order!)
      await ctx.audit({ action: 'sales.order.create', entity: 'sales_order', entityId: order!.id, after: auditShape(after) })
      return orderDetail(ctx, order!)
    }
  })

  r.route({
    method: 'PUT',
    url: '/sales/orders/:orderId',
    feature: 'sales.orders',
    permission: [...WRITE],
    handler: async (ctx, req) => {
      const { orderId } = req.params as { orderId: string }
      const before = await requireOrder(ctx, uuidOrNil(orderId), 'write', true)
      if (before.status === 'void') throw conflict('That order was voided, so it can no longer be edited. Copy it to a new order instead.', 'order_void')
      const input = parse(orderBody, req.body)
      if (input.lines.length === 0) throw badRequest('An order has to have at least one line. Void it instead of emptying it.', 'invalid_input')
      const lines = await prepareLines(ctx, input)
      validate(input, lines)
      await checkLocation(ctx.tx, input.locationId, 'The order')
      const { contact } = await resolveCustomer(ctx, input)
      const loadedBefore = await loadOrder(ctx.tx, before)
      const total = salesOrderTotal(lines.map((l) => ({ amountCents: l.values.amountCents ?? 0 })))
      const settings = await getSettings(ctx.tx)
      const head = headerValues(input, contact)
      await touchOrder(ctx.tx, before.id, {
        ...head,
        totalCents: total,
        totalChangedAt: total !== before.totalCents ? new Date() : before.totalChangedAt,
        cardFeeBp: input.allowCard ? (before.cardFeeBp ?? settings.cardFeeBp) : null
      })
      await writeLines(
        ctx,
        before.id,
        lines,
        loadedBefore.lines.map((l) => l.id)
      )
      const actor = actorOf(ctx)
      await learnProfile(ctx, contact.id, input)
      const changes: string[] = []
      if (total !== before.totalCents) changes.push(`total ${formatCents(before.totalCents)} → ${formatCents(total)}`)
      if (head.customerName !== before.customerName) changes.push(`buyer ${before.customerName} → ${head.customerName}`)
      if (head.paymentTiming !== before.paymentTiming) changes.push(`payment ${salesPaymentLabel(before.paymentTiming) || 'not set'} → ${salesPaymentLabel(head.paymentTiming) || 'not set'}`)
      await addEvent(ctx.tx, actor, before.id, 'edited', changes.length ? `Edited: ${changes.join('; ')}` : 'Edited')
      await syncOrderStock(ctx.tx, actor, before.id)
      const [order] = await ctx.tx.select().from(salesOrders).where(eq(salesOrders.id, before.id))
      await ctx.audit({ action: 'sales.order.update', entity: 'sales_order', entityId: before.id, before: auditShape(loadedBefore), after: auditShape(await loadOrder(ctx.tx, order!)) })
      return orderDetail(ctx, order!)
    }
  })

  r.route({
    method: 'DELETE',
    url: '/sales/orders/:orderId',
    feature: 'sales.orders',
    permission: [...WRITE],
    handler: async (ctx, req) => {
      const { orderId } = req.params as { orderId: string }
      const order = await requireOrder(ctx, uuidOrNil(orderId), 'write', true)
      const o = await loadOrder(ctx.tx, order)
      if (o.payments.length > 0) throw conflict('Money is recorded against this order. Mark it not paid first, or void it instead.', 'has_payments')
      if (order.invoiceNumber !== null) throw conflict('This order has an invoice number, so it is voided rather than deleted.', 'invoiced')
      const actor = actorOf(ctx)
      await releaseAllStock(ctx.tx, actor, order.id, `${orderLabel(order)} deleted`)
      await ctx.tx.delete(salesOrders).where(eq(salesOrders.id, order.id))
      await addEvent(ctx.tx, actor, order.id, 'deleted', `${orderLabel(order)} for ${order.customerName} deleted; its stock went back on the shelf.`)
      await ctx.audit({ action: 'sales.order.delete', entity: 'sales_order', entityId: order.id, before: auditShape(o) })
      return { ok: true }
    }
  })

  /** Copy an order (a voided one included) to a new draft. */
  r.route({
    method: 'POST',
    url: '/sales/orders/:orderId/copy',
    feature: 'sales.orders',
    permission: [...WRITE],
    handler: async (ctx, req) => {
      const { orderId } = req.params as { orderId: string }
      const src = await requireOrder(ctx, uuidOrNil(orderId))
      const o = await loadOrder(ctx.tx, src)
      const number = await nextNumber(ctx.tx, 'sales_order')
      const today = businessToday(ctx.org.timeZone)
      const { id: _id, number: _n, invoiceNumber: _i, createdAt: _c, updatedAt: _u, ...rest } = src
      const [order] = await ctx.tx
        .insert(salesOrders)
        .values({
          ...rest,
          number,
          status: 'draft',
          invoiceDate: today,
          dueDate: salesOrderDueDate(today, src.terms, src.paymentTiming as 'front' | 'delivery' | null),
          issuedAt: null,
          issuedBy: null,
          paidAt: null,
          paidBy: null,
          paidUpFront: false,
          paymentMethod: null,
          paymentReference: null,
          readyToShipAt: null,
          itemsInHandAt: null,
          itemsInHandBy: null,
          forceReadyAt: null,
          forceReadyBy: null,
          shippingDoneAt: null,
          shippingDoneBy: null,
          packReadyAt: null,
          packReadyBy: null,
          packReadyMoved: false,
          lastRemindedAt: null,
          qboId: null,
          qboSyncedAt: null,
          totalChangedAt: new Date(),
          createdBy: ctx.user.id,
          createdByName: ctx.user.name ?? null
        })
        .returning()
      for (const l of o.lines) {
        const { id, orderId: _o, createdAt: _lc, updatedAt: _lu, ...lv } = l
        const [nl] = await ctx.tx.insert(salesOrderLines).values({ ...lv, orderId: order!.id }).returning({ id: salesOrderLines.id })
        for (const s of o.splits.filter((x) => x.lineId === id)) {
          const { id: _sid, orderId: _so, lineId: _sl, createdAt: _sc, ...sv } = s
          await ctx.tx.insert(salesLineAllocations).values({ ...sv, orderId: order!.id, lineId: nl!.id })
        }
      }
      const actor = actorOf(ctx)
      await addEvent(ctx.tx, actor, order!.id, 'created', `Copied from ${orderLabel(src)}`, { to: 'draft' })
      await syncOrderStock(ctx.tx, actor, order!.id)
      await ctx.audit({ action: 'sales.order.copy', entity: 'sales_order', entityId: order!.id, before: { from: orderLabel(src) }, after: auditShape(await loadOrder(ctx.tx, order!)) })
      return orderDetail(ctx, order!)
    }
  })

  /** Issue the invoice: it takes the next invoice number and the order leaves draft. */
  r.route({
    method: 'POST',
    url: '/sales/orders/:orderId/issue',
    feature: 'sales.invoices',
    permission: ['orders.write', 'orders.writeOwn', 'payments.manage'],
    handler: async (ctx, req) => {
      const { orderId } = req.params as { orderId: string }
      const order = await requireOrder(ctx, uuidOrNil(orderId), ctx.can('payments.manage') ? 'view' : 'write', true)
      const refusal = salesIssueRefusal(order)
      if (refusal) throw conflict(refusal, 'cannot_issue')
      if (order.invoiceNumber !== null) throw conflict('This invoice was already issued.', 'already_issued')
      const invoiceNumber = await nextNumber(ctx.tx, 'invoice')
      const status = order.status === 'draft' ? 'invoiced' : order.status
      await touchOrder(ctx.tx, order.id, { invoiceNumber, status, issuedAt: new Date(), issuedBy: ctx.user.id })
      await addEvent(ctx.tx, actorOf(ctx), order.id, 'issued', `Invoice ${invoiceLabel({ invoiceNumber })} issued`, { from: order.status, to: status })
      await ctx.audit({ action: 'sales.order.issue', entity: 'sales_order', entityId: order.id, before: { status: order.status, invoiceNumber: null }, after: { status, invoiceNumber } })
      return orderDetail(ctx, (await requireOrder(ctx, order.id))!)
    }
  })

  /** Move the stored stage: To completed, Void, or back from completed. */
  r.route({
    method: 'POST',
    url: '/sales/orders/:orderId/status',
    feature: 'sales.orders',
    permission: [...WRITE],
    handler: async (ctx, req) => {
      const { orderId } = req.params as { orderId: string }
      const order = await requireOrder(ctx, uuidOrNil(orderId), 'write', true)
      const { to } = parse(z.object({ to: z.enum(['invoiced', 'completed', 'void']) }), req.body)
      if (to === 'invoiced' && order.status === 'completed') {
        // Taking a hand-moved card back out of Completed.
      } else if (!salesCanMove(order.status, to)) {
        throw conflict(order.status === 'void' ? 'That order was voided.' : 'That move is not available.', 'bad_move')
      }
      if (to === 'invoiced' && order.status === 'draft') throw conflict('Issue the invoice to move it out of draft.', 'bad_move')
      const actor = actorOf(ctx)
      const set: Partial<typeof salesOrders.$inferInsert> = { status: to }
      if (to === 'void') {
        Object.assign(set, { paidAt: null, paidBy: null, readyToShipAt: null, forceReadyAt: null, packReadyAt: null, packReadyMoved: false })
      }
      await touchOrder(ctx.tx, order.id, set)
      if (to === 'void') await releaseAllStock(ctx.tx, actor, order.id, `${orderLabel(order)} voided`)
      await addEvent(ctx.tx, actor, order.id, to === 'void' ? 'voided' : 'stage', to === 'void' ? 'Voided; its stock went back on the shelf.' : null, { from: order.status, to })
      await ctx.audit({ action: `sales.order.${to === 'void' ? 'void' : 'stage'}`, entity: 'sales_order', entityId: order.id, before: { status: order.status }, after: { status: to } })
      return orderDetail(ctx, (await requireOrder(ctx, order.id))!)
    }
  })

  /* --------------------------- payments --------------------------------- */

  const paymentBody = z.object({
    amountCents: z.number().int(),
    method: z.enum(SALES_PAYMENT_METHODS).nullish(),
    reference: z.string().trim().max(200).nullish(),
    markPaid: z.boolean().default(true)
  })

  async function settle(ctx: OrgCtx, order: OrderRow, markPaid: boolean, method: string | null, reference: string | null) {
    const o = await loadOrder(ctx.tx, order)
    const settings = await getSettings(ctx.tx)
    const charge = salesChargeTotal({ ...order, cardFeeBp: order.allowCard ? (order.cardFeeBp ?? settings.cardFeeBp) : null })
    const bal = salesBalance(charge, o.payments)
    const f = factsOf(o)
    const shipped = f.parcels.some((p) => (p.trackingNumber ?? '').trim() || p.carrier === 'local')
    const set: Partial<typeof salesOrders.$inferInsert> = {
      paymentMethod: method ?? order.paymentMethod,
      paymentReference: reference ?? order.paymentReference,
      paidUpFront: order.paidUpFront || !shipped,
      readyToShipAt: order.readyToShipAt ?? new Date()
    }
    if (bal.settled && markPaid) Object.assign(set, { paidAt: new Date(), paidBy: ctx.user.id })
    await touchOrder(ctx.tx, order.id, set)
    return bal
  }

  r.route({
    method: 'POST',
    url: '/sales/orders/:orderId/payments',
    feature: 'sales.payments',
    permission: 'payments.manage',
    handler: async (ctx, req) => {
      const { orderId } = req.params as { orderId: string }
      const order = await requireOrder(ctx, uuidOrNil(orderId), 'pay', true)
      if (order.status === 'void') throw conflict('That order was voided, so it can neither owe nor be paid.', 'order_void')
      const body = parse(paymentBody, req.body)
      const o = await loadOrder(ctx.tx, order)
      const settings = await getSettings(ctx.tx)
      const charge = salesChargeTotal({ ...order, cardFeeBp: order.allowCard ? (order.cardFeeBp ?? settings.cardFeeBp) : null })
      const already = o.payments.reduce((n, p) => n + p.amountCents, 0)
      if (order.paidAt) throw conflict('This order is already marked paid.', 'already_paid')
      const problem = salesPaymentProblem({ amountCents: body.amountCents, reference: body.reference }, charge, already)
      if (problem) throw badRequest(problem, 'invalid_input')
      const [p] = await ctx.tx
        .insert(salesPayments)
        .values({ orgId: ctx.org.id, orderId: order.id, amountCents: body.amountCents, method: body.method ?? null, reference: nul(body.reference), createdBy: ctx.user.id, actorName: ctx.user.name ?? null })
        .returning()
      const bal = await settle(ctx, order, body.markPaid, body.method ?? null, nul(body.reference))
      const left = bal.settled ? 'settled in full' : `${formatCents(bal.outstandingCents)} still owing`
      await addEvent(ctx.tx, actorOf(ctx), order.id, 'payment', `Paid ${formatCents(body.amountCents)}${body.method ? ` by ${body.method}` : ''}${body.reference ? ` (${body.reference.trim()})` : ''}: ${left}`)
      await ctx.audit({ action: 'sales.payment.record', entity: 'sales_payment', entityId: p!.id, after: { order: orderLabel(order), amountCents: body.amountCents, method: body.method ?? null, settled: bal.settled } })
      return orderDetail(ctx, (await requireOrder(ctx, order.id))!)
    }
  })

  /** Mark paid in full: records whatever is left as one payment. */
  r.route({
    method: 'POST',
    url: '/sales/orders/:orderId/mark-paid',
    feature: 'sales.payments',
    permission: 'payments.manage',
    handler: async (ctx, req) => {
      const { orderId } = req.params as { orderId: string }
      const order = await requireOrder(ctx, uuidOrNil(orderId), 'pay', true)
      if (order.status === 'void') throw conflict('That order was voided, so it can neither owe nor be paid.', 'order_void')
      if (order.paidAt) throw conflict('This order is already marked paid.', 'already_paid')
      const body = parse(z.object({ method: z.enum(SALES_PAYMENT_METHODS).nullish(), reference: z.string().trim().max(120).nullish() }), req.body ?? {})
      const o = await loadOrder(ctx.tx, order)
      const settings = await getSettings(ctx.tx)
      const charge = salesChargeTotal({ ...order, cardFeeBp: order.allowCard ? (order.cardFeeBp ?? settings.cardFeeBp) : null })
      const left = charge - o.payments.reduce((n, p) => n + p.amountCents, 0)
      if (left > 0) {
        await ctx.tx.insert(salesPayments).values({ orgId: ctx.org.id, orderId: order.id, amountCents: left, method: body.method ?? null, reference: nul(body.reference) ?? 'Marked paid in full', createdBy: ctx.user.id, actorName: ctx.user.name ?? null })
      }
      await settle(ctx, order, true, body.method ?? null, nul(body.reference))
      await addEvent(ctx.tx, actorOf(ctx), order.id, 'payment', `Marked paid in full${left > 0 ? ` (${formatCents(left)})` : ''}${body.method ? ` by ${body.method}` : ''}`)
      await ctx.audit({ action: 'sales.payment.mark_paid', entity: 'sales_order', entityId: order.id, before: { paidAt: null }, after: { paidCents: charge } })
      return orderDetail(ctx, (await requireOrder(ctx, order.id))!)
    }
  })

  /** Mark not paid: withdraws every payment recorded here. Nothing is refunded. */
  r.route({
    method: 'DELETE',
    url: '/sales/orders/:orderId/payments',
    feature: 'sales.payments',
    permission: 'payments.manage',
    handler: async (ctx, req) => {
      const { orderId } = req.params as { orderId: string }
      const order = await requireOrder(ctx, uuidOrNil(orderId), 'pay', true)
      const o = await loadOrder(ctx.tx, order)
      if (o.payments.length === 0 && !order.paidAt) throw conflict('Nothing is recorded against this order.', 'not_paid')
      await ctx.tx.delete(salesPayments).where(eq(salesPayments.orderId, order.id))
      await touchOrder(ctx.tx, order.id, { paidAt: null, paidBy: null, paidUpFront: false, paymentMethod: null, paymentReference: null })
      const was = o.payments.reduce((n, p) => n + p.amountCents, 0)
      await addEvent(ctx.tx, actorOf(ctx), order.id, 'payment', `Marked not paid: ${formatCents(was)} withdrawn`)
      await ctx.audit({ action: 'sales.payment.withdraw', entity: 'sales_order', entityId: order.id, before: { paidCents: was, paidAt: order.paidAt }, after: { paidCents: 0, paidAt: null } })
      return orderDetail(ctx, (await requireOrder(ctx, order.id))!)
    }
  })

  /* ---------------------------- the toggles ------------------------------ */

  r.route({
    method: 'POST',
    url: '/sales/orders/:orderId/flag',
    feature: 'sales.orders',
    permission: [...WRITE],
    handler: async (ctx, req) => {
      const { orderId } = req.params as { orderId: string }
      const order = await requireOrder(ctx, uuidOrNil(orderId), 'write', true)
      if (order.status === 'void') throw conflict('That order was voided.', 'order_void')
      const { flag, on } = parse(z.object({ flag: z.enum(['inHand', 'sendAnyway', 'shippingDone', 'buyerLabel', 'packReady']), on: z.boolean() }), req.body)
      const now = new Date()
      const who = ctx.user.name ?? null
      const actor = actorOf(ctx)
      const o = await loadOrder(ctx.tx, order)
      const f = factsOf(o)
      let set: Partial<typeof salesOrders.$inferInsert> = {}
      let detail = ''
      if (flag === 'inHand') {
        set = on ? { itemsInHandAt: now, itemsInHandBy: who } : { itemsInHandAt: null, itemsInHandBy: null }
        const short = salesShelfShortfall(f)
        detail = on ? `Goods in hand${short > 0 ? ` (${short} still short on the shelf; the books are short by that until it arrives)` : ''}` : 'No longer in hand'
      } else if (flag === 'sendAnyway') {
        set = on ? { forceReadyAt: now, forceReadyBy: who } : { forceReadyAt: null, forceReadyBy: null, packReadyMoved: false }
        detail = on ? 'Send anyway: moved to Ready to ship by hand' : 'Send anyway taken off: back to the usual gates'
      } else if (flag === 'shippingDone') {
        set = on ? { shippingDoneAt: now, shippingDoneBy: who } : { shippingDoneAt: null, shippingDoneBy: null }
        detail = on ? 'Shipping closed out: every box accounted for' : 'Shipping reopened: there is more to go out'
      } else if (flag === 'buyerLabel') {
        set = on ? { buyerLabelAt: now, buyerLabelBy: who } : { buyerLabelAt: null, buyerLabelBy: null }
        detail = on ? SALES_BUYER_LABEL_ON_EVENT : SALES_BUYER_LABEL_OFF_EVENT
      } else {
        if (on) {
          const refusal = salesPackReadyRefusal(f)
          if (refusal) throw conflict(refusal, 'cannot_pack')
          const moves = salesPackReadyMoves(f)
          set = { packReadyAt: now, packReadyBy: who, packReadyMoved: moves, ...(moves && !order.forceReadyAt ? { forceReadyAt: now, forceReadyBy: who } : {}) }
          detail = moves ? 'Marked Ready to pack: moved to Ready to ship by hand; the payment is unchanged' : 'Marked Ready to pack'
        } else {
          set = { packReadyAt: null, packReadyBy: null, packReadyMoved: false, ...(order.packReadyMoved ? { forceReadyAt: null, forceReadyBy: null } : {}) }
          detail = order.packReadyMoved ? 'Taken off Ready to pack: back to the usual gates' : 'Taken off Ready to pack'
        }
      }
      const fromCol = salesBoardColumn(f)
      await touchOrder(ctx.tx, order.id, set)
      const after = await requireOrder(ctx, order.id)
      const toCol = salesBoardColumn(factsOf(await loadOrder(ctx.tx, after)))
      await addEvent(ctx.tx, actor, order.id, flag, detail, fromCol !== toCol ? { from: fromCol, to: toCol } : {})
      await ctx.audit({ action: `sales.order.${flag}`, entity: 'sales_order', entityId: order.id, before: { on: !on }, after: { on } })
      return orderDetail(ctx, after)
    }
  })

  /** Shipping details: payment timing, parcel size, postage, the ship-to. */
  r.route({
    method: 'PATCH',
    url: '/sales/orders/:orderId/shipping',
    feature: 'sales.orders',
    permission: [...WRITE],
    handler: async (ctx, req) => {
      const { orderId } = req.params as { orderId: string }
      const order = await requireOrder(ctx, uuidOrNil(orderId), 'write', true)
      if (order.status === 'void') throw conflict('That order was voided.', 'order_void')
      const dim = z.number().int().min(1).max(100000).nullish()
      const body = parse(
        z.object({
          paymentTiming: z.enum(['front', 'delivery']).nullish(),
          weightOz: dim,
          lengthIn: dim,
          widthIn: dim,
          heightIn: dim,
          shippingCostCents: z.number().int().min(0).max(100_000_00).nullish(),
          ship: addressBody,
          shipName: text(200)
        }),
        req.body
      )
      const set: Partial<typeof salesOrders.$inferInsert> = {}
      const notes: string[] = []
      if (body.paymentTiming !== undefined && body.paymentTiming !== order.paymentTiming) {
        set.paymentTiming = body.paymentTiming
        set.dueDate = salesOrderDueDate(order.invoiceDate, order.terms, body.paymentTiming)
        notes.push(`Payment: ${salesPaymentLabel(body.paymentTiming) || 'not set'}`)
      }
      for (const k of ['weightOz', 'lengthIn', 'widthIn', 'heightIn'] as const) if (body[k] !== undefined) set[k] = body[k]
      if (body.weightOz !== undefined || body.lengthIn !== undefined) notes.push('Parcel size updated')
      if (body.shippingCostCents !== undefined) {
        set.shippingCostCents = body.shippingCostCents
        notes.push(`Postage ${body.shippingCostCents === null ? 'cleared' : formatCents(body.shippingCostCents)}`)
      }
      if (body.ship !== undefined) {
        const s = body.ship ?? {}
        Object.assign(set, { shipLine1: nul(s.line1), shipLine2: nul(s.line2), shipCity: nul(s.city), shipRegion: nul(s.region), shipPostalCode: nul(s.postalCode), shipCountry: nul(s.country) })
        notes.push('Ship-to updated')
      }
      if (body.shipName !== undefined) set.shipName = nul(body.shipName)
      await touchOrder(ctx.tx, order.id, set)
      if (notes.length) await addEvent(ctx.tx, actorOf(ctx), order.id, 'shipping', notes.join('; '))
      await ctx.audit({ action: 'sales.order.shipping', entity: 'sales_order', entityId: order.id, before: { paymentTiming: order.paymentTiming, shippingCostCents: order.shippingCostCents }, after: set })
      return orderDetail(ctx, await requireOrder(ctx, order.id))
    }
  })

  /** Take the stock again: release what it holds and take it fresh (fills a shortfall). */
  r.route({
    method: 'POST',
    url: '/sales/orders/:orderId/rebook',
    feature: 'sales.orders',
    permission: [...WRITE],
    handler: async (ctx, req) => {
      const { orderId } = req.params as { orderId: string }
      const order = await requireOrder(ctx, uuidOrNil(orderId), 'write', true)
      if (order.status === 'void') throw conflict('That order was voided.', 'order_void')
      const before = factsOf(await loadOrder(ctx.tx, order))
      const res = await syncOrderStock(ctx.tx, actorOf(ctx), order.id, { retake: true })
      const after = factsOf(await loadOrder(ctx.tx, order))
      await addEvent(ctx.tx, actorOf(ctx), order.id, 'rebook', `Stock taken again: ${after.drawnUnits} of ${after.stockUnits} units booked (was ${before.drawnUnits})`)
      await ctx.audit({ action: 'sales.order.rebook', entity: 'sales_order', entityId: order.id, before: { drawnUnits: before.drawnUnits }, after: { drawnUnits: after.drawnUnits, released: res.released } })
      return orderDetail(ctx, await requireOrder(ctx, order.id))
    }
  })

  /** Add the lines up again when the stored total has drifted from them. */
  r.route({
    method: 'POST',
    url: '/sales/orders/:orderId/repair-total',
    feature: 'sales.orders',
    permission: [...WRITE],
    handler: async (ctx, req) => {
      const { orderId } = req.params as { orderId: string }
      const order = await requireOrder(ctx, uuidOrNil(orderId), 'write', true)
      const o = await loadOrder(ctx.tx, order)
      const total = salesOrderTotal(o.lines)
      if (total === order.totalCents) throw conflict('The total already matches the lines.', 'nothing_to_repair')
      await touchOrder(ctx.tx, order.id, { totalCents: total, totalChangedAt: new Date() })
      await addEvent(ctx.tx, actorOf(ctx), order.id, 'repair', `Total re-added from the lines: ${formatCents(order.totalCents)} → ${formatCents(total)}`)
      await ctx.audit({ action: 'sales.order.repair_total', entity: 'sales_order', entityId: order.id, before: { totalCents: order.totalCents }, after: { totalCents: total } })
      return orderDetail(ctx, await requireOrder(ctx, order.id))
    }
  })

  /** The orders as a spreadsheet. */
  r.route({
    method: 'GET',
    url: '/sales/export.csv',
    feature: 'sales.invoices',
    permission: [...VIEW],
    handler: async (ctx, req, reply) => {
      const q = parse(listQuery, req.query)
      const conds = [visibleWhere(ctx), ne(salesOrders.status, 'void'), searchWhere(q.q)]
      if (q.year) conds.push(sql`extract(year from ${salesOrders.invoiceDate}) = ${q.year}`)
      if (q.status && q.status !== 'open') conds.push(eq(salesOrders.status, q.status))
      const rows = await ctx.tx.select().from(salesOrders).where(and(...conds)).orderBy(asc(salesOrders.invoiceDate), asc(salesOrders.number)).limit(5000)
      const loaded = await loadChildren(ctx.tx, rows)
      const locIds = [...new Set(rows.map((o) => o.locationId).filter((v): v is string => !!v))]
      const locs = locIds.length ? await ctx.tx.select({ id: stockLocations.id, name: stockLocations.name }).from(stockLocations).where(inArray(stockLocations.id, locIds)) : []
      const locName = new Map(locs.map((l) => [l.id, l.name]))
      const csv = salesOrdersToCsv(
        loaded.map((o) => ({
          invoiceNumber: invoiceLabel(o.order) ?? orderLabel(o.order),
          customerName: o.order.customerName,
          email: o.order.email,
          terms: o.order.terms,
          invoiceDate: o.order.invoiceDate,
          dueDate: o.order.dueDate,
          locationName: o.order.locationId ? (locName.get(o.order.locationId) ?? null) : null,
          memo: o.order.memo,
          message: o.order.message,
          className: o.order.className,
          lines: o.lines
        }))
      )
      reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="sales-orders-${businessToday(ctx.org.timeZone)}.csv"`)
      return csv
    }
  })
}

