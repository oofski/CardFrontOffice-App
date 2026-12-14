import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { salesLineAllocations, salesOrderLines, salesOrders, salesPayments, salesReturns, salesSettings, salesShipmentLines, salesShipments, salesStockMoves } from '@cfo/db'
import {
  businessDateOf,
  businessToday,
  formatCents,
  salesCardFeePercentText,
  salesCarrierLabel,
  salesChargeTotal,
  salesDayText,
  salesDescribeReturn,
  salesDetectCarrier,
  salesFirstShippedAt,
  salesFormatAddress,
  salesMailtoUrl,
  salesOrderTotal,
  salesOverdueState,
  salesOverdueWhy,
  salesParcelGone,
  salesReminderEmail,
  salesReminderRefusal,
  salesReminderText,
  salesReturnLineChange,
  salesReturnRefusal,
  salesShipTo,
  salesSlicesAfterReturn,
  SALES_HERE,
  salesQtyText
} from '@cfo/domain'
import type { OrgCtx, OrgRouter } from '../../platform/orgRoute'
import { badRequest, conflict, notFound } from '../../platform/errors'
import { parse, uuidOrNil } from '../../platform/validate'
import { actorOf, addEvent, factsOf, getSettings, invoiceLabel, loadOrder, orderLabel, requireOrder, syncOrderStock, touchOrder } from './service'
import { orderDetail } from './orders'

const VIEW = ['orders.view', 'orders.write', 'orders.writeOwn', 'payments.manage'] as const
const WRITE = ['orders.write', 'orders.writeOwn'] as const

const nul = (v: string | null | undefined) => {
  const t = String(v ?? '').trim()
  return t ? t : null
}

const parcelBody = z.object({
  carrier: z.enum(['usps', 'fedex', 'ups', 'dhl', 'local']).nullish(),
  service: z.string().trim().max(80).nullish(),
  trackingNumber: z.string().trim().max(60).nullish(),
  labelCostCents: z.number().int().min(0).max(10_000_00).nullish(),
  shipsFrom: z.string().trim().max(240).nullish(),
  lines: z.array(z.object({ lineId: z.string().uuid(), quantity: z.number().int().min(1) })).max(200).nullish()
})

const esc = (v: unknown): string =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

async function requireParcel(ctx: OrgCtx, id: string) {
  const [p] = await ctx.tx.select().from(salesShipments).where(eq(salesShipments.id, id)).for('update')
  if (!p) throw notFound('That parcel')
  const order = await requireOrder(ctx, p.orderId, 'write', true)
  return { parcel: p, order }
}

/** The shelf units of each line not yet listed in one of our own parcels. */
async function shelfLeft(ctx: OrgCtx, orderId: string, exceptParcel: string | null): Promise<Array<{ lineId: string; quantity: number }>> {
  const [order] = await ctx.tx.select().from(salesOrders).where(eq(salesOrders.id, orderId))
  const o = await loadOrder(ctx.tx, order!)
  const f = factsOf(o)
  if (f.places.length <= 1) return []
  const listed = new Map<string, number>()
  for (const p of o.parcels) {
    if (p.id === exceptParcel || (p.shipsFrom ?? SALES_HERE) !== SALES_HERE) continue
    for (const l of o.parcelLines.filter((x) => x.shipmentId === p.id)) listed.set(l.lineId, (listed.get(l.lineId) ?? 0) + l.quantity)
  }
  return f.shelfLines.map((l) => ({ lineId: l.lineId, quantity: l.quantity - (listed.get(l.lineId) ?? 0) })).filter((l) => l.quantity > 0)
}

async function writeParcelLines(ctx: OrgCtx, parcelId: string, orderId: string, lines: Array<{ lineId: string; quantity: number }>): Promise<void> {
  await ctx.tx.delete(salesShipmentLines).where(eq(salesShipmentLines.shipmentId, parcelId))
  const own = new Set((await ctx.tx.select({ id: salesOrderLines.id }).from(salesOrderLines).where(eq(salesOrderLines.orderId, orderId))).map((l) => l.id))
  const merged = new Map<string, number>()
  for (const l of lines) {
    if (!own.has(l.lineId)) throw badRequest('That line is not on this order.', 'invalid_input')
    merged.set(l.lineId, (merged.get(l.lineId) ?? 0) + l.quantity)
  }
  for (const [lineId, quantity] of merged) await ctx.tx.insert(salesShipmentLines).values({ orgId: ctx.org.id, shipmentId: parcelId, orderId, lineId, quantity })
}

function parcelWords(p: { carrier: string | null; service: string | null; trackingNumber: string | null }): string {
  const carrier = salesCarrierLabel(p.carrier) || 'Parcel'
  return [carrier, p.service, p.trackingNumber].filter(Boolean).join(' ')
}

export function registerExtraRoutes(r: OrgRouter): void {
  /* ------------------------------- parcels -------------------------------- */

  r.route({
    method: 'POST',
    url: '/sales/orders/:orderId/parcels',
    feature: 'sales.orders',
    permission: [...WRITE],
    handler: async (ctx, req) => {
      const { orderId } = req.params as { orderId: string }
      const order = await requireOrder(ctx, uuidOrNil(orderId), 'write', true)
      if (order.status === 'void') throw conflict('That order was voided, so it cannot be shipped.', 'order_void')
      const body = parse(parcelBody, req.body)
      const tracking = nul(body.trackingNumber)
      const carrier = body.carrier ?? (tracking ? salesDetectCarrier(tracking) : null)
      const shipsFrom = nul(body.shipsFrom) === SALES_HERE ? null : nul(body.shipsFrom)
      const gone = salesParcelGone({ carrier, trackingNumber: tracking })
      const existing = await ctx.tx.select({ id: salesShipments.id }).from(salesShipments).where(eq(salesShipments.orderId, order.id))
      const [p] = await ctx.tx
        .insert(salesShipments)
        .values({
          orgId: ctx.org.id,
          orderId: order.id,
          position: existing.length,
          carrier,
          service: nul(body.service),
          trackingNumber: tracking,
          labelCostCents: body.labelCostCents ?? null,
          shipsFrom,
          shippedAt: gone ? new Date() : null,
          linesTouched: !!body.lines,
          createdBy: ctx.user.id
        })
        .returning()
      const lines = body.lines ?? (shipsFrom === null ? await shelfLeft(ctx, order.id, p!.id) : [])
      if (lines.length) await writeParcelLines(ctx, p!.id, order.id, lines)
      await touchOrder(ctx.tx, order.id)
      await addEvent(ctx.tx, actorOf(ctx), order.id, 'parcel', `Parcel added: ${parcelWords(p!)}${shipsFrom ? ` (from ${shipsFrom.replace(/^drop:/, '')})` : ''}`)
      await ctx.audit({ action: 'sales.parcel.create', entity: 'sales_parcel', entityId: p!.id, after: { order: orderLabel(order), carrier, trackingNumber: tracking, labelCostCents: body.labelCostCents ?? null } })
      return orderDetail(ctx, await requireOrder(ctx, order.id))
    }
  })

  r.route({
    method: 'PATCH',
    url: '/sales/parcels/:parcelId',
    feature: 'sales.orders',
    permission: [...WRITE],
    handler: async (ctx, req) => {
      const { parcelId } = req.params as { parcelId: string }
      const { parcel, order } = await requireParcel(ctx, uuidOrNil(parcelId))
      const body = parse(parcelBody, req.body)
      const set: Partial<typeof salesShipments.$inferInsert> = { updatedAt: new Date() }
      if (body.trackingNumber !== undefined) set.trackingNumber = nul(body.trackingNumber)
      if (body.carrier !== undefined) set.carrier = body.carrier ?? null
      else if (set.trackingNumber && !parcel.carrier) set.carrier = salesDetectCarrier(set.trackingNumber)
      if (body.service !== undefined) set.service = nul(body.service)
      if (body.labelCostCents !== undefined) set.labelCostCents = body.labelCostCents ?? null
      if (body.shipsFrom !== undefined) set.shipsFrom = nul(body.shipsFrom) === SALES_HERE ? null : nul(body.shipsFrom)
      const next = { ...parcel, ...set }
      if (salesParcelGone(next) && !parcel.shippedAt) set.shippedAt = new Date()
      if (!salesParcelGone(next)) set.shippedAt = null
      if (body.lines) set.linesTouched = true
      await ctx.tx.update(salesShipments).set(set).where(eq(salesShipments.id, parcel.id))
      if (body.lines) await writeParcelLines(ctx, parcel.id, order.id, body.lines)
      await touchOrder(ctx.tx, order.id)
      await addEvent(ctx.tx, actorOf(ctx), order.id, 'parcel', `Parcel changed: ${parcelWords(next)}`)
      await ctx.audit({ action: 'sales.parcel.update', entity: 'sales_parcel', entityId: parcel.id, before: { carrier: parcel.carrier, trackingNumber: parcel.trackingNumber, labelCostCents: parcel.labelCostCents }, after: set })
      return orderDetail(ctx, await requireOrder(ctx, order.id))
    }
  })

  r.route({
    method: 'DELETE',
    url: '/sales/parcels/:parcelId',
    feature: 'sales.orders',
    permission: [...WRITE],
    handler: async (ctx, req) => {
      const { parcelId } = req.params as { parcelId: string }
      const { parcel, order } = await requireParcel(ctx, uuidOrNil(parcelId))
      await ctx.tx.delete(salesShipments).where(eq(salesShipments.id, parcel.id))
      await touchOrder(ctx.tx, order.id)
      await addEvent(ctx.tx, actorOf(ctx), order.id, 'parcel', `Parcel removed: ${parcelWords(parcel)}`)
      await ctx.audit({ action: 'sales.parcel.delete', entity: 'sales_parcel', entityId: parcel.id, before: { carrier: parcel.carrier, trackingNumber: parcel.trackingNumber } })
      return orderDetail(ctx, await requireOrder(ctx, order.id))
    }
  })

  /* ------------------------------- returns -------------------------------- */

  r.route({
    method: 'POST',
    url: '/sales/orders/:orderId/returns',
    feature: 'sales.orders',
    permission: [...WRITE],
    handler: async (ctx, req) => {
      const { orderId } = req.params as { orderId: string }
      const order = await requireOrder(ctx, uuidOrNil(orderId), 'write', true)
      if (order.status === 'void') throw conflict('That order was voided; there is nothing to return against.', 'order_void')
      const body = parse(
        z.object({ lineId: z.string().uuid(), quantity: z.number().int(), refundCents: z.number().int(), restock: z.boolean(), reason: z.string().trim().max(500).nullish() }),
        req.body
      )
      const before = await loadOrder(ctx.tx, order)
      const line = before.lines.find((l) => l.id === body.lineId) ?? null
      const refusal = salesReturnRefusal(line ? { quantity: line.quantity, amountCents: line.amountCents, productId: line.productId } : null, body, before.lines.length - 1)
      if (refusal) throw badRequest(refusal, 'invalid_input')
      const l = line!
      const change = salesReturnLineChange({ quantity: l.quantity, amountCents: l.amountCents }, body)
      const costBefore = before.moves.filter((m) => m.lineId === l.id).reduce((n, m) => n + m.costCents, 0)
      if ('remove' in change) {
        await ctx.tx.delete(salesOrderLines).where(eq(salesOrderLines.id, l.id))
      } else {
        await ctx.tx.update(salesOrderLines).set({ quantity: change.quantity, amountCents: change.amountCents, rateCents: change.quantity ? Math.round(change.amountCents / change.quantity) : l.rateCents, updatedAt: new Date() }).where(eq(salesOrderLines.id, l.id))
        const splits = before.splits.filter((s) => s.lineId === l.id)
        if (body.restock && splits.length) {
          const kept = salesSlicesAfterReturn(splits, body.quantity)
          for (const s of splits) {
            const k = kept.find((x) => x.id === s.id)
            if (!k) await ctx.tx.delete(salesLineAllocations).where(eq(salesLineAllocations.id, s.id))
            else if (k.quantity !== s.quantity) await ctx.tx.update(salesLineAllocations).set({ quantity: k.quantity }).where(eq(salesLineAllocations.id, s.id))
          }
          if (kept.length === 1) await ctx.tx.delete(salesLineAllocations).where(eq(salesLineAllocations.lineId, l.id))
        }
      }
      const actor = actorOf(ctx)
      if (body.restock) await syncOrderStock(ctx.tx, actor, order.id)
      const costAfter = (await ctx.tx.select().from(salesStockMoves).where(eq(salesStockMoves.orderId, order.id))).filter((m) => m.lineId === l.id).reduce((n, m) => n + m.costCents, 0)
      const lines = await ctx.tx.select().from(salesOrderLines).where(eq(salesOrderLines.orderId, order.id))
      const total = salesOrderTotal(lines)
      await touchOrder(ctx.tx, order.id, { totalCents: total, totalChangedAt: new Date() })
      // Money goes back only when they had paid more than the order now comes to.
      const settings = await getSettings(ctx.tx)
      const charge = salesChargeTotal({ ...order, totalCents: total, cardFeeBp: order.allowCard ? (order.cardFeeBp ?? settings.cardFeeBp) : null })
      const paid = before.payments.reduce((n, p) => n + p.amountCents, 0)
      const back = Math.min(body.refundCents, Math.max(0, paid - charge))
      if (back > 0) await ctx.tx.insert(salesPayments).values({ orgId: ctx.org.id, orderId: order.id, amountCents: -back, method: 'Refund', reference: 'Return', createdBy: ctx.user.id, actorName: ctx.user.name ?? null })
      const costCents = body.restock ? Math.max(0, costBefore - costAfter) : null
      const [ret] = await ctx.tx
        .insert(salesReturns)
        .values({
          orgId: ctx.org.id,
          orderId: order.id,
          lineId: l.id,
          productId: l.productId,
          item: l.item,
          sellUnit: l.sellUnit,
          quantity: body.quantity,
          refundCents: body.refundCents,
          restocked: body.restock,
          locationId: before.moves.find((m) => m.lineId === l.id)?.locationId ?? null,
          costCents,
          reason: nul(body.reason),
          returnDay: businessToday(ctx.org.timeZone),
          createdBy: ctx.user.id,
          actorName: ctx.user.name ?? null
        })
        .returning()
      await addEvent(ctx.tx, actor, order.id, 'return', `Return: ${salesDescribeReturn({ ...body, item: l.item, restocked: body.restock, costCents })}${back > 0 ? `; ${formatCents(back)} paid back` : ''}`)
      await ctx.audit({ action: 'sales.return.create', entity: 'sales_return', entityId: ret!.id, before: { quantity: l.quantity, amountCents: l.amountCents, totalCents: order.totalCents }, after: { line: change, totalCents: total, refundCents: body.refundCents, restocked: body.restock } })
      return orderDetail(ctx, await requireOrder(ctx, order.id))
    }
  })

  /* ---------------------------- printable invoice ------------------------- */

  r.route({
    method: 'GET',
    url: '/sales/orders/:orderId/print',
    feature: 'sales.invoices',
    permission: [...VIEW],
    handler: async (ctx, req, reply) => {
      const { orderId } = req.params as { orderId: string }
      const order = await requireOrder(ctx, uuidOrNil(orderId))
      const o = await loadOrder(ctx.tx, order)
      const settings = await getSettings(ctx.tx)
      const bp = order.allowCard ? (order.cardFeeBp ?? settings.cardFeeBp) : null
      const charge = salesChargeTotal({ ...order, cardFeeBp: bp })
      const paid = o.payments.reduce((n, p) => n + p.amountCents, 0)
      const bill = { line1: order.billLine1, line2: order.billLine2, city: order.billCity, region: order.billRegion, postalCode: order.billPostalCode, country: order.billCountry }
      const ship = { line1: order.shipLine1, line2: order.shipLine2, city: order.shipCity, region: order.shipRegion, postalCode: order.shipPostalCode, country: order.shipCountry }
      const shipTo = salesShipTo({ ship, bill })
      const number = invoiceLabel(order)
      const title = number ? `Invoice ${number}` : `Sales order ${orderLabel(order)}`
      const rows = o.lines
        .map(
          (l) =>
            `<tr><td>${esc(l.item)}${l.description ? `<div class="d">${esc(l.description)}</div>` : ''}</td><td class="n">${esc(salesQtyText(l.quantity, l.sellUnit))}</td><td class="n">${esc(formatCents(l.rateCents))}</td><td class="n">${esc(formatCents(l.amountCents))}</td></tr>`
        )
        .join('')
      const fee = charge - order.totalCents
      const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{font:14px/1.45 system-ui,sans-serif;color:#1d2521;margin:32px;max-width:820px}h1{font-size:22px;margin:0 0 4px}.muted{color:#5b6660}.grid{display:flex;flex-wrap:wrap;gap:24px;margin:20px 0}.grid div{min-width:180px}table{width:100%;border-collapse:collapse;margin-top:12px}th,td{text-align:left;padding:8px 6px;border-bottom:1px solid #d7ddd9;vertical-align:top}th{font-size:12px;text-transform:uppercase;color:#5b6660}.n{text-align:right;white-space:nowrap}.d{color:#5b6660;font-size:12px}.tot{margin-left:auto;margin-top:12px;min-width:260px}.tot td{border:none;padding:3px 6px}.tot .big td{font-weight:700;font-size:16px;border-top:1px solid #1d2521}pre{white-space:pre-wrap;font:inherit}@media print{body{margin:0}.noprint{display:none}}</style></head>
<body><p class="noprint"><button onclick="window.print()">Print</button></p>
<h1>${esc(ctx.org.name)}</h1><div class="muted">${esc(title)}</div>
<div class="grid"><div><strong>Bill to</strong><br>${esc(order.customerName)}<br>${esc(salesFormatAddress(bill)).replace(/\n/g, '<br>')}${order.email ? `<br>${esc(order.email)}` : ''}</div>
<div><strong>Ship to</strong><br>${esc(order.shipName ?? order.customerName)}<br>${shipTo ? esc(salesFormatAddress(shipTo)).replace(/\n/g, '<br>') : '<span class="muted">Same as billing</span>'}</div>
<div><strong>Invoice date</strong><br>${esc(salesDayText(order.invoiceDate))}<br><strong>Due</strong><br>${esc(salesDayText(order.dueDate))}<br><strong>Terms</strong><br>${esc(order.terms)}</div></div>
<table><thead><tr><th>Item</th><th class="n">Qty</th><th class="n">Rate</th><th class="n">Amount</th></tr></thead><tbody>${rows}</tbody></table>
<table class="tot"><tbody><tr><td>Subtotal</td><td class="n">${esc(formatCents(order.totalCents))}</td></tr>${fee > 0 ? `<tr><td>Card fee (${esc(salesCardFeePercentText(bp ?? 0))}%)</td><td class="n">${esc(formatCents(fee))}</td></tr>` : ''}<tr><td>Total</td><td class="n">${esc(formatCents(charge))}</td></tr>${paid ? `<tr><td>Paid</td><td class="n">${esc(formatCents(paid))}</td></tr>` : ''}<tr class="big"><td>Balance due</td><td class="n">${esc(formatCents(order.paidAt ? 0 : Math.max(0, charge - paid)))}</td></tr></tbody></table>
${order.message ? `<p>${esc(order.message)}</p>` : ''}${settings.paymentInstructions ? `<h3>How to pay</h3><pre>${esc(settings.paymentInstructions)}</pre>` : ''}
</body></html>`
      reply.header('content-type', 'text/html; charset=utf-8').header('cache-control', 'no-store')
      return html
    }
  })

  /* ------------------------------ reminders ------------------------------ */

  r.route({
    method: 'GET',
    url: '/sales/orders/:orderId/reminder',
    feature: 'sales.payments',
    permission: [...VIEW],
    handler: async (ctx, req) => {
      const { orderId } = req.params as { orderId: string }
      const order = await requireOrder(ctx, uuidOrNil(orderId))
      const o = await loadOrder(ctx.tx, order)
      const settings = await getSettings(ctx.tx)
      const f = factsOf(o)
      const first = salesFirstShippedAt(f)
      const zone = ctx.org.timeZone
      const state = salesOverdueState(
        { ...f, cardFeeBp: order.allowCard ? (order.cardFeeBp ?? settings.cardFeeBp) : null, invoiceDate: order.invoiceDate, dueDate: order.dueDate, firstShippedDay: first === null ? null : businessDateOf(first, zone) },
        businessToday(zone)
      )
      const owedCents = state.kind === 'not-chased' ? 0 : state.owedCents
      const facts = {
        buyerName: order.customerName,
        invoiceNumber: invoiceLabel(order) ?? orderLabel(order),
        invoiceDate: order.invoiceDate,
        dueDay: 'dueDay' in state ? state.dueDay : order.dueDate,
        owedCents,
        paymentInstructions: settings.paymentInstructions ?? '',
        companyName: ctx.org.name
      }
      const email = salesReminderEmail(facts)
      return {
        refusal: salesReminderRefusal(state),
        why: salesOverdueWhy(state),
        to: order.email,
        subject: email.subject,
        body: email.body,
        text: salesReminderText(facts),
        mailtoUrl: salesMailtoUrl(order.email, email.subject, email.body),
        lastRemindedAt: order.lastRemindedAt
      }
    }
  })

  r.route({
    method: 'POST',
    url: '/sales/orders/:orderId/reminded',
    feature: 'sales.payments',
    permission: ['orders.write', 'orders.writeOwn', 'payments.manage'],
    handler: async (ctx, req) => {
      const { orderId } = req.params as { orderId: string }
      const order = await requireOrder(ctx, uuidOrNil(orderId), ctx.can('payments.manage') ? 'view' : 'write', true)
      const now = new Date()
      await touchOrder(ctx.tx, order.id, { lastRemindedAt: now })
      await addEvent(ctx.tx, actorOf(ctx), order.id, 'reminder', 'Payment reminder sent')
      await ctx.audit({ action: 'sales.order.reminded', entity: 'sales_order', entityId: order.id, before: { lastRemindedAt: order.lastRemindedAt }, after: { lastRemindedAt: now } })
      return { ok: true, lastRemindedAt: now }
    }
  })

  /* ------------------------------- settings ------------------------------ */

  r.route({
    method: 'GET',
    url: '/sales/settings',
    feature: 'sales.orders',
    permission: [...VIEW],
    handler: async (ctx) => getSettings(ctx.tx)
  })

  r.route({
    method: 'PUT',
    url: '/sales/settings',
    feature: 'sales.orders',
    permission: ['orders.write', 'payments.manage'],
    handler: async (ctx, req) => {
      const body = parse(z.object({ paymentInstructions: z.string().trim().max(2000).nullish(), cardFeeBp: z.number().int().min(0).max(2000) }), req.body)
      const before = await getSettings(ctx.tx)
      const [row] = await ctx.tx.select().from(salesSettings).limit(1)
      const values = { paymentInstructions: nul(body.paymentInstructions), cardFeeBp: body.cardFeeBp }
      if (row) await ctx.tx.update(salesSettings).set({ ...values, updatedAt: new Date() }).where(eq(salesSettings.id, row.id))
      else await ctx.tx.insert(salesSettings).values({ ...values, orgId: ctx.org.id })
      await ctx.audit({ action: 'sales.settings.update', entity: 'sales_settings', before, after: values })
      return getSettings(ctx.tx)
    }
  })
}

