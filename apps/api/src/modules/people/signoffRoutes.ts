import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm'
import { z } from 'zod'
import {
  peopleCleanInitials,
  peopleLatestPayrollRun,
  peoplePendingLock,
  peopleSignProblem,
  peopleUpcomingPayrollRuns,
  type PeoplePayrollLock,
  type PeopleSignoffRow
} from '@cfo/domain'
import { peoplePayrollSignoffs, peopleStaff } from '@cfo/db'
import type { OrgCtx, OrgRouter } from '../../platform/orgRoute'
import { badRequest, conflict, notFound } from '../../platform/errors'
import { parse, uuidOrNil } from '../../platform/validate'
import { ANY_PEOPLE, ensureMe, isCurrent, loadSettings, requireOwner, saveSettings, staffById, today } from './common'

/**
 * PAYROLL SIGN-OFF. The owner chooses who runs payroll. On each run day that
 * person's People screens are locked until they tick that payroll is done and
 * sign with their initials, or the owner lifts it. A signed run closes the
 * hours of the period it paid; the owner can reopen it. Every step is audited.
 */

type SignoffDbRow = typeof peoplePayrollSignoffs.$inferSelect

function toRow(r: SignoffDbRow): PeopleSignoffRow {
  return {
    id: r.id,
    staffId: r.staffId,
    kind: r.kind === 'test' ? 'test' : 'scheduled',
    runOn: r.runOn,
    periodStart: r.periodStart,
    periodEnd: r.periodEnd,
    requestedAt: r.requestedAt.toISOString(),
    signedAt: r.signedAt?.toISOString() ?? null,
    initials: r.initials,
    liftedAt: r.liftedAt?.toISOString() ?? null,
    reopenedAt: r.reopenedAt?.toISOString() ?? null
  }
}

/** Every sign-off row for one person, oldest first. A handful a month. */
export async function signoffRowsFor(ctx: OrgCtx, staffId: string): Promise<PeopleSignoffRow[]> {
  const rows = await ctx.tx
    .select()
    .from(peoplePayrollSignoffs)
    .where(eq(peoplePayrollSignoffs.staffId, staffId))
    .orderBy(asc(peoplePayrollSignoffs.requestedAt), asc(peoplePayrollSignoffs.id))
  return rows.map(toRow)
}

async function lockFor(ctx: OrgCtx, staffId: string): Promise<PeoplePayrollLock | null> {
  const s = await loadSettings(ctx)
  return peoplePendingLock(s.schedule, { staffId: s.signoffStaffId, since: s.signoffSince }, staffId, today(ctx), await signoffRowsFor(ctx, staffId))
}

/** Record the answer to a lock: signed by the person, or lifted by the owner. */
async function answer(
  ctx: OrgCtx,
  staffId: string,
  lock: PeoplePayrollLock,
  how: { signed: true; initials: string } | { signed: false }
): Promise<SignoffDbRow> {
  const now = new Date()
  const set = how.signed ? { signedAt: now, initials: how.initials } : { liftedAt: now, liftedBy: ctx.user.id }
  if (lock.kind === 'test') {
    const [row] = await ctx.tx
      .update(peoplePayrollSignoffs)
      .set(set)
      .where(and(eq(peoplePayrollSignoffs.id, lock.key), isNull(peoplePayrollSignoffs.signedAt), isNull(peoplePayrollSignoffs.liftedAt)))
      .returning()
    if (!row) throw conflict('That sign-off has already been answered.')
    return row
  }
  const [row] = await ctx.tx
    .insert(peoplePayrollSignoffs)
    .values({ orgId: ctx.org.id, staffId, kind: 'scheduled', runOn: lock.runOn, periodStart: lock.periodStart, periodEnd: lock.periodEnd, requestedAt: now, ...set })
    .onConflictDoNothing()
    .returning()
  if (!row) throw conflict('That sign-off has already been answered.')
  return row
}

const signBody = z.object({ key: z.string().max(80), initials: z.string().max(20), confirmed: z.boolean() })
const personBody = z.object({ staffId: z.uuid().nullable() })

export function registerSignoffRoutes(r: OrgRouter): void {
  /** The locked person signs: payroll for the period is done. */
  r.route({
    method: 'POST',
    url: '/people/signoff/sign',
    permission: ANY_PEOPLE,
    handler: async (ctx, req) => {
      const body = parse(signBody, req.body)
      const problem = peopleSignProblem(body)
      if (problem) throw badRequest(problem)
      const me = await ensureMe(ctx)
      const lock = await lockFor(ctx, me.id)
      if (!lock) throw conflict('Nothing is waiting for you to sign.')
      if (lock.key !== body.key) throw conflict('That sign-off has changed. Look again.')
      const initials = peopleCleanInitials(body.initials)!
      const row = await answer(ctx, me.id, lock, { signed: true, initials })
      await ctx.audit({
        action: 'people.signoff.sign',
        entity: 'people_payroll_signoff',
        entityId: row.id,
        after: { kind: lock.kind, runOn: lock.runOn, period: { start: lock.periodStart, end: lock.periodEnd }, initials }
      })
      return { ok: true }
    }
  })

  /** The owner's panel: who signs, what they are locked by, the run days, the log. */
  r.route({
    method: 'GET',
    url: '/people/signoff',
    feature: 'people.payrollExport',
    permission: 'payroll.export',
    handler: async (ctx) => {
      requireOwner(ctx)
      const s = await loadSettings(ctx)
      const day = today(ctx)
      const staff = await ctx.tx.select().from(peopleStaff).orderBy(asc(peopleStaff.name))
      const nameOf = new Map(staff.map((p) => [p.id, p.name]))
      const nameOfUser = new Map(staff.filter((p) => p.userId).map((p) => [p.userId!, p.name]))
      const history = await ctx.tx
        .select()
        .from(peoplePayrollSignoffs)
        .orderBy(desc(sql`coalesce(${peoplePayrollSignoffs.reopenedAt}, ${peoplePayrollSignoffs.signedAt}, ${peoplePayrollSignoffs.liftedAt}, ${peoplePayrollSignoffs.requestedAt})`), desc(peoplePayrollSignoffs.id))
        .limit(20)
      return {
        setting: { staffId: s.signoffStaffId, since: s.signoffSince },
        chosenName: s.signoffStaffId ? (nameOf.get(s.signoffStaffId) ?? null) : null,
        candidates: staff.filter(isCurrent).map((p) => ({ id: p.id, name: p.name, employeeCode: p.employeeCode })),
        pending: s.signoffStaffId ? await lockFor(ctx, s.signoffStaffId) : null,
        latest: peopleLatestPayrollRun(s.schedule, day),
        upcoming: peopleUpcomingPayrollRuns(s.schedule, day, 3),
        today: day,
        history: history.map((h) => ({
          ...toRow(h),
          staffName: nameOf.get(h.staffId) ?? 'Somebody no longer on the team',
          liftedByName: h.liftedBy ? (nameOfUser.get(h.liftedBy) ?? 'The owner') : null,
          reopenedByName: h.reopenedBy ? (nameOfUser.get(h.reopenedBy) ?? 'The owner') : null,
          closesHours: h.kind === 'scheduled' && !!h.signedAt && !h.reopenedAt
        }))
      }
    }
  })

  /** Choose who signs off (or nobody). Choosing somebody else lifts the old person's waiting tests. */
  r.route({
    method: 'PUT',
    url: '/people/signoff/person',
    feature: 'people.payrollExport',
    permission: 'payroll.export',
    handler: async (ctx, req) => {
      requireOwner(ctx)
      const body = parse(personBody, req.body)
      const before = await loadSettings(ctx)
      // Every write here is audited, so a request that would change nothing is refused rather than quietly accepted.
      if (body.staffId === before.signoffStaffId) throw conflict(body.staffId ? 'They already sign off payroll.' : 'Nobody is chosen already.')
      if (body.staffId) {
        const p = await staffById(ctx, body.staffId)
        if (!isCurrent(p)) throw badRequest('That person is not on the team any more.')
      }
      if (before.signoffStaffId) {
        await ctx.tx
          .update(peoplePayrollSignoffs)
          .set({ liftedAt: new Date(), liftedBy: ctx.user.id })
          .where(
            and(
              eq(peoplePayrollSignoffs.staffId, before.signoffStaffId),
              eq(peoplePayrollSignoffs.kind, 'test'),
              isNull(peoplePayrollSignoffs.signedAt),
              isNull(peoplePayrollSignoffs.liftedAt)
            )
          )
      }
      const since = body.staffId ? today(ctx) : null
      await saveSettings(ctx, { signoffStaffId: body.staffId, signoffSince: since })
      await ctx.audit({
        action: 'people.signoff.person',
        entity: 'people_settings',
        entityId: null,
        before: { staffId: before.signoffStaffId, since: before.signoffSince },
        after: { staffId: body.staffId, since }
      })
      return { ok: true }
    }
  })

  /** Send the chosen person a practice lock, so they know what payroll day will look like. */
  r.route({
    method: 'POST',
    url: '/people/signoff/test',
    feature: 'people.payrollExport',
    permission: 'payroll.export',
    handler: async (ctx) => {
      requireOwner(ctx)
      const s = await loadSettings(ctx)
      if (!s.signoffStaffId) throw badRequest('Choose who signs off first.')
      const rows = await signoffRowsFor(ctx, s.signoffStaffId)
      if (rows.some((x) => x.kind === 'test' && !x.signedAt && !x.liftedAt)) throw conflict('A test is already waiting for them to sign.')
      const run = peopleLatestPayrollRun(s.schedule, today(ctx))
      const [row] = await ctx.tx
        .insert(peoplePayrollSignoffs)
        .values({ orgId: ctx.org.id, staffId: s.signoffStaffId, kind: 'test', runOn: run.runOn, periodStart: run.start, periodEnd: run.end, requestedBy: ctx.user.id })
        .returning()
      await ctx.audit({ action: 'people.signoff.test', entity: 'people_payroll_signoff', entityId: row!.id, after: { staffId: s.signoffStaffId, runOn: run.runOn } })
      return { ok: true }
    }
  })

  /** Lift whatever the chosen person is locked by, without a signature. */
  r.route({
    method: 'POST',
    url: '/people/signoff/lift',
    feature: 'people.payrollExport',
    permission: 'payroll.export',
    handler: async (ctx) => {
      requireOwner(ctx)
      const s = await loadSettings(ctx)
      if (!s.signoffStaffId) throw badRequest('Nobody is chosen to sign off.')
      const lock = await lockFor(ctx, s.signoffStaffId)
      if (!lock) throw conflict('They are not locked.')
      const row = await answer(ctx, s.signoffStaffId, lock, { signed: false })
      await ctx.audit({
        action: 'people.signoff.lift',
        entity: 'people_payroll_signoff',
        entityId: row.id,
        after: { kind: lock.kind, runOn: lock.runOn, staffId: s.signoffStaffId }
      })
      return { ok: true }
    }
  })

  /** Reopen a signed period so its hours can be corrected. */
  r.route({
    method: 'POST',
    url: '/people/signoff/:peopleSignoffId/reopen',
    feature: 'people.payrollExport',
    permission: 'payroll.export',
    handler: async (ctx, req) => {
      const { peopleSignoffId } = req.params as { peopleSignoffId: string }
      const [before] = await ctx.tx.select().from(peoplePayrollSignoffs).where(eq(peoplePayrollSignoffs.id, uuidOrNil(peopleSignoffId)))
      if (!before) throw notFound('That sign-off')
      requireOwner(ctx)
      if (before.kind !== 'scheduled' || !before.signedAt) throw badRequest('Only a signed payroll can be reopened.')
      if (before.reopenedAt) throw conflict('That payroll is already open again.')
      const [row] = await ctx.tx
        .update(peoplePayrollSignoffs)
        .set({ reopenedAt: new Date(), reopenedBy: ctx.user.id })
        .where(eq(peoplePayrollSignoffs.id, before.id))
        .returning()
      await ctx.audit({
        action: 'people.signoff.reopen',
        entity: 'people_payroll_signoff',
        entityId: before.id,
        before: { reopenedAt: null },
        after: { reopenedAt: row!.reopenedAt, period: { start: before.periodStart, end: before.periodEnd } }
      })
      return { ok: true }
    }
  })
}
