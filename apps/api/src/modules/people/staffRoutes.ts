import { and, asc, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import {
  peopleLatestPayrollRun,
  peoplePayPeriodFor,
  peoplePayrollExplainer,
  peoplePendingLock,
  peopleValidatePayrollSchedule
} from '@cfo/domain'
import { peopleMessageParticipants, peopleMessages, peopleStaff } from '@cfo/db'
import type { OrgRouter } from '../../platform/orgRoute'
import { badRequest, notFound } from '../../platform/errors'
import { parse } from '../../platform/validate'
import { ANY_PEOPLE, ensureMe, isTeamLead, loadSettings, saveSettings, staffById, staffView, TEAM_LEADS, today, dayField } from './common'
import { signoffRowsFor } from './signoffRoutes'

/**
 * THE TEAM: who is on it, the caller's own place on it, and the workspace's
 * payroll schedule. The Team tab lists everybody; employment details (email,
 * payroll id, start date) are shown to the people who run the team.
 */

const addBody = z.object({
  userId: z.uuid(),
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().max(254).default(''),
  role: z.string().trim().max(40).default('')
})

const editBody = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  title: z.string().trim().max(80).optional(),
  employeeCode: z.string().trim().max(40).optional(),
  startDate: dayField.nullable().optional(),
  leftOn: dayField.nullable().optional(),
  active: z.boolean().optional()
})

const scheduleBody = z.object({
  anchor: z.string(),
  everyDays: z.number().int(),
  runLagDays: z.number().int(),
  payLagDays: z.number().int()
})

export function registerStaffRoutes(r: OrgRouter): void {
  /** Everything the People screens need to start: who I am, today, the pay schedule, my lock, my unread count. */
  r.route({
    method: 'GET',
    url: '/people/me',
    permission: ANY_PEOPLE,
    handler: async (ctx) => {
      const me = await ensureMe(ctx)
      const day = today(ctx)
      const settings = await loadSettings(ctx)
      const lock = peoplePendingLock(settings.schedule, { staffId: settings.signoffStaffId, since: settings.signoffSince }, me.id, day, await signoffRowsFor(ctx, me.id))
      let unread = 0
      if (ctx.can('messages.use')) {
        const [row] = await ctx.tx
          .select({ n: sql<number>`count(*)::int` })
          .from(peopleMessages)
          .innerJoin(
            peopleMessageParticipants,
            and(eq(peopleMessageParticipants.threadId, peopleMessages.threadId), eq(peopleMessageParticipants.staffId, me.id))
          )
          .where(
            and(
              sql`${peopleMessages.authorStaffId} is distinct from ${me.id}`,
              sql`(${peopleMessageParticipants.lastReadAt} is null or ${peopleMessages.createdAt} > ${peopleMessageParticipants.lastReadAt})`
            )
          )
        unread = row?.n ?? 0
      }
      return {
        me: staffView(me, true),
        today: day,
        timeZone: ctx.org.timeZone,
        payroll: {
          ...settings.schedule,
          saved: settings.saved,
          explainer: peoplePayrollExplainer(settings.schedule),
          current: peoplePayPeriodFor(settings.schedule, day),
          latestRun: peopleLatestPayrollRun(settings.schedule, day)
        },
        lock,
        unread,
        isOwner: ctx.member.role === 'owner',
        teamLead: isTeamLead(ctx)
      }
    }
  })

  /** The team. Everyone in People can see who is on it; leads also see employment details. */
  r.route({
    method: 'GET',
    url: '/people/staff',
    permission: ANY_PEOPLE,
    handler: async (ctx) => {
      await ensureMe(ctx)
      const rows = await ctx.tx.select().from(peopleStaff).orderBy(asc(peopleStaff.name))
      const full = isTeamLead(ctx) || ctx.can('pay.manage')
      return rows.filter((s) => full || s.active).map((s) => staffView(s, full))
    }
  })

  /** Put a workspace member on the team before they have opened People themselves. */
  r.route({
    method: 'POST',
    url: '/people/staff',
    feature: 'people.schedule',
    permission: TEAM_LEADS,
    handler: async (ctx, req) => {
      const body = parse(addBody, req.body)
      const [existing] = await ctx.tx.select().from(peopleStaff).where(eq(peopleStaff.userId, body.userId))
      try {
        if (existing) {
          const [row] = await ctx.tx
            .update(peopleStaff)
            .set({ memberOrgId: ctx.org.id, memberUserId: body.userId, active: true, leftOn: null })
            .where(eq(peopleStaff.id, existing.id))
            .returning()
          await ctx.audit({
            action: 'people.staff.add',
            entity: 'people_staff',
            entityId: existing.id,
            before: { active: existing.active, isMember: !!existing.memberUserId, leftOn: existing.leftOn },
            after: { active: true, isMember: true, leftOn: null }
          })
          return staffView(row!, true)
        }
        const [row] = await ctx.tx
          .insert(peopleStaff)
          .values({ orgId: ctx.org.id, userId: body.userId, memberOrgId: ctx.org.id, memberUserId: body.userId, name: body.name, email: body.email, role: body.role })
          .returning()
        await ctx.audit({ action: 'people.staff.add', entity: 'people_staff', entityId: row!.id, after: { name: row!.name, role: row!.role } })
        return staffView(row!, true)
      } catch (err) {
        // The membership foreign key: that user is not a member of this workspace.
        if ((err as { code?: string; cause?: { code?: string } }).code === '23503' || (err as { cause?: { code?: string } }).cause?.code === '23503') {
          throw notFound('That member')
        }
        throw err
      }
    }
  })

  /** Employment details: name as shown, job title, payroll id, start and leaving dates, active. */
  r.route({
    method: 'PATCH',
    url: '/people/staff/:peopleStaffId',
    feature: 'people.schedule',
    permission: TEAM_LEADS,
    handler: async (ctx, req) => {
      const { peopleStaffId } = req.params as { peopleStaffId: string }
      const before = await staffById(ctx, peopleStaffId)
      const body = parse(editBody, req.body)
      if (body.startDate && body.leftOn && body.leftOn < body.startDate) throw badRequest('The leaving day is before the start day.')
      const [row] = await ctx.tx.update(peopleStaff).set(body).where(eq(peopleStaff.id, before.id)).returning()
      const pick = (s: typeof before) => ({ name: s.name, title: s.title, employeeCode: s.employeeCode, startDate: s.startDate, leftOn: s.leftOn, active: s.active })
      await ctx.audit({ action: 'people.staff.update', entity: 'people_staff', entityId: before.id, before: pick(before), after: pick(row!) })
      return staffView(row!, true)
    }
  })

  /** The pay schedule: how long a period is, when the series starts, when payroll is run and paid. */
  r.route({
    method: 'PUT',
    url: '/people/payroll/schedule',
    feature: 'people.payrollExport',
    permission: 'payroll.export',
    handler: async (ctx, req) => {
      const body = parse(scheduleBody, req.body)
      const problem = peopleValidatePayrollSchedule(body)
      if (problem) throw badRequest(problem)
      const before = await loadSettings(ctx)
      await saveSettings(ctx, {
        payrollAnchor: body.anchor,
        payrollEveryDays: body.everyDays,
        payrollRunLagDays: body.runLagDays,
        payrollPayLagDays: body.payLagDays
      })
      await ctx.audit({ action: 'people.payroll.schedule', entity: 'people_settings', entityId: null, before: before.schedule, after: body })
      return { ...body, explainer: peoplePayrollExplainer(body) }
    }
  })
}

/** Current members of the team, for broadcasts and the sign-off chooser. */
export async function currentStaff(ctx: Parameters<typeof ensureMe>[0]) {
  return ctx.tx
    .select()
    .from(peopleStaff)
    .where(and(eq(peopleStaff.active, true), sql`${peopleStaff.memberUserId} is not null`))
    .orderBy(asc(peopleStaff.name))
}
