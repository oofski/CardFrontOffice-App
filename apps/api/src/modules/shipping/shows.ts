import { desc, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { shipDocuments, shipShows, shipSnapshots, shipWarnings } from '@cfo/db'
import {
  businessToday,
  isBusinessDate,
  shipBreakSummaries,
  shipCompareShows,
  shipFloorPackages,
  shipNextShowUp,
  shipOrderRows,
  shipSales,
  shipShowLabel,
  shipShowQueueSentence,
  type ShipFloor
} from '@cfo/domain'
import type { OrgCtx, OrgRouter } from '../../platform/orgRoute'
import { badRequest, notFound } from '../../platform/errors'
import { parse, uuidOrNil } from '../../platform/validate'
import type { Storage } from '../../storage'
import { removeShowFiles, renumberStreams } from './imports'
import { ACTIVE_SHOW_KEY, PHOTOS_REQUIRED_KEY, activeShowOf, getSetting, loadFloor, requireShow, setSetting, toShowRow } from './store'

/**
 * The shows on the floor: which one everybody is working, naming and linking
 * them, finishing one (its report is saved, then it leaves the floor), and the
 * Today board's numbers.
 */

/** What a snapshot keeps: the packages and the sales, as they stood. */
export function snapshotPayload(floor: ShipFloor, showId: string | null, label: string) {
  return { createdAt: new Date().toISOString(), label, orders: shipOrderRows(floor, showId), sales: shipSales(floor, showId), breaks: shipBreakSummaries(floor, showId) }
}

export function showSummaries(floor: ShipFloor, docs: Array<{ showId: string; pageCount: number }>) {
  return [...floor.shows].sort(shipCompareShows).map((s) => {
    const breaks = shipBreakSummaries(floor, s.id)
    const shipments = floor.shipments.filter((x) => x.showId === s.id)
    const pk = shipFloorPackages(shipments)
    const doc = docs.find((d) => d.showId === s.id)
    return {
      ...s,
      label: shipShowLabel(s),
      breaks: breaks.length,
      breaksDone: breaks.filter((b) => b.ready).length,
      packages: pk.total,
      packagesPacked: pk.packed,
      packagesOut: pk.shipped,
      hasSlip: !!doc,
      slipPages: doc?.pageCount ?? 0
    }
  })
}

const showPatch = z.object({
  name: z.string().trim().max(120).nullable().optional(),
  eventDate: z.string().trim().optional(),
  streamSessionId: z
    .string()
    .trim()
    .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'That stream id is not valid.')
    .nullable()
    .optional()
})

async function finishShow(ctx: OrgCtx, storage: Storage, showId: string) {
  const show = await requireShow(ctx.tx, showId)
  const floor = await loadFloor(ctx)
  const row = toShowRow(show)
  const label = shipShowLabel(row)
  const day = show.eventDate ?? businessToday(ctx.org.timeZone)
  const name = `${label}${label.includes(day) ? '' : ` ${day}`}`
  const payload = snapshotPayload(floor, show.id, label)
  const [snap] = await ctx.tx
    .insert(shipSnapshots)
    .values({ orgId: ctx.org.id, name, showId: show.id, eventDate: show.eventDate, payload, createdBy: ctx.user.id })
    .returning({ id: shipSnapshots.id, name: shipSnapshots.name })
  const shipments = floor.shipments.filter((s) => s.showId === show.id)
  const notOut = shipments.length - shipFloorPackages(shipments).shipped
  await removeShowFiles(ctx, storage, [show.id])
  await ctx.tx.delete(shipShows).where(eq(shipShows.id, show.id))
  const picked = await getSetting<{ id: string }>(ctx.tx, ACTIVE_SHOW_KEY)
  if (picked?.id === show.id) await setSetting(ctx, ACTIVE_SHOW_KEY, null)
  await renumberStreams(ctx)
  const next = shipNextShowUp(floor.shows, show.id)
  await ctx.audit({
    action: 'shipping.show.finish',
    entity: 'ship_show',
    entityId: show.id,
    before: { label, packages: shipments.length, packagesNotOut: notOut },
    after: { snapshotId: snap!.id, snapshotName: snap!.name }
  })
  return { label, snapshotId: snap!.id, snapshotName: snap!.name, packagesRemoved: shipments.length, packagesNotOut: notOut, next: next ? { id: next.id, label: shipShowLabel(next) } : null }
}

export function registerShowRoutes(r: OrgRouter, storage: Storage): void {
  /** The Today board and the strips above every tab. */
  r.route({
    method: 'GET',
    url: '/shipping/floor',
    feature: 'shipping.pickLists',
    permission: 'shipping.view',
    handler: async (ctx) => {
      const floor = await loadFloor(ctx)
      const { active, pickedId } = await activeShowOf(ctx, floor.shows)
      const docs = await ctx.tx.select({ showId: shipDocuments.showId, pageCount: shipDocuments.pageCount }).from(shipDocuments)
      const shows = showSummaries(floor, docs)
      const orders = shipOrderRows(floor)
      const breaks = shipBreakSummaries(floor)
      const openWarnings = (await ctx.tx.select({ id: shipWarnings.id, status: shipWarnings.status }).from(shipWarnings)).filter((w) => w.status === 'open').length
      const loose = floor.slots.filter((s) => !s.breakId)
      const stageCounts = { to_pick: 0, put_together: 0, sent: 0, all_good: 0, exception: 0, returned: 0 } as Record<string, number>
      for (const o of orders) stageCounts[o.stage] = (stageCounts[o.stage] ?? 0) + 1
      const collisions = breaks.flatMap((b) => (b.audit?.collisions ?? []).map((c) => ({ breakId: b.id, breakLabel: b.breakLabel, ...c })))
      return {
        hasDataset: floor.shows.length > 0,
        shows,
        activeShowId: active?.id ?? null,
        pickedShowId: pickedId,
        queueSentence: shipShowQueueSentence(floor.shows),
        totals: {
          packages: orders.length,
          cards: floor.slots.length,
          valueCents: floor.slots.reduce((n, s) => n + s.priceCents, 0),
          cardsToBag: floor.slots.filter((s) => s.breakId && !s.baggedAt).length,
          looseCards: loose.length,
          looseBagged: loose.filter((s) => s.baggedAt).length,
          onHold: orders.filter((o) => o.onHold).length,
          specialRequests: orders.filter((o) => o.specialRequest).length,
          openWarnings,
          unassignedBreaks: breaks.filter((b) => b.assignees.length === 0).length,
          withTracking: orders.filter((o) => o.trackingNumber).length
        },
        stageCounts,
        breaks,
        collisions,
        allPacked: orders.length > 0 && stageCounts.to_pick === 0,
        photosRequired: (await getSetting<boolean>(ctx.tx, PHOTOS_REQUIRED_KEY)) === true,
        can: { manage: ctx.can('shipping.manage'), pack: ctx.can('shipping.pack') }
      }
    }
  })

  r.route({
    method: 'PATCH',
    url: '/shipping/shows/:shipShowId',
    feature: 'shipping.packingSlips',
    permission: 'shipping.manage',
    handler: async (ctx, req) => {
      const { shipShowId } = req.params as { shipShowId: string }
      const show = await requireShow(ctx.tx, shipShowId)
      const body = parse(showPatch, req.body)
      const set: Partial<typeof shipShows.$inferInsert> = {}
      if (body.name !== undefined) set.name = body.name || null
      if (body.eventDate !== undefined) {
        if (!isBusinessDate(body.eventDate)) throw badRequest('Pick a date.', 'bad_date')
        set.eventDate = body.eventDate
      }
      if (body.streamSessionId !== undefined) set.streamSessionId = body.streamSessionId ?? null
      if (!Object.keys(set).length) throw badRequest('Nothing to change.', 'empty_patch')
      await ctx.tx.update(shipShows).set(set).where(eq(shipShows.id, show.id))
      if (set.eventDate) await renumberStreams(ctx)
      await ctx.audit({ action: 'shipping.show.update', entity: 'ship_show', entityId: show.id, before: { name: show.name, eventDate: show.eventDate, streamSessionId: show.streamSessionId }, after: set })
      return { ok: true }
    }
  })

  /** Move the whole floor onto a show. Everybody in the room moves with it. */
  r.route({
    method: 'POST',
    url: '/shipping/shows/:shipShowId/activate',
    feature: 'shipping.pickLists',
    permission: 'shipping.manage',
    handler: async (ctx, req) => {
      const { shipShowId } = req.params as { shipShowId: string }
      const show = await requireShow(ctx.tx, shipShowId)
      if (show.finishedAt) throw badRequest('That show is finished; it cannot be the one the floor is on.', 'finished')
      const before = await getSetting<{ id: string }>(ctx.tx, ACTIVE_SHOW_KEY)
      await setSetting(ctx, ACTIVE_SHOW_KEY, { id: show.id })
      await ctx.audit({ action: 'shipping.show.activate', entity: 'ship_show', entityId: show.id, before: { showId: before?.id ?? null }, after: { showId: show.id } })
      return { ok: true }
    }
  })

  r.route({
    method: 'POST',
    url: '/shipping/shows/:shipShowId/finish',
    feature: 'shipping.packingSlips',
    permission: 'shipping.manage',
    handler: async (ctx, req) => {
      const { shipShowId } = req.params as { shipShowId: string }
      return finishShow(ctx, storage, shipShowId)
    }
  })

  /** A short-lived link to the show's slip PDF, after the membership check. */
  r.route({
    method: 'GET',
    url: '/shipping/shows/:shipShowId/slip',
    feature: 'shipping.pickLists',
    permission: 'shipping.view',
    handler: async (ctx, req) => {
      const { shipShowId } = req.params as { shipShowId: string }
      const show = await requireShow(ctx.tx, shipShowId)
      const [doc] = await ctx.tx.select().from(shipDocuments).where(eq(shipDocuments.showId, show.id))
      if (!doc) throw notFound('That show’s slip')
      return { url: await storage.signedUrl(doc.storageKey), name: doc.name, pageCount: doc.pageCount }
    }
  })

  /** Every order packed: save one report of the whole floor and put the slips away. Nothing else is deleted. */
  r.route({
    method: 'POST',
    url: '/shipping/finish-night',
    feature: 'shipping.showReports',
    permission: 'shipping.manage',
    handler: async (ctx, req) => {
      const body = parse(z.object({ name: z.string().trim().max(200).optional() }), req.body ?? {})
      const floor = await loadFloor(ctx)
      const orders = shipOrderRows(floor)
      if (!orders.length) throw badRequest('There is nothing on the floor.', 'empty_floor')
      const waiting = orders.filter((o) => o.stage === 'to_pick').length
      if (waiting) throw badRequest(`${waiting} ${waiting === 1 ? 'order is' : 'orders are'} still waiting to be picked, so the slip is still needed.`, 'not_all_packed')
      const first = [...floor.shows].sort(shipCompareShows)[0]!
      const label = shipShowLabel(first)
      const name = body.name || `${label} ${businessToday(ctx.org.timeZone)}`
      const [snap] = await ctx.tx
        .insert(shipSnapshots)
        .values({ orgId: ctx.org.id, name, showId: null, eventDate: first.eventDate, payload: snapshotPayload(floor, null, label), createdBy: ctx.user.id })
        .returning({ id: shipSnapshots.id, name: shipSnapshots.name })
      const docs = await ctx.tx.select().from(shipDocuments)
      for (const d of docs) await storage.delete(d.storageKey).catch(() => undefined)
      if (docs.length) await ctx.tx.delete(shipDocuments).where(inArray(shipDocuments.id, docs.map((d) => d.id)))
      await ctx.audit({ action: 'shipping.night.finish', entity: 'ship_snapshot', entityId: snap!.id, after: { name, orders: orders.length, slipsCleared: docs.length } })
      return { snapshotId: snap!.id, snapshotName: snap!.name, slipsCleared: docs.length }
    }
  })

  /** Take everything off the floor at once. Snapshots and the import history stay. */
  r.route({
    method: 'POST',
    url: '/shipping/clear-floor',
    feature: 'shipping.packingSlips',
    permission: 'shipping.manage',
    handler: async (ctx, req) => {
      const body = parse(z.object({ confirm: z.literal('CLEAR') }), req.body)
      const shows = await ctx.tx.select({ id: shipShows.id }).from(shipShows)
      await removeShowFiles(ctx, storage, shows.map((s) => s.id))
      if (shows.length) await ctx.tx.delete(shipShows).where(inArray(shipShows.id, shows.map((s) => s.id)))
      await setSetting(ctx, ACTIVE_SHOW_KEY, null)
      await ctx.audit({ action: 'shipping.floor.clear', entity: 'ship_show', entityId: null, before: { shows: shows.length }, after: { confirm: body.confirm } })
      return { showsRemoved: shows.length }
    }
  })

  r.route({
    method: 'GET',
    url: '/shipping/snapshots',
    feature: 'shipping.showReports',
    permission: 'shipping.view',
    handler: async (ctx) => {
      const rows = await ctx.tx
        .select({ id: shipSnapshots.id, name: shipSnapshots.name, eventDate: shipSnapshots.eventDate, createdAt: shipSnapshots.createdAt })
        .from(shipSnapshots)
        .orderBy(desc(shipSnapshots.createdAt))
        .limit(500)
      return rows.map((s) => ({ ...s, createdAt: s.createdAt.toISOString() }))
    }
  })

  r.route({
    method: 'POST',
    url: '/shipping/snapshots',
    feature: 'shipping.showReports',
    permission: 'shipping.manage',
    handler: async (ctx, req) => {
      const body = parse(z.object({ name: z.string().trim().min(1).max(200), showId: z.string().optional() }), req.body)
      const floor = await loadFloor(ctx)
      if (!floor.shows.length) throw badRequest('There is nothing on the floor to capture.', 'empty_floor')
      const show = body.showId ? floor.shows.find((s) => s.id === body.showId) : null
      const [snap] = await ctx.tx
        .insert(shipSnapshots)
        .values({ orgId: ctx.org.id, name: body.name, showId: show?.id ?? null, eventDate: show?.eventDate ?? null, payload: snapshotPayload(floor, show?.id ?? null, show ? shipShowLabel(show) : 'Whole floor'), createdBy: ctx.user.id })
        .returning({ id: shipSnapshots.id })
      await ctx.audit({ action: 'shipping.snapshot.create', entity: 'ship_snapshot', entityId: snap!.id, after: { name: body.name, showId: show?.id ?? null } })
      return { id: snap!.id }
    }
  })

  r.route({
    method: 'GET',
    url: '/shipping/snapshots/:shipSnapshotId',
    feature: 'shipping.showReports',
    permission: 'shipping.view',
    handler: async (ctx, req) => {
      const { shipSnapshotId } = req.params as { shipSnapshotId: string }
      const [s] = await ctx.tx.select().from(shipSnapshots).where(eq(shipSnapshots.id, uuidOrNil(shipSnapshotId)))
      if (!s) throw notFound('That snapshot')
      // Sales figures are for people who manage shipping; everyone else sees the packages.
      const payload = s.payload as Record<string, unknown>
      const visible = ctx.can('shipping.manage') ? payload : { ...payload, sales: null }
      return { id: s.id, name: s.name, eventDate: s.eventDate, createdAt: s.createdAt.toISOString(), payload: visible }
    }
  })

  r.route({
    method: 'PATCH',
    url: '/shipping/snapshots/:shipSnapshotId',
    feature: 'shipping.showReports',
    permission: 'shipping.manage',
    handler: async (ctx, req) => {
      const { shipSnapshotId } = req.params as { shipSnapshotId: string }
      const [s] = await ctx.tx.select({ id: shipSnapshots.id, name: shipSnapshots.name }).from(shipSnapshots).where(eq(shipSnapshots.id, uuidOrNil(shipSnapshotId)))
      if (!s) throw notFound('That snapshot')
      const body = parse(z.object({ name: z.string().trim().min(1).max(200) }), req.body)
      await ctx.tx.update(shipSnapshots).set({ name: body.name }).where(eq(shipSnapshots.id, s.id))
      await ctx.audit({ action: 'shipping.snapshot.rename', entity: 'ship_snapshot', entityId: s.id, before: { name: s.name }, after: { name: body.name } })
      return { ok: true }
    }
  })

  r.route({
    method: 'DELETE',
    url: '/shipping/snapshots/:shipSnapshotId',
    feature: 'shipping.showReports',
    permission: 'shipping.manage',
    handler: async (ctx, req) => {
      const { shipSnapshotId } = req.params as { shipSnapshotId: string }
      const [s] = await ctx.tx.select({ id: shipSnapshots.id, name: shipSnapshots.name }).from(shipSnapshots).where(eq(shipSnapshots.id, uuidOrNil(shipSnapshotId)))
      if (!s) throw notFound('That snapshot')
      await ctx.tx.delete(shipSnapshots).where(eq(shipSnapshots.id, s.id))
      await ctx.audit({ action: 'shipping.snapshot.delete', entity: 'ship_snapshot', entityId: s.id, before: { name: s.name } })
      return { ok: true }
    }
  })

  r.route({
    method: 'GET',
    url: '/shipping/settings',
    feature: 'shipping.packingBench',
    permission: 'shipping.view',
    handler: async (ctx) => ({ photosRequired: (await getSetting<boolean>(ctx.tx, PHOTOS_REQUIRED_KEY)) === true })
  })

  r.route({
    method: 'PATCH',
    url: '/shipping/settings',
    feature: 'shipping.packingBench',
    permission: 'shipping.manage',
    handler: async (ctx, req) => {
      const body = parse(z.object({ photosRequired: z.boolean() }), req.body)
      const before = (await getSetting<boolean>(ctx.tx, PHOTOS_REQUIRED_KEY)) === true
      await setSetting(ctx, PHOTOS_REQUIRED_KEY, body.photosRequired)
      await ctx.audit({ action: 'shipping.settings.update', entity: 'ship_settings', entityId: null, before: { photosRequired: before }, after: body })
      return body
    }
  })
}
