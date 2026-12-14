import { and, eq, gte, lte, sql } from 'drizzle-orm'
import { z } from 'zod'
import {
  HISTORY_ACTIVITY_MAX_RANGE_DAYS,
  HISTORY_AWAY_AFTER_MINUTES,
  HISTORY_IDLE_AFTER_MINUTES,
  addDays,
  businessDateOf,
  businessToday,
  historyActiveMinutes,
  historyAddPing,
  historyParseSpans,
  historyReadDay,
  historySortPeople,
  isBusinessDate,
  type HistorySpan
} from '@cfo/domain'
import { historyActivityDays } from '@cfo/db'
import type { ModuleDeps } from '..'
import type { OrgCtx, OrgRouter } from '../../platform/orgRoute'
import { badRequest, forbidden } from '../../platform/errors'
import { listWorkspaceMembers, namesOf } from '../../platform/memberDirectory'
import { parse } from '../../platform/validate'

/**
 * HISTORY → ACTIVITY: how long each person was on the app, from their activity.
 * Ported from RM's "In the office" card (activityIpc, db/appActivity).
 *
 * The audit log only sees writes, so time on the app needs its own record: the
 * web app reports real input at most once a minute (modules/history/activity.ts
 * in the web app) and each report stretches that person's spans for the day.
 *
 * Read by the OWNER ROLE only, by role as in RM: it is about people's working
 * day, and a permission can be handed to anybody. It is an estimate and never
 * pay. A support visit is not the person at work, so it records nothing.
 */

const pingBody = z.object({ device: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/) })
const dayQuery = z.object({ day: z.string().optional() })
const rangeQuery = z.object({ from: z.string().optional(), to: z.string().optional() })

/** A ping within this long of the last one on the same row is not worth a write. */
const SKIP_WITHIN_MS = 20_000

function ownerOnly(ctx: OrgCtx): void {
  if (ctx.member.role !== 'owner') throw forbidden('Activity is the owner’s to see.', 'owner_only')
}

export function registerHistoryRoutes(r: OrgRouter, _deps: ModuleDeps): void {
  r.route({
    method: 'POST',
    url: '/history/activity/ping',
    feature: 'history.whoDidWhat',
    noAuditBecause: 'an activity report is itself the record; auditing it would write a line a minute for every person',
    handler: async (ctx, req) => {
      const body = parse(pingBody, req.body)
      if (ctx.impersonatorId) return { recorded: false }
      const now = new Date()
      const nowIso = now.toISOString()
      const day = businessDateOf(now, ctx.org.timeZone)
      const key = and(eq(historyActivityDays.userId, ctx.user.id), eq(historyActivityDays.day, day), eq(historyActivityDays.device, body.device))
      const inserted = await ctx.tx
        .insert(historyActivityDays)
        .values({ orgId: ctx.org.id, userId: ctx.user.id, day, device: body.device, firstAt: now, lastAt: now, spans: [[nowIso, nowIso]] })
        .onConflictDoNothing()
        .returning({ id: historyActivityDays.id })
      if (inserted.length) return { recorded: true }
      const [row] = await ctx.tx.select().from(historyActivityDays).where(key).for('update')
      if (!row) return { recorded: false }
      if (now.getTime() - row.lastAt.getTime() < SKIP_WITHIN_MS) return { recorded: false }
      const spans = historyAddPing(historyParseSpans(row.spans), nowIso)
      await ctx.tx
        .update(historyActivityDays)
        .set({ spans, lastAt: now > row.lastAt ? now : row.lastAt })
        .where(eq(historyActivityDays.id, row.id))
      return { recorded: true }
    }
  })

  /** One business day: each person's time on the app, active and idle. */
  r.route({
    method: 'GET',
    url: '/history/activity',
    feature: 'history.whoDidWhat',
    permission: 'history.view',
    handler: async (ctx, req) => {
      ownerOnly(ctx)
      const q = parse(dayQuery, req.query)
      const today = businessToday(ctx.org.timeZone)
      const day = q.day && isBusinessDate(q.day) && q.day <= today ? q.day : today
      const isToday = day === today
      const nowIso = new Date().toISOString()
      const rows = await ctx.tx.select().from(historyActivityDays).where(eq(historyActivityDays.day, day))
      const byUser = new Map<string, HistorySpan[][]>()
      for (const row of rows) {
        const list = byUser.get(row.userId) ?? []
        list.push(historyParseSpans(row.spans))
        byUser.set(row.userId, list)
      }
      const roster = await listWorkspaceMembers(ctx)
      const names = await namesOf(ctx, [...byUser.keys()])
      const people = [...byUser.entries()].map(([userId, lists]) => {
        const reading = historyReadDay(lists, isToday ? nowIso : null)
        const member = roster.find((m) => m.userId === userId)
        return {
          userId,
          name: member?.name ?? names.get(userId) ?? 'Someone no longer here',
          roleLabel: member?.roleLabel ?? '',
          devices: lists.length,
          firstAt: reading.firstAt,
          lastAt: reading.lastAt,
          onAppMinutes: reading.onAppMinutes,
          idleMinutes: reading.idleMinutes,
          activeMinutes: historyActiveMinutes(reading),
          now: reading.now,
          minutesSinceLast: reading.minutesSinceLast
        }
      })
      const absent = roster.filter((m) => !byUser.has(m.userId)).map((m) => ({ userId: m.userId, name: m.name, roleLabel: m.roleLabel }))
      return {
        day,
        today: isToday,
        asOf: nowIso,
        idleAfterMinutes: HISTORY_IDLE_AFTER_MINUTES,
        awayAfterMinutes: HISTORY_AWAY_AFTER_MINUTES,
        people: historySortPeople(people),
        absent
      }
    }
  })

  /** Days active per person over a range (default the last 30 days), with time active on each. */
  r.route({
    method: 'GET',
    url: '/history/activity/days',
    feature: 'history.whoDidWhat',
    permission: 'history.view',
    handler: async (ctx, req) => {
      ownerOnly(ctx)
      const q = parse(rangeQuery, req.query)
      const today = businessToday(ctx.org.timeZone)
      let to = q.to && isBusinessDate(q.to) ? q.to : today
      if (to > today) to = today
      let from = q.from && isBusinessDate(q.from) ? q.from : addDays(to, -29)
      if (from > to) [from, to] = [to, from]
      if (addDays(from, HISTORY_ACTIVITY_MAX_RANGE_DAYS) < to) throw badRequest(`Pick at most ${HISTORY_ACTIVITY_MAX_RANGE_DAYS} days.`, 'range_too_long')
      const rows = await ctx.tx
        .select({ userId: historyActivityDays.userId, day: historyActivityDays.day, spans: historyActivityDays.spans })
        .from(historyActivityDays)
        .where(and(gte(historyActivityDays.day, from), lte(historyActivityDays.day, to)))
        .orderBy(sql`${historyActivityDays.day} asc`)
      // person -> day -> every device's spans
      const grid = new Map<string, Map<string, HistorySpan[][]>>()
      for (const row of rows) {
        const days = grid.get(row.userId) ?? new Map<string, HistorySpan[][]>()
        const lists = days.get(row.day) ?? []
        lists.push(historyParseSpans(row.spans))
        days.set(row.day, lists)
        grid.set(row.userId, days)
      }
      const roster = await listWorkspaceMembers(ctx)
      const names = await namesOf(ctx, [...grid.keys()])
      const ids = new Set([...roster.map((m) => m.userId), ...grid.keys()])
      const people = [...ids].map((userId) => {
        const member = roster.find((m) => m.userId === userId)
        const days = [...(grid.get(userId) ?? new Map<string, HistorySpan[][]>()).entries()].map(([d, lists]) => {
          const reading = historyReadDay(lists, null)
          return { day: d, activeMinutes: historyActiveMinutes(reading), idleMinutes: reading.idleMinutes }
        })
        return {
          userId,
          name: member?.name ?? names.get(userId) ?? 'Someone no longer here',
          roleLabel: member?.roleLabel ?? '',
          member: !!member,
          daysActive: days.length,
          activeMinutes: days.reduce((n, d) => n + d.activeMinutes, 0),
          lastDay: days.length ? days[days.length - 1]!.day : null,
          days
        }
      })
      people.sort((a, b) => b.daysActive - a.daysActive || b.activeMinutes - a.activeMinutes || a.name.localeCompare(b.name))
      return { from, to, people }
    }
  })
}
