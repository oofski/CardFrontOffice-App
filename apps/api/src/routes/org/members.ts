import { and, count, eq, gt, ne } from 'drizzle-orm'
import { z } from 'zod'
import { invitations, members, users } from '@cfo/db'
import { assignableRoles, isRoleKey, limit, ROLES, ROLE_KEYS, type RoleKey } from '@cfo/entitlements'
import type { Mailer } from '../../mail'
import { inviteEmail } from '../../mail/templates'
import type { OrgCtx, OrgRouter } from '../../platform/orgRoute'
import { badRequest, conflict, forbidden, notFound } from '../../platform/errors'
import { loadExtras } from '../../platform/permissionEdits'
import { parse, uuidOrNil } from '../../platform/validate'

/**
 * Members and invitations. Platform tables, so every query here names the
 * workspace explicitly (organization_id = ctx.org.id): row-level security does
 * not cover them, and the isolation suite calls every one of these as another
 * workspace to prove the filter is there.
 */

const INVITE_DAYS = 7

const inviteBody = z.object({
  email: z.email().transform((e) => e.trim().toLowerCase()),
  role: z.enum(ROLE_KEYS)
})

const roleBody = z.object({ role: z.enum(ROLE_KEYS) })

/** Members plus invitations still open: the number the user limit is measured against. */
async function seatsInUse(ctx: OrgCtx): Promise<number> {
  const [m] = (await ctx.tx.select({ n: count() }).from(members).where(eq(members.organizationId, ctx.org.id))) as [{ n: number }]
  const [i] = (await ctx.tx
    .select({ n: count() })
    .from(invitations)
    .where(and(eq(invitations.organizationId, ctx.org.id), eq(invitations.status, 'pending'), gt(invitations.expiresAt, new Date())))) as [{ n: number }]
  return m.n + i.n
}

export function inviteUrl(baseURL: string, id: string): string {
  return new URL(`/accept-invite/${id}`, baseURL).toString()
}

export function registerMemberRoutes(r: OrgRouter, deps: { mailer: Mailer; baseURL: string }): void {
  r.route({
    method: 'GET',
    url: '/members',
    permission: 'members.view',
    handler: async (ctx) => {
      const rows = await ctx.tx
        .select({ id: members.id, userId: users.id, name: users.name, email: users.email, role: members.role, joinedAt: members.createdAt, twoFactorEnabled: users.twoFactorEnabled })
        .from(members)
        .innerJoin(users, eq(users.id, members.userId))
        .where(eq(members.organizationId, ctx.org.id))
        .orderBy(users.name)
      const used = await seatsInUse(ctx)
      const extras = await loadExtras(ctx.tx, ctx.org.id)
      return {
        members: rows.map((m) => ({
          ...m,
          roleLabel: isRoleKey(m.role) ? ROLES[m.role].label : m.role,
          twoFactorEnabled: !!m.twoFactorEnabled,
          // Extra permissions on top of the role (roles editor); kept but switched off on a plan without it.
          extras: extras.get(m.id) ?? []
        })),
        seats: { used, limit: limit(ctx.entitlements, 'users') },
        assignableRoles: assignableRoles(ctx.member.role)
      }
    }
  })

  r.route({
    method: 'PATCH',
    url: '/members/:memberId',
    permission: 'members.manage',
    handler: async (ctx, req) => {
      const { memberId } = req.params as { memberId: string }
      const body = parse(roleBody, req.body)
      const target = await findMember(ctx, memberId)
      if (!assignableRoles(ctx.member.role).includes(body.role)) throw forbidden(`You cannot give someone the ${ROLES[body.role].label} role.`)
      if (target.role === 'owner' && ctx.member.role !== 'owner') throw forbidden('Only an owner can change an owner’s role.')
      if (target.role === 'owner' && body.role !== 'owner') await refuseIfLastOwner(ctx, target.id)
      await ctx.tx.update(members).set({ role: body.role }).where(and(eq(members.id, target.id), eq(members.organizationId, ctx.org.id)))
      await ctx.audit({ action: 'member.role.update', entity: 'member', entityId: target.id, before: { role: target.role }, after: { role: body.role } })
      return { ok: true }
    }
  })

  r.route({
    method: 'DELETE',
    url: '/members/:memberId',
    permission: 'members.manage',
    handler: async (ctx, req) => {
      const { memberId } = req.params as { memberId: string }
      const target = await findMember(ctx, memberId)
      if (target.role === 'owner' && ctx.member.role !== 'owner') throw forbidden('Only an owner can remove an owner.')
      if (target.role === 'owner') await refuseIfLastOwner(ctx, target.id)
      await ctx.tx.delete(members).where(and(eq(members.id, target.id), eq(members.organizationId, ctx.org.id)))
      await ctx.audit({ action: 'member.remove', entity: 'member', entityId: target.id, before: { userId: target.userId, role: target.role } })
      return { ok: true }
    }
  })

  r.route({
    method: 'GET',
    url: '/invitations',
    permission: 'members.view',
    handler: async (ctx) => {
      const rows = await ctx.tx
        .select({ id: invitations.id, email: invitations.email, role: invitations.role, status: invitations.status, expiresAt: invitations.expiresAt, createdAt: invitations.createdAt })
        .from(invitations)
        .where(and(eq(invitations.organizationId, ctx.org.id), eq(invitations.status, 'pending')))
        .orderBy(invitations.createdAt)
      const now = Date.now()
      return rows.map((i) => ({
        ...i,
        expired: i.expiresAt.getTime() < now,
        roleLabel: isRoleKey(i.role) ? ROLES[i.role].label : i.role,
        // Shown to owners and admins so an invite can be passed on by hand
        // (staging has no real email, and white-glove setups often want it).
        url: ctx.can('members.manage') ? inviteUrl(deps.baseURL, i.id) : null
      }))
    }
  })

  r.route({
    method: 'POST',
    url: '/invitations',
    permission: 'members.manage',
    handler: async (ctx, req) => {
      const body = parse(inviteBody, req.body)
      if (!assignableRoles(ctx.member.role).includes(body.role)) throw forbidden(`You cannot invite someone as ${ROLES[body.role].label}.`)
      const already = await ctx.tx
        .select({ id: members.id })
        .from(members)
        .innerJoin(users, eq(users.id, members.userId))
        .where(and(eq(members.organizationId, ctx.org.id), eq(users.email, body.email)))
        .limit(1)
      if (already.length) throw conflict('That person is already in this workspace.', 'already_member')

      // Re-inviting the same address replaces the open invitation instead of using a second place.
      await ctx.tx
        .update(invitations)
        .set({ status: 'canceled' })
        .where(and(eq(invitations.organizationId, ctx.org.id), eq(invitations.email, body.email), eq(invitations.status, 'pending')))

      const max = limit(ctx.entitlements, 'users')
      const used = await seatsInUse(ctx)
      if (max !== null && used + 1 > max) {
        throw conflict(
          `This workspace has used all ${max} of its user places (members plus open invitations). Remove someone or upgrade to add more.`,
          'seat_limit'
        )
      }
      const [inv] = await ctx.tx
        .insert(invitations)
        .values({
          organizationId: ctx.org.id,
          email: body.email,
          role: body.role,
          status: 'pending',
          inviterId: ctx.user.id,
          expiresAt: new Date(Date.now() + INVITE_DAYS * 86400_000)
        })
        .returning({ id: invitations.id })
      await ctx.audit({ action: 'invitation.create', entity: 'invitation', entityId: inv!.id, after: body })
      const url = inviteUrl(deps.baseURL, inv!.id)
      await deps.mailer.send(inviteEmail({ to: body.email, orgName: ctx.org.name, inviterName: ctx.user.name, roleLabel: ROLES[body.role as RoleKey].label, url }))
      return { id: inv!.id, url }
    }
  })

  r.route({
    method: 'DELETE',
    url: '/invitations/:invitationId',
    permission: 'members.manage',
    handler: async (ctx, req) => {
      const { invitationId } = req.params as { invitationId: string }
      const [inv] = await ctx.tx
        .select({ id: invitations.id, email: invitations.email, status: invitations.status })
        .from(invitations)
        .where(and(eq(invitations.id, uuidOrNil(invitationId)), eq(invitations.organizationId, ctx.org.id)))
      if (!inv) throw notFound('That invitation')
      if (inv.status !== 'pending') throw conflict('That invitation is no longer open.')
      await ctx.tx.update(invitations).set({ status: 'canceled' }).where(and(eq(invitations.id, inv.id), eq(invitations.organizationId, ctx.org.id)))
      await ctx.audit({ action: 'invitation.cancel', entity: 'invitation', entityId: inv.id, before: inv })
      return { ok: true }
    }
  })
}

async function findMember(ctx: OrgCtx, memberId: string) {
  const [m] = await ctx.tx
    .select({ id: members.id, userId: members.userId, role: members.role })
    .from(members)
    .where(and(eq(members.id, uuidOrNil(memberId)), eq(members.organizationId, ctx.org.id)))
  if (!m) throw notFound('That member')
  return m
}

async function refuseIfLastOwner(ctx: OrgCtx, memberId: string): Promise<void> {
  const [{ n }] = (await ctx.tx
    .select({ n: count() })
    .from(members)
    .where(and(eq(members.organizationId, ctx.org.id), eq(members.role, 'owner'), ne(members.id, memberId)))) as [{ n: number }]
  if (n === 0) throw badRequest('A workspace always needs an owner. Make someone else owner first.', 'last_owner')
}
