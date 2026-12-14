import { and, count, desc, eq, gt, ilike, lt, or, sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { isValidTimeZone } from '@cfo/domain'
import {
  auditLog,
  clientProfiles,
  clientTasks,
  entitlementOverrides,
  invitations,
  members,
  organizations,
  releaseFlags,
  subscriptions,
  supportSessions,
  users,
  type Db
} from '@cfo/db/platform'
import {
  ADD_ON_KEYS,
  FEATURE_KEYS,
  FEATURES,
  isFeatureKey,
  isLimitKey,
  LIMITS,
  PLAN_KEYS,
  PLANS,
  RELEASE_MODES,
  ROLES,
  isRoleKey
} from '@cfo/entitlements'
import type { Auth } from '../../auth'
import { writeAudit } from '../../audit'
import type { Mailer } from '../../mail'
import { ownerInviteEmail } from '../../mail/templates'
import { loadEntitlements } from '../../platform/entitlements'
import { badRequest, conflict, notFound } from '../../platform/errors'
import { requirePlatformAdmin } from '../../platform/session'
import { parse, uuidOrNil } from '../../platform/validate'
import { insertWorkspace, workspaceCodeField } from '../workspaces'
import { inviteUrl } from '../org/members'
import { registerSupportStart } from './support'
import { registerCrmRoutes } from './crm'

/**
 * THE ADMIN CONSOLE API: where Card Front Office runs the business.
 *
 * Platform admins only (user.role = 'admin' with two-step on), checked on every
 * route by requirePlatformAdmin, which answers 404 to everyone else. Every
 * write is in the audit log under the admin's name.
 */

const STATUS = ['trialing', 'active', 'past_due', 'read_only', 'locked', 'canceled'] as const

const createBody = z.object({
  name: z.string().trim().min(2).max(80),
  shortCode: workspaceCodeField,
  slug: z.string().trim().toLowerCase(),
  timeZone: z.string().refine(isValidTimeZone, 'Choose a real time zone'),
  plan: z.enum(PLAN_KEYS),
  /** Who owns it: "invite" emails ownerEmail an invitation; "me" makes the admin the owner at once (a demo or test workspace). */
  owner: z.enum(['invite', 'me']).default('invite'),
  ownerEmail: z
    .email()
    .transform((e) => e.trim().toLowerCase())
    .optional(),
  /** Optional free period, in days, e.g. 60 for a design partner. */
  freeDays: z.number().int().min(1).max(365).optional(),
  isInternal: z.boolean().optional()
}).superRefine((b, ctx) => {
  if (b.owner === 'invite' && !b.ownerEmail) ctx.addIssue({ code: 'custom', path: ['ownerEmail'], message: "Enter the owner's email" })
})

const updateBody = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  plan: z.enum(PLAN_KEYS).optional(),
  status: z.enum(STATUS).optional(),
  addOns: z
    .object({ website: z.boolean().optional(), pricing: z.boolean().optional(), extra_users: z.number().int().min(0).max(500).optional() })
    .optional(),
  adminNotes: z.string().max(5000).nullable().optional(),
  isInternal: z.boolean().optional()
})

const overrideBody = z
  .object({
    kind: z.enum(['plan', 'feature', 'limit']),
    key: z.string().optional(),
    enabled: z.boolean().optional(),
    limitValue: z.number().int().min(0).nullable().optional(),
    plan: z.enum(PLAN_KEYS).optional(),
    reason: z.string().trim().min(5, 'Say why, in a few words').max(500),
    expiresAt: z.iso.datetime({ offset: true }).nullable().optional()
  })
  .superRefine((o, ctx) => {
    if (o.kind === 'plan' && !o.plan) ctx.addIssue({ code: 'custom', path: ['plan'], message: 'Choose a plan' })
    if (o.kind === 'feature' && (!isFeatureKey(o.key) || typeof o.enabled !== 'boolean'))
      ctx.addIssue({ code: 'custom', path: ['key'], message: 'Choose a feature and on or off' })
    if (o.kind === 'limit' && (!isLimitKey(o.key) || o.limitValue === undefined))
      ctx.addIssue({ code: 'custom', path: ['key'], message: 'Choose a limit and a number (or unlimited)' })
    if (o.expiresAt && new Date(o.expiresAt).getTime() <= Date.now()) ctx.addIssue({ code: 'custom', path: ['expiresAt'], message: 'End date must be in the future' })
  })

const flagBody = z.object({
  mode: z.enum(RELEASE_MODES as unknown as ['off', 'internal', 'allowlist', 'everyone']),
  allowlist: z.array(z.uuid()).max(500).default([]),
  note: z.string().max(500).nullable().optional()
})

export function registerAdminRoutes(
  app: FastifyInstance,
  deps: { db: Db; auth: Auth; mailer: Mailer; baseURL: string; appEnv: string; platformTimeZone: string; requireTwoFactor: boolean; version: string }
): void {
  const { db } = deps
  const admin = (req: Parameters<typeof requirePlatformAdmin>[1]) => requirePlatformAdmin(deps, req)

  app.get('/api/admin/overview', async (req) => {
    const s = await admin(req)
    return {
      me: { id: s.user.id, name: s.user.name },
      environment: deps.appEnv,
      version: deps.version,
      requireTwoFactor: deps.requireTwoFactor,
      plans: PLAN_KEYS.map((k) => PLANS[k]),
      addOns: ADD_ON_KEYS,
      features: FEATURE_KEYS.map((k) => ({ key: k, label: FEATURES[k].label, module: FEATURES[k].module })),
      limits: Object.values(LIMITS).map((l) => ({ key: l.key, label: l.label, toConfirm: l.toConfirm })),
      releaseModes: RELEASE_MODES,
      statuses: STATUS,
      mail: deps.mailer.kind
    }
  })

  app.get('/api/admin/workspaces', async (req) => {
    await admin(req)
    const q = String((req.query as { q?: string }).q ?? '').trim()
    const where = q ? or(ilike(organizations.name, `%${q}%`), ilike(organizations.slug, `%${q}%`)) : undefined
    const rows = await db
      .select({
        id: organizations.id,
        name: organizations.name,
        slug: organizations.slug,
        createdAt: organizations.createdAt,
        lastActiveAt: organizations.lastActiveAt,
        isInternal: organizations.isInternal,
        allowSupportAccess: organizations.allowSupportAccess,
        plan: subscriptions.plan,
        status: subscriptions.status,
        currentPeriodEnd: subscriptions.currentPeriodEnd,
        members: sql<number>`(select count(*)::int from ${members} m where m.organization_id = ${organizations.id})`,
        pendingInvites: sql<number>`(select count(*)::int from ${invitations} i where i.organization_id = ${organizations.id} and i.status = 'pending' and i.expires_at > now())`,
        activeOverrides: sql<number>`(select count(*)::int from ${entitlementOverrides} o where o.org_id = ${organizations.id} and o.revoked_at is null and (o.expires_at is null or o.expires_at > now()))`,
        stage: clientProfiles.stage,
        monthlyPriceCents: clientProfiles.monthlyPriceCents,
        tags: clientProfiles.tags,
        ownerName: sql<string | null>`(select u.name from ${users} u where u.id = ${clientProfiles.ownerUserId})`,
        openTasks: sql<number>`(select count(*)::int from ${clientTasks} t where t.org_id = ${organizations.id} and t.done_at is null)`,
        nextDue: sql<string | null>`(select min(t.due_date)::text from ${clientTasks} t where t.org_id = ${organizations.id} and t.done_at is null)`
      })
      .from(organizations)
      .leftJoin(subscriptions, eq(subscriptions.orgId, organizations.id))
      .leftJoin(clientProfiles, eq(clientProfiles.orgId, organizations.id))
      .where(where)
      .orderBy(desc(organizations.createdAt))
      .limit(500)
    const weekAgo = Date.now() - 7 * 86400_000
    return rows.map((r) => ({
      ...r,
      stage: r.stage ?? 'onboarding',
      tags: r.tags ?? [],
      flags: {
        // From the last sign-in, or from creation if nobody has signed in yet.
        noLoginIn7Days: (r.lastActiveAt ?? r.createdAt).getTime() < weekAgo,
        paymentFailing: r.status === 'past_due' || r.status === 'read_only' || r.status === 'locked'
      }
    }))
  })

  /**
   * White-glove: make a workspace for a customer and email its owner an
   * invitation. Or, with owner "me", a workspace the admin owns from the
   * start: a demo to show prospects, or a place to try the app as a client.
   */
  app.post('/api/admin/workspaces', async (req) => {
    const s = await admin(req)
    const body = parse(createBody, req.body)
    const org = await insertWorkspace(db, {
      name: body.name,
      shortCode: body.shortCode,
      slug: body.slug,
      timeZone: body.timeZone,
      plan: body.plan,
      status: body.freeDays ? 'trialing' : 'active',
      isInternal: body.isInternal ?? false,
      ownerUserId: body.owner === 'me' ? s.user.id : null
    })
    if (body.freeDays) {
      await db.update(subscriptions).set({ currentPeriodEnd: new Date(Date.now() + body.freeDays * 86400_000) }).where(eq(subscriptions.orgId, org.id))
    }
    if (body.owner === 'me') {
      await writeAudit(db, { orgId: org.id, userId: s.user.id, action: 'admin.workspace.create', entity: 'organization', entityId: org.id, after: body, ip: req.ip })
      await db.update(users).set({ lastOrgId: org.id }).where(eq(users.id, s.user.id))
      return { id: org.id, slug: org.slug, inviteUrl: null }
    }
    const ownerEmail = body.ownerEmail!
    const [inv] = await db
      .insert(invitations)
      .values({ organizationId: org.id, email: ownerEmail, role: 'owner', status: 'pending', inviterId: s.user.id, expiresAt: new Date(Date.now() + 7 * 86400_000) })
      .returning({ id: invitations.id })
    await writeAudit(db, { orgId: org.id, userId: s.user.id, action: 'admin.workspace.create', entity: 'organization', entityId: org.id, after: body, ip: req.ip })
    const url = inviteUrl(deps.baseURL, inv!.id)
    await deps.mailer.send(ownerInviteEmail({ to: ownerEmail, orgName: body.name, url }))
    return { id: org.id, slug: org.slug, inviteUrl: url }
  })

  app.get<{ Params: { orgId: string } }>('/api/admin/workspaces/:orgId', async (req) => {
    await admin(req)
    const orgId = uuidOrNil(req.params.orgId)
    const [org] = await db.select().from(organizations).where(eq(organizations.id, orgId))
    if (!org) throw notFound('That workspace')
    const [sub] = await db.select().from(subscriptions).where(eq(subscriptions.orgId, orgId))
    const ent = await loadEntitlements(db, org)
    const overrides = await db.select().from(entitlementOverrides).where(eq(entitlementOverrides.orgId, orgId)).orderBy(desc(entitlementOverrides.createdAt))
    const people = await db
      .select({ memberId: members.id, userId: users.id, name: users.name, email: users.email, role: members.role, twoFactorEnabled: users.twoFactorEnabled, lastSeenAt: users.lastSeenAt })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(eq(members.organizationId, orgId))
      .orderBy(users.name)
    const invites = await db
      .select({ id: invitations.id, email: invitations.email, role: invitations.role, expiresAt: invitations.expiresAt })
      .from(invitations)
      .where(and(eq(invitations.organizationId, orgId), eq(invitations.status, 'pending')))
    const visits = await db
      .select({
        id: supportSessions.id,
        reason: supportSessions.reason,
        startedAt: supportSessions.startedAt,
        expiresAt: supportSessions.expiresAt,
        endedAt: supportSessions.endedAt,
        endReason: supportSessions.endReason,
        adminName: users.name
      })
      .from(supportSessions)
      .innerJoin(users, eq(users.id, supportSessions.adminUserId))
      .where(eq(supportSessions.orgId, orgId))
      .orderBy(desc(supportSessions.startedAt))
      .limit(20)
    const [{ n: errors }] = (await db
      .select({ n: count() })
      .from(auditLog)
      .where(and(eq(auditLog.orgId, orgId), ilike(auditLog.action, '%.error'), gt(auditLog.createdAt, new Date(Date.now() - 7 * 86400_000))))) as [{ n: number }]
    return {
      org: { ...org },
      subscription: sub ?? null,
      entitlements: ent,
      overrides,
      members: people.map((p) => ({ ...p, roleLabel: isRoleKey(p.role) ? ROLES[p.role].label : p.role })),
      invitations: invites.map((i) => ({ ...i, url: inviteUrl(deps.baseURL, i.id) })),
      supportSessions: visits,
      usage: { users: people.length + invites.length, usersLimit: ent.limits.users.value },
      recentErrors: errors,
      // Connections (QuickBooks, Whatnot) arrive in later phases.
      connections: []
    }
  })

  app.patch<{ Params: { orgId: string } }>('/api/admin/workspaces/:orgId', async (req) => {
    const s = await admin(req)
    const orgId = uuidOrNil(req.params.orgId)
    const body = parse(updateBody, req.body)
    await db.transaction(async (tx) => {
      const [org] = await tx.select().from(organizations).where(eq(organizations.id, orgId))
      if (!org) throw notFound('That workspace')
      const [sub] = await tx.select().from(subscriptions).where(eq(subscriptions.orgId, orgId))
      const before = { name: org.name, adminNotes: org.adminNotes, isInternal: org.isInternal, plan: sub?.plan, status: sub?.status, addOns: sub?.addOns }
      const orgPatch: Partial<typeof organizations.$inferInsert> = {}
      if (body.name !== undefined) orgPatch.name = body.name
      if (body.adminNotes !== undefined) orgPatch.adminNotes = body.adminNotes
      if (body.isInternal !== undefined) orgPatch.isInternal = body.isInternal
      if (Object.keys(orgPatch).length) await tx.update(organizations).set(orgPatch).where(eq(organizations.id, orgId))
      const subPatch: Partial<typeof subscriptions.$inferInsert> = {}
      if (body.plan) subPatch.plan = body.plan
      if (body.status) subPatch.status = body.status
      if (body.addOns) subPatch.addOns = { ...((sub?.addOns as object) ?? {}), ...body.addOns }
      if (Object.keys(subPatch).length) {
        if (sub) await tx.update(subscriptions).set(subPatch).where(eq(subscriptions.orgId, orgId))
        else await tx.insert(subscriptions).values({ orgId, ...subPatch })
      }
      await writeAudit(tx, { orgId, userId: s.user.id, action: 'admin.workspace.update', entity: 'organization', entityId: orgId, before, after: body, ip: req.ip })
    })
    return { ok: true }
  })

  app.post<{ Params: { orgId: string } }>('/api/admin/workspaces/:orgId/overrides', async (req) => {
    const s = await admin(req)
    const orgId = uuidOrNil(req.params.orgId)
    const body = parse(overrideBody, req.body)
    const [org] = await db.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, orgId))
    if (!org) throw notFound('That workspace')
    const [o] = await db
      .insert(entitlementOverrides)
      .values({
        orgId,
        kind: body.kind,
        key: body.kind === 'plan' ? null : (body.key ?? null),
        enabled: body.kind === 'feature' ? (body.enabled ?? null) : null,
        limitValue: body.kind === 'limit' ? (body.limitValue ?? null) : null,
        plan: body.kind === 'plan' ? (body.plan ?? null) : null,
        reason: body.reason,
        expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
        createdBy: s.user.id
      })
      .returning()
    await writeAudit(db, { orgId, userId: s.user.id, action: 'admin.override.create', entity: 'entitlement_override', entityId: o!.id, after: body, ip: req.ip })
    return o
  })

  app.delete<{ Params: { orgId: string; overrideId: string } }>('/api/admin/workspaces/:orgId/overrides/:overrideId', async (req) => {
    const s = await admin(req)
    const orgId = uuidOrNil(req.params.orgId)
    const [o] = await db
      .select()
      .from(entitlementOverrides)
      .where(and(eq(entitlementOverrides.id, uuidOrNil(req.params.overrideId)), eq(entitlementOverrides.orgId, orgId)))
    if (!o) throw notFound('That override')
    if (o.revokedAt) throw conflict('That override has already been ended.')
    await db.update(entitlementOverrides).set({ revokedAt: new Date(), revokedBy: s.user.id }).where(eq(entitlementOverrides.id, o.id))
    await writeAudit(db, { orgId, userId: s.user.id, action: 'admin.override.revoke', entity: 'entitlement_override', entityId: o.id, before: o, ip: req.ip })
    return { ok: true }
  })

  app.get('/api/admin/audit', async (req) => {
    await admin(req)
    const q = parse(
      z.object({ orgId: z.uuid().optional(), action: z.string().max(80).optional(), before: z.iso.datetime({ offset: true }).optional(), limit: z.coerce.number().int().min(1).max(200).default(100) }),
      req.query
    )
    const conds = [
      q.orgId ? eq(auditLog.orgId, q.orgId) : undefined,
      q.action ? ilike(auditLog.action, `%${q.action}%`) : undefined,
      q.before ? lt(auditLog.createdAt, new Date(q.before)) : undefined
    ].filter(Boolean)
    const actor = sql<string | null>`(select u.name from ${users} u where u.id = ${auditLog.userId})`
    const impersonator = sql<string | null>`(select u.name from ${users} u where u.id = ${auditLog.impersonatorId})`
    const rows = await db
      .select({
        id: auditLog.id,
        createdAt: auditLog.createdAt,
        orgId: auditLog.orgId,
        orgName: organizations.name,
        userId: auditLog.userId,
        userName: actor,
        impersonatorId: auditLog.impersonatorId,
        impersonatorName: impersonator,
        action: auditLog.action,
        entity: auditLog.entity,
        entityId: auditLog.entityId,
        before: auditLog.before,
        after: auditLog.after,
        ip: auditLog.ip
      })
      .from(auditLog)
      .leftJoin(organizations, eq(organizations.id, auditLog.orgId))
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(auditLog.createdAt))
      .limit(q.limit)
    return rows
  })

  app.get('/api/admin/release-flags', async (req) => {
    await admin(req)
    return db.select().from(releaseFlags).orderBy(releaseFlags.feature)
  })

  app.put<{ Params: { feature: string } }>('/api/admin/release-flags/:feature', async (req) => {
    const s = await admin(req)
    if (!isFeatureKey(req.params.feature)) throw badRequest('Unknown feature.', 'unknown_feature')
    const body = parse(flagBody, req.body)
    const [before] = await db.select().from(releaseFlags).where(eq(releaseFlags.feature, req.params.feature))
    await db
      .insert(releaseFlags)
      .values({ feature: req.params.feature, mode: body.mode, allowlist: body.allowlist, note: body.note ?? null, updatedBy: s.user.id })
      .onConflictDoUpdate({ target: releaseFlags.feature, set: { mode: body.mode, allowlist: body.allowlist, note: body.note ?? null, updatedBy: s.user.id, updatedAt: new Date() } })
    await writeAudit(db, { orgId: null, userId: s.user.id, action: 'admin.release_flag.set', entity: 'release_flag', entityId: req.params.feature, before: before ?? null, after: body, ip: req.ip })
    return { ok: true }
  })

  app.delete<{ Params: { feature: string } }>('/api/admin/release-flags/:feature', async (req) => {
    const s = await admin(req)
    const [before] = await db.select().from(releaseFlags).where(eq(releaseFlags.feature, req.params.feature))
    if (!before) throw notFound('That switch')
    await db.delete(releaseFlags).where(eq(releaseFlags.feature, req.params.feature))
    await writeAudit(db, { orgId: null, userId: s.user.id, action: 'admin.release_flag.remove', entity: 'release_flag', entityId: req.params.feature, before, ip: req.ip })
    return { ok: true }
  })

  /** The dev mailbox, so invitations can be followed on staging without a real mail service. */
  app.get('/api/admin/outbox', async (req) => {
    await admin(req)
    return { kind: deps.mailer.kind, messages: deps.mailer.outbox?.() ?? [] }
  })

  registerSupportStart(app, deps)
  registerCrmRoutes(app, deps)
}
