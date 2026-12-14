import { and, count, eq, gt } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { isThemeKey, isValidTimeZone, mayCreateWorkspace, normalizeWorkspaceCode, slugProblem, THEME_KEYS, workspaceCodeFromName, workspaceCodeOf, workspaceCodeProblem } from '@cfo/domain'
import { invitations, members, organizations, subscriptions, users, type Db } from '@cfo/db/platform'
import { isRoleKey, limit, ROLES } from '@cfo/entitlements'
import type { Auth } from '../auth'
import { writeAudit } from '../audit'
import { loadEntitlements } from '../platform/entitlements'
import { badRequest, conflict, forbidden, notFound } from '../platform/errors'
import { requireSession, readSession } from '../platform/session'
import { parse } from '../platform/validate'

/**
 * Routes about a PERSON rather than one workspace: who am I, which workspaces
 * do I belong to, make me a new one, and the invitation link. Platform code:
 * these touch platform tables directly and never a business table.
 */

/** An optional workspace code ("DB"); blank means "from the name". */
export const workspaceCodeField = z
  .string()
  .optional()
  .transform((v) => (v ? normalizeWorkspaceCode(v) : undefined))
  .refine((v) => v === undefined || !workspaceCodeProblem(v), 'Use 2 to 6 letters or digits, like DB.')

export const createWorkspaceBody = z.object({
  name: z.string().trim().min(2).max(80),
  shortCode: workspaceCodeField,
  slug: z.string().trim().toLowerCase(),
  timeZone: z.string().refine(isValidTimeZone, 'Choose a real time zone')
})

const preferencesBody = z.object({ theme: z.enum(THEME_KEYS).nullable() })

/** Insert a workspace, its subscription row and (optionally) its owner, in one transaction. */
export async function insertWorkspace(
  db: Db,
  input: { name: string; shortCode?: string; slug: string; timeZone: string; plan?: string; status?: string; ownerUserId?: string | null; isInternal?: boolean }
): Promise<{ id: string; slug: string }> {
  const problem = slugProblem(input.slug)
  if (problem) throw badRequest(problem, 'bad_slug', { field: 'slug' })
  return db.transaction(async (tx) => {
    const taken = await tx.select({ id: organizations.id }).from(organizations).where(eq(organizations.slug, input.slug)).limit(1)
    if (taken.length) throw conflict('That short name is taken. Try another.', 'slug_taken')
    const [org] = await tx
      .insert(organizations)
      .values({
        name: input.name,
        shortCode: input.shortCode ?? workspaceCodeFromName(input.name),
        slug: input.slug,
        timeZone: input.timeZone,
        isInternal: input.isInternal ?? false
      })
      .returning({ id: organizations.id, slug: organizations.slug })
    await tx.insert(subscriptions).values({ orgId: org!.id, plan: input.plan ?? 'break_desk', status: input.status ?? 'trialing' })
    if (input.ownerUserId) await tx.insert(members).values({ organizationId: org!.id, userId: input.ownerUserId, role: 'owner' })
    return org!
  })
}

export function registerWorkspaceRoutes(app: FastifyInstance, deps: { db: Db; auth: Auth }): void {
  const { db } = deps

  /** Everything the shell needs before it can draw: the person, their workspaces, any support visit. */
  app.get('/api/me', async (req) => {
    const s = await readSession(deps, req)
    if (!s) return { user: null }
    const rows = await db
      .select({ id: organizations.id, slug: organizations.slug, name: organizations.name, shortCode: organizations.shortCode, role: members.role })
      .from(members)
      .innerJoin(organizations, eq(organizations.id, members.organizationId))
      .where(eq(members.userId, s.user.id))
      .orderBy(organizations.name)
    const all = rows.map((w) => ({ ...w, shortCode: workspaceCodeOf(w) }))
    const workspaces = s.support ? all.filter((w) => w.id === s.support!.orgId) : all
    const [me] = await db.select({ lastOrgId: users.lastOrgId, theme: users.theme }).from(users).where(eq(users.id, s.user.id)).limit(1)
    const last = workspaces.find((w) => w.id === me?.lastOrgId) ?? workspaces[0] ?? null
    const pending = s.support
      ? []
      : await db
          .select({ id: invitations.id, orgName: organizations.name, role: invitations.role })
          .from(invitations)
          .innerJoin(organizations, eq(organizations.id, invitations.organizationId))
          .where(and(eq(invitations.email, s.user.email.toLowerCase()), eq(invitations.status, 'pending'), gt(invitations.expiresAt, new Date())))
    return {
      user: {
        id: s.user.id,
        name: s.user.name,
        email: s.user.email,
        twoFactorEnabled: !!s.user.twoFactorEnabled,
        isPlatformAdmin: s.user.role === 'admin' && !s.support,
        theme: isThemeKey(me?.theme) ? me.theme : null
      },
      canCreateWorkspace: !s.support && mayCreateWorkspace({ isPlatformAdmin: s.user.role === 'admin', roles: rows.map((w) => w.role) }),
      workspaces,
      lastWorkspaceSlug: last?.slug ?? null,
      pendingInvitations: pending,
      support: s.support
        ? {
            adminName: s.support.adminName,
            targetName: s.user.name,
            endsAt: s.support.expiresAt.toISOString(),
            orgSlug: workspaces[0]?.slug ?? null,
            reason: s.support.reason
          }
        : null
    }
  })

  /**
   * My own preferences: today, the colour scheme. Personal, so a support-access
   * visit may not change it (the customer's screen is theirs).
   */
  app.patch('/api/me/preferences', async (req) => {
    const s = await requireSession(deps, req)
    if (s.support) throw forbidden('Support access cannot change this person’s preferences.', 'in_support_access')
    const body = parse(preferencesBody, req.body)
    const [before] = await db.select({ theme: users.theme }).from(users).where(eq(users.id, s.user.id)).limit(1)
    await db.transaction(async (tx) => {
      await tx.update(users).set({ theme: body.theme }).where(eq(users.id, s.user.id))
      await writeAudit(tx, { orgId: null, userId: s.user.id, action: 'user.preferences.update', entity: 'user', entityId: s.user.id, before: before ?? null, after: body, ip: req.ip })
    })
    return { ok: true, theme: body.theme }
  })

  /** Self-serve: a signed-in person makes a workspace and becomes its owner. */
  app.post('/api/workspaces', async (req) => {
    const s = await requireSession(deps, req)
    if (s.support) throw forbidden('Support access cannot create workspaces.', 'in_support_access')
    const mine = await db.select({ role: members.role }).from(members).where(eq(members.userId, s.user.id))
    if (!mayCreateWorkspace({ isPlatformAdmin: s.user.role === 'admin', roles: mine.map((m) => m.role) })) {
      throw forbidden('Only a workspace owner can create a new workspace. Ask the owner of your workspace.', 'cannot_create_workspace')
    }
    const body = parse(createWorkspaceBody, req.body)
    const org = await insertWorkspace(db, { ...body, ownerUserId: s.user.id })
    await writeAudit(db, { orgId: org.id, userId: s.user.id, action: 'workspace.create', entity: 'organization', entityId: org.id, after: body, ip: req.ip })
    await db.update(users).set({ lastOrgId: org.id }).where(eq(users.id, s.user.id))
    return { id: org.id, slug: org.slug }
  })

  /** Is a short name free? For the create-workspace form. */
  app.get('/api/workspaces/slug-available', async (req) => {
    await requireSession(deps, req)
    const slug = String((req.query as { slug?: string }).slug ?? '').toLowerCase()
    const problem = slugProblem(slug)
    if (problem) return { available: false, reason: problem }
    const taken = await db.select({ id: organizations.id }).from(organizations).where(eq(organizations.slug, slug)).limit(1)
    return taken.length ? { available: false, reason: 'That short name is taken.' } : { available: true }
  })

  /** What an invitation link is for. Public: the id is the secret, and it only went to the invited mailbox. */
  app.get<{ Params: { id: string } }>('/api/invitations/:id', async (req) => {
    const inv = await findInvitation(db, req.params.id)
    if (!inv) throw notFound('That invitation')
    const [hasAccount] = await db.select({ id: users.id }).from(users).where(eq(users.email, inv.email)).limit(1)
    return {
      id: inv.id,
      email: inv.email,
      orgName: inv.orgName,
      orgSlug: inv.orgSlug,
      role: inv.role,
      roleLabel: isRoleKey(inv.role) ? ROLES[inv.role].label : inv.role,
      inviterName: inv.inviterName,
      status: inv.expiresAt < new Date() && inv.status === 'pending' ? 'expired' : inv.status,
      hasAccount: !!hasAccount
    }
  })

  /** Accept: the signed-in person must be the invited address. Makes the membership. */
  app.post<{ Params: { id: string } }>('/api/invitations/:id/accept', async (req) => {
    const s = await requireSession(deps, req)
    if (s.support) throw forbidden('Support access cannot accept invitations.', 'in_support_access')
    const inv = await findInvitation(db, req.params.id)
    if (!inv) throw notFound('That invitation')
    if (inv.status !== 'pending') throw conflict('That invitation has already been used or cancelled.', 'invitation_used')
    if (inv.expiresAt < new Date()) throw conflict('That invitation has expired. Ask for a new one.', 'invitation_expired')
    if (inv.email !== s.user.email.toLowerCase()) {
      throw forbidden(`This invitation is for ${inv.email}. Sign in with that address to accept it.`, 'wrong_account')
    }
    const role = isRoleKey(inv.role) ? inv.role : 'packer'
    await db.transaction(async (tx) => {
      const existing = await tx
        .select({ id: members.id })
        .from(members)
        .where(and(eq(members.organizationId, inv.orgId), eq(members.userId, s.user.id)))
        .limit(1)
      if (!existing.length) {
        const [orgRow] = await tx.select({ id: organizations.id, isInternal: organizations.isInternal }).from(organizations).where(eq(organizations.id, inv.orgId))
        const ent = await loadEntitlements(tx, orgRow!)
        const max = limit(ent, 'users')
        const [{ n }] = (await tx.select({ n: count() }).from(members).where(eq(members.organizationId, inv.orgId))) as [{ n: number }]
        if (max !== null && n + 1 > max) {
          throw conflict(`This workspace has used all ${max} of its user places. Ask its owner to add more.`, 'seat_limit')
        }
        await tx.insert(members).values({ organizationId: inv.orgId, userId: s.user.id, role })
      }
      await tx.update(invitations).set({ status: 'accepted' }).where(eq(invitations.id, inv.id))
      // Following the emailed link proves the mailbox.
      await tx.update(users).set({ emailVerified: true, lastOrgId: inv.orgId }).where(eq(users.id, s.user.id))
      await writeAudit(tx, {
        orgId: inv.orgId,
        userId: s.user.id,
        action: 'invitation.accept',
        entity: 'invitation',
        entityId: inv.id,
        after: { role, email: inv.email },
        ip: req.ip
      })
    })
    return { orgSlug: inv.orgSlug }
  })
}

async function findInvitation(db: Db, id: string) {
  if (!z.uuid().safeParse(id).success) return null
  const [row] = await db
    .select({
      id: invitations.id,
      email: invitations.email,
      role: invitations.role,
      status: invitations.status,
      expiresAt: invitations.expiresAt,
      orgId: organizations.id,
      orgName: organizations.name,
      orgSlug: organizations.slug,
      inviterName: users.name
    })
    .from(invitations)
    .innerJoin(organizations, eq(organizations.id, invitations.organizationId))
    .innerJoin(users, eq(users.id, invitations.inviterId))
    .where(eq(invitations.id, id))
    .limit(1)
  return row ? { ...row, email: row.email.toLowerCase(), role: row.role ?? 'packer' } : null
}
