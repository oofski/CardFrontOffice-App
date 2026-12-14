import { and, asc, eq, gte, inArray, isNotNull, lte } from 'drizzle-orm'
import { z } from 'zod'
import {
  addDays,
  peopleAvailabilityDayProblem,
  peopleEffectiveForRange,
  peopleMondayOf,
  peopleScheduleAlerts,
  peopleShiftEditStamp,
  peopleShiftNeedsPublishing,
  peopleTeamOverview,
  peopleValidateAvailability,
  peopleValidatePattern,
  peopleValidateShift,
  type PeopleAvailabilityStatus,
  type PeopleDayAnswer,
  type PeoplePatternDay
} from '@cfo/domain'
import { peopleAvailability, peopleAvailabilityPatterns, peopleShifts, peopleStaff } from '@cfo/db'
import type { OrgCtx, OrgRouter } from '../../platform/orgRoute'
import { badRequest, conflict, notFound } from '../../platform/errors'
import { parse, uuidOrNil } from '../../platform/validate'
import { ANY_PEOPLE, cleanNote, cleanTime, dayField, ensureMe, isCurrent, parseRange, staffById, staffView, today } from './common'

/**
 * THE SCHEDULE. Shifts are a business day and wall-clock times in the
 * workspace's zone. Everybody sees their own published shifts and answers
 * for their own days and usual week; the people who build the rota
 * (schedule.manage) see drafts, the team's answers, and publish.
 */

type ShiftRow = typeof peopleShifts.$inferSelect
type AvailRow = typeof peopleAvailability.$inferSelect
type PatternRow = typeof peopleAvailabilityPatterns.$inferSelect

function shiftView(s: ShiftRow) {
  const v = {
    id: s.id,
    staffId: s.staffId,
    day: s.day,
    startTime: s.startTime,
    endTime: s.endTime,
    note: s.note,
    publishedAt: s.publishedAt?.toISOString() ?? null,
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString()
  }
  return { ...v, needsPublishing: peopleShiftNeedsPublishing(v) }
}

const status = (s: string): PeopleAvailabilityStatus => (s === 'available' ? 'available' : 'unavailable')

function answerOf(a: AvailRow): PeopleDayAnswer {
  return { staffId: a.staffId, day: a.day, status: status(a.status), startTime: a.startTime, endTime: a.endTime, note: a.note }
}

function patternOf(p: PatternRow): PeoplePatternDay {
  return { staffId: p.staffId, weekday: p.weekday, status: status(p.status), startTime: p.startTime, endTime: p.endTime, note: p.note }
}

async function shiftsBetween(ctx: OrgCtx, from: string, to: string, onlyPublished: boolean, staffId?: string): Promise<ShiftRow[]> {
  return ctx.tx
    .select()
    .from(peopleShifts)
    .where(
      and(
        gte(peopleShifts.day, from),
        lte(peopleShifts.day, to),
        onlyPublished ? isNotNull(peopleShifts.publishedAt) : undefined,
        staffId ? eq(peopleShifts.staffId, staffId) : undefined
      )
    )
    .orderBy(asc(peopleShifts.day), asc(peopleShifts.startTime))
}

const timeOrNull = z.string().max(5).nullable().optional()
const shiftBody = z.object({ staffId: z.string(), day: z.string(), startTime: timeOrNull, endTime: timeOrNull, note: z.string().max(200).nullable().optional() })
const availBody = z.object({ day: z.string(), status: z.enum(['available', 'unavailable']), startTime: timeOrNull, endTime: timeOrNull, note: z.string().max(200).nullable().optional() })
const patternBody = z.object({
  days: z
    .array(
      z.object({
        weekday: z.number().int(),
        status: z.enum(['available', 'unavailable']).nullable(),
        startTime: timeOrNull,
        endTime: timeOrNull,
        note: z.string().max(200).nullable().optional()
      })
    )
    .max(7)
})
const rangeBody = z.object({ from: dayField, to: dayField })
const copyBody = z.object({ fromMonday: dayField, toMonday: dayField })

export function registerScheduleRoutes(r: OrgRouter): void {
  /** My schedule: my published shifts in the range, my answers, my usual week. */
  r.route({
    method: 'GET',
    url: '/people/schedule/mine',
    feature: 'people.schedule',
    permission: ANY_PEOPLE,
    handler: async (ctx, req) => {
      const me = await ensureMe(ctx)
      const { from, to } = parseRange(req.query, 120)
      const shifts = await shiftsBetween(ctx, from, to, true, me.id)
      const upcoming = await shiftsBetween(ctx, today(ctx), addDays(today(ctx), 60), true, me.id)
      const days = await ctx.tx
        .select()
        .from(peopleAvailability)
        .where(and(eq(peopleAvailability.staffId, me.id), gte(peopleAvailability.day, from), lte(peopleAvailability.day, to)))
      const pattern = await ctx.tx.select().from(peopleAvailabilityPatterns).where(eq(peopleAvailabilityPatterns.staffId, me.id)).orderBy(asc(peopleAvailabilityPatterns.weekday))
      return {
        me: staffView(me, false),
        today: today(ctx),
        from,
        to,
        shifts: shifts.map(shiftView),
        upcoming: upcoming.slice(0, 8).map(shiftView),
        days: days.map(answerOf),
        pattern: pattern.map(patternOf),
        effective: peopleEffectiveForRange(from, to, days.map(answerOf), pattern.map(patternOf))
      }
    }
  })

  /** Answer for one day: can work (optionally between times), or cannot. */
  r.route({
    method: 'POST',
    url: '/people/schedule/availability',
    feature: 'people.schedule',
    permission: ANY_PEOPLE,
    handler: async (ctx, req) => {
      const body = parse(availBody, req.body)
      const problem = peopleValidateAvailability(body) ?? peopleAvailabilityDayProblem(body.day, today(ctx))
      if (problem) throw badRequest(problem)
      const me = await ensureMe(ctx)
      const [before] = await ctx.tx.select().from(peopleAvailability).where(and(eq(peopleAvailability.staffId, me.id), eq(peopleAvailability.day, body.day)))
      const values = { status: body.status, startTime: cleanTime(body.startTime), endTime: cleanTime(body.endTime), note: cleanNote(body.note) }
      const [row] = await ctx.tx
        .insert(peopleAvailability)
        .values({ orgId: ctx.org.id, staffId: me.id, day: body.day, ...values })
        .onConflictDoUpdate({ target: [peopleAvailability.orgId, peopleAvailability.staffId, peopleAvailability.day], set: { ...values, updatedAt: new Date() } })
        .returning()
      await ctx.audit({ action: 'people.availability.set', entity: 'people_availability', entityId: row!.id, before: before ? answerOf(before) : null, after: answerOf(row!) })
      return answerOf(row!)
    }
  })

  /** Take back a day's answer, so the usual week applies again. */
  r.route({
    method: 'POST',
    url: '/people/schedule/availability/clear',
    feature: 'people.schedule',
    permission: ANY_PEOPLE,
    handler: async (ctx, req) => {
      const body = parse(z.object({ day: dayField }), req.body)
      const me = await ensureMe(ctx)
      const [before] = await ctx.tx.select().from(peopleAvailability).where(and(eq(peopleAvailability.staffId, me.id), eq(peopleAvailability.day, body.day)))
      if (!before) throw notFound('An answer for that day')
      await ctx.tx.delete(peopleAvailability).where(eq(peopleAvailability.id, before.id))
      await ctx.audit({ action: 'people.availability.clear', entity: 'people_availability', entityId: before.id, before: answerOf(before) })
      return { ok: true, cleared: true }
    }
  })

  /** Save my usual week. A weekday with status null is cleared. One transaction. */
  r.route({
    method: 'PUT',
    url: '/people/schedule/pattern',
    feature: 'people.schedule',
    permission: ANY_PEOPLE,
    handler: async (ctx, req) => {
      const body = parse(patternBody, req.body)
      const problem = peopleValidatePattern(body.days)
      if (problem) throw badRequest(problem)
      const me = await ensureMe(ctx)
      const before = await ctx.tx.select().from(peopleAvailabilityPatterns).where(eq(peopleAvailabilityPatterns.staffId, me.id))
      for (const d of body.days) {
        if (d.status === null) {
          await ctx.tx.delete(peopleAvailabilityPatterns).where(and(eq(peopleAvailabilityPatterns.staffId, me.id), eq(peopleAvailabilityPatterns.weekday, d.weekday)))
          continue
        }
        const values = { status: d.status, startTime: cleanTime(d.startTime), endTime: cleanTime(d.endTime), note: cleanNote(d.note) }
        await ctx.tx
          .insert(peopleAvailabilityPatterns)
          .values({ orgId: ctx.org.id, staffId: me.id, weekday: d.weekday, ...values })
          .onConflictDoUpdate({
            target: [peopleAvailabilityPatterns.orgId, peopleAvailabilityPatterns.staffId, peopleAvailabilityPatterns.weekday],
            set: { ...values, updatedAt: new Date() }
          })
      }
      const after = await ctx.tx.select().from(peopleAvailabilityPatterns).where(eq(peopleAvailabilityPatterns.staffId, me.id)).orderBy(asc(peopleAvailabilityPatterns.weekday))
      await ctx.audit({ action: 'people.pattern.set', entity: 'people_staff', entityId: me.id, before: before.map(patternOf), after: after.map(patternOf) })
      return after.map(patternOf)
    }
  })

  /** Clear my usual week entirely. */
  r.route({
    method: 'DELETE',
    url: '/people/schedule/pattern',
    feature: 'people.schedule',
    permission: ANY_PEOPLE,
    handler: async (ctx) => {
      const me = await ensureMe(ctx)
      const before = await ctx.tx.delete(peopleAvailabilityPatterns).where(eq(peopleAvailabilityPatterns.staffId, me.id)).returning()
      await ctx.audit({ action: 'people.pattern.clear', entity: 'people_staff', entityId: me.id, before: before.map(patternOf) })
      return { ok: true, cleared: before.length }
    }
  })

  /** The team for the rota: everybody current, their shifts (drafts too), answers, usual weeks, and what needs attention. */
  r.route({
    method: 'GET',
    url: '/people/schedule/team',
    feature: 'people.schedule',
    permission: 'schedule.manage',
    handler: async (ctx, req) => {
      await ensureMe(ctx)
      const { from, to } = parseRange(req.query, 120)
      const staff = (await ctx.tx.select().from(peopleStaff).orderBy(asc(peopleStaff.name))).filter(isCurrent)
      const shifts = await shiftsBetween(ctx, from, to, false)
      const days = await ctx.tx.select().from(peopleAvailability).where(and(gte(peopleAvailability.day, from), lte(peopleAvailability.day, to)))
      const patterns = (await ctx.tx.select().from(peopleAvailabilityPatterns)).map(patternOf)
      const answers = peopleEffectiveForRange(from, to, days.map(answerOf), patterns)
      const roster = staff.map((s) => ({ id: s.id, name: s.name, role: s.role }))
      const overview = peopleTeamOverview(from, to, roster, shifts, answers, patterns)
      const views = shifts.map(shiftView)
      return {
        from,
        to,
        today: today(ctx),
        staff: staff.map((s) => staffView(s, true)),
        shifts: views,
        answers,
        overview,
        alerts: peopleScheduleAlerts(overview),
        unpublished: views.filter((s) => s.needsPublishing).length
      }
    }
  })

  /** Put somebody on a day. One shift per person per day: a second one replaces the first. */
  r.route({
    method: 'POST',
    url: '/people/schedule/shifts',
    feature: 'people.schedule',
    permission: 'schedule.manage',
    handler: async (ctx, req) => {
      const body = parse(shiftBody, req.body)
      const problem = peopleValidateShift(body)
      if (problem) throw badRequest(problem)
      const person = await staffById(ctx, body.staffId)
      if (!isCurrent(person)) throw badRequest('That person is not on the team any more.')
      const [before] = await ctx.tx.select().from(peopleShifts).where(and(eq(peopleShifts.staffId, person.id), eq(peopleShifts.day, body.day)))
      const values = { startTime: cleanTime(body.startTime), endTime: cleanTime(body.endTime), note: cleanNote(body.note) }
      let row: ShiftRow
      if (before) {
        const stamp = peopleShiftEditStamp(Date.now(), before.publishedAt?.toISOString() ?? null)
        ;[row] = (await ctx.tx.update(peopleShifts).set({ ...values, updatedAt: stamp }).where(eq(peopleShifts.id, before.id)).returning()) as [ShiftRow]
      } else {
        ;[row] = (await ctx.tx
          .insert(peopleShifts)
          .values({ orgId: ctx.org.id, staffId: person.id, day: body.day, ...values, createdBy: ctx.user.id })
          .returning()) as [ShiftRow]
      }
      await ctx.audit({
        action: before ? 'people.shift.update' : 'people.shift.create',
        entity: 'people_shift',
        entityId: row.id,
        before: before ? shiftView(before) : null,
        after: shiftView(row)
      })
      return shiftView(row)
    }
  })

  r.route({
    method: 'DELETE',
    url: '/people/schedule/shifts/:peopleShiftId',
    feature: 'people.schedule',
    permission: 'schedule.manage',
    handler: async (ctx, req) => {
      const { peopleShiftId } = req.params as { peopleShiftId: string }
      const [before] = await ctx.tx.select().from(peopleShifts).where(eq(peopleShifts.id, uuidOrNil(peopleShiftId)))
      if (!before) throw notFound('That shift')
      await ctx.tx.delete(peopleShifts).where(eq(peopleShifts.id, before.id))
      await ctx.audit({ action: 'people.shift.delete', entity: 'people_shift', entityId: before.id, before: shiftView(before) })
      return { ok: true }
    }
  })

  /** Publish every new or changed shift in the range, so the people on them can see them. */
  r.route({
    method: 'POST',
    url: '/people/schedule/publish',
    feature: 'people.schedule',
    permission: 'schedule.manage',
    handler: async (ctx, req) => {
      const body = parse(rangeBody, req.body)
      if (body.from > body.to) throw badRequest('The range ends before it starts.')
      const due = (await shiftsBetween(ctx, body.from, body.to, false)).filter((s) => shiftView(s).needsPublishing)
      if (due.length === 0) throw conflict('Nothing new to publish in those days.')
      const stamp = new Date(Math.max(Date.now(), ...due.map((s) => s.updatedAt.getTime())))
      await ctx.tx
        .update(peopleShifts)
        .set({ publishedAt: stamp, updatedAt: stamp })
        .where(inArray(peopleShifts.id, due.map((s) => s.id)))
      await ctx.audit({ action: 'people.shift.publish', entity: 'people_shift', entityId: null, after: { from: body.from, to: body.to, shiftIds: due.map((s) => s.id) } })
      return { published: due.length }
    }
  })

  /** Copy one week's shifts onto another. Days that already have a shift are left alone; copies arrive as drafts. */
  r.route({
    method: 'POST',
    url: '/people/schedule/copy-week',
    feature: 'people.schedule',
    permission: 'schedule.manage',
    handler: async (ctx, req) => {
      const body = parse(copyBody, req.body)
      if (peopleMondayOf(body.fromMonday) !== body.fromMonday || peopleMondayOf(body.toMonday) !== body.toMonday) throw badRequest('Weeks start on a Monday.')
      if (body.fromMonday === body.toMonday) throw badRequest('Pick a different week to copy onto.')
      const source = await shiftsBetween(ctx, body.fromMonday, addDays(body.fromMonday, 6), false)
      const current = new Set((await ctx.tx.select().from(peopleStaff)).filter(isCurrent).map((s) => s.id))
      const offset = Math.round((Date.parse(`${body.toMonday}T12:00:00Z`) - Date.parse(`${body.fromMonday}T12:00:00Z`)) / 86_400_000)
      const values = source
        .filter((s) => current.has(s.staffId))
        .map((s) => ({ orgId: ctx.org.id, staffId: s.staffId, day: addDays(s.day, offset), startTime: s.startTime, endTime: s.endTime, note: s.note, createdBy: ctx.user.id }))
      const made = values.length ? await ctx.tx.insert(peopleShifts).values(values).onConflictDoNothing().returning({ id: peopleShifts.id }) : []
      await ctx.audit({ action: 'people.shift.copyWeek', entity: 'people_shift', entityId: null, after: { from: body.fromMonday, to: body.toMonday, made: made.length } })
      return { made: made.length }
    }
  })
}
