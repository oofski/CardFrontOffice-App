import { and, eq, gte, isNotNull, isNull, lte } from 'drizzle-orm'
import type { FastifyReply } from 'fastify'
import { z } from 'zod'
import {
  businessToday,
  isBusinessDate,
  PEOPLE_DEFAULT_PAYROLL_SCHEDULE,
  peopleDaysBetween,
  peoplePeriodWords,
  type PeoplePayrollSchedule
} from '@cfo/domain'
import type { PermissionKey } from '@cfo/entitlements'
import { peoplePayrollSignoffs, peopleSettings, peopleStaff } from '@cfo/db'
import type { OrgCtx } from '../../platform/orgRoute'
import { badRequest, forbidden, notFound } from '../../platform/errors'
import { parse, uuidOrNil } from '../../platform/validate'

/**
 * Shared by every People route.
 *
 * WHO IS ON THE TEAM. A staff member is a workspace member. Their people_staff
 * row is made the first time they open anything in People (ensureMe), from
 * the session the route middleware has already checked, and a manager can
 * add a member before then. The row is linked to the membership by a
 * composite foreign key that only accepts a member of THIS workspace.
 *
 * Every id that arrives in a URL or a body is looked up through ctx.tx before
 * it is used, so another workspace's id is simply "not found".
 */

export type StaffRow = typeof peopleStaff.$inferSelect

/** Anybody who can open People at all. */
export const ANY_PEOPLE: PermissionKey[] = ['schedule.manage', 'timeclock.use', 'payroll.export', 'messages.use']
/** Who sees and fixes everybody's hours and shifts, not just their own. */
export const TEAM_LEADS: PermissionKey[] = ['schedule.manage', 'payroll.export']

export function isTeamLead(ctx: OrgCtx): boolean {
  return TEAM_LEADS.some((p) => ctx.can(p))
}

export function today(ctx: OrgCtx): string {
  return businessToday(ctx.org.timeZone)
}

/** The caller's own staff row, made or refreshed from their membership. */
export async function ensureMe(ctx: OrgCtx): Promise<StaffRow> {
  const [row] = await ctx.tx.select().from(peopleStaff).where(eq(peopleStaff.userId, ctx.user.id))
  const fresh = {
    name: ctx.user.name?.trim() || ctx.user.email,
    email: ctx.user.email,
    role: ctx.member.role,
    memberOrgId: ctx.org.id,
    memberUserId: ctx.user.id
  }
  if (!row) {
    const [made] = await ctx.tx
      .insert(peopleStaff)
      .values({ orgId: ctx.org.id, userId: ctx.user.id, ...fresh })
      .onConflictDoNothing()
      .returning()
    if (made) {
      await ctx.audit({ action: 'people.staff.join', entity: 'people_staff', entityId: made.id, after: { name: made.name, role: made.role } })
      return made
    }
    const [again] = await ctx.tx.select().from(peopleStaff).where(eq(peopleStaff.userId, ctx.user.id))
    if (!again) throw notFound('Your place on the team')
    return again
  }
  const stale =
    row.name !== fresh.name || row.email !== fresh.email || row.role !== fresh.role || row.memberOrgId !== fresh.memberOrgId || row.memberUserId !== fresh.memberUserId
  if (!stale) return row
  // A mirror of the membership the middleware just checked: no decision of anybody's to record.
  const [updated] = await ctx.tx.update(peopleStaff).set(fresh).where(eq(peopleStaff.id, row.id)).returning()
  return updated!
}

/** One staff row by id, or 404. */
export async function staffById(ctx: OrgCtx, id: string): Promise<StaffRow> {
  const [row] = await ctx.tx.select().from(peopleStaff).where(eq(peopleStaff.id, uuidOrNil(id)))
  if (!row) throw notFound('That person')
  return row
}

/** Somebody who is still a member and has not been marked as gone. */
export function isCurrent(s: StaffRow): boolean {
  return s.active && !!s.memberUserId
}

/** A staff row as anybody on the team may see it. Employment details only for team leads. */
export function staffView(s: StaffRow, full: boolean) {
  return {
    id: s.id,
    name: s.name,
    role: s.role,
    title: s.title,
    active: s.active,
    isMember: !!s.memberUserId,
    current: isCurrent(s),
    ...(full ? { email: s.email, employeeCode: s.employeeCode, startDate: s.startDate, leftOn: s.leftOn, userId: s.userId } : {})
  }
}

/** The workspace's payroll schedule and sign-off person; the defaults until somebody saves one. */
export async function loadSettings(ctx: OrgCtx): Promise<{ schedule: PeoplePayrollSchedule; signoffStaffId: string | null; signoffSince: string | null; saved: boolean }> {
  const [row] = await ctx.tx.select().from(peopleSettings).limit(1)
  if (!row) return { schedule: { ...PEOPLE_DEFAULT_PAYROLL_SCHEDULE }, signoffStaffId: null, signoffSince: null, saved: false }
  return {
    schedule: { anchor: row.payrollAnchor, everyDays: row.payrollEveryDays, runLagDays: row.payrollRunLagDays, payLagDays: row.payrollPayLagDays },
    signoffStaffId: row.signoffStaffId,
    signoffSince: row.signoffSince,
    saved: true
  }
}

/** Write settings, creating the row with the default schedule the first time. */
export async function saveSettings(
  ctx: OrgCtx,
  patch: Partial<{ payrollAnchor: string; payrollEveryDays: number; payrollRunLagDays: number; payrollPayLagDays: number; signoffStaffId: string | null; signoffSince: string | null }>
): Promise<void> {
  const d = PEOPLE_DEFAULT_PAYROLL_SCHEDULE
  await ctx.tx
    .insert(peopleSettings)
    .values({
      orgId: ctx.org.id,
      payrollAnchor: d.anchor,
      payrollEveryDays: d.everyDays,
      payrollRunLagDays: d.runLagDays,
      payrollPayLagDays: d.payLagDays,
      ...patch
    })
    .onConflictDoUpdate({ target: peopleSettings.orgId, set: { ...patch, updatedAt: new Date() } })
}

/* ---------- ranges ---------- */

const day = z.string().refine((v) => isBusinessDate(v), 'must be a date (YYYY-MM-DD)')
export const dayField = day

/** ?from=&to= as business dates, from no later than to, at most `maxDays` long. */
export function parseRange(query: unknown, maxDays: number): { from: string; to: string } {
  const q = parse(z.object({ from: day, to: day }), query)
  if (q.from > q.to) throw badRequest('The range ends before it starts.')
  if (peopleDaysBetween(q.from, q.to) + 1 > maxDays) throw badRequest(`Pick a range of ${maxDays} days or fewer.`)
  return q
}

/* ---------- closed payroll periods ---------- */

/** The signed, not reopened, payroll period holding any of these business days. */
export async function closedPeriodFor(ctx: OrgCtx, days: readonly string[]) {
  for (const d of days) {
    const [row] = await ctx.tx
      .select()
      .from(peoplePayrollSignoffs)
      .where(
        and(
          eq(peoplePayrollSignoffs.kind, 'scheduled'),
          isNotNull(peoplePayrollSignoffs.signedAt),
          isNull(peoplePayrollSignoffs.reopenedAt),
          lte(peoplePayrollSignoffs.periodStart, d),
          gte(peoplePayrollSignoffs.periodEnd, d)
        )
      )
      .limit(1)
    if (row) return row
  }
  return null
}

/**
 * Refuse a change to hours in a signed-off period. The refusal is written to
 * the audit log (so the transaction is kept, not rolled back) and answered 409.
 */
export async function refuseClosed(
  ctx: OrgCtx,
  reply: FastifyReply,
  closed: { id: string; periodStart: string; periodEnd: string },
  attempt: { action: string; entityId: string | null; detail: unknown }
) {
  const words = peoplePeriodWords(closed.periodStart, closed.periodEnd)
  await ctx.audit({
    action: 'people.hours.refused',
    entity: 'people_time_entry',
    entityId: attempt.entityId,
    after: { attempted: attempt.action, reason: 'period_signed_off', signoffId: closed.id, period: { start: closed.periodStart, end: closed.periodEnd }, detail: attempt.detail }
  })
  reply.code(409)
  return {
    code: 'period_signed_off',
    message: `Payroll for ${words} has been signed off, so its hours cannot change. The owner can reopen it.`
  }
}

/** The owner, and only the owner, runs the sign-off panel. */
export function requireOwner(ctx: OrgCtx): void {
  if (ctx.member.role !== 'owner') throw forbidden('Only the workspace owner can change payroll sign-off.')
}

/** Strip a time field to 'HH:MM' or null. */
export function cleanTime(v: string | null | undefined): string | null {
  const s = (v ?? '').trim()
  return s === '' ? null : s
}

export function cleanNote(v: string | null | undefined): string {
  return (v ?? '').trim()
}
