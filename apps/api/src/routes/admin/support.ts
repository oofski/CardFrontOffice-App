import { and, eq, isNull } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { members, organizations, supportSessions, users, type Db } from '@cfo/db/platform'
import type { Auth } from '../../auth'
import { writeAudit } from '../../audit'
import { badRequest, conflict, forbidden, notFound } from '../../platform/errors'
import { forwardCookies, toHeaders } from '../../platform/headers'
import { readSession, requirePlatformAdmin } from '../../platform/session'
import { parse, uuidOrNil } from '../../platform/validate'

/**
 * SUPPORT ACCESS: a platform admin opens a workspace as one of its members.
 *
 * The rules, each enforced here or in readSession/orgRoute:
 *   1. The workspace's "Allow Card Front Office support to access this
 *      workspace" must be on. Turning it off ends any visit in progress.
 *   2. A reason is typed before opening; the visit lasts at most one hour.
 *   3. The screen shows an orange bar, "Support access as [name], ends at
 *      [time]", with an End button (the web app reads /api/me).
 *   4. Everything done is audit-logged under the member AND the admin
 *      (impersonator_id), and the owner sees the visits in Settings.
 *   5. No billing, passwords, two-step or sessions while inside (permissions
 *      drop billing.manage; the auth proxy blocks the rest).
 *
 * Better Auth's admin plugin does the session swap; its HTTP endpoint is not
 * reachable, so this route is the only way in.
 */

export const SUPPORT_MINUTES = 60

const startBody = z.object({
  userId: z.uuid(),
  reason: z.string().trim().min(10, 'Say why you need access, in a sentence').max(500)
})

export function registerSupportStart(app: FastifyInstance, deps: { db: Db; auth: Auth; requireTwoFactor?: boolean }): void {
  const { db } = deps

  app.post<{ Params: { orgId: string } }>('/api/admin/workspaces/:orgId/support', async (req, reply) => {
    const s = await requirePlatformAdmin(deps, req)
    const orgId = uuidOrNil(req.params.orgId)
    const body = parse(startBody, req.body)
    const [org] = await db.select({ id: organizations.id, slug: organizations.slug, allow: organizations.allowSupportAccess }).from(organizations).where(eq(organizations.id, orgId))
    if (!org) throw notFound('That workspace')
    if (!org.allow) throw conflict('The workspace owner has turned support access off.', 'support_access_off')
    const [target] = await db
      .select({ userId: users.id, role: users.role, name: users.name })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(and(eq(members.organizationId, orgId), eq(members.userId, body.userId)))
    if (!target) throw badRequest('That person is not a member of this workspace.', 'not_a_member')
    if (target.role === 'admin') throw forbidden('Support access cannot be used to open another platform admin.', 'target_is_admin')

    const expiresAt = new Date(Date.now() + SUPPORT_MINUTES * 60_000)
    const [visit] = await db
      .insert(supportSessions)
      .values({ orgId, adminUserId: s.user.id, targetUserId: body.userId, reason: body.reason, expiresAt })
      .returning({ id: supportSessions.id })

    const { headers, response } = await deps.auth.api.impersonateUser({ body: { userId: body.userId }, headers: toHeaders(req), returnHeaders: true })
    const authSessionId = (response as { session: { id: string } }).session.id
    await db.update(supportSessions).set({ authSessionId }).where(eq(supportSessions.id, visit!.id))
    await writeAudit(db, {
      orgId,
      userId: body.userId,
      impersonatorId: s.user.id,
      action: 'support.start',
      entity: 'support_session',
      entityId: visit!.id,
      after: { reason: body.reason, targetName: target.name, expiresAt: expiresAt.toISOString() },
      ip: req.ip
    })
    forwardCookies(headers, reply)
    return { orgSlug: org.slug, endsAt: expiresAt.toISOString() }
  })

  /** End a visit: back to the admin's own session. Works for the impersonated session only. */
  app.post('/api/support/end', async (req, reply) => {
    const s = await readSession(deps, req)
    if (!s?.support) {
      // Already over (expired or ended elsewhere): clear what is left and send them to sign in.
      reply.header('set-cookie', [
        'cfo.session_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax',
        '__Secure-cfo.session_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure'
      ])
      return { ended: true, signInAgain: true }
    }
    await db
      .update(supportSessions)
      .set({ endedAt: new Date(), endReason: 'ended_by_admin' })
      .where(and(eq(supportSessions.id, s.support.id), isNull(supportSessions.endedAt)))
    await writeAudit(db, {
      orgId: s.support.orgId,
      userId: s.user.id,
      impersonatorId: s.support.adminUserId,
      action: 'support.end',
      entity: 'support_session',
      entityId: s.support.id,
      ip: req.ip
    })
    try {
      const { headers } = await deps.auth.api.stopImpersonating({ headers: toHeaders(req), returnHeaders: true })
      forwardCookies(headers, reply)
      return { ended: true, signInAgain: false }
    } catch {
      return { ended: true, signInAgain: true }
    }
  })
}
