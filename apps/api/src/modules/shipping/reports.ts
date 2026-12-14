import { and, asc, desc, eq, gte, lt } from 'drizzle-orm'
import { z } from 'zod'
import { shipImports, shipShows, shipSnapshots, shipWarnings, shipWorkLog } from '@cfo/db'
import {
  SHIP_EXPORT_LABELS,
  addDays,
  businessDateOf,
  businessToday,
  isShipExportKind,
  shipBuildCsv,
  shipOrdersCsv,
  shipOrderRows,
  shipSales,
  shipShowLabel,
  type ShipOrderRow
} from '@cfo/domain'
import type { FastifyReply } from 'fastify'
import type { OrgCtx, OrgRouter } from '../../platform/orgRoute'
import { badRequest, notFound } from '../../platform/errors'
import { parse, uuidOrNil } from '../../platform/validate'
import { activeShowOf, loadFloor, memberNames, toShowRow } from './store'

/**
 * The Reports tab: sales for the floor or one show, CSV exports, the flags
 * the slip reader raised, the calendar of past shows and the bench work log.
 */

function sendCsv(reply: FastifyReply, name: string, csv: string): string {
  const safe = name.replace(/[^A-Za-z0-9 ._-]+/g, '').trim().slice(0, 80) || 'export'
  reply.type('text/csv; charset=utf-8')
  reply.header('content-disposition', `attachment; filename="${safe}.csv"`)
  return csv
}

async function scopeOf(ctx: OrgCtx, q: { showId?: string; all?: string }) {
  const floor = await loadFloor(ctx)
  const { active } = await activeShowOf(ctx, floor.shows)
  const showId = q.all === '1' ? null : (floor.shows.find((s) => s.id === q.showId)?.id ?? active?.id ?? null)
  return { floor, showId }
}

const warningPatch = z.object({ status: z.enum(['open', 'handled']), note: z.string().trim().max(500).nullable().optional() })

export function registerReportRoutes(r: OrgRouter): void {
  r.route({
    method: 'GET',
    url: '/shipping/sales',
    feature: 'shipping.showReports',
    permission: 'shipping.manage',
    handler: async (ctx, req) => {
      const { floor, showId } = await scopeOf(ctx, req.query as { showId?: string; all?: string })
      const show = showId ? floor.shows.find((s) => s.id === showId) : null
      return { showId, label: show ? shipShowLabel(show) : 'Every show on the floor', sales: shipSales(floor, showId) }
    }
  })

  r.route({
    method: 'GET',
    url: '/shipping/export',
    feature: 'shipping.showReports',
    permission: 'shipping.manage',
    handler: async (ctx, req, reply) => {
      const q = req.query as { kind?: string; showId?: string; all?: string }
      if (!isShipExportKind(q.kind)) throw badRequest('Choose what to export.', 'bad_kind')
      const { floor, showId } = await scopeOf(ctx, q)
      const warnings = await ctx.tx.select().from(shipWarnings).where(showId ? eq(shipWarnings.showId, showId) : undefined).orderBy(asc(shipWarnings.page))
      const imports = (await ctx.tx.select().from(shipImports).orderBy(desc(shipImports.createdAt))).map((i) => ({
        name: i.name,
        filename: i.filename,
        createdAt: i.createdAt.toISOString(),
        counts: i.counts as Record<string, number>
      }))
      const csv = shipBuildCsv(q.kind, floor, { warnings, imports }, showId)
      return sendCsv(reply, `${SHIP_EXPORT_LABELS[q.kind]} ${businessToday(ctx.org.timeZone)}`, csv)
    }
  })

  r.route({
    method: 'GET',
    url: '/shipping/snapshots/:shipSnapshotId/csv',
    feature: 'shipping.showReports',
    permission: 'shipping.manage',
    handler: async (ctx, req, reply) => {
      const { shipSnapshotId } = req.params as { shipSnapshotId: string }
      const [s] = await ctx.tx.select().from(shipSnapshots).where(eq(shipSnapshots.id, uuidOrNil(shipSnapshotId)))
      if (!s) throw notFound('That snapshot')
      const orders = ((s.payload as { orders?: ShipOrderRow[] }).orders ?? []) as ShipOrderRow[]
      return sendCsv(reply, s.name, shipOrdersCsv(orders))
    }
  })

  /** What the slip reader could not be sure of, for a person to check against the paper. */
  r.route({
    method: 'GET',
    url: '/shipping/warnings',
    feature: 'shipping.packingSlips',
    permission: 'shipping.view',
    handler: async (ctx) => {
      const shows = new Map((await ctx.tx.select().from(shipShows)).map((s) => [s.id, shipShowLabel(toShowRow(s))]))
      const rows = await ctx.tx.select().from(shipWarnings).orderBy(asc(shipWarnings.createdAt), asc(shipWarnings.page))
      const names = await memberNames(ctx)
      return rows.map((w) => ({
        id: w.id,
        showId: w.showId,
        showLabel: shows.get(w.showId) ?? '',
        page: w.page,
        message: w.message,
        rawText: w.rawText,
        status: w.status,
        note: w.note,
        handledAt: w.handledAt?.toISOString() ?? null,
        handledBy: w.handledBy ? (names[w.handledBy] ?? 'Former member') : null
      }))
    }
  })

  r.route({
    method: 'PATCH',
    url: '/shipping/warnings/:shipWarningId',
    feature: 'shipping.packingSlips',
    permission: 'shipping.pack',
    handler: async (ctx, req) => {
      const { shipWarningId } = req.params as { shipWarningId: string }
      const [w] = await ctx.tx.select().from(shipWarnings).where(eq(shipWarnings.id, uuidOrNil(shipWarningId)))
      if (!w) throw notFound('That flag')
      const body = parse(warningPatch, req.body)
      const handled = body.status === 'handled'
      const set = { status: body.status, note: body.note === undefined ? w.note : body.note || null, handledAt: handled ? new Date() : null, handledBy: handled ? ctx.user.id : null }
      await ctx.tx.update(shipWarnings).set(set).where(eq(shipWarnings.id, w.id))
      await ctx.audit({ action: 'shipping.flag.update', entity: 'ship_warning', entityId: w.id, before: { status: w.status, note: w.note }, after: { status: set.status, note: set.note } })
      return { ok: true }
    }
  })

  /** One month of shows: those still on the floor and the reports of finished ones. */
  r.route({
    method: 'GET',
    url: '/shipping/calendar',
    feature: 'shipping.showReports',
    permission: 'shipping.view',
    handler: async (ctx, req) => {
      const raw = (req.query as { month?: string }).month ?? ''
      const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(raw) ? raw : businessToday(ctx.org.timeZone).slice(0, 7)
      const first = `${month}-01`
      const nextMonth = addDays(`${month}-28`, 7).slice(0, 7)
      const end = `${nextMonth}-01`
      const days = new Map<string, Array<Record<string, unknown>>>()
      const add = (date: string, item: Record<string, unknown>) => {
        if (date < first || date >= end) return
        const list = days.get(date) ?? []
        list.push(item)
        days.set(date, list)
      }
      const floor = await loadFloor(ctx)
      for (const s of floor.shows) {
        const date = s.eventDate ?? businessDateOf(s.createdAt, ctx.org.timeZone)
        const orders = shipOrderRows(floor, s.id)
        add(date, {
          kind: 'live',
          showId: s.id,
          label: shipShowLabel(s),
          packages: orders.length,
          packed: orders.filter((o) => o.packedAt).length,
          cards: orders.reduce((n, o) => n + o.cardCount, 0),
          valueCents: orders.reduce((n, o) => n + o.valueCents, 0)
        })
      }
      // Reports are matched on their show date, or the day they were saved when they have none.
      const from = new Date(Date.parse(`${first}T00:00:00Z`) - 2 * 86_400_000)
      const snaps = await ctx.tx.select().from(shipSnapshots).orderBy(asc(shipSnapshots.createdAt))
      for (const s of snaps) {
        const date = s.eventDate ?? businessDateOf(s.createdAt, ctx.org.timeZone)
        if (!s.eventDate && s.createdAt < from) continue
        const payload = s.payload as { orders?: ShipOrderRow[]; sales?: { revenueCents?: number; cardCount?: number } }
        add(date, {
          kind: 'report',
          snapshotId: s.id,
          label: s.name,
          packages: payload.orders?.length ?? 0,
          cards: payload.sales?.cardCount ?? 0,
          valueCents: payload.sales?.revenueCents ?? 0
        })
      }
      return {
        month,
        previous: addDays(first, -1).slice(0, 7),
        next: nextMonth,
        days: [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, items]) => ({ date, items }))
      }
    }
  })

  /** Who did what at the bench, by day: sleeves, sorts, bags, picks, packs. */
  r.route({
    method: 'GET',
    url: '/shipping/work-log',
    feature: 'shipping.showReports',
    permission: 'shipping.manage',
    handler: async (ctx, req) => {
      const q = req.query as { from?: string; to?: string }
      const today = businessToday(ctx.org.timeZone)
      const to = q.to && /^\d{4}-\d{2}-\d{2}$/.test(q.to) ? q.to : today
      const fromDay = q.from && /^\d{4}-\d{2}-\d{2}$/.test(q.from) ? q.from : addDays(to, -6)
      if (fromDay > to) throw badRequest('The start is after the end.', 'bad_range')
      // A day either side, then each row is placed on its business day in the workspace zone.
      const lo = new Date(Date.parse(`${fromDay}T00:00:00Z`) - 86_400_000)
      const hi = new Date(Date.parse(`${to}T00:00:00Z`) + 2 * 86_400_000)
      const rows = await ctx.tx.select().from(shipWorkLog).where(and(gte(shipWorkLog.finishedAt, lo), lt(shipWorkLog.finishedAt, hi)))
      const names = await memberNames(ctx)
      const people = new Map<string, { userId: string | null; name: string; counts: Record<string, number> }>()
      for (const w of rows) {
        const day = businessDateOf(w.finishedAt, ctx.org.timeZone)
        if (day < fromDay || day > to) continue
        const key = w.userId ?? 'nobody'
        const p = people.get(key) ?? { userId: w.userId, name: w.userId ? (names[w.userId] ?? 'Former member') : 'Unknown', counts: {} }
        p.counts[w.kind] = (p.counts[w.kind] ?? 0) + w.units
        people.set(key, p)
      }
      return { from: fromDay, to, people: [...people.values()].sort((a, b) => a.name.localeCompare(b.name)) }
    }
  })
}
