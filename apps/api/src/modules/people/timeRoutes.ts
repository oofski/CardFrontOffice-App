import { and, asc, eq, gte, isNull, lte } from 'drizzle-orm'
import type { FastifyReply } from 'fastify'
import { z } from 'zod'
import {
  businessDateOf,
  instantFromWallClock,
  isBusinessDate,
  peopleComputeHours,
  peopleCsvFileName,
  peopleEntryMinutes,
  peopleGustoCsv,
  peopleMondayOf,
  peopleRangePresets,
  peopleRecentPayPeriods,
  peopleTimesheetCsv
} from '@cfo/domain'
import { peopleStaff, peopleTimeEntries } from '@cfo/db'
import type { OrgCtx, OrgRouter } from '../../platform/orgRoute'
import { badRequest, conflict, forbidden, notFound } from '../../platform/errors'
import { parse, uuidOrNil } from '../../platform/validate'
import {
  ANY_PEOPLE,
  closedPeriodFor,
  ensureMe,
  isTeamLead,
  loadSettings,
  parseRange,
  refuseClosed,
  staffById,
  staffView,
  TEAM_LEADS,
  today,
  type StaffRow
} from './common'

/**
 * THE TIME CLOCK AND HOURS. A clock-in and a clock-out are instants; the
 * hours belong to the business day of the clock-in, in the workspace's zone.
 * Everyone sees their own hours; the people who run the team see everybody's,
 * add a missed entry, fix one or remove one. Hours in a signed-off payroll
 * period cannot change. Nothing records where a punch was made.
 */

type EntryRow = typeof peopleTimeEntries.$inferSelect

function entryView(e: EntryRow) {
  return {
    id: e.id,
    staffId: e.staffId,
    clockIn: e.clockIn.toISOString(),
    clockOut: e.clockOut?.toISOString() ?? null,
    workDay: e.workDay,
    source: e.source,
    note: e.note,
    minutes: Math.round(peopleEntryMinutes({ clockIn: e.clockIn.toISOString(), clockOut: e.clockOut?.toISOString() ?? null }))
  }
}

function span(e: EntryRow) {
  return { clockIn: e.clockIn.toISOString(), clockOut: e.clockOut?.toISOString() ?? null, workDay: e.workDay }
}

async function entriesBetween(ctx: OrgCtx, from: string, to: string, staffId?: string): Promise<EntryRow[]> {
  return ctx.tx
    .select()
    .from(peopleTimeEntries)
    .where(and(gte(peopleTimeEntries.workDay, from), lte(peopleTimeEntries.workDay, to), staffId ? eq(peopleTimeEntries.staffId, staffId) : undefined))
    .orderBy(asc(peopleTimeEntries.clockIn))
}

async function openEntry(ctx: OrgCtx, staffId: string): Promise<EntryRow | null> {
  const [row] = await ctx.tx
    .select()
    .from(peopleTimeEntries)
    .where(and(eq(peopleTimeEntries.staffId, staffId), isNull(peopleTimeEntries.clockOut)))
    .limit(1)
  return row ?? null
}

/** The clock card: the open entry, and minutes today and this week (an open entry counts to now). */
async function clockStatus(ctx: OrgCtx, me: StaffRow) {
  const day = today(ctx)
  const monday = peopleMondayOf(day)
  const rows = await entriesBetween(ctx, monday, day, me.id)
  const now = new Date().toISOString()
  const minutes = (e: EntryRow) => peopleEntryMinutes({ clockIn: e.clockIn.toISOString(), clockOut: e.clockOut?.toISOString() ?? now })
  const open = await openEntry(ctx, me.id)
  return {
    open: open ? entryView(open) : null,
    todayMinutes: Math.round(rows.filter((e) => e.workDay === day).reduce((s, e) => s + minutes(e), 0)),
    weekMinutes: Math.round(rows.reduce((s, e) => s + minutes(e), 0))
  }
}

/** A wall-clock 'YYYY-MM-DDTHH:MM' in the workspace's zone, as an instant. */
function instantOf(local: string, zone: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local)
  if (!m || !isBusinessDate(`${m[1]}-${m[2]}-${m[3]}`)) return null
  const hour = Number(m[4])
  const minute = Number(m[5])
  if (hour > 23 || minute > 59) return null
  const ms = instantFromWallClock({ year: Number(m[1]), month: Number(m[2]), day: Number(m[3]), hour, minute, second: 0 }, zone)
  return Number.isFinite(ms) ? new Date(ms) : null
}

const entryBody = z.object({
  staffId: z.uuid(),
  clockIn: z.string(),
  clockOut: z.string().nullable().optional(),
  note: z.string().trim().max(200).optional()
})
const editBody = entryBody.omit({ staffId: true })

/** Check and convert a manual entry's times. */
function entryTimes(ctx: OrgCtx, body: { clockIn: string; clockOut?: string | null }) {
  const clockIn = instantOf(body.clockIn, ctx.org.timeZone)
  if (!clockIn) throw badRequest('A clock-in time is required.')
  const clockOut = body.clockOut ? instantOf(body.clockOut, ctx.org.timeZone) : null
  if (body.clockOut && !clockOut) throw badRequest('The clock-out has to be a date and time.')
  if (clockOut && clockOut <= clockIn) throw badRequest('Clock-out must be after clock-in.')
  if (clockIn.getTime() > Date.now() + 60_000) throw badRequest('That clock-in is in the future.')
  if (clockOut && clockOut.getTime() - clockIn.getTime() > 24 * 3_600_000) throw badRequest('One entry cannot be longer than a day. Split it in two.')
  return { clockIn, clockOut, workDay: businessDateOf(clockIn, ctx.org.timeZone) }
}

/** May the caller see this person's hours? Their own, or anybody's if they run the team. */
function mayView(ctx: OrgCtx, me: StaffRow, staffId: string): void {
  if (staffId !== me.id && !isTeamLead(ctx)) throw forbidden('You can see your own hours, not other people’s.')
}

function csv(reply: FastifyReply, name: string, body: string): string {
  reply.header('content-type', 'text/csv; charset=utf-8')
  reply.header('content-disposition', `attachment; filename="${name}"`)
  reply.header('cache-control', 'no-store')
  return body
}

export function registerTimeRoutes(r: OrgRouter): void {
  r.route({
    method: 'GET',
    url: '/people/clock',
    feature: 'people.timeClock',
    permission: 'timeclock.use',
    handler: async (ctx) => clockStatus(ctx, await ensureMe(ctx))
  })

  r.route({
    method: 'POST',
    url: '/people/clock/in',
    feature: 'people.timeClock',
    permission: 'timeclock.use',
    handler: async (ctx, _req, reply) => {
      const me = await ensureMe(ctx)
      if (await openEntry(ctx, me.id)) throw conflict('You’re already clocked in.')
      const now = new Date()
      const workDay = businessDateOf(now, ctx.org.timeZone)
      const closed = await closedPeriodFor(ctx, [workDay])
      if (closed) return refuseClosed(ctx, reply, closed, { action: 'people.clock.in', entityId: null, detail: { workDay } })
      const [row] = await ctx.tx
        .insert(peopleTimeEntries)
        .values({ orgId: ctx.org.id, staffId: me.id, clockIn: now, workDay, source: 'clock', createdBy: ctx.user.id })
        .onConflictDoNothing()
        .returning()
      if (!row) throw conflict('You’re already clocked in.')
      await ctx.audit({ action: 'people.clock.in', entity: 'people_time_entry', entityId: row.id, after: { clockIn: row.clockIn, workDay } })
      return clockStatus(ctx, me)
    }
  })

  r.route({
    method: 'POST',
    url: '/people/clock/out',
    feature: 'people.timeClock',
    permission: 'timeclock.use',
    handler: async (ctx, _req, reply) => {
      const me = await ensureMe(ctx)
      const open = await openEntry(ctx, me.id)
      if (!open) throw conflict('You’re not clocked in.')
      const closed = await closedPeriodFor(ctx, [open.workDay])
      if (closed) return refuseClosed(ctx, reply, closed, { action: 'people.clock.out', entityId: open.id, detail: { workDay: open.workDay } })
      const now = new Date()
      const clockOut = now > open.clockIn ? now : new Date(open.clockIn.getTime() + 1000)
      const [row] = await ctx.tx.update(peopleTimeEntries).set({ clockOut }).where(eq(peopleTimeEntries.id, open.id)).returning()
      await ctx.audit({ action: 'people.clock.out', entity: 'people_time_entry', entityId: open.id, before: { clockOut: null }, after: { clockOut: row!.clockOut } })
      return clockStatus(ctx, me)
    }
  })

  /** My hours: every day I worked, the recent pay periods, all-time total and my first shift. */
  r.route({
    method: 'GET',
    url: '/people/hours/mine',
    feature: 'people.timeClock',
    permission: ANY_PEOPLE,
    handler: async (ctx) => {
      const me = await ensureMe(ctx)
      const { schedule } = await loadSettings(ctx)
      const rows = await ctx.tx.select().from(peopleTimeEntries).where(eq(peopleTimeEntries.staffId, me.id)).orderBy(asc(peopleTimeEntries.clockIn))
      const now = new Date().toISOString()
      const byDay = new Map<string, { minutes: number; shifts: number }>()
      let total = 0
      for (const e of rows) {
        const m = Math.round(peopleEntryMinutes({ clockIn: e.clockIn.toISOString(), clockOut: e.clockOut?.toISOString() ?? now }))
        const d = byDay.get(e.workDay) ?? { minutes: 0, shifts: 0 }
        d.minutes += m
        d.shifts += 1
        byDay.set(e.workDay, d)
        total += m
      }
      const periods = peopleRecentPayPeriods(schedule, today(ctx), 8).map((p) => {
        let minutes = 0
        for (const [day, d] of byDay) if (day >= p.start && day <= p.end) minutes += d.minutes
        return { ...p, minutes }
      })
      return {
        days: [...byDay.entries()].map(([day, d]) => ({ day, ...d })),
        periods,
        totalMinutes: total,
        firstDay: rows[0]?.workDay ?? null
      }
    }
  })

  /** The team's hours for a range: one line per person, with regular and overtime. */
  r.route({
    method: 'GET',
    url: '/people/hours/team',
    feature: 'people.timeClock',
    permission: TEAM_LEADS,
    handler: async (ctx, req) => {
      await ensureMe(ctx)
      const { from, to } = parseRange(req.query, 400)
      const { schedule } = await loadSettings(ctx)
      const staff = await ctx.tx.select().from(peopleStaff).orderBy(asc(peopleStaff.name))
      const rows = await entriesBetween(ctx, from, to)
      const people = staff
        .map((s) => {
          const mine = rows.filter((e) => e.staffId === s.id)
          const totals = peopleComputeHours(mine.map(span))
          return {
            staff: staffView(s, true),
            ...totals,
            entryCount: mine.length,
            openCount: mine.filter((e) => !e.clockOut).length,
            lastEntryAt: mine.length ? mine[mine.length - 1]!.clockIn.toISOString() : null
          }
        })
        .filter((p) => p.entryCount > 0 || p.staff.current)
      return {
        from,
        to,
        presets: peopleRangePresets(schedule, today(ctx)),
        people,
        totalMinutes: people.reduce((s, p) => s + p.totalMinutes, 0),
        withHours: people.filter((p) => p.totalMinutes > 0).length,
        entryCount: rows.length
      }
    }
  })

  /** One person's timesheet for a range: their own, or anybody's for the people who run the team. */
  r.route({
    method: 'GET',
    url: '/people/hours/staff/:peopleStaffId',
    feature: 'people.timeClock',
    permission: ANY_PEOPLE,
    handler: async (ctx, req) => {
      const { peopleStaffId } = req.params as { peopleStaffId: string }
      const person = await staffById(ctx, peopleStaffId)
      const me = await ensureMe(ctx)
      mayView(ctx, me, person.id)
      const { from, to } = parseRange(req.query, 400)
      const rows = await entriesBetween(ctx, from, to, person.id)
      return { staff: staffView(person, isTeamLead(ctx)), from, to, totals: peopleComputeHours(rows.map(span)), entries: rows.map(entryView) }
    }
  })

  /** Add a missed entry for somebody. */
  r.route({
    method: 'POST',
    url: '/people/hours/entries',
    feature: 'people.timeClock',
    permission: TEAM_LEADS,
    handler: async (ctx, req, reply) => {
      const body = parse(entryBody, req.body)
      const person = await staffById(ctx, body.staffId)
      const t = entryTimes(ctx, body)
      const closed = await closedPeriodFor(ctx, [t.workDay])
      if (closed) return refuseClosed(ctx, reply, closed, { action: 'people.hours.create', entityId: null, detail: { staffId: person.id, workDay: t.workDay } })
      if (!t.clockOut && (await openEntry(ctx, person.id))) throw conflict('They are already clocked in. Give this entry a clock-out.')
      const [row] = await ctx.tx
        .insert(peopleTimeEntries)
        .values({ orgId: ctx.org.id, staffId: person.id, ...t, source: 'manual', note: body.note ?? '', createdBy: ctx.user.id })
        .returning()
      await ctx.audit({ action: 'people.hours.create', entity: 'people_time_entry', entityId: row!.id, after: entryView(row!) })
      return entryView(row!)
    }
  })

  /** Correct an entry: a forgotten clock-out, a wrong time. */
  r.route({
    method: 'PATCH',
    url: '/people/hours/entries/:peopleEntryId',
    feature: 'people.timeClock',
    permission: TEAM_LEADS,
    handler: async (ctx, req, reply) => {
      const { peopleEntryId } = req.params as { peopleEntryId: string }
      const [before] = await ctx.tx.select().from(peopleTimeEntries).where(eq(peopleTimeEntries.id, uuidOrNil(peopleEntryId)))
      if (!before) throw notFound('That time entry')
      const body = parse(editBody, req.body)
      const t = entryTimes(ctx, body)
      const closed = await closedPeriodFor(ctx, [before.workDay, t.workDay])
      if (closed) return refuseClosed(ctx, reply, closed, { action: 'people.hours.update', entityId: before.id, detail: { from: before.workDay, to: t.workDay } })
      if (!t.clockOut) {
        const open = await openEntry(ctx, before.staffId)
        if (open && open.id !== before.id) throw conflict('They are already clocked in. Give this entry a clock-out.')
      }
      const [row] = await ctx.tx
        .update(peopleTimeEntries)
        .set({ ...t, note: body.note ?? before.note })
        .where(eq(peopleTimeEntries.id, before.id))
        .returning()
      await ctx.audit({ action: 'people.hours.update', entity: 'people_time_entry', entityId: before.id, before: entryView(before), after: entryView(row!) })
      return entryView(row!)
    }
  })

  r.route({
    method: 'DELETE',
    url: '/people/hours/entries/:peopleEntryId',
    feature: 'people.timeClock',
    permission: TEAM_LEADS,
    handler: async (ctx, req, reply) => {
      const { peopleEntryId } = req.params as { peopleEntryId: string }
      const [before] = await ctx.tx.select().from(peopleTimeEntries).where(eq(peopleTimeEntries.id, uuidOrNil(peopleEntryId)))
      if (!before) throw notFound('That time entry')
      const closed = await closedPeriodFor(ctx, [before.workDay])
      if (closed) return refuseClosed(ctx, reply, closed, { action: 'people.hours.delete', entityId: before.id, detail: { workDay: before.workDay } })
      await ctx.tx.delete(peopleTimeEntries).where(eq(peopleTimeEntries.id, before.id))
      await ctx.audit({ action: 'people.hours.delete', entity: 'people_time_entry', entityId: before.id, before: entryView(before) })
      return { ok: true }
    }
  })

  /** One person's timesheet as a spreadsheet. */
  r.route({
    method: 'GET',
    url: '/people/hours/staff/:peopleStaffId/timesheet.csv',
    feature: 'people.timeClock',
    permission: ANY_PEOPLE,
    handler: async (ctx, req, reply) => {
      const { peopleStaffId } = req.params as { peopleStaffId: string }
      const person = await staffById(ctx, peopleStaffId)
      const me = await ensureMe(ctx)
      mayView(ctx, me, person.id)
      const { from, to } = parseRange(req.query, 400)
      const rows = await entriesBetween(ctx, from, to, person.id)
      const body = peopleTimesheetCsv(
        { name: person.name, email: person.email, employeeCode: person.employeeCode },
        rows.map((e) => ({ ...span(e), source: e.source, note: e.note })),
        ctx.org.timeZone
      )
      await ctx.audit({ action: 'people.hours.export', entity: 'people_staff', entityId: person.id, after: { format: 'timesheet', from, to } })
      return csv(reply, peopleCsvFileName(['timesheet', person.employeeCode || person.name, from, to]), body)
    }
  })

  /** The team's hours for a pay period, in the columns a payroll provider imports. */
  r.route({
    method: 'GET',
    url: '/people/hours/payroll.csv',
    feature: 'people.payrollExport',
    permission: 'payroll.export',
    handler: async (ctx, req, reply) => {
      const { from, to } = parseRange(req.query, 62)
      const q = parse(z.object({ staffId: z.uuid().optional() }).loose(), req.query)
      const staff = q.staffId ? [await staffById(ctx, q.staffId)] : await ctx.tx.select().from(peopleStaff).orderBy(asc(peopleStaff.name))
      const rows = await entriesBetween(ctx, from, to)
      const body = peopleGustoCsv(
        staff.map((s) => ({
          person: { name: s.name, email: s.email, employeeCode: s.employeeCode },
          totals: peopleComputeHours(rows.filter((e) => e.staffId === s.id).map(span))
        })),
        from,
        to
      )
      await ctx.audit({ action: 'people.payroll.export', entity: 'people_settings', entityId: null, after: { format: 'gusto', from, to, staffId: q.staffId ?? null } })
      return csv(reply, peopleCsvFileName(['payroll-hours', from, to]), body)
    }
  })
}
