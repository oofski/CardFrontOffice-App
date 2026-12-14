import { and, asc, desc, eq, gte, lte } from 'drizzle-orm'
import { z } from 'zod'
import {
  businessToday,
  peopleIsMonthKey,
  peoplePayrollForRange,
  peopleRangePresets,
  peopleRateOn,
  peopleValidatePayRate,
  peopleWorkedDays,
  type PeoplePayRate
} from '@cfo/domain'
import { peopleBonusMonths, peoplePayRates, peopleStaff, peopleTimeEntries } from '@cfo/db'
import type { OrgRouter } from '../../platform/orgRoute'
import { badRequest, notFound } from '../../platform/errors'
import { parse, uuidOrNil } from '../../platform/validate'
import { loadSettings, parseRange, staffById, staffView } from './common'

/**
 * PAY: what each person is paid from a day on, a month's bonus that replaces
 * the standing one, and what the team cost over a range. Amounts are integer
 * cents. Owner only by default (pay.manage), because nobody else's job needs
 * to know what anybody is paid.
 */

type RateRow = typeof peoplePayRates.$inferSelect

function rateOf(r: RateRow): PeoplePayRate & { note: string } {
  return {
    id: r.id,
    staffId: r.staffId,
    payType: r.payType === 'salary' ? 'salary' : 'hourly',
    hourlyRateCents: r.hourlyRateCents,
    monthlyBonusCents: r.monthlyBonusCents,
    annualSalaryCents: r.annualSalaryCents,
    effectiveFrom: r.effectiveFrom,
    note: r.note
  }
}

const cents = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const rateBody = z.object({
  staffId: z.string(),
  payType: z.enum(['hourly', 'salary']),
  hourlyRateCents: cents.default(0),
  monthlyBonusCents: cents.default(0),
  annualSalaryCents: cents.default(0),
  effectiveFrom: z.string(),
  note: z.string().trim().max(200).optional()
})
const bonusBody = z.object({ staffId: z.string(), month: z.string(), amountCents: cents.nullable(), note: z.string().trim().max(200).optional() })

export function registerPayRoutes(r: OrgRouter): void {
  /** Everybody's pay history, newest first per person, and their month bonuses. */
  r.route({
    method: 'GET',
    url: '/people/pay',
    feature: 'people.payrollExport',
    permission: 'pay.manage',
    handler: async (ctx) => {
      const day = businessToday(ctx.org.timeZone)
      const staff = await ctx.tx.select().from(peopleStaff).orderBy(asc(peopleStaff.name))
      const rates = (await ctx.tx.select().from(peoplePayRates).orderBy(asc(peoplePayRates.staffId), desc(peoplePayRates.effectiveFrom))).map(rateOf)
      const bonuses = await ctx.tx.select().from(peopleBonusMonths).orderBy(desc(peopleBonusMonths.month))
      return {
        today: day,
        people: staff
          .filter((s) => s.active || rates.some((r) => r.staffId === s.id))
          .map((s) => {
            const mine = rates.filter((r) => r.staffId === s.id)
            return {
              staff: staffView(s, true),
              current: peopleRateOn(mine, day),
              next: mine.filter((r) => r.effectiveFrom > day).sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))[0] ?? null,
              history: mine,
              bonusMonths: bonuses.filter((b) => b.staffId === s.id).map((b) => ({ id: b.id, month: b.month, amountCents: b.amountCents, note: b.note }))
            }
          })
      }
    }
  })

  /** Set pay from a day on. The same person and day again is an edit, not a second row. */
  r.route({
    method: 'POST',
    url: '/people/pay/rates',
    feature: 'people.payrollExport',
    permission: 'pay.manage',
    handler: async (ctx, req) => {
      const body = parse(rateBody, req.body)
      const person = await staffById(ctx, body.staffId)
      const clean = {
        payType: body.payType,
        hourlyRateCents: body.payType === 'salary' ? 0 : body.hourlyRateCents,
        annualSalaryCents: body.payType === 'salary' ? body.annualSalaryCents : 0,
        monthlyBonusCents: body.monthlyBonusCents,
        effectiveFrom: body.effectiveFrom
      }
      const problem = peopleValidatePayRate(clean)
      if (problem) throw badRequest(problem)
      const [before] = await ctx.tx.select().from(peoplePayRates).where(and(eq(peoplePayRates.staffId, person.id), eq(peoplePayRates.effectiveFrom, clean.effectiveFrom)))
      const [row] = await ctx.tx
        .insert(peoplePayRates)
        .values({ orgId: ctx.org.id, staffId: person.id, ...clean, note: body.note ?? '', createdBy: ctx.user.id })
        .onConflictDoUpdate({
          target: [peoplePayRates.orgId, peoplePayRates.staffId, peoplePayRates.effectiveFrom],
          set: { ...clean, note: body.note ?? '', updatedAt: new Date() }
        })
        .returning()
      await ctx.audit({ action: 'people.pay.set', entity: 'people_pay_rate', entityId: row!.id, before: before ? rateOf(before) : null, after: rateOf(row!) })
      return rateOf(row!)
    }
  })

  r.route({
    method: 'DELETE',
    url: '/people/pay/rates/:peoplePayRateId',
    feature: 'people.payrollExport',
    permission: 'pay.manage',
    handler: async (ctx, req) => {
      const { peoplePayRateId } = req.params as { peoplePayRateId: string }
      const [before] = await ctx.tx.select().from(peoplePayRates).where(eq(peoplePayRates.id, uuidOrNil(peoplePayRateId)))
      if (!before) throw notFound('That pay')
      await ctx.tx.delete(peoplePayRates).where(eq(peoplePayRates.id, before.id))
      await ctx.audit({ action: 'people.pay.delete', entity: 'people_pay_rate', entityId: before.id, before: rateOf(before) })
      return { ok: true }
    }
  })

  /** A month's own bonus for one person (0 means no bonus that month); null goes back to the usual. */
  r.route({
    method: 'PUT',
    url: '/people/pay/bonus-month',
    feature: 'people.payrollExport',
    permission: 'pay.manage',
    handler: async (ctx, req) => {
      const body = parse(bonusBody, req.body)
      if (!peopleIsMonthKey(body.month)) throw badRequest('Give the month as YYYY-MM.')
      const person = await staffById(ctx, body.staffId)
      if (body.amountCents !== null && body.amountCents > 100_000_000) throw badRequest('That bonus looks like a typo. Check it before saving.')
      const [before] = await ctx.tx.select().from(peopleBonusMonths).where(and(eq(peopleBonusMonths.staffId, person.id), eq(peopleBonusMonths.month, body.month)))
      if (body.amountCents === null) {
        if (!before) throw notFound('A bonus for that month')
        await ctx.tx.delete(peopleBonusMonths).where(eq(peopleBonusMonths.id, before.id))
        await ctx.audit({ action: 'people.bonus.clear', entity: 'people_bonus_month', entityId: before.id, before: { month: before.month, amountCents: before.amountCents } })
        return { ok: true }
      }
      const [row] = await ctx.tx
        .insert(peopleBonusMonths)
        .values({ orgId: ctx.org.id, staffId: person.id, month: body.month, amountCents: body.amountCents, note: body.note ?? '' })
        .onConflictDoUpdate({
          target: [peopleBonusMonths.orgId, peopleBonusMonths.staffId, peopleBonusMonths.month],
          set: { amountCents: body.amountCents, note: body.note ?? '', updatedAt: new Date() }
        })
        .returning()
      await ctx.audit({
        action: 'people.bonus.set',
        entity: 'people_bonus_month',
        entityId: row!.id,
        before: before ? { month: before.month, amountCents: before.amountCents } : null,
        after: { month: row!.month, amountCents: row!.amountCents }
      })
      return { ok: true }
    }
  })

  /** What the team cost for a range: hourly wages from closed hours, salaries and bonuses spread by day. */
  r.route({
    method: 'GET',
    url: '/people/pay/cost',
    feature: 'people.payrollExport',
    permission: 'pay.manage',
    handler: async (ctx, req) => {
      const { from, to } = parseRange(req.query, 3700)
      const day = businessToday(ctx.org.timeZone)
      const { schedule } = await loadSettings(ctx)
      const hi = to > day ? day : to
      const staff = await ctx.tx.select().from(peopleStaff)
      const rates = (await ctx.tx.select().from(peoplePayRates)).map(rateOf)
      const bonusMonths = await ctx.tx.select().from(peopleBonusMonths)
      const inRange = from <= hi ? await ctx.tx.select().from(peopleTimeEntries).where(and(gte(peopleTimeEntries.workDay, from), lte(peopleTimeEntries.workDay, hi))) : []
      const entries = inRange.filter((e) => e.clockOut)
      const breakdown = peoplePayrollForRange({
        from,
        to: hi,
        worked: peopleWorkedDays(entries.map((e) => ({ staffId: e.staffId, workDay: e.workDay, clockIn: e.clockIn.toISOString(), clockOut: e.clockOut?.toISOString() ?? null }))),
        rates,
        bonusMonths: bonusMonths.map((b) => ({ staffId: b.staffId, month: b.month, amountCents: b.amountCents })),
        people: staff.map((s) => ({ id: s.id, name: s.name, leftOn: s.leftOn }))
      })
      // Somebody still clocked in is not costed until they clock out; say so rather than hide it.
      return { ...breakdown, asked: { from, to }, presets: peopleRangePresets(schedule, day), openEntries: inRange.length - entries.length }
    }
  })
}
