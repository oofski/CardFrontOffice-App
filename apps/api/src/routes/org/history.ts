import { and, desc, eq, gte, ilike, inArray, lt, notLike, or, sql, type SQL } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { z } from 'zod'
import { auditLog, members, users } from '@cfo/db'
import {
  HISTORY_PAGE,
  HISTORY_PAGE_MAX,
  addDays,
  historyActionWords,
  historyAreaLabel,
  historyAreaOf,
  historyAreaPrefixes,
  historyChanges,
  historyEntityWords,
  historyHidesDetails,
  historyPersonIds,
  historyRecordLabel,
  instantFromWallClock,
  isBusinessDate
} from '@cfo/domain'
import type { OrgCtx, OrgRouter } from '../../platform/orgRoute'
import { parse } from '../../platform/validate'

/**
 * HISTORY: WHO DID WHAT, AND WHEN, in this workspace. Ported from RM's Admin →
 * History, which read the records the app already kept rather than keeping a
 * second copy. Here every write is already in the audit log (ctx.audit), so
 * this reads it.
 *
 * The audit log is a PLATFORM table: row-level security does not cover it, so
 * every query here names the workspace explicitly (org_id = ctx.org.id), and the
 * isolation suite calls these routes as another workspace.
 *
 * TWO KINDS OF LINE ARE NEVER SHOWN (CLAUDE.md rule 4):
 *   - admin.*     the console's notes and changes ABOUT this client, written
 *                 with the client's org_id. Staff notes are never the client's.
 *   - platform.*  operator commands.
 * Support visits ARE shown (the workspace allowed them and deserves to see
 * them), with the visiting admin named as the impersonator, but the reason
 * staff wrote for the visit is left out and is not searchable.
 */

const day = z.string().refine(isBusinessDate, 'must be a date (YYYY-MM-DD)')
const uuid = z.uuid()

const historyQuery = z.object({
  q: z.string().max(200).optional(),
  from: day.optional(),
  to: day.optional(),
  who: uuid.optional(),
  area: z.string().regex(/^[A-Za-z_]+$/).max(40).optional(),
  entity: z.string().regex(/^[A-Za-z_]+$/).max(60).optional(),
  entityId: z.string().max(80).optional(),
  before: uuid.optional(),
  limit: z.coerce.number().int().min(1).max(HISTORY_PAGE_MAX).optional()
})

/** The first instant of a business day in the workspace's zone. */
function dayStart(date: string, zone: string): Date {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return new Date(instantFromWallClock({ year: y, month: m, day: d, hour: 0, minute: 0, second: 0 }, zone))
}

/** What a workspace may see of the log: its own lines, never admin.* or platform.*. */
function visible(orgId: string): SQL {
  return and(eq(auditLog.orgId, orgId), notLike(auditLog.action, 'admin.%'), notLike(auditLog.action, 'platform.%'))!
}

const escapeLike = (s: string): string => s.replace(/[\\%_]/g, (c) => `\\${c}`)

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Names for the people a line's details mention (an assignee). Only people tied
 * to THIS workspace are named: a member now, or somebody in its own log.
 */
async function personNames(ctx: OrgCtx, ids: string[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((x) => UUID.test(x)))]
  const out = new Map<string, string>()
  if (!wanted.length) return out
  const rows = await ctx.tx
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(
      and(
        inArray(users.id, wanted),
        or(
          sql`exists (select 1 from ${members} m where m.user_id = ${users.id} and m.organization_id = ${ctx.org.id})`,
          sql`exists (select 1 from ${auditLog} a where a.user_id = ${users.id} and a.org_id = ${ctx.org.id})`
        )
      )
    )
  for (const r of rows) out.set(r.id, r.name)
  return out
}

export function registerHistoryRoutes(r: OrgRouter): void {
  r.route({
    method: 'GET',
    url: '/history',
    feature: 'history.whoDidWhat',
    permission: 'history.view',
    handler: async (ctx, req) => {
      const q = parse(historyQuery, req.query)
      const limit = q.limit ?? HISTORY_PAGE
      const actor = alias(users, 'actor')
      const visitor = alias(users, 'visitor')
      const where: SQL[] = [visible(ctx.org.id)]

      let from = q.from ?? null
      let to = q.to ?? null
      if (from && to && from > to) [from, to] = [to, from]
      if (from) where.push(gte(auditLog.createdAt, dayStart(from, ctx.org.timeZone)))
      if (to) where.push(lt(auditLog.createdAt, dayStart(addDays(to, 1), ctx.org.timeZone)))
      if (q.who) where.push(eq(auditLog.userId, q.who))
      if (q.area) where.push(or(...historyAreaPrefixes(q.area).map((p) => sql`${auditLog.action} like ${`${p}.%`}`))!)
      if (q.entity) where.push(eq(auditLog.entity, q.entity))
      if (q.entityId) where.push(eq(auditLog.entityId, q.entityId))
      const text = (q.q ?? '').replace(/\s+/g, ' ').trim()
      if (text) {
        const like = `%${escapeLike(text)}%`
        where.push(
          or(
            ilike(auditLog.action, like),
            ilike(auditLog.entity, like),
            ilike(auditLog.entityId, like),
            ilike(actor.name, like),
            // The details of a support visit are staff's words: not searchable.
            and(notLike(auditLog.action, 'support.%'), or(ilike(sql`${auditLog.before}::text`, like), ilike(sql`${auditLog.after}::text`, like)))
          )!
        )
      }
      if (q.before) {
        where.push(sql`(${auditLog.createdAt}, ${auditLog.id}) < (select c.created_at, c.id from audit_log c where c.id = ${q.before} and c.org_id = ${ctx.org.id})`)
      }

      const rows = await ctx.tx
        .select({
          id: auditLog.id,
          at: auditLog.createdAt,
          action: auditLog.action,
          entity: auditLog.entity,
          entityId: auditLog.entityId,
          before: auditLog.before,
          after: auditLog.after,
          userId: auditLog.userId,
          userName: actor.name,
          impersonatorId: auditLog.impersonatorId,
          impersonatorName: visitor.name
        })
        .from(auditLog)
        .leftJoin(actor, eq(actor.id, auditLog.userId))
        .leftJoin(visitor, eq(visitor.id, auditLog.impersonatorId))
        .where(and(...where))
        .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
        .limit(limit + 1)

      const more = rows.length > limit
      const page = more ? rows.slice(0, limit) : rows
      const names = await personNames(ctx, page.flatMap((e) => (historyHidesDetails(e.action) ? [] : historyPersonIds(e.before, e.after))))
      return {
        entries: page.map((e) => {
          const hide = historyHidesDetails(e.action)
          const area = historyAreaOf(e.action)
          return {
            id: e.id,
            at: e.at.toISOString(),
            action: e.action,
            words: historyActionWords(e.action),
            area,
            areaLabel: historyAreaLabel(area),
            entity: e.entity,
            entityWords: historyEntityWords(e.entity),
            entityId: e.entityId,
            record: hide ? null : historyRecordLabel(e.entity, e.before, e.after),
            by: e.userId ? { id: e.userId, name: e.userName ?? 'Someone no longer here' } : null,
            impersonator: e.impersonatorId ? { id: e.impersonatorId, name: e.impersonatorName ?? 'Card Front Office support' } : null,
            changes: hide ? [] : historyChanges(e.before, e.after, names)
          }
        }),
        more,
        next: more ? (page[page.length - 1]?.id ?? null) : null
      }
    }
  })

  /** Who and what the timeline can be narrowed to: everyone in the log or the workspace, and every area with lines. */
  r.route({
    method: 'GET',
    url: '/history/filters',
    feature: 'history.whoDidWhat',
    permission: 'history.view',
    handler: async (ctx) => {
      const inLog = await ctx.tx
        .selectDistinct({ id: users.id, name: users.name })
        .from(auditLog)
        .innerJoin(users, eq(users.id, auditLog.userId))
        .where(visible(ctx.org.id))
      const current = await ctx.tx
        .select({ id: users.id, name: users.name })
        .from(members)
        .innerJoin(users, eq(users.id, members.userId))
        .where(eq(members.organizationId, ctx.org.id))
      const memberIds = new Set(current.map((m) => m.id))
      const people = new Map<string, { id: string; name: string; member: boolean }>()
      for (const p of [...current, ...inLog]) people.set(p.id, { id: p.id, name: p.name, member: memberIds.has(p.id) })
      const areaRows = await ctx.tx
        .selectDistinct({ head: sql<string>`split_part(${auditLog.action}, '.', 1)` })
        .from(auditLog)
        .where(visible(ctx.org.id))
      const areas = new Map<string, string>()
      for (const a of areaRows) {
        const key = historyAreaOf(`${a.head}.x`)
        areas.set(key, historyAreaLabel(key))
      }
      return {
        people: [...people.values()].sort((a, b) => Number(b.member) - Number(a.member) || a.name.localeCompare(b.name)),
        areas: [...areas.entries()].map(([key, label]) => ({ key, label })).sort((a, b) => a.label.localeCompare(b.label))
      }
    }
  })
}
