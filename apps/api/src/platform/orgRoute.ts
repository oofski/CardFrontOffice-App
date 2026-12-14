import { and, eq } from 'drizzle-orm'
import type { FastifyInstance, FastifyReply, FastifyRequest, HTTPMethods } from 'fastify'
import { members, organizations, users, withOrg, type Db, type OrgTx } from '@cfo/db/platform'
import { can, NEVER_DURING_SUPPORT, type Entitlements, type FeatureKey, type PermissionKey } from '@cfo/entitlements'
import type { Auth } from '../auth'
import { writeAudit } from '../audit'
import { loadEntitlements } from './entitlements'
import { permissionsFor } from './permissionEdits'
import { forbidden, HttpError, notFound } from './errors'
import { readSession, type SessionUser } from './session'

/**
 * EVERY WORKSPACE ROUTE IS DECLARED THROUGH orgRoute.
 *
 * It owns the whole of tenancy rule 3, in this order:
 *
 *   1. Who is asking (session; a support-access visit must be open).
 *   2. Which workspace: the :orgSlug in the URL.
 *   3. Are they a member? If not, 404, exactly as if the workspace did not exist.
 *      A support-access visit only ever reaches the one workspace it was opened for.
 *   4. Owners without two-step verification are stopped (code two_factor_required),
 *      where the deployment requires two-step (always in production).
 *   5. What the plan allows (feature), then what the role allows (permission):
 *      the role as this workspace has adjusted it, plus the person's extras
 *      (permissionEdits.ts, the only place permissions are worked out).
 *   6. withOrg(orgId, userId, ...) and the handler, inside that transaction.
 *
 * Handlers receive `ctx.tx` and never a database handle, so there is no way
 * for a workspace route to query outside withOrg (and eslint.config.js stops
 * module code importing one). Every route registered here is also recorded in
 * ORG_ROUTES, which the isolation suite walks to call each one as another
 * workspace.
 */

export interface OrgRow {
  id: string
  slug: string
  name: string
  /** As stored; use workspaceCodeOf() for the code to show. */
  shortCode: string | null
  timeZone: string
  allowSupportAccess: boolean
  logoKey: string | null
  isInternal: boolean
}

export interface OrgCtx {
  tx: OrgTx
  org: OrgRow
  user: SessionUser
  member: { id: string; role: string }
  permissions: PermissionKey[]
  entitlements: Entitlements
  /** The platform admin behind a support-access visit, or null. */
  impersonatorId: string | null
  needsTwoFactor: boolean
  can(permission: PermissionKey): boolean
  audit(e: { action: string; entity: string; entityId?: string | null; before?: unknown; after?: unknown }): Promise<void>
}

export interface OrgRouteDeps {
  db: Db
  auth: Auth
  production: boolean
  /** Owners must have two-step on. config.requireTwoFactor; always true in production. */
  requireTwoFactor: boolean
}

export interface OrgRouteOptions<P = unknown> {
  method: HTTPMethods
  /** Relative to /api/o/:orgSlug, e.g. '/notes/:noteId'. */
  url: string
  /** The plan must include this feature. */
  feature?: FeatureKey
  /** The person must hold this permission (or any of these). */
  permission?: PermissionKey | PermissionKey[]
  /** The context route, which must answer even before an owner sets up two-step. */
  allowWithoutTwoFactor?: boolean
  /** Runs BEFORE the transaction opens, e.g. to read an upload, so no connection is held while bytes arrive. */
  prepare?: (req: FastifyRequest) => Promise<P>
  /** A write that changes nothing worth recording (none yet). Must say why. */
  noAuditBecause?: string
  handler: (ctx: OrgCtx, req: FastifyRequest, reply: FastifyReply, prepared: P) => Promise<unknown>
}

export interface RegisteredOrgRoute {
  method: HTTPMethods
  url: string
  fullUrl: string
  params: string[]
}

export const ORG_PREFIX = '/api/o/:orgSlug'

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

export function createOrgRouter(app: FastifyInstance, deps: OrgRouteDeps) {
  const registry: RegisteredOrgRoute[] = []

  async function resolve(req: FastifyRequest, opts: OrgRouteOptions<unknown>) {
    const session = await readSession(deps, req)
    if (!session) throw new HttpError(401, 'unauthorized', 'Please sign in.')
    const slug = (req.params as { orgSlug?: string }).orgSlug ?? ''
    const [org] = await deps.db
      .select({
        id: organizations.id,
        slug: organizations.slug,
        name: organizations.name,
        shortCode: organizations.shortCode,
        timeZone: organizations.timeZone,
        allowSupportAccess: organizations.allowSupportAccess,
        logoKey: organizations.logoKey,
        isInternal: organizations.isInternal
      })
      .from(organizations)
      .where(eq(organizations.slug, slug))
      .limit(1)
    if (!org) throw notFound('That workspace')
    if (session.support && session.support.orgId !== org.id) throw notFound('That workspace')
    if (session.support && !org.allowSupportAccess) throw forbidden('This workspace has turned support access off.', 'support_access_off')

    const [member] = await deps.db
      .select({ id: members.id, role: members.role })
      .from(members)
      .where(and(eq(members.organizationId, org.id), eq(members.userId, session.user.id)))
      .limit(1)
    if (!member) throw notFound('That workspace')

    const impersonatorId = session.support?.adminUserId ?? null
    const needsTwoFactor = deps.requireTwoFactor && member.role === 'owner' && !session.user.twoFactorEnabled && !impersonatorId
    if (needsTwoFactor && !opts.allowWithoutTwoFactor) {
      throw forbidden('Workspace owners need two-step verification. Set it up to continue.', 'two_factor_required')
    }

    const entitlements = await loadEntitlements(deps.db, org)
    if (opts.feature && !can(entitlements, opts.feature)) {
      throw new HttpError(403, 'not_in_plan', 'That is not included in this workspace’s plan.', { feature: opts.feature })
    }
    // The role as this workspace has adjusted it, plus the person's extras (roles editor).
    const permissions = await permissionsFor(deps.db, { orgId: org.id, member, entitlements, supportAccess: !!impersonatorId })
    if (opts.permission) {
      const needed = Array.isArray(opts.permission) ? opts.permission : [opts.permission]
      if (!needed.some((p) => permissions.includes(p))) {
        if (impersonatorId && needed.every((p) => NEVER_DURING_SUPPORT.includes(p))) {
          throw forbidden('Support access cannot do that. It is for the workspace’s own people.', 'in_support_access')
        }
        throw forbidden()
      }
    }
    return { session, org, member, entitlements, permissions, impersonatorId, needsTwoFactor }
  }

  function touch(orgId: string, userId: string): void {
    // Best effort, outside the request's transaction: "last active" for the
    // admin console and "last workspace" for the next sign-in.
    const now = new Date()
    void deps.db
      .update(organizations)
      .set({ lastActiveAt: now })
      .where(eq(organizations.id, orgId))
      .then(() => deps.db.update(users).set({ lastOrgId: orgId, lastSeenAt: now }).where(eq(users.id, userId)))
      .catch(() => undefined)
  }

  function route<P = undefined>(opts: OrgRouteOptions<P>): void {
    const fullUrl = ORG_PREFIX + (opts.url === '/' ? '' : opts.url)
    const params = [...fullUrl.matchAll(/:([A-Za-z0-9_]+)/g)].map((m) => m[1]!).filter((p) => p !== 'orgSlug')
    registry.push({ method: opts.method, url: opts.url, fullUrl, params })
    const isWrite = WRITE_METHODS.has(opts.method)

    app.route({
      method: opts.method,
      url: fullUrl,
      handler: async (req, reply) => {
        const r = await resolve(req, opts as OrgRouteOptions<unknown>)
        const prepared = opts.prepare ? await opts.prepare(req) : (undefined as P)
        let audited = 0
        const result = await withOrg(deps.db, { orgId: r.org.id, userId: r.session.user.id, impersonatorId: r.impersonatorId }, async (tx) => {
          const ctx: OrgCtx = {
            tx,
            org: r.org,
            user: r.session.user,
            member: r.member,
            permissions: r.permissions,
            entitlements: r.entitlements,
            impersonatorId: r.impersonatorId,
            needsTwoFactor: r.needsTwoFactor,
            can: (p) => r.permissions.includes(p),
            audit: async (e) => {
              audited++
              await writeAudit(tx, {
                orgId: r.org.id,
                userId: r.session.user.id,
                impersonatorId: r.impersonatorId,
                ip: req.ip,
                ...e
              })
            }
          }
          const out = await opts.handler(ctx, req, reply, prepared)
          if (isWrite && audited === 0 && !opts.noAuditBecause && reply.statusCode < 400) {
            const msg = `${opts.method} ${fullUrl} changed data without writing the audit log`
            if (!deps.production) throw new Error(msg)
            req.log.error(msg)
          }
          return out
        })
        // A support visit is not the customer being active.
        if (!r.impersonatorId) touch(r.org.id, r.session.user.id)
        return result
      }
    })
  }

  return { route, registry }
}

export type OrgRouter = ReturnType<typeof createOrgRouter>
