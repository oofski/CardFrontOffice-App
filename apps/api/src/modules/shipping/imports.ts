import { and, desc, eq, inArray, isNotNull, ne } from 'drizzle-orm'
import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import {
  shipBreaks,
  shipCustomers,
  shipDocuments,
  shipImports,
  shipPackPhotos,
  shipShipments,
  shipShows,
  shipTeamSlots,
  shipWarnings,
  shipWorkClaims
} from '@cfo/db'
import {
  businessToday,
  isBusinessDate,
  isShipSport,
  shipImportCounts,
  shipParsePages,
  shipShowLabel,
  shipStreamNumbers,
  type ShipParsedDataset,
  type ShipSportOption
} from '@cfo/domain'
import type { OrgCtx, OrgRouter } from '../../platform/orgRoute'
import { badRequest, notFound } from '../../platform/errors'
import { parse, uuidOrNil } from '../../platform/validate'
import { orgKey, type Storage } from '../../storage'
import { extractPdfPages } from './pdf'
import { ACTIVE_SHOW_KEY, getSetting, recomputeBreakStatus, requireShow, setSetting, toShowRow } from './store'

/**
 * Uploading packing slips. Each PDF becomes a show on the floor. The PDF is
 * read and parsed before the database transaction opens (it can take a few
 * seconds for a long night), then everything is written in one go.
 *
 * A corrected copy replaces one show in place: the show keeps its id (so a
 * Streaming link survives), buyers and breaks are matched by handle and label,
 * and the work already done (bagged and picked cards, packed packages, holds,
 * notes, claims, photos) carries over. Bench steps 1 and 2 and handled flags
 * do not: the corrected slip may have changed what was on the bench.
 */

export const SHIP_MAX_UPLOAD_BYTES = 40 * 1024 * 1024
const MAX_FILES = 10

interface ParsedUpload {
  fields: Record<string, string>
  files: Array<{ filename: string; bytes: Buffer; pageCount: number; dataset: ShipParsedDataset }>
}

async function readUpload(req: FastifyRequest): Promise<ParsedUpload> {
  if (!req.isMultipart()) throw badRequest('Send the packing slips as a file upload.', 'not_multipart')
  const fields: Record<string, string> = {}
  const raw: Array<{ filename: string; bytes: Buffer }> = []
  for await (const part of req.parts({ limits: { fileSize: SHIP_MAX_UPLOAD_BYTES, files: MAX_FILES, fields: 20 } })) {
    if (part.type === 'file') {
      const bytes = await part.toBuffer()
      if (part.file.truncated) throw badRequest('That PDF is larger than 40 MB.', 'too_large')
      raw.push({ filename: (part.filename || 'slips.pdf').slice(0, 200), bytes })
    } else {
      fields[part.fieldname] = String(part.value ?? '').slice(0, 500)
    }
  }
  if (!raw.length) throw badRequest('Choose at least one packing-slip PDF.', 'no_file')
  const sportRaw = fields.sport ?? 'auto'
  const sport: ShipSportOption = isShipSport(sportRaw) ? sportRaw : 'auto'
  const files: ParsedUpload['files'] = []
  for (const f of raw) {
    const pages = await extractPdfPages(f.bytes)
    const dataset = shipParsePages(pages, { sport, eventName: fields.name ?? '', eventDate: fields.eventDate ?? '' })
    files.push({ ...f, pageCount: pages.length, dataset })
  }
  return { fields, files }
}

const uploadFields = z.object({
  name: z.string().trim().max(120).optional(),
  eventDate: z.string().trim().optional(),
  replaceShowId: z.string().trim().optional(),
  streamSessionId: z
    .string()
    .trim()
    .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'That stream id is not valid.')
    .optional()
    .or(z.literal(''))
})

const CHUNK = 500
async function insertChunks<T>(rows: T[], write: (chunk: T[]) => Promise<unknown>): Promise<void> {
  for (let i = 0; i < rows.length; i += CHUNK) await write(rows.slice(i, i + CHUNK))
}

/** Renumber the streams on a date after a show is added or removed. */
export async function renumberStreams(ctx: OrgCtx): Promise<void> {
  const shows = await ctx.tx.select({ id: shipShows.id, eventDate: shipShows.eventDate, createdAt: shipShows.createdAt, stream: shipShows.stream, streamsOnDate: shipShows.streamsOnDate }).from(shipShows)
  const numbers = shipStreamNumbers(shows.map((s) => ({ id: s.id, eventDate: s.eventDate, createdAt: s.createdAt.toISOString() })))
  for (const s of shows) {
    const n = numbers.get(s.id)
    if (n && (n.stream !== s.stream || n.streamsOnDate !== s.streamsOnDate)) await ctx.tx.update(shipShows).set(n).where(eq(shipShows.id, s.id))
  }
}

/** Write one parsed slip's rows under a show. Returns ids by natural key, for carrying state. */
async function writeDataset(ctx: OrgCtx, showId: string, d: ShipParsedDataset, keep: { breaks: Map<string, string>; customers: Map<string, string> }) {
  const orgId = ctx.org.id
  const breakIds = new Map(keep.breaks)
  const audits = new Map(d.breakAudit.map((a) => [a.breakLabel, a]))
  const newBreaks = d.breaks.filter((b) => !breakIds.has(b.breakLabel))
  for (const b of d.breaks) {
    const id = breakIds.get(b.breakLabel)
    if (id) await ctx.tx.update(shipBreaks).set({ breakNumber: b.breakNumber, sport: b.sport, audit: audits.get(b.breakLabel) ?? null, sleevedAt: null, sleevedBy: null, sortedAt: null, sortedBy: null }).where(eq(shipBreaks.id, id))
  }
  if (newBreaks.length) {
    const rows = await ctx.tx
      .insert(shipBreaks)
      .values(newBreaks.map((b) => ({ orgId, showId, breakLabel: b.breakLabel, breakNumber: b.breakNumber, sport: b.sport, audit: audits.get(b.breakLabel) ?? null })))
      .returning({ id: shipBreaks.id, label: shipBreaks.breakLabel })
    for (const r of rows) breakIds.set(r.label, r.id)
  }
  const customerIds = new Map(keep.customers)
  for (const c of d.customers) {
    const id = customerIds.get(c.handle)
    if (id) await ctx.tx.update(shipCustomers).set({ realName: c.realName, address: c.address, isNew: c.isNew, pages: c.pages }).where(eq(shipCustomers.id, id))
  }
  const newCustomers = d.customers.filter((c) => !customerIds.has(c.handle))
  await insertChunks(newCustomers, async (chunk) => {
    const rows = await ctx.tx
      .insert(shipCustomers)
      .values(chunk.map((c) => ({ orgId, showId, handle: c.handle, realName: c.realName, address: c.address, isNew: c.isNew, pages: c.pages })))
      .returning({ id: shipCustomers.id, handle: shipCustomers.handle })
    for (const r of rows) customerIds.set(r.handle, r.id)
  })
  const existingShipments = new Set(
    (await ctx.tx.select({ customerId: shipShipments.customerId }).from(shipShipments).where(eq(shipShipments.showId, showId))).map((r) => r.customerId)
  )
  for (const s of d.shipments) {
    const customerId = customerIds.get(s.handle)!
    if (existingShipments.has(customerId))
      await ctx.tx
        .update(shipShipments)
        .set({ trackingNumber: s.trackingNumber, carrier: s.carrier, serviceType: s.serviceType, weightTenthsOz: s.weightTenthsOz })
        .where(eq(shipShipments.customerId, customerId))
  }
  const newShipments = d.shipments.filter((s) => !existingShipments.has(customerIds.get(s.handle)!))
  await insertChunks(newShipments, (chunk) =>
    ctx.tx.insert(shipShipments).values(
      chunk.map((s) => ({ orgId, showId, customerId: customerIds.get(s.handle)!, trackingNumber: s.trackingNumber, carrier: s.carrier, serviceType: s.serviceType, weightTenthsOz: s.weightTenthsOz }))
    )
  )
  await insertChunks(d.slots, (chunk) =>
    ctx.tx.insert(shipTeamSlots).values(
      chunk.map((s) => ({
        orgId,
        showId,
        breakId: s.breakLabel != null && !s.loose ? (breakIds.get(s.breakLabel) ?? null) : null,
        customerId: customerIds.get(s.handle)!,
        breakLabel: s.breakLabel,
        breakNumber: s.breakNumber,
        looseKind: s.loose,
        teamName: s.teamName,
        orderRef: s.orderRef,
        priceCents: s.priceCents,
        isGiveaway: s.isGiveaway,
        slipPage: s.slipPage,
        slipPosition: s.slipPosition
      }))
    )
  )
  await insertChunks(d.warnings, (chunk) =>
    ctx.tx.insert(shipWarnings).values(chunk.map((w) => ({ orgId, showId, page: w.page, message: w.message.slice(0, 2000), rawText: w.rawText?.slice(0, 2000) ?? null })))
  )
  return { breakIds, customerIds }
}

/** Stores the slip PDF for a show, replacing any earlier copy. */
async function storeSlip(ctx: OrgCtx, storage: Storage, showId: string, file: { filename: string; bytes: Buffer; pageCount: number }) {
  for (const old of await ctx.tx.select().from(shipDocuments).where(eq(shipDocuments.showId, showId))) {
    await storage.delete(old.storageKey).catch(() => undefined)
    await ctx.tx.delete(shipDocuments).where(eq(shipDocuments.id, old.id))
  }
  const [doc] = await ctx.tx
    .insert(shipDocuments)
    .values({ orgId: ctx.org.id, showId, name: file.filename, storageKey: 'pending', pageCount: file.pageCount, byteSize: file.bytes.length })
    .returning()
  const key = orgKey(ctx.org.id, 'shipping', 'slips', `${doc!.id}.pdf`)
  await storage.put(key, file.bytes, 'application/pdf')
  await ctx.tx.update(shipDocuments).set({ storageKey: key }).where(eq(shipDocuments.id, doc!.id))
}

function slotKey(handle: string, breakLabel: string | null, team: string): string {
  return `${handle.toLowerCase()}|${(breakLabel ?? '').toLowerCase()}|${team.toLowerCase()}`
}

/** A corrected copy: swap one show's slip for the new one and keep the work done. */
async function replaceShow(ctx: OrgCtx, showId: string, importId: string, file: ParsedUpload['files'][number]) {
  const tx = ctx.tx
  const breaks = await tx.select().from(shipBreaks).where(eq(shipBreaks.showId, showId))
  const customers = await tx.select().from(shipCustomers).where(eq(shipCustomers.showId, showId))
  const slots = await tx.select().from(shipTeamSlots).where(eq(shipTeamSlots.showId, showId))
  const d = file.dataset
  const newLabels = new Set(d.breaks.map((b) => b.breakLabel))
  const newHandles = new Set(d.customers.map((c) => c.handle))
  const goneBreaks = breaks.filter((b) => !newLabels.has(b.breakLabel)).map((b) => b.id)
  const goneCustomers = customers.filter((c) => !newHandles.has(c.handle)).map((c) => c.id)
  if (goneBreaks.length) await tx.delete(shipBreaks).where(inArray(shipBreaks.id, goneBreaks))
  if (goneCustomers.length) await tx.delete(shipCustomers).where(inArray(shipCustomers.id, goneCustomers))
  await tx.delete(shipTeamSlots).where(eq(shipTeamSlots.showId, showId))
  await tx.delete(shipWarnings).where(eq(shipWarnings.showId, showId))
  const handleOf = new Map(customers.map((c) => [c.id, c.handle]))
  const keep = {
    breaks: new Map(breaks.filter((b) => newLabels.has(b.breakLabel)).map((b) => [b.breakLabel, b.id])),
    customers: new Map(customers.filter((c) => newHandles.has(c.handle)).map((c) => [c.handle, c.id]))
  }
  await writeDataset(ctx, showId, d, keep)
  // Carry each worked card onto the same buyer, break and team in the new copy.
  const queues = new Map<string, typeof slots>()
  for (const s of slots) {
    if (!s.baggedAt && !s.topSleevedAt && !s.pickedAt) continue
    const key = slotKey(handleOf.get(s.customerId) ?? '', s.breakLabel, s.teamName)
    queues.set(key, [...(queues.get(key) ?? []), s])
  }
  if (queues.size) {
    const fresh = await tx.select().from(shipTeamSlots).where(eq(shipTeamSlots.showId, showId))
    const handleNow = new Map((await tx.select({ id: shipCustomers.id, handle: shipCustomers.handle }).from(shipCustomers).where(eq(shipCustomers.showId, showId))).map((c) => [c.id, c.handle]))
    for (const s of fresh) {
      const list = queues.get(slotKey(handleNow.get(s.customerId) ?? '', s.breakLabel, s.teamName))
      const prev = list?.shift()
      if (!prev) continue
      await tx
        .update(shipTeamSlots)
        .set({ baggedAt: prev.baggedAt, baggedBy: prev.baggedBy, topSleevedAt: prev.topSleevedAt, topSleevedBy: prev.topSleevedBy, pickedAt: prev.pickedAt, pickedBy: prev.pickedBy })
        .where(eq(shipTeamSlots.id, s.id))
    }
  }
  for (const b of await tx.select({ id: shipBreaks.id }).from(shipBreaks).where(eq(shipBreaks.showId, showId))) await recomputeBreakStatus(tx, b.id)
  await tx
    .update(shipShows)
    .set({ importId, filename: file.filename, sport: d.sport, eventName: d.event.name })
    .where(eq(shipShows.id, showId))
}

export function registerImportRoutes(r: OrgRouter, storage: Storage): void {
  r.route({
    method: 'POST',
    url: '/shipping/imports',
    feature: 'shipping.packingSlips',
    permission: 'shipping.manage',
    prepare: readUpload,
    handler: async (ctx, _req, _reply, upload) => {
      const f = parse(uploadFields, upload.fields)
      const eventDate = f.eventDate && isBusinessDate(f.eventDate) ? f.eventDate : businessToday(ctx.org.timeZone)
      const replace = f.replaceShowId ? await requireShow(ctx.tx, f.replaceShowId) : null
      if (replace && upload.files.length !== 1) throw badRequest('A corrected slip replaces one show at a time; upload that one PDF on its own.', 'one_file')
      if (f.streamSessionId && upload.files.length !== 1) throw badRequest('Link a stream to one slip at a time.', 'one_file')
      for (const file of upload.files) {
        if (!file.dataset.customers.length) throw badRequest(`“${file.filename}”: ${file.dataset.warnings[file.dataset.warnings.length - 1]?.message ?? 'No packing slips were found.'}`, 'no_slips')
      }
      // The duplicate guard: more than half of a slip's labels already on the floor means it was uploaded already.
      const onFloor = await ctx.tx
        .select({ tracking: shipShipments.trackingNumber, showId: shipShipments.showId })
        .from(shipShipments)
        .where(replace ? and(isNotNull(shipShipments.trackingNumber), ne(shipShipments.showId, replace.id)) : isNotNull(shipShipments.trackingNumber))
      const floorTracking = new Map(onFloor.map((s) => [s.tracking!, s.showId]))
      for (const file of upload.files) {
        const mine = new Set(file.dataset.shipments.map((s) => s.trackingNumber).filter((t): t is string => !!t))
        const overlap = [...mine].filter((t) => floorTracking.has(t))
        if (mine.size && overlap.length * 2 > mine.size) {
          const show = await requireShow(ctx.tx, floorTracking.get(overlap[0]!)!)
          const label = shipShowLabel(toShowRow(show))
          throw badRequest(
            `${overlap.length} of “${file.filename}”'s ${mine.size} labels are already on the floor in “${label}”. If it is a corrected copy, choose “A corrected copy of ${label}” and upload it on its own; otherwise it has already been uploaded.`,
            'duplicate_upload'
          )
        }
      }
      const counts = upload.files.map((file) => shipImportCounts(file.dataset))
      const total = counts.reduce(
        (a, c) => ({
          customers: a.customers + c.customers,
          breaks: a.breaks + c.breaks,
          teamSlots: a.teamSlots + c.teamSlots,
          shipments: a.shipments + c.shipments,
          warnings: a.warnings + c.warnings,
          giveaways: a.giveaways + c.giveaways,
          cardValueCents: a.cardValueCents + c.cardValueCents
        }),
        { customers: 0, breaks: 0, teamSlots: 0, shipments: 0, warnings: 0, giveaways: 0, cardValueCents: 0 }
      )
      const importName = f.name || upload.files[0]!.dataset.event.name || upload.files[0]!.filename
      const [imp] = await ctx.tx
        .insert(shipImports)
        .values({
          orgId: ctx.org.id,
          name: importName.slice(0, 200),
          filename: upload.files.map((x) => x.filename).join(', ').slice(0, 500),
          kind: 'pdf',
          counts: total,
          carriedFrom: replace?.importId ?? null,
          createdBy: ctx.user.id
        })
        .returning()
      const showIds: string[] = []
      if (replace) {
        const file = upload.files[0]!
        await replaceShow(ctx, replace.id, imp!.id, file)
        if (f.name) await ctx.tx.update(shipShows).set({ name: f.name }).where(eq(shipShows.id, replace.id))
        await storeSlip(ctx, storage, replace.id, file)
        showIds.push(replace.id)
      } else {
        for (const file of upload.files) {
          const [show] = await ctx.tx
            .insert(shipShows)
            .values({
              orgId: ctx.org.id,
              importId: imp!.id,
              name: f.name || null,
              eventName: file.dataset.event.name,
              eventDate,
              filename: file.filename,
              sport: file.dataset.sport,
              streamSessionId: f.streamSessionId || null
            })
            .returning()
          await writeDataset(ctx, show!.id, file.dataset, { breaks: new Map(), customers: new Map() })
          await storeSlip(ctx, storage, show!.id, file)
          showIds.push(show!.id)
        }
        await renumberStreams(ctx)
      }
      await ctx.audit({
        action: replace ? 'shipping.import.correct' : 'shipping.import.create',
        entity: 'ship_import',
        entityId: imp!.id,
        after: { name: imp!.name, filename: imp!.filename, counts: total, shows: showIds, replacedShow: replace?.id ?? null }
      })
      return {
        importId: imp!.id,
        showIds,
        counts: total,
        carriedForward: !!replace,
        warnings: upload.files.flatMap((x) => x.dataset.warnings).slice(0, 50).map((w) => w.message)
      }
    }
  })

  r.route({
    method: 'GET',
    url: '/shipping/imports',
    feature: 'shipping.showReports',
    permission: 'shipping.manage',
    handler: async (ctx) => {
      const rows = await ctx.tx.select().from(shipImports).orderBy(desc(shipImports.createdAt)).limit(500)
      const live = new Set((await ctx.tx.select({ importId: shipShows.importId }).from(shipShows)).map((s) => s.importId))
      return rows.map((i) => ({ id: i.id, name: i.name, filename: i.filename, kind: i.kind, counts: i.counts, carriedFrom: i.carriedFrom, createdAt: i.createdAt.toISOString(), onFloor: live.has(i.id) }))
    }
  })

  r.route({
    method: 'PATCH',
    url: '/shipping/imports/:shipImportId',
    feature: 'shipping.showReports',
    permission: 'shipping.manage',
    handler: async (ctx, req) => {
      const { shipImportId } = req.params as { shipImportId: string }
      const [before] = await ctx.tx.select().from(shipImports).where(eq(shipImports.id, uuidOrNil(shipImportId)))
      if (!before) throw notFound('That import')
      const body = parse(z.object({ name: z.string().trim().min(1).max(200) }), req.body)
      await ctx.tx.update(shipImports).set({ name: body.name }).where(eq(shipImports.id, before.id))
      await ctx.audit({ action: 'shipping.import.rename', entity: 'ship_import', entityId: before.id, before: { name: before.name }, after: { name: body.name } })
      return { ok: true }
    }
  })

  /** What deleting an upload would take with it, so the screen can say so before anyone presses. */
  r.route({
    method: 'GET',
    url: '/shipping/imports/:shipImportId/delete-plan',
    feature: 'shipping.showReports',
    permission: 'shipping.manage',
    handler: async (ctx, req) => {
      const { shipImportId } = req.params as { shipImportId: string }
      return importDeletePlan(ctx, shipImportId)
    }
  })

  r.route({
    method: 'DELETE',
    url: '/shipping/imports/:shipImportId',
    feature: 'shipping.showReports',
    permission: 'shipping.manage',
    handler: async (ctx, req) => {
      const { shipImportId } = req.params as { shipImportId: string }
      const plan = await importDeletePlan(ctx, shipImportId)
      const q = req.query as { acknowledged?: string }
      if (plan.needsAcknowledgement && q.acknowledged !== '1') throw badRequest('Real work would be thrown away. Tick the box to confirm.', 'needs_acknowledgement')
      await removeShowFiles(ctx, storage, plan.showIds)
      await ctx.tx.delete(shipImports).where(eq(shipImports.id, plan.importId))
      const picked = await getSetting<{ id: string }>(ctx.tx, ACTIVE_SHOW_KEY)
      if (picked && plan.showIds.includes(picked.id)) await setSetting(ctx, ACTIVE_SHOW_KEY, null)
      await renumberStreams(ctx)
      await ctx.audit({ action: 'shipping.import.delete', entity: 'ship_import', entityId: plan.importId, before: plan })
      return { ok: true }
    }
  })
}

/** Delete the stored slip PDFs and pack photos of shows about to leave the floor. */
export async function removeShowFiles(ctx: OrgCtx, storage: Storage, showIds: string[]): Promise<void> {
  if (!showIds.length) return
  const docs = await ctx.tx.select({ key: shipDocuments.storageKey }).from(shipDocuments).where(inArray(shipDocuments.showId, showIds))
  const photos = await ctx.tx
    .select({ key: shipPackPhotos.storageKey })
    .from(shipPackPhotos)
    .innerJoin(shipShipments, eq(shipShipments.id, shipPackPhotos.shipmentId))
    .where(inArray(shipShipments.showId, showIds))
  for (const f of [...docs, ...photos]) await storage.delete(f.key).catch(() => undefined)
}

async function importDeletePlan(ctx: OrgCtx, importId: string) {
  const [imp] = await ctx.tx.select().from(shipImports).where(eq(shipImports.id, uuidOrNil(importId)))
  if (!imp) throw notFound('That import')
  const shows = await ctx.tx.select().from(shipShows).where(eq(shipShows.importId, imp.id))
  const showIds = shows.map((s) => s.id)
  let packages = 0
  let packagesPacked = 0
  let cards = 0
  let cardsWorked = 0
  let valueCents = 0
  let liveClaims = 0
  if (showIds.length) {
    const sh = await ctx.tx.select({ id: shipShipments.id, packedAt: shipShipments.packedAt }).from(shipShipments).where(inArray(shipShipments.showId, showIds))
    packages = sh.length
    packagesPacked = sh.filter((s) => s.packedAt).length
    const sl = await ctx.tx.select({ price: shipTeamSlots.priceCents, bagged: shipTeamSlots.baggedAt, picked: shipTeamSlots.pickedAt }).from(shipTeamSlots).where(inArray(shipTeamSlots.showId, showIds))
    cards = sl.length
    cardsWorked = sl.filter((s) => s.bagged || s.picked).length
    valueCents = sl.reduce((n, s) => n + s.price, 0)
    if (sh.length) {
      const claims = await ctx.tx.select({ finishedAt: shipWorkClaims.finishedAt, releasedAt: shipWorkClaims.releasedAt }).from(shipWorkClaims).where(inArray(shipWorkClaims.shipmentId, sh.map((s) => s.id)))
      liveClaims = claims.filter((c) => !c.finishedAt && !c.releasedAt).length
    }
  }
  return {
    importId: imp.id,
    name: imp.name,
    filename: imp.filename,
    createdAt: imp.createdAt.toISOString(),
    showIds,
    shows: shows.map((s) => shipShowLabel(toShowRow(s))),
    packages,
    packagesPacked,
    cards,
    cardsWorked,
    valueCents,
    liveClaims,
    needsAcknowledgement: packagesPacked > 0 || cardsWorked > 0 || liveClaims > 0
  }
}
