import { sql } from 'drizzle-orm'
import { isUuid } from '@cfo/domain'
import type { Db } from './client'

/**
 * EVERY BUSINESS QUERY RUNS INSIDE withOrg (tenancy rule 3).
 *
 * It opens a transaction and sets, for that transaction only:
 *   app.org_id          which workspace this is (row-level security reads it)
 *   app.user_id         who is acting
 *   app.impersonator_id the platform admin behind a support-access visit, if any
 *
 * set_config(..., true) is SET LOCAL: the values vanish when the transaction
 * ends, so a pooled connection can never carry one workspace's id into the
 * next request. Postgres then refuses any row whose org_id does not match,
 * whatever the query says. A bug in a screen can show the wrong row of your
 * own data; it cannot show another company's.
 *
 * API middleware resolves the workspace from the URL, checks membership, then
 * calls this. Worker jobs carry orgId in their payload and call it too.
 */

export type OrgTx = Parameters<Parameters<Db['transaction']>[0]>[0]

export interface OrgContext {
  orgId: string
  /** Null for system work (a scheduled job). */
  userId: string | null
  impersonatorId?: string | null
}

export async function withOrg<T>(db: Db, ctx: OrgContext, fn: (tx: OrgTx) => Promise<T>): Promise<T> {
  if (!isUuid(ctx.orgId)) throw new Error('withOrg: orgId must be a uuid')
  if (ctx.userId !== null && !isUuid(ctx.userId)) throw new Error('withOrg: userId must be a uuid or null')
  if (ctx.impersonatorId && !isUuid(ctx.impersonatorId)) throw new Error('withOrg: impersonatorId must be a uuid')
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('app.org_id', ${ctx.orgId}, true),
                 set_config('app.user_id', ${ctx.userId ?? ''}, true),
                 set_config('app.impersonator_id', ${ctx.impersonatorId ?? ''}, true)`
    )
    return fn(tx)
  })
}

/** The workspace the current transaction is scoped to, read back from Postgres. */
export async function currentOrgId(tx: OrgTx): Promise<string | null> {
  const r = await tx.execute<{ org_id: string | null }>(sql`select nullif(current_setting('app.org_id', true), '') as org_id`)
  return r.rows[0]?.org_id ?? null
}
