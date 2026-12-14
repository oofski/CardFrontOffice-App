import type { FeatureKey } from './features'
import type { Entitlements } from './resolve'
import { can } from './resolve'
import {
  assignableRoles,
  isPermissionKey,
  isRoleKey,
  permissionsForRole,
  PERMISSIONS,
  PERMISSION_KEYS,
  ROLE_EDITOR_FEATURE,
  rolePermissionsWith,
  ROLES,
  ROLE_KEYS,
  type PermissionKey,
  type RoleChange,
  type RoleKey
} from './permissions'

/**
 * THE ROLES EDITOR (Team and up): what each role can do in one workspace, and
 * extra permissions for one person.
 *
 * The rules, all checked here so the API and the screens cannot disagree:
 *
 *   - The Owner role always has every permission. It cannot be changed, and an
 *     owner needs no extras.
 *   - You may change a role at or below your own rank (Admin may change Admin
 *     and below), and the extras of anyone whose role you could hand out.
 *   - You may only change (give or take away) a permission you hold yourself.
 *     A permission whose feature the plan lacks is held by nobody, so it can
 *     never be handed out; one already stored stays switched off.
 *   - Extras only add. Taking something away from one person means changing
 *     their role.
 *
 * Workspaces store only their DIFFERENCES from the default lists, so a
 * permission added to a role's defaults later still reaches workspaces that
 * have edited that role.
 */

type PermissionDef = { label: string; group: string; feature?: FeatureKey }

/** Roles this person may change: at or below their own rank, never Owner. */
export function editableRoles(actorRole: string): RoleKey[] {
  return assignableRoles(actorRole).filter((r) => r !== 'owner')
}

/** Is this permission's feature in the plan? (Permissions with no feature always are.) */
export function permissionInPlan(entitlements: Pick<Entitlements, 'features'>, permission: PermissionKey): boolean {
  const def: PermissionDef = PERMISSIONS[permission]
  return !def.feature || can(entitlements, def.feature)
}

/**
 * The rows to store for one role so that it grants exactly `wanted`: a
 * granted row for each permission the defaults lack, a taken-away row for
 * each default it should not have. The Owner role stores nothing.
 */
export function roleChangeRows(role: RoleKey, wanted: readonly PermissionKey[]): RoleChange[] {
  if (role === 'owner') return []
  const defaults = new Set(permissionsForRole(role))
  const want = new Set(wanted)
  const rows: RoleChange[] = []
  for (const p of PERMISSION_KEYS) {
    if (want.has(p) && !defaults.has(p)) rows.push({ role, permission: p, granted: true })
    if (!want.has(p) && defaults.has(p)) rows.push({ role, permission: p, granted: false })
  }
  return rows
}

export interface RoleMatrixRow {
  permission: PermissionKey
  label: string
  group: string
  feature?: FeatureKey
  /** Whether the plan includes this permission's feature. */
  inPlan: boolean
  /** Roles that have it in this workspace now (the defaults when the plan lacks the roles editor). */
  roles: RoleKey[]
  /** Roles that have it by default. */
  defaultRoles: RoleKey[]
}

/** Every permission against every role, as this workspace has them. */
export function workspaceRoleMatrix(changes: readonly RoleChange[], entitlements: Pick<Entitlements, 'features'>): RoleMatrixRow[] {
  const editsOn = can(entitlements, ROLE_EDITOR_FEATURE)
  const lists = new Map<RoleKey, Set<PermissionKey>>()
  const defaults = new Map<RoleKey, Set<PermissionKey>>()
  for (const r of ROLE_KEYS) {
    defaults.set(r, new Set(permissionsForRole(r)))
    lists.set(r, new Set(editsOn ? rolePermissionsWith(r, changes) : permissionsForRole(r)))
  }
  return PERMISSION_KEYS.map((p) => {
    const def: PermissionDef = PERMISSIONS[p]
    return {
      permission: p,
      label: def.label,
      group: def.group,
      ...(def.feature ? { feature: def.feature } : {}),
      inPlan: permissionInPlan(entitlements, p),
      roles: ROLE_KEYS.filter((r) => lists.get(r)!.has(p)),
      defaultRoles: ROLE_KEYS.filter((r) => defaults.get(r)!.has(p))
    }
  })
}

/** How many stored changes actually differ from the defaults (what "kept" counts after a downgrade). */
export function countRoleChanges(changes: readonly RoleChange[]): number {
  let n = 0
  for (const r of ROLE_KEYS) if (r !== 'owner') n += roleChangeRows(r, rolePermissionsWith(r, changes)).length
  return n
}

export interface EditRefusal {
  ok: false
  status: 400 | 403
  code: 'owner_fixed' | 'rank' | 'not_in_plan' | 'not_yours' | 'unknown'
  message: string
}

export interface Actor {
  role: string
  /** What the actor holds right now (ctx.permissions). */
  permissions: readonly string[]
  entitlements: Pick<Entitlements, 'features'>
}

/** Refuses a change to any permission the actor may not hand out or take away. */
function checkPermissionChanges(actor: Actor, changed: readonly PermissionKey[]): EditRefusal | null {
  for (const p of changed) {
    if (!permissionInPlan(actor.entitlements, p)) {
      return { ok: false, status: 403, code: 'not_in_plan', message: `“${PERMISSIONS[p].label}” is not included in this workspace’s plan.` }
    }
  }
  for (const p of changed) {
    if (!actor.permissions.includes(p)) {
      return { ok: false, status: 403, code: 'not_yours', message: `You can only change permissions you have yourself. You do not have “${PERMISSIONS[p].label}”.` }
    }
  }
  return null
}

function diff(before: readonly PermissionKey[], after: readonly PermissionKey[]): { added: PermissionKey[]; removed: PermissionKey[] } {
  const b = new Set(before)
  const a = new Set(after)
  return { added: after.filter((p) => !b.has(p)), removed: before.filter((p) => !a.has(p)) }
}

export interface RoleEdit {
  role: RoleKey
  before: PermissionKey[]
  after: PermissionKey[]
  added: PermissionKey[]
  removed: PermissionKey[]
  /** The rows to store for this role from now on. */
  rows: RoleChange[]
}

/**
 * Check a set of ticks and unticks across the roles. `stored` is everything
 * the workspace has stored now; `wanted` says, per role and permission,
 * whether the role should have it. A tick that matches what the role already
 * has changes nothing and needs no permission. Returns one edit per role that
 * really changes, or the first refusal.
 */
export function planRoleEdits(
  actor: Actor,
  stored: readonly RoleChange[],
  wanted: ReadonlyArray<{ role: string; permission: string; granted: boolean }>
): { ok: true; edits: RoleEdit[] } | EditRefusal {
  const byRole = new Map<RoleKey, Map<PermissionKey, boolean>>()
  for (const w of wanted) {
    if (w.role === 'owner') return { ok: false, status: 403, code: 'owner_fixed', message: 'The Owner role always has every permission. It cannot be changed.' }
    if (!isRoleKey(w.role)) return { ok: false, status: 400, code: 'unknown', message: 'That role does not exist.' }
    if (!isPermissionKey(w.permission)) return { ok: false, status: 400, code: 'unknown', message: 'That permission does not exist.' }
    if (!byRole.has(w.role)) byRole.set(w.role, new Map())
    byRole.get(w.role)!.set(w.permission, w.granted)
  }
  const editable = editableRoles(actor.role)
  const edits: RoleEdit[] = []
  for (const role of ROLE_KEYS) {
    const ticks = byRole.get(role)
    if (!ticks) continue
    const before = rolePermissionsWith(role, stored)
    const set = new Set(before)
    for (const [p, on] of ticks) {
      if (on) set.add(p)
      else set.delete(p)
    }
    const after = PERMISSION_KEYS.filter((p) => set.has(p))
    const { added, removed } = diff(before, after)
    if (!added.length && !removed.length) continue
    if (!editable.includes(role)) {
      return { ok: false, status: 403, code: 'rank', message: `You cannot change the ${ROLES[role].label} role. It is ranked above your own.` }
    }
    const refusal = checkPermissionChanges(actor, [...added, ...removed])
    if (refusal) return refusal
    edits.push({ role, before, after, added, removed, rows: roleChangeRows(role, after) })
  }
  return { ok: true, edits }
}

export interface ExtrasEdit {
  before: PermissionKey[]
  after: PermissionKey[]
  added: PermissionKey[]
  removed: PermissionKey[]
}

/**
 * Check a new list of extras for one person. Only someone who could hand out
 * the person's role may change their extras, never an owner's (an owner has
 * everything already), and only permissions the actor holds may be added or
 * taken off. Extras that are not changed are left alone, whoever granted them.
 */
export function planExtrasEdit(
  actor: Actor,
  target: { role: string },
  current: readonly string[],
  wanted: readonly string[]
): ({ ok: true } & ExtrasEdit) | EditRefusal {
  if (target.role === 'owner') return { ok: false, status: 403, code: 'owner_fixed', message: 'An owner already has every permission.' }
  if (!assignableRoles(actor.role).includes(target.role as RoleKey)) {
    return { ok: false, status: 403, code: 'rank', message: 'You can only change the access of someone whose role you could give yourself.' }
  }
  for (const p of wanted) if (!isPermissionKey(p)) return { ok: false, status: 400, code: 'unknown', message: 'That permission does not exist.' }
  const before = PERMISSION_KEYS.filter((p) => current.includes(p))
  const after = PERMISSION_KEYS.filter((p) => wanted.includes(p))
  const { added, removed } = diff(before, after)
  const refusal = checkPermissionChanges(actor, [...added, ...removed])
  if (refusal) return refusal
  return { ok: true, before, after, added, removed }
}
