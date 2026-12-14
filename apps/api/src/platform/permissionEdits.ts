import { and, eq } from 'drizzle-orm'
import { memberPermissions, rolePermissionChanges, type OrgTx } from '@cfo/db'
import { can, effectivePermissions, ROLE_EDITOR_FEATURE, type Entitlements, type PermissionKey, type RoleChange } from '@cfo/entitlements'

type Reader = Pick<OrgTx, 'select'>

/**
 * THE ONE PLACE a person's permissions are worked out for a request.
 *
 * orgRoute calls this for every workspace route, and the result is
 * ctx.permissions: what every route checks and what the workspace context
 * (and so every screen) reads. Role changes and per-person extras are
 * platform rows (outside row-level security), so both queries name the
 * workspace. They are only read while the plan includes the roles editor;
 * otherwise they are kept but count for nothing. An owner has every
 * permission whatever is stored, so nothing is read for one.
 */
export async function permissionsFor(
  db: Reader,
  input: { orgId: string; member: { id: string; role: string }; entitlements: Entitlements; supportAccess: boolean }
): Promise<PermissionKey[]> {
  let roleChanges: RoleChange[] = []
  let extras: string[] = []
  if (can(input.entitlements, ROLE_EDITOR_FEATURE) && input.member.role !== 'owner') {
    roleChanges = await db
      .select({ role: rolePermissionChanges.role, permission: rolePermissionChanges.permission, granted: rolePermissionChanges.granted })
      .from(rolePermissionChanges)
      .where(and(eq(rolePermissionChanges.orgId, input.orgId), eq(rolePermissionChanges.role, input.member.role)))
    extras = (
      await db
        .select({ permission: memberPermissions.permission })
        .from(memberPermissions)
        .where(and(eq(memberPermissions.orgId, input.orgId), eq(memberPermissions.memberId, input.member.id)))
    ).map((r) => r.permission)
  }
  return effectivePermissions({ role: input.member.role, roleChanges, extras, entitlements: input.entitlements, supportAccess: input.supportAccess })
}

/** Every stored role change in a workspace (for the roles screen and the editor). */
export async function loadRoleChanges(db: Reader, orgId: string): Promise<RoleChange[]> {
  return db
    .select({ role: rolePermissionChanges.role, permission: rolePermissionChanges.permission, granted: rolePermissionChanges.granted })
    .from(rolePermissionChanges)
    .where(eq(rolePermissionChanges.orgId, orgId))
}

/** Every person's extras in a workspace, by member id. */
export async function loadExtras(db: Reader, orgId: string): Promise<Map<string, string[]>> {
  const rows = await db
    .select({ memberId: memberPermissions.memberId, permission: memberPermissions.permission })
    .from(memberPermissions)
    .where(eq(memberPermissions.orgId, orgId))
  const out = new Map<string, string[]>()
  for (const r of rows) {
    const list = out.get(r.memberId) ?? []
    list.push(r.permission)
    out.set(r.memberId, list)
  }
  return out
}
