import { and, desc, eq, isNull } from 'drizzle-orm'
import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { isValidTimeZone, newId, normalizeWorkspaceCode, workspaceCodeOf, workspaceCodeProblem } from '@cfo/domain'
import { organizations, supportSessions, users } from '@cfo/db'
import { roleMatrix, ROLES, ROLE_KEYS } from '@cfo/entitlements'
import type { OrgRouter } from '../../platform/orgRoute'
import { badRequest, notFound } from '../../platform/errors'
import { parse } from '../../platform/validate'
import { orgKey, sniffImage, type Storage } from '../../storage'

const profileBody = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  shortCode: z
    .string()
    .transform(normalizeWorkspaceCode)
    .refine((v) => !workspaceCodeProblem(v), 'Use 2 to 6 letters or digits, like DB.')
    .optional(),
  timeZone: z.string().refine(isValidTimeZone, 'Choose a real time zone').optional()
})

const supportBody = z.object({ allowSupportAccess: z.boolean() })

export const LOGO_MAX_BYTES = 1024 * 1024

/** Workspace profile, logo, time zone, the roles view and the support-access switch. */
export function registerSettingsRoutes(r: OrgRouter, deps: { storage: Storage }): void {
  r.route({
    method: 'GET',
    url: '/settings/profile',
    permission: 'settings.view',
    handler: async (ctx) => {
      const [o] = await ctx.tx
        .select({ name: organizations.name, shortCode: organizations.shortCode, slug: organizations.slug, timeZone: organizations.timeZone, allowSupportAccess: organizations.allowSupportAccess, hasLogo: organizations.logoKey })
        .from(organizations)
        .where(eq(organizations.id, ctx.org.id))
      return { ...o!, shortCode: workspaceCodeOf(o!), hasLogo: !!o!.hasLogo }
    }
  })

  r.route({
    method: 'PATCH',
    url: '/settings/profile',
    permission: 'settings.manage',
    handler: async (ctx, req) => {
      const body = parse(profileBody, req.body)
      const [before] = await ctx.tx
        .select({ name: organizations.name, shortCode: organizations.shortCode, timeZone: organizations.timeZone })
        .from(organizations)
        .where(eq(organizations.id, ctx.org.id))
      const patch: Partial<{ name: string; shortCode: string; timeZone: string }> = {}
      if (body.name !== undefined) patch.name = body.name
      if (body.shortCode !== undefined) patch.shortCode = body.shortCode
      if (body.timeZone !== undefined) patch.timeZone = body.timeZone
      if (!Object.keys(patch).length) throw badRequest('Nothing to change.')
      await ctx.tx.update(organizations).set(patch).where(eq(organizations.id, ctx.org.id))
      await ctx.audit({ action: 'workspace.update', entity: 'organization', entityId: ctx.org.id, before, after: patch })
      return { ok: true }
    }
  })

  r.route<{ body: Buffer; contentType: 'image/png' | 'image/jpeg' | 'image/webp' }>({
    method: 'POST',
    url: '/settings/logo',
    permission: 'settings.manage',
    prepare: async (req: FastifyRequest) => {
      const file = await req.file({ limits: { fileSize: LOGO_MAX_BYTES, files: 1 } })
      if (!file) throw badRequest('Choose an image to upload.', 'no_file')
      const body = await file.toBuffer().catch(() => {
        throw badRequest('That image is over 1 MB. Try a smaller one.', 'file_too_large')
      })
      if (file.file.truncated) throw badRequest('That image is over 1 MB. Try a smaller one.', 'file_too_large')
      const contentType = sniffImage(body)
      if (!contentType) throw badRequest('Use a PNG, JPEG or WebP image.', 'bad_image')
      return { body, contentType }
    },
    handler: async (ctx, _req, _reply, file) => {
      const ext = file.contentType.split('/')[1]
      const key = orgKey(ctx.org.id, 'logo', `${newId()}.${ext}`)
      await deps.storage.put(key, file.body, file.contentType)
      const [before] = await ctx.tx.select({ logoKey: organizations.logoKey }).from(organizations).where(eq(organizations.id, ctx.org.id))
      await ctx.tx.update(organizations).set({ logoKey: key }).where(eq(organizations.id, ctx.org.id))
      await ctx.audit({ action: 'workspace.logo.update', entity: 'organization', entityId: ctx.org.id, before, after: { logoKey: key, bytes: file.body.length } })
      if (before?.logoKey) await deps.storage.delete(before.logoKey).catch(() => undefined)
      return { ok: true }
    }
  })

  r.route({
    method: 'DELETE',
    url: '/settings/logo',
    permission: 'settings.manage',
    handler: async (ctx) => {
      const [before] = await ctx.tx.select({ logoKey: organizations.logoKey }).from(organizations).where(eq(organizations.id, ctx.org.id))
      if (!before?.logoKey) throw notFound('A logo')
      await ctx.tx.update(organizations).set({ logoKey: null }).where(eq(organizations.id, ctx.org.id))
      await ctx.audit({ action: 'workspace.logo.remove', entity: 'organization', entityId: ctx.org.id, before, after: { logoKey: null } })
      await deps.storage.delete(before.logoKey).catch(() => undefined)
      return { ok: true }
    }
  })

  /** The logo, for anyone in the workspace: a redirect to a five-minute signed link. */
  r.route({
    method: 'GET',
    url: '/files/logo',
    allowWithoutTwoFactor: true,
    handler: async (ctx, _req, reply) => {
      if (!ctx.org.logoKey) throw notFound('A logo')
      const url = await deps.storage.signedUrl(ctx.org.logoKey)
      reply.header('cache-control', 'private, max-age=240')
      return reply.redirect(url, 302)
    }
  })

  r.route({
    method: 'GET',
    url: '/settings/roles',
    permission: 'settings.view',
    handler: async () => ({
      roles: ROLE_KEYS.map((k) => ROLES[k]),
      matrix: roleMatrix()
    })
  })

  r.route({
    method: 'PATCH',
    url: '/settings/support-access',
    permission: 'support.manage',
    handler: async (ctx, req) => {
      const body = parse(supportBody, req.body)
      const before = { allowSupportAccess: ctx.org.allowSupportAccess }
      await ctx.tx.update(organizations).set({ allowSupportAccess: body.allowSupportAccess }).where(eq(organizations.id, ctx.org.id))
      if (!body.allowSupportAccess) {
        // Turning it off ends any visit in progress right now.
        await ctx.tx
          .update(supportSessions)
          .set({ endedAt: new Date(), endReason: 'access_turned_off' })
          .where(and(eq(supportSessions.orgId, ctx.org.id), isNull(supportSessions.endedAt)))
      }
      await ctx.audit({ action: 'workspace.support_access.update', entity: 'organization', entityId: ctx.org.id, before, after: body })
      return { ok: true }
    }
  })

  /** Every support-access visit to this workspace: who, as whom, why, when. Visible to the owner on every plan. */
  r.route({
    method: 'GET',
    url: '/settings/support-sessions',
    permission: 'settings.view',
    handler: async (ctx) => {
      const rows = await ctx.tx
        .select({
          id: supportSessions.id,
          reason: supportSessions.reason,
          startedAt: supportSessions.startedAt,
          expiresAt: supportSessions.expiresAt,
          endedAt: supportSessions.endedAt,
          endReason: supportSessions.endReason,
          adminUserId: supportSessions.adminUserId,
          targetUserId: supportSessions.targetUserId
        })
        .from(supportSessions)
        .where(eq(supportSessions.orgId, ctx.org.id))
        .orderBy(desc(supportSessions.startedAt))
        .limit(100)
      const ids = [...new Set(rows.flatMap((r) => [r.adminUserId, r.targetUserId]))]
      const names = new Map<string, string>()
      for (const id of ids) {
        const [u] = await ctx.tx.select({ name: users.name }).from(users).where(eq(users.id, id))
        if (u) names.set(id, u.name)
      }
      return rows.map((r) => ({ ...r, adminName: names.get(r.adminUserId) ?? 'Card Front Office support', targetName: names.get(r.targetUserId) ?? 'a member' }))
    }
  })
}
