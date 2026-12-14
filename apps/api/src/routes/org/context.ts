import { workspaceCodeOf } from '@cfo/domain'
import { ROLES, isRoleKey, ROLE_KEYS, assignableRoles } from '@cfo/entitlements'
import { entitlementsForClient } from '../../platform/entitlements'
import type { OrgRouter } from '../../platform/orgRoute'

/** The workspace as the shell needs it: who I am here, what I may do, what the plan includes. */
export function registerContextRoutes(r: OrgRouter): void {
  r.route({
    method: 'GET',
    url: '/',
    allowWithoutTwoFactor: true,
    handler: async (ctx) => ({
      org: {
        id: ctx.org.id,
        slug: ctx.org.slug,
        name: ctx.org.name,
        shortCode: workspaceCodeOf(ctx.org),
        timeZone: ctx.org.timeZone,
        hasLogo: !!ctx.org.logoKey,
        logoVersion: ctx.org.logoKey ? ctx.org.logoKey.split('/').pop() : null
      },
      member: { id: ctx.member.id, role: ctx.member.role, roleLabel: isRoleKey(ctx.member.role) ? ROLES[ctx.member.role].label : ctx.member.role },
      permissions: ctx.permissions,
      entitlements: entitlementsForClient(ctx.entitlements),
      needsTwoFactor: ctx.needsTwoFactor,
      supportAccess: !!ctx.impersonatorId,
      assignableRoles: ROLE_KEYS.filter((r) => assignableRoles(ctx.member.role).includes(r))
    })
  })
}
