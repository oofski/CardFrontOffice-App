import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { shipBreakAssignments } from '@cfo/db'
import { shipBreakSummaries } from '@cfo/domain'
import type { OrgRouter } from '../../platform/orgRoute'
import { badRequest, notFound } from '../../platform/errors'
import { parse, uuidOrNil } from '../../platform/validate'
import { activeShowOf, loadFloor, memberList, requireBreak } from './store'

/**
 * The crew handout: which member sorts which break tonight. A lead hands
 * breaks out; everyone on the floor can read the sheet. A Team feature.
 */

const assignBody = z.object({ userId: z.string(), note: z.string().trim().max(300).optional() })

export function registerCrewRoutes(r: OrgRouter): void {
  r.route({
    method: 'GET',
    url: '/shipping/crew',
    feature: 'shipping.crewHandout',
    permission: 'shipping.view',
    handler: async (ctx, req) => {
      const q = req.query as { showId?: string; all?: string }
      const floor = await loadFloor(ctx)
      const { active } = await activeShowOf(ctx, floor.shows)
      const showId = q.all === '1' ? null : (floor.shows.find((s) => s.id === q.showId)?.id ?? active?.id ?? null)
      const breaks = shipBreakSummaries(floor, showId)
      const assignments = floor.assignments
        .filter((a) => breaks.some((b) => b.id === a.breakId))
        .map((a) => ({ ...a, name: floor.names[a.userId] ?? 'Former member' }))
      const manage = ctx.can('shipping.manage')
      return {
        showId,
        breaks: breaks.map((b) => ({ id: b.id, breakLabel: b.breakLabel, breakNumber: b.breakNumber, status: b.status, cards: b.cards, ready: b.ready, valueCents: manage ? b.valueCents : null })),
        assignments,
        members: manage ? (await memberList(ctx)).map((m) => ({ userId: m.userId, name: m.name })) : [],
        totalAssignments: assignments.length,
        unassignedBreaks: breaks.filter((b) => !assignments.some((a) => a.breakId === b.id)).length,
        canManage: manage
      }
    }
  })

  r.route({
    method: 'POST',
    url: '/shipping/breaks/:shipBreakId/crew',
    feature: 'shipping.crewHandout',
    permission: 'shipping.manage',
    handler: async (ctx, req) => {
      const { shipBreakId } = req.params as { shipBreakId: string }
      const br = await requireBreak(ctx.tx, shipBreakId)
      const body = parse(assignBody, req.body)
      const member = (await memberList(ctx)).find((m) => m.userId === body.userId)
      if (!member) throw badRequest('That person is not a member of this workspace.', 'not_member')
      const [existing] = await ctx.tx
        .select()
        .from(shipBreakAssignments)
        .where(and(eq(shipBreakAssignments.breakId, br.id), eq(shipBreakAssignments.userId, member.userId)))
      if (existing) {
        await ctx.tx.update(shipBreakAssignments).set({ note: body.note || null }).where(eq(shipBreakAssignments.id, existing.id))
        await ctx.audit({ action: 'shipping.crew.update', entity: 'ship_break_assignment', entityId: existing.id, before: { note: existing.note }, after: { note: body.note || null } })
        return { id: existing.id }
      }
      const [row] = await ctx.tx
        .insert(shipBreakAssignments)
        .values({ orgId: ctx.org.id, breakId: br.id, userId: member.userId, note: body.note || null, assignedBy: ctx.user.id })
        .returning({ id: shipBreakAssignments.id })
      await ctx.audit({ action: 'shipping.crew.assign', entity: 'ship_break_assignment', entityId: row!.id, after: { breakId: br.id, breakLabel: br.breakLabel, userId: member.userId, note: body.note || null } })
      return { id: row!.id }
    }
  })

  r.route({
    method: 'DELETE',
    url: '/shipping/crew/:shipAssignmentId',
    feature: 'shipping.crewHandout',
    permission: 'shipping.manage',
    handler: async (ctx, req) => {
      const { shipAssignmentId } = req.params as { shipAssignmentId: string }
      const [a] = await ctx.tx.select().from(shipBreakAssignments).where(eq(shipBreakAssignments.id, uuidOrNil(shipAssignmentId)))
      if (!a) throw notFound('That assignment')
      await ctx.tx.delete(shipBreakAssignments).where(eq(shipBreakAssignments.id, a.id))
      await ctx.audit({ action: 'shipping.crew.unassign', entity: 'ship_break_assignment', entityId: a.id, before: { breakId: a.breakId, userId: a.userId, note: a.note } })
      return { ok: true }
    }
  })
}
