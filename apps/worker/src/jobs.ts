import { and, count, inArray, isNull, lt, ne } from 'drizzle-orm'
import { isUuid } from '@cfo/domain'
import { auditLog, invitations, notes, sessions, supportSessions, withOrg, type Db, type OrgJob, type OrgTx } from '@cfo/db/platform'

/**
 * The worker's jobs. Two kinds:
 *
 *   - PLATFORM jobs touch only platform tables (support sessions, invitations)
 *     and take the database handle.
 *   - ORG jobs do one workspace's work. Their payload carries orgId, and
 *     orgJob() runs the handler inside withOrg exactly like an API request, so
 *     row-level security applies to background work too.
 */

export function orgJob<T extends OrgJob>(db: Db, handler: (tx: OrgTx, data: T) => Promise<void>) {
  return async (data: T): Promise<void> => {
    if (!data || !isUuid(data.orgId)) throw new Error('org job without a valid orgId')
    await withOrg(db, { orgId: data.orgId, userId: data.userId ?? null }, (tx) => handler(tx, data))
  }
}

/** End support visits whose hour is up, delete the session that carried them, and log it. */
export async function expireSupportSessions(db: Db, now = new Date()): Promise<number> {
  return db.transaction(async (tx) => {
    const ended = await tx
      .update(supportSessions)
      .set({ endedAt: now, endReason: 'expired' })
      .where(and(isNull(supportSessions.endedAt), lt(supportSessions.expiresAt, now)))
      .returning({ id: supportSessions.id, orgId: supportSessions.orgId, adminUserId: supportSessions.adminUserId, targetUserId: supportSessions.targetUserId, authSessionId: supportSessions.authSessionId })
    const authIds = ended.map((e) => e.authSessionId).filter((x): x is string => !!x)
    if (authIds.length) await tx.delete(sessions).where(inArray(sessions.id, authIds))
    for (const e of ended) {
      await tx.insert(auditLog).values({
        orgId: e.orgId,
        userId: e.targetUserId,
        impersonatorId: e.adminUserId,
        action: 'support.expire',
        entity: 'support_session',
        entityId: e.id
      })
    }
    return ended.length
  })
}

/** Delete invitations that were never used and expired more than 30 days ago. */
export async function purgeOldInvitations(db: Db, now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - 30 * 86400_000)
  const gone = await db
    .delete(invitations)
    .where(and(ne(invitations.status, 'accepted'), lt(invitations.expiresAt, cutoff)))
    .returning({ id: invitations.id })
  return gone.length
}

/**
 * The example org job: count one workspace's notes and record the figure.
 * Note there is no org filter in the query; withOrg supplies it.
 */
export function notesRecount(db: Db) {
  return orgJob<OrgJob>(db, async (tx, data) => {
    const [{ n }] = (await tx.select({ n: count() }).from(notes)) as [{ n: number }]
    await tx.insert(auditLog).values({ orgId: data.orgId, userId: data.userId ?? null, action: 'job.notes.recount', entity: 'note', after: { count: n } })
  })
}

