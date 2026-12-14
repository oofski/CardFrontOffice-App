import { and, eq, inArray } from 'drizzle-orm'
import { members, users } from '@cfo/db'
import { ROLES, isRoleKey } from '@cfo/entitlements'
import type { OrgCtx } from './orgRoute'

/**
 * WHO IS IN THIS WORKSPACE, for module routes.
 *
 * Members and users are platform tables (tenancy rule 4): row-level security
 * does not cover them, so a module must never query them itself. A module that
 * needs to name people (who sent a reminder, whose list a to-do is on) asks
 * here, and every query here names the workspace explicitly. The isolation
 * suite calls the routes that use it as another workspace.
 */

export interface DirectoryMember {
  userId: string
  name: string
  role: string
  roleLabel: string
}

/** Everyone who is a member of the workspace now, by name. */
export async function listWorkspaceMembers(ctx: Pick<OrgCtx, 'tx' | 'org'>): Promise<DirectoryMember[]> {
  const rows = await ctx.tx
    .select({ userId: users.id, name: users.name, role: members.role })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(eq(members.organizationId, ctx.org.id))
    .orderBy(users.name)
  return rows.map((r) => ({ ...r, roleLabel: isRoleKey(r.role) ? ROLES[r.role].label : r.role }))
}

/** Is this user a member of the workspace? False for anything that is not one of its members. */
export async function isWorkspaceMember(ctx: Pick<OrgCtx, 'tx' | 'org'>, userId: string): Promise<boolean> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) return false
  const [row] = await ctx.tx
    .select({ id: members.id })
    .from(members)
    .where(and(eq(members.organizationId, ctx.org.id), eq(members.userId, userId)))
    .limit(1)
  return !!row
}

/**
 * Names for a set of user ids, for people who may no longer be members (the
 * sender of an old reminder). Only ids that are, or were, tied to this
 * workspace's own records are ever passed in, so this reveals nothing new;
 * unknown ids are simply missing from the map.
 */
export async function namesOf(ctx: Pick<OrgCtx, 'tx'>, ids: ReadonlyArray<string | null | undefined>): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((x): x is string => typeof x === 'string' && x.length > 0))]
  const out = new Map<string, string>()
  if (!wanted.length) return out
  const rows = await ctx.tx.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, wanted))
  for (const r of rows) out.set(r.id, r.name)
  return out
}
