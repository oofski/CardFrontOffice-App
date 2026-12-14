import { and, asc, desc, eq, gte, inArray, lte, ne, sql } from 'drizzle-orm'
import { z } from 'zod'
import { streamItems, streamSchedule, streamSessionHosts, streamSessions, whatnotLedgerRows } from '@cfo/db'
import {
  addDays,
  businessToday,
  isBusinessDate,
  newId,
  streamDateOf,
  streamDefaultTitle,
  streamDurationMinutes,
  streamFindOverlap,
  streamInstantFromLocal,
  streamIsClockTime,
  streamNormalizeCrew,
  streamOverlapMessage,
  streamTimeError,
  STREAM_NOTE_MAX,
  STREAM_SCHEDULED_NOTE_MAX,
  STREAM_SCHEDULED_TITLE_MAX,
  STREAM_TITLE_MAX
} from '@cfo/domain'
import { can } from '@cfo/entitlements'
import type { OrgCtx, OrgRouter } from '../../platform/orgRoute'
import { badRequest, conflict, HttpError, notFound } from '../../platform/errors'
import { parse, uuidOrNil } from '../../platform/validate'
import { isWorkspaceMember, listWorkspaceMembers, namesOf } from '../../platform/memberDirectory'
import { costsFor, iso, reattribute, requireSession, windowScope, type SessionRow } from './common'

/**
 * SHOWS: going live and ending, logging a show afterwards, the calendar, the
 * schedule of shows planned ahead, and the crew on a show (Team plans up).
 * A show owns a window of time; two shows may never share a minute, because a
 * ledger row inside the overlap would have no single owner.
 */

const F = 'streaming.breaks' as const
const LEFT = 'Someone who has left'

const crewField = z.array(z.string().uuid()).max(12).optional()
const dayField = z.string().refine(isBusinessDate, 'Enter a real date.')
const timeField = z.string().refine(streamIsClockTime, 'Enter a time like 19:30.')

const liveBody = z.object({ title: z.string().trim().max(STREAM_TITLE_MAX).optional(), crew: crewField, scheduleId: z.string().uuid().optional() })
const manualBody = z.object({
  title: z.string().trim().max(STREAM_TITLE_MAX).optional(),
  day: dayField,
  start: timeField,
  end: timeField,
  note: z.string().trim().max(STREAM_NOTE_MAX).optional(),
  crew: crewField
})
const patchBody = z.object({
  title: z.string().trim().max(STREAM_TITLE_MAX).optional(),
  note: z.string().trim().max(STREAM_NOTE_MAX).optional(),
  day: dayField.optional(),
  start: timeField.optional(),
  end: timeField.nullable().optional(),
  crew: crewField,
  statedGrossCents: z.number().int().min(0).max(1_000_000_000).nullable().optional()
})
const scheduleBody = z.object({
  title: z.string().trim().max(STREAM_SCHEDULED_TITLE_MAX).optional(),
  day: dayField,
  start: timeField,
  hostUserId: z.string().uuid().nullable().optional(),
  note: z.string().trim().max(STREAM_SCHEDULED_NOTE_MAX).optional()
})
const rangeQuery = z.object({ from: dayField.optional(), to: dayField.optional() })

export interface ShowView {
  id: string
  title: string
  startedAt: string
  endedAt: string | null
  streamDate: string
  status: string
  source: string
  hostUserId: string | null
  hostName: string | null
  crew: Array<{ userId: string; name: string }>
  note: string
  statedGrossCents: number | null
  durationMinutes: number | null
  breakLines: number
  giveawayLines: number
  costCents: number
}

/** Shows with their crew and item counts, in one pass. */
export async function showViews(ctx: OrgCtx, rows: SessionRow[]): Promise<ShowView[]> {
  if (!rows.length) return []
  const ids = rows.map((r) => r.id)
  const hosts = await ctx.tx.select().from(streamSessionHosts).where(inArray(streamSessionHosts.sessionId, ids)).orderBy(asc(streamSessionHosts.position))
  const counts = await ctx.tx
    .select({
      sessionId: streamItems.sessionId,
      breaks: sql<number>`count(*) filter (where ${streamItems.kind} = 'break')::int`,
      giveaways: sql<number>`count(*) filter (where ${streamItems.kind} = 'giveaway')::int`,
      cost: sql<number>`coalesce(sum(${streamItems.costCents}), 0)::bigint`
    })
    .from(streamItems)
    .where(inArray(streamItems.sessionId, ids))
    .groupBy(streamItems.sessionId)
  const byCount = new Map(counts.map((c) => [c.sessionId, c]))
  const names = await namesOf(ctx, [...hosts.map((h) => h.userId), ...rows.map((r) => r.hostUserId)])
  return rows.map((s) => {
    const crew = hosts.filter((h) => h.sessionId === s.id).map((h) => ({ userId: h.userId, name: names.get(h.userId) ?? LEFT }))
    const c = byCount.get(s.id)
    const startedAt = s.startedAt.toISOString()
    const endedAt = iso(s.endedAt)
    return {
      id: s.id,
      title: s.title || streamDefaultTitle(s.streamDate),
      startedAt,
      endedAt,
      streamDate: s.streamDate,
      status: s.status,
      source: s.source,
      hostUserId: s.hostUserId,
      hostName: s.hostUserId ? (names.get(s.hostUserId) ?? LEFT) : null,
      crew,
      note: s.note,
      statedGrossCents: s.statedGrossCents,
      durationMinutes: streamDurationMinutes(startedAt, endedAt),
      breakLines: c?.breaks ?? 0,
      giveawayLines: c?.giveaways ?? 0,
      costCents: Number(c?.cost ?? 0)
    }
  })
}

/** Crew may only be sent on plans with crew on shows, and must be members. */
async function checkCrew(ctx: OrgCtx, crew: string[] | undefined): Promise<string[] | undefined> {
  if (crew === undefined) return undefined
  const list = streamNormalizeCrew(crew)
  if (list.length && !can(ctx.entitlements, 'team.crewOnShows')) throw new HttpError(403, 'not_in_plan', 'Crew on shows is part of the Team plan.')
  for (const id of list) if (!(await isWorkspaceMember(ctx, id))) throw badRequest('Everyone on the crew must be a member of this workspace.', 'bad_crew')
  return list
}

async function writeCrew(ctx: OrgCtx, sessionId: string, crew: string[]): Promise<void> {
  await ctx.tx.delete(streamSessionHosts).where(eq(streamSessionHosts.sessionId, sessionId))
  if (crew.length) await ctx.tx.insert(streamSessionHosts).values(crew.map((userId, position) => ({ orgId: ctx.org.id, sessionId, userId, position })))
}

/** Refuse a window that shares a minute with another show. */
async function checkOverlap(ctx: OrgCtx, startedAt: string, endedAt: string | null, exceptId: string | null): Promise<void> {
  const others = await ctx.tx.select({ id: streamSessions.id, title: streamSessions.title, startedAt: streamSessions.startedAt, endedAt: streamSessions.endedAt }).from(streamSessions)
  const hit = streamFindOverlap(
    startedAt,
    endedAt,
    others.map((o) => ({ ...o, startedAt: o.startedAt.toISOString(), endedAt: iso(o.endedAt) })),
    exceptId
  )
  if (hit) throw conflict(streamOverlapMessage({ title: hit.title || 'another show', startedAt: hit.startedAt, endedAt: hit.endedAt }, ctx.org.timeZone), 'overlap')
}

/** "19:30" to "01:00" on a day: the end rolls to the next day when it is not after the start. */
function windowFromLocal(day: string, start: string, end: string | null, tz: string): { startedAt: string; endedAt: string | null } {
  const startedAt = streamInstantFromLocal(day, start, tz)
  if (!startedAt) throw badRequest('Enter a valid start time.', 'bad_time')
  if (end === null) return { startedAt, endedAt: null }
  let endedAt = streamInstantFromLocal(day, end, tz)
  if (!endedAt) throw badRequest('Enter a valid end time.', 'bad_time')
  if (Date.parse(endedAt) <= Date.parse(startedAt)) endedAt = streamInstantFromLocal(day, end, tz, 1)!
  const err = streamTimeError(startedAt, endedAt)
  if (err) throw badRequest(err, 'bad_time')
  return { startedAt, endedAt }
}

async function scheduleView(ctx: OrgCtx, rows: Array<typeof streamSchedule.$inferSelect>) {
  const names = await namesOf(ctx, rows.map((r) => r.hostUserId))
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    streamDate: r.streamDate,
    startTime: r.startTime,
    startsAt: r.startsAt.toISOString(),
    hostUserId: r.hostUserId,
    hostName: r.hostUserId ? (names.get(r.hostUserId) ?? LEFT) : null,
    note: r.note,
    status: r.status,
    sessionId: r.sessionId
  }))
}

async function requireSchedule(ctx: OrgCtx, id: string) {
  const [row] = await ctx.tx.select().from(streamSchedule).where(eq(streamSchedule.id, uuidOrNil(id)))
  if (!row) throw notFound('That planned show')
  return row
}

export function registerShowRoutes(r: OrgRouter): void {
  /** What the module opens on: the live show, what is planned next, and whether crew can be set. */
  r.route({
    method: 'GET',
    url: '/streaming/overview',
    feature: F,
    permission: 'streaming.view',
    handler: async (ctx) => {
      const [live] = await ctx.tx.select().from(streamSessions).where(eq(streamSessions.status, 'live')).limit(1)
      const upcoming = await ctx.tx
        .select()
        .from(streamSchedule)
        .where(and(eq(streamSchedule.status, 'planned'), gte(streamSchedule.startsAt, new Date(Date.now() - 3600_000))))
        .orderBy(asc(streamSchedule.startsAt))
        .limit(12)
      return costsFor(ctx, {
        live: live ? (await showViews(ctx, [live]))[0] : null,
        upcoming: await scheduleView(ctx, upcoming),
        today: businessToday(ctx.org.timeZone),
        timeZone: ctx.org.timeZone,
        canCrew: can(ctx.entitlements, 'team.crewOnShows'),
        canGiveaways: can(ctx.entitlements, 'streaming.giveaways'),
        hasCatalog: can(ctx.entitlements, 'inventory.catalog')
      })
    }
  })

  r.route({
    method: 'GET',
    url: '/streaming/shows',
    feature: F,
    permission: 'streaming.view',
    handler: async (ctx, req) => {
      const q = parse(rangeQuery, req.query)
      const today = businessToday(ctx.org.timeZone)
      const to = q.to ?? addDays(today, 1)
      const from = q.from ?? addDays(to, -60)
      const rows = await ctx.tx
        .select()
        .from(streamSessions)
        .where(and(gte(streamSessions.streamDate, from), lte(streamSessions.streamDate, to)))
        .orderBy(desc(streamSessions.startedAt))
        .limit(500)
      const planned = await ctx.tx
        .select()
        .from(streamSchedule)
        .where(and(gte(streamSchedule.streamDate, from), lte(streamSchedule.streamDate, to), ne(streamSchedule.status, 'cancelled')))
        .orderBy(asc(streamSchedule.startsAt))
      return costsFor(ctx, { from, to, shows: await showViews(ctx, rows), planned: await scheduleView(ctx, planned) })
    }
  })

  r.route({
    method: 'GET',
    url: '/streaming/crew-candidates',
    feature: 'team.crewOnShows',
    permission: 'streaming.manage',
    handler: async (ctx) => (await listWorkspaceMembers(ctx)).map((m) => ({ userId: m.userId, name: m.name, roleLabel: m.roleLabel }))
  })

  r.route({
    method: 'POST',
    url: '/streaming/shows/live',
    feature: F,
    permission: 'streaming.manage',
    handler: async (ctx, req) => {
      const body = parse(liveBody, req.body)
      const crew = await checkCrew(ctx, body.crew)
      const [already] = await ctx.tx.select({ id: streamSessions.id }).from(streamSessions).where(eq(streamSessions.status, 'live')).limit(1)
      if (already) throw conflict('A show is already live. End it before starting another.', 'already_live')
      const plan = body.scheduleId ? await requireSchedule(ctx, body.scheduleId) : null
      const now = new Date()
      const startedAt = now.toISOString()
      await checkOverlap(ctx, startedAt, null, null)
      const streamDate = streamDateOf(startedAt, ctx.org.timeZone)
      const id = newId()
      const hostUserId = crew?.[0] ?? plan?.hostUserId ?? null
      const [row] = await ctx.tx
        .insert(streamSessions)
        .values({ id, orgId: ctx.org.id, title: body.title || plan?.title || '', startedAt: now, streamDate, status: 'live', source: 'live', hostUserId, createdBy: ctx.user.id })
        .returning()
      if (crew) await writeCrew(ctx, id, crew)
      if (plan) await ctx.tx.update(streamSchedule).set({ status: 'started', sessionId: id, updatedAt: now }).where(eq(streamSchedule.id, plan.id))
      await reattribute(ctx, windowScope(id, [{ startedAt: now, endedAt: null }]))
      await ctx.audit({ action: 'streaming.show.start', entity: 'stream_session', entityId: id, before: null, after: { ...row!, crew } })
      return costsFor(ctx, (await showViews(ctx, [row!]))[0])
    }
  })

  r.route({
    method: 'POST',
    url: '/streaming/shows/:sessionId/end',
    feature: F,
    permission: 'streaming.manage',
    handler: async (ctx, req) => {
      const s = await requireSession(ctx.tx, (req.params as { sessionId: string }).sessionId)
      if (s.status !== 'live') throw conflict('That show has already ended.', 'not_live')
      const now = new Date()
      const [row] = await ctx.tx.update(streamSessions).set({ status: 'ended', endedAt: now, updatedAt: now }).where(eq(streamSessions.id, s.id)).returning()
      await reattribute(ctx, windowScope(s.id, [{ startedAt: s.startedAt, endedAt: now }]))
      await ctx.audit({ action: 'streaming.show.end', entity: 'stream_session', entityId: s.id, before: s, after: row })
      return costsFor(ctx, (await showViews(ctx, [row!]))[0])
    }
  })

  r.route({
    method: 'POST',
    url: '/streaming/shows',
    feature: F,
    permission: 'streaming.manage',
    handler: async (ctx, req) => {
      const body = parse(manualBody, req.body)
      const crew = await checkCrew(ctx, body.crew)
      const w = windowFromLocal(body.day, body.start, body.end, ctx.org.timeZone)
      await checkOverlap(ctx, w.startedAt, w.endedAt, null)
      const id = newId()
      const [row] = await ctx.tx
        .insert(streamSessions)
        .values({
          id,
          orgId: ctx.org.id,
          title: body.title ?? '',
          startedAt: new Date(w.startedAt),
          endedAt: new Date(w.endedAt!),
          streamDate: streamDateOf(w.startedAt, ctx.org.timeZone),
          status: 'ended',
          source: 'manual',
          note: body.note ?? '',
          hostUserId: crew?.[0] ?? null,
          createdBy: ctx.user.id
        })
        .returning()
      if (crew) await writeCrew(ctx, id, crew)
      const moved = await reattribute(ctx, windowScope(id, [{ startedAt: w.startedAt, endedAt: w.endedAt }]))
      await ctx.audit({ action: 'streaming.show.log', entity: 'stream_session', entityId: id, before: null, after: { ...row!, crew } })
      return costsFor(ctx, { ...(await showViews(ctx, [row!]))[0], ledgerRowsMoved: moved })
    }
  })

  r.route({
    method: 'PATCH',
    url: '/streaming/shows/:sessionId',
    feature: F,
    permission: 'streaming.manage',
    handler: async (ctx, req) => {
      const s = await requireSession(ctx.tx, (req.params as { sessionId: string }).sessionId)
      const body = parse(patchBody, req.body)
      const crew = await checkCrew(ctx, body.crew)
      const set: Partial<typeof streamSessions.$inferInsert> = { updatedAt: new Date() }
      if (body.title !== undefined) set.title = body.title
      if (body.note !== undefined) set.note = body.note
      if (body.statedGrossCents !== undefined) set.statedGrossCents = body.statedGrossCents
      let timesChanged = false
      if (body.day !== undefined || body.start !== undefined || body.end !== undefined) {
        const day = body.day ?? s.streamDate
        const tz = ctx.org.timeZone
        const start = body.start ?? new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(s.startedAt)
        if (s.status === 'live' && body.end) throw badRequest('End the show with End stream, then correct its times.', 'still_live')
        const endLocal = body.end === undefined ? (s.endedAt ? new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(s.endedAt) : null) : body.end
        if (s.status === 'ended' && endLocal === null) throw badRequest('An ended show needs an end time.', 'bad_time')
        const w = windowFromLocal(day, start, endLocal, tz)
        if (s.status === 'live' && Date.parse(w.startedAt) > Date.now()) throw badRequest('A live show cannot start in the future.', 'bad_time')
        await checkOverlap(ctx, w.startedAt, w.endedAt, s.id)
        set.startedAt = new Date(w.startedAt)
        set.endedAt = w.endedAt ? new Date(w.endedAt) : null
        set.streamDate = streamDateOf(w.startedAt, tz)
        timesChanged = true
      }
      if (crew) set.hostUserId = crew[0] ?? null
      const [row] = await ctx.tx.update(streamSessions).set(set).where(eq(streamSessions.id, s.id)).returning()
      if (crew) await writeCrew(ctx, s.id, crew)
      let moved = 0
      if (timesChanged) {
        // Rows already filed to this show carry its day; move them with it, then re-file around both windows.
        await ctx.tx.update(whatnotLedgerRows).set({ streamDate: row!.streamDate }).where(eq(whatnotLedgerRows.sessionId, s.id))
        moved = await reattribute(ctx, windowScope(s.id, [s, row!]))
      }
      await ctx.audit({ action: 'streaming.show.update', entity: 'stream_session', entityId: s.id, before: s, after: { ...row!, crew } })
      return costsFor(ctx, { ...(await showViews(ctx, [row!]))[0], ledgerRowsMoved: moved })
    }
  })

  /** What deleting a show would take with it. */
  r.route({
    method: 'GET',
    url: '/streaming/shows/:sessionId/impact',
    feature: F,
    permission: 'streaming.manage',
    handler: async (ctx, req) => {
      const s = await requireSession(ctx.tx, (req.params as { sessionId: string }).sessionId)
      const [items] = await ctx.tx.select({ n: sql<number>`count(*)::int` }).from(streamItems).where(eq(streamItems.sessionId, s.id))
      const [rows] = await ctx.tx
        .select({ n: sql<number>`count(*)::int`, cents: sql<number>`coalesce(sum(${whatnotLedgerRows.amountCents}), 0)::bigint` })
        .from(whatnotLedgerRows)
        .where(eq(whatnotLedgerRows.sessionId, s.id))
      return { items: items?.n ?? 0, ledgerRows: rows?.n ?? 0, ledgerCents: ctx.can('finance.view') ? Number(rows?.cents ?? 0) : null }
    }
  })

  r.route({
    method: 'DELETE',
    url: '/streaming/shows/:sessionId',
    feature: F,
    permission: 'streaming.manage',
    handler: async (ctx, req) => {
      const s = await requireSession(ctx.tx, (req.params as { sessionId: string }).sessionId)
      const [items] = await ctx.tx.select({ n: sql<number>`count(*)::int` }).from(streamItems).where(eq(streamItems.sessionId, s.id))
      if ((items?.n ?? 0) > 0) throw conflict(`Remove the ${items!.n} product line${items!.n === 1 ? '' : 's'} on this show first — each goes back on the shelf it came from.`, 'has_items')
      await ctx.tx.update(streamSchedule).set({ status: 'planned', sessionId: null }).where(eq(streamSchedule.sessionId, s.id))
      await ctx.tx.delete(streamSessions).where(eq(streamSessions.id, s.id))
      const moved = await reattribute(ctx, windowScope(s.id, [s]))
      await ctx.audit({ action: 'streaming.show.delete', entity: 'stream_session', entityId: s.id, before: s, after: null })
      return { ok: true, ledgerRowsMoved: moved }
    }
  })

  // ----- The schedule -----

  r.route({
    method: 'POST',
    url: '/streaming/schedule',
    feature: F,
    permission: 'streaming.manage',
    handler: async (ctx, req) => {
      const body = parse(scheduleBody, req.body)
      const startsAt = streamInstantFromLocal(body.day, body.start, ctx.org.timeZone)
      if (!startsAt) throw badRequest('Enter a valid start time.', 'bad_time')
      if (body.hostUserId) await checkCrew(ctx, [body.hostUserId])
      const [row] = await ctx.tx
        .insert(streamSchedule)
        .values({ orgId: ctx.org.id, title: body.title ?? '', streamDate: body.day, startTime: body.start, startsAt: new Date(startsAt), hostUserId: body.hostUserId ?? null, note: body.note ?? '', createdBy: ctx.user.id })
        .returning()
      await ctx.audit({ action: 'streaming.schedule.create', entity: 'stream_schedule', entityId: row!.id, before: null, after: row })
      return (await scheduleView(ctx, [row!]))[0]
    }
  })

  r.route({
    method: 'PATCH',
    url: '/streaming/schedule/:scheduleId',
    feature: F,
    permission: 'streaming.manage',
    handler: async (ctx, req) => {
      const before = await requireSchedule(ctx, (req.params as { scheduleId: string }).scheduleId)
      const body = parse(scheduleBody.partial(), req.body)
      const day = body.day ?? before.streamDate
      const start = body.start ?? before.startTime
      const startsAt = streamInstantFromLocal(day, start, ctx.org.timeZone)
      if (!startsAt) throw badRequest('Enter a valid start time.', 'bad_time')
      if (body.hostUserId) await checkCrew(ctx, [body.hostUserId])
      const [row] = await ctx.tx
        .update(streamSchedule)
        .set({
          title: body.title ?? before.title,
          streamDate: day,
          startTime: start,
          startsAt: new Date(startsAt),
          hostUserId: body.hostUserId === undefined ? before.hostUserId : body.hostUserId,
          note: body.note ?? before.note,
          updatedAt: new Date()
        })
        .where(eq(streamSchedule.id, before.id))
        .returning()
      await ctx.audit({ action: 'streaming.schedule.update', entity: 'stream_schedule', entityId: before.id, before, after: row })
      return (await scheduleView(ctx, [row!]))[0]
    }
  })

  r.route({
    method: 'DELETE',
    url: '/streaming/schedule/:scheduleId',
    feature: F,
    permission: 'streaming.manage',
    handler: async (ctx, req) => {
      const before = await requireSchedule(ctx, (req.params as { scheduleId: string }).scheduleId)
      const [row] = await ctx.tx.update(streamSchedule).set({ status: 'cancelled', updatedAt: new Date() }).where(eq(streamSchedule.id, before.id)).returning()
      await ctx.audit({ action: 'streaming.schedule.cancel', entity: 'stream_schedule', entityId: before.id, before, after: row })
      return { ok: true }
    }
  })
}
