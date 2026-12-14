import { lt, sql } from 'drizzle-orm'
import { businessToday, REVENUE_STATUSES } from '@cfo/domain'
import type { Db } from './client'
import { platformDailyStats, platformErrors } from './schema/platform'

/**
 * TODAY'S PLATFORM NUMBERS, the ones the CEO dashboard charts over time.
 *
 * Monthly revenue is the price recorded on each client (client_profiles) whose
 * subscription is active or past due: the same rule as the dashboard's
 * headline, so the chart's last bar and the headline always agree. Internal
 * workspaces (our own tests and demos) are left out of every figure.
 */
export interface PlatformSnapshot {
  day: string
  monthlyRevenueCents: number
  payingClients: number
  trialClients: number
  clients: number
  people: number
  activePeople7d: number
}

export async function measurePlatform(db: Db, timeZone: string, now = Date.now()): Promise<PlatformSnapshot> {
  const revenue = sql.join(
    REVENUE_STATUSES.map((s) => sql`${s}`),
    sql`, `
  )
  const res = await db.execute<{ revenue: string | number; paying: number; trial: number; clients: number; people: number; active: number }>(sql`
    select
      coalesce(sum(cp.monthly_price_cents) filter (where s.status in (${revenue})), 0) as revenue,
      count(*) filter (where s.status in (${revenue}))::int as paying,
      count(*) filter (where s.status = 'trialing')::int as trial,
      count(*)::int as clients,
      (select count(distinct m.user_id)::int from members m join organizations mo on mo.id = m.organization_id where not mo.is_internal) as people,
      (select count(distinct m.user_id)::int from members m join organizations mo on mo.id = m.organization_id join users u on u.id = m.user_id
        where not mo.is_internal and u.last_seen_at > now() - interval '7 days') as active
    from organizations o
    left join subscriptions s on s.org_id = o.id
    left join client_profiles cp on cp.org_id = o.id
    where not o.is_internal`)
  const r = res.rows[0]!
  return {
    day: businessToday(timeZone, now),
    monthlyRevenueCents: Number(r.revenue),
    payingClients: r.paying,
    trialClients: r.trial,
    clients: r.clients,
    people: r.people,
    activePeople7d: r.active
  }
}

/** Measure and write today's row (insert, or overwrite the earlier figures for today). */
export async function recordPlatformDay(db: Db, timeZone: string, now = Date.now()): Promise<PlatformSnapshot> {
  const s = await measurePlatform(db, timeZone, now)
  const { day, ...figures } = s
  const set = { ...figures, recordedAt: new Date(now) }
  await db
    .insert(platformDailyStats)
    .values({ day, ...set })
    .onConflictDoUpdate({ target: platformDailyStats.day, set })
  return s
}

/** Delete error records older than 30 days. */
export async function purgeOldErrors(db: Db, now = Date.now()): Promise<number> {
  const gone = await db
    .delete(platformErrors)
    .where(lt(platformErrors.createdAt, new Date(now - 30 * 86400_000)))
    .returning({ id: platformErrors.id })
  return gone.length
}
