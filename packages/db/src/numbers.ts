import { eq, sql } from 'drizzle-orm'
import { SERIES, type SeriesKey, validateSeriesStart } from '@cfo/domain'
import { counters } from './schema'
import { currentOrgId, type OrgTx } from './withOrg'

/**
 * Issue the next human number in a series for the current workspace.
 *
 * One statement, so two people saving at once cannot get the same number: the
 * row lock taken by ON CONFLICT DO UPDATE serialises them. Runs inside withOrg,
 * so the counter row is the current workspace's and no other.
 */
export async function nextNumber(tx: OrgTx, series: SeriesKey): Promise<number> {
  const orgId = await currentOrgId(tx)
  if (!orgId) throw new Error('nextNumber must run inside withOrg')
  const first = SERIES[series].first
  const r = await tx.execute<{ issued: number }>(sql`
    insert into counters (org_id, series, next_value, last_issued)
    values (${orgId}, ${series}, ${first + 1}, ${first})
    on conflict (org_id, series) do update
      set next_value = counters.next_value + 1,
          last_issued = counters.next_value,
          updated_at = now()
    returning last_issued as issued`)
  const issued = r.rows[0]?.issued
  if (typeof issued !== 'number') throw new Error('counter did not return a number')
  return issued
}

/** Where a series stands, for the settings screen. */
export async function seriesState(tx: OrgTx, series: SeriesKey): Promise<{ series: SeriesKey; next: number; issued: number }> {
  const row = await tx.query.counters.findFirst({ where: eq(counters.series, series) })
  return { series, next: row?.nextValue ?? SERIES[series].first, issued: row?.lastIssued ?? 0 }
}

/** Move a series' next number forward. Refuses a start that would reissue a number. */
export async function setSeriesStart(tx: OrgTx, series: SeriesKey, next: number): Promise<string | null> {
  const orgId = await currentOrgId(tx)
  if (!orgId) throw new Error('setSeriesStart must run inside withOrg')
  const state = await seriesState(tx, series)
  const problem = validateSeriesStart(state, next)
  if (problem) return problem
  await tx
    .insert(counters)
    .values({ orgId, series, nextValue: next, lastIssued: state.issued })
    .onConflictDoUpdate({ target: [counters.orgId, counters.series], set: { nextValue: next, updatedAt: new Date() } })
  return null
}
