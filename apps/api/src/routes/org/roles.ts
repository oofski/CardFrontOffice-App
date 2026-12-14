import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { memberPermissions, members, rolePermissionChanges, users } from '@cfo/db'
import {
  can,
  cheapestPlanFor,
  countRoleChanges,
  editableRoles,
  PERMISSION_KEYS,
  planExtrasEdit,
  planRoleEdits,
  ROLE_EDITOR_FEATURE,
  ROLES,
  ROLE_KEYS,
  rolePermissionsWith,
  workspaceRoleMatrix,
  type EditRefusal,
  type PermissionKey
} from '@cfo/entitlements'
import type { OrgCtx, OrgRouter } from '../../platform/orgRoute'
import { HttpError, notFound } from '../../platform/errors'
import { loadRoleChanges } from '../../platform/permissionEdits'
import { parse, uuidOrNil } from '../../platform/validate'

/**
 * ROLES AND PER-PERSON EXTRAS (the roles editor, Team and up).
 *
 * Platform tables: every query names the workspace (org_id = ctx.org.id),
 * because row-level security does not cover them. The rules themselves live
 * in @cfo/entitlements (roleEditor.ts) so the screens and these routes agree;
 * the result is applied in one place, where orgRoute works out
 * ctx.permissions. A support-access visit never holds roles.manage, so it
 * cannot reach the writes here.
 */

const permissionKey = z.enum(PERMISSION_KEYS as [PermissionKey, ...PermissionKey[]])

const roleChangesBody = z.object({
  changes: z
    .array(z.object({ role: z.enum(ROLE_KEYS), permission: permissionKey, granted: z.boolean() }))
    .min(1)
    .max(PERMISSION_KEYS.length * ROLE_KEYS.length)
})

const extrasBody = z.object({ permissions: z.array(permissionKey).max(PERMISSION_KEYS.length) })

function refuse(r: EditRefusal): never {
  throw new HttpError(r.status, r.code, r.message)
}

function actorOf(ctx: OrgCtx) {
  return { role: ctx.member.role, permissions: ctx.permissions, entitlements: ctx.entitlements }
}

export function registerRoleRoutes(r: OrgRouter): void {
  /**
   * What each role can do in this workspace, and what the person asking may
   * change. Readable by anyone who may open Settings, or who may adjust roles.
   */
  r.route({
    method: 'GET',
    url: '/settings/roles',
    permission: ['settings.view', 'roles.manage'],
    handler: async (ctx) => {
      const stored = await loadRoleChanges(ctx.tx, ctx.org.id)
      const matrix = workspaceRoleMatrix(stored, ctx.entitlements)
      const inPlan = can(ctx.entitlements, ROLE_EDITOR_FEATURE)
      const canEdit = ctx.can('roles.manage')
      return {
        roles: ROLE_KEYS.map((k) => {
          const held = matrix.filter((m) => m.roles.includes(k))
          return {
            ...ROLES[k],
            count: held.filter((m) => m.inPlan).length,
            changed: matrix.some((m) => m.roles.includes(k) !== m.defaultRoles.includes(k))
          }
        }),
        matrix,
        editor: {
          inPlan,
          canEdit,
          supportAccess: !!ctx.impersonatorId,
          editableRoles: canEdit ? editableRoles(ctx.member.role) : [],
          changeable: canEdit ? ctx.permissions : [],
          savedChanges: countRoleChanges(stored),
          plan: cheapestPlanFor(ROLE_EDITOR_FEATURE)
        }
      }
    }
  })

  /** Tick and untick permissions for one or more roles, in one go. */
  r.route({
    method: 'PATCH',
    url: '/settings/roles',
    feature: ROLE_EDITOR_FEATURE,
    permission: 'roles.manage',
    handler: async (ctx, req) => {
      const body = parse(roleChangesBody, req.body)
      const stored = await loadRoleChanges(ctx.tx, ctx.org.id)
      const plan = planRoleEdits(actorOf(ctx), stored, body.changes)
      if (!plan.ok) refuse(plan)
      for (const e of plan.edits) {
        await ctx.tx.delete(rolePermissionChanges).where(and(eq(rolePermissionChanges.orgId, ctx.org.id), eq(rolePermissionChanges.role, e.role)))
        if (e.rows.length) {
          await ctx.tx
            .insert(rolePermissionChanges)
            .values(e.rows.map((row) => ({ orgId: ctx.org.id, role: row.role, permission: row.permission, granted: row.granted, updatedBy: ctx.user.id })))
        }
        await ctx.audit({
          action: 'role.permissions.update',
          entity: 'role',
          entityId: e.role,
          before: { label: ROLES[e.role].label, permissions: e.before },
          after: { label: ROLES[e.role].label, permissions: e.after, added: e.added, removed: e.removed }
        })
      }
      return { changed: plan.edits.map((e) => ({ role: e.role, added: e.added, removed: e.removed })) }
    },
    // Ticks that match what the roles already have change nothing, so there is nothing to record.
    noAuditBecause: 'a request whose ticks already match the roles changes nothing'
  })

  /** One person's extra permissions, on top of their role. Additive only. */
  r.route({
    method: 'PUT',
    url: '/members/:memberId/permissions',
    feature: ROLE_EDITOR_FEATURE,
    permission: 'roles.manage',
    handler: async (ctx, req) => {
      const { memberId } = req.params as { memberId: string }
      const body = parse(extrasBody, req.body)
      const [target] = await ctx.tx
        .select({ id: members.id, role: members.role, name: users.name })
        .from(members)
        .innerJoin(users, eq(users.id, members.userId))
        .where(and(eq(members.id, uuidOrNil(memberId)), eq(members.organizationId, ctx.org.id)))
      if (!target) throw notFound('That member')
      const current = (
        await ctx.tx
          .select({ permission: memberPermissions.permission })
          .from(memberPermissions)
          .where(and(eq(memberPermissions.orgId, ctx.org.id), eq(memberPermissions.memberId, target.id)))
      ).map((x) => x.permission)
      const plan = planExtrasEdit(actorOf(ctx), target, current, body.permissions)
      if (!plan.ok) refuse(plan)
      if (plan.added.length || plan.removed.length) {
        await ctx.tx.delete(memberPermissions).where(and(eq(memberPermissions.orgId, ctx.org.id), eq(memberPermissions.memberId, target.id)))
        if (plan.after.length) {
          await ctx.tx.insert(memberPermissions).values(plan.after.map((permission) => ({ orgId: ctx.org.id, memberId: target.id, permission, grantedBy: ctx.user.id })))
        }
        await ctx.audit({
          action: 'member.permissions.update',
          entity: 'member',
          entityId: target.id,
          before: { name: target.name, extraPermissions: plan.before },
          after: { name: target.name, extraPermissions: plan.after, added: plan.added, removed: plan.removed }
        })
      }
      const rolePermissions = rolePermissionsWith(target.role, await loadRoleChanges(ctx.tx, ctx.org.id))
      return { id: target.id, extras: plan.after, added: plan.added, removed: plan.removed, rolePermissions }
    },
    noAuditBecause: 'a list that matches the person’s extras already changes nothing'
  })
}
