import { and, eq, gt, isNull } from 'drizzle-orm'
import type { FastifyRequest } from 'fastify'
import { sessions, supportSessions, users, type Db } from '@cfo/db/platform'
import type { Auth } from '../auth'
import { forbidden, notFound, unauthorized } from './errors'
import { toHeaders } from './headers'

export interface SessionUser {
  id: string
  name: string
  email: string
  role?: string | null
  twoFactorEnabled?: boolean | null
  banned?: boolean | null
}

export interface SupportState {
  id: string
  orgId: string
  adminUserId: string
  adminName: string
  targetUserId: string
  reason: string
  expiresAt: Date
}

export interface RequestSession {
  user: SessionUser
  sessionId: string
  /** Set while a platform admin is inside a workspace through support access. */
  support: SupportState | null
}

/**
 * Who is making this request, or null.
 *
 * A Better Auth session with `impersonatedBy` is only honoured while its
 * support_sessions row is open and inside its hour. Anything else (ended,
 * expired, or no row at all, which would mean somebody impersonated without
 * going through the support route) is treated as signed out, and the
 * impersonated session is deleted on the spot.
 */
export async function readSession(deps: { auth: Auth; db: Db }, req: FastifyRequest): Promise<RequestSession | null> {
  const s = await deps.auth.api.getSession({ headers: toHeaders(req) })
  if (!s) return null
  const user = s.user as SessionUser
  if (user.banned) return null
  const impersonatedBy = (s.session as { impersonatedBy?: string | null }).impersonatedBy
  if (!impersonatedBy) return { user, sessionId: s.session.id, support: null }

  const row = await deps.db
    .select({
      id: supportSessions.id,
      orgId: supportSessions.orgId,
      adminUserId: supportSessions.adminUserId,
      targetUserId: supportSessions.targetUserId,
      reason: supportSessions.reason,
      expiresAt: supportSessions.expiresAt,
      adminName: users.name
    })
    .from(supportSessions)
    .innerJoin(users, eq(users.id, supportSessions.adminUserId))
    .where(
      and(
        eq(supportSessions.authSessionId, s.session.id),
        eq(supportSessions.adminUserId, impersonatedBy),
        isNull(supportSessions.endedAt),
        gt(supportSessions.expiresAt, new Date())
      )
    )
    .limit(1)
  const support = row[0]
  if (!support) {
    await deps.db.delete(sessions).where(eq(sessions.id, s.session.id))
    return null
  }
  return { user, sessionId: s.session.id, support }
}

export async function requireSession(deps: { auth: Auth; db: Db }, req: FastifyRequest): Promise<RequestSession> {
  const s = await readSession(deps, req)
  if (!s) throw unauthorized()
  return s
}

/**
 * Platform admins only: user.role = 'admin', two-step on (unless the
 * deployment has made it optional: config.requireTwoFactor, never in
 * production), and not inside a support-access visit. Anyone else gets a 404,
 * as if /admin did not exist. Left unset, two-step is required.
 */
export async function requirePlatformAdmin(deps: { auth: Auth; db: Db; requireTwoFactor?: boolean }, req: FastifyRequest): Promise<RequestSession> {
  const s = await readSession(deps, req)
  if (!s || s.user.role !== 'admin') throw notFound('That page')
  if (s.support) throw forbidden('End support access before using the admin console.', 'in_support_access')
  if (deps.requireTwoFactor !== false && !s.user.twoFactorEnabled) {
    throw forbidden('Turn on two-step verification to use the admin console.', 'admin_two_factor_required')
  }
  return s
}
