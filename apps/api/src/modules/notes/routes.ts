import { and, desc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { formatSeriesNumber } from '@cfo/domain'
import { nextNumber, notes } from '@cfo/db'
import type { OrgRouter } from '../../platform/orgRoute'
import { notFound } from '../../platform/errors'
import { parse, uuidOrNil } from '../../platform/validate'

/**
 * NOTES: the example module. Small on purpose; it exists to prove every part of
 * the pattern a real module will use:
 *
 *   - a business table with org_id, forced row-level security and an index;
 *   - a per-workspace number from the counter (N-1001, N-1002 ...);
 *   - every query through ctx.tx, so withOrg has already scoped it. Note there
 *     is NO "where org_id = ..." below: Postgres adds it. That is the point.
 *   - every write audited with before and after;
 *   - a feature gate and a permission on every route.
 */

const noteBody = z.object({ body: z.string().trim().min(1).max(5000) })

const view = (n: { id: string; number: number; body: string; createdAt: Date; updatedAt: Date; createdBy: string | null }) => ({
  ...n,
  label: formatSeriesNumber('note', n.number)
})

export function registerNotesRoutes(r: OrgRouter): void {
  r.route({
    method: 'GET',
    url: '/notes',
    feature: 'notes.basic',
    permission: 'notes.view',
    handler: async (ctx) => {
      const rows = await ctx.tx.select().from(notes).orderBy(desc(notes.number)).limit(200)
      return rows.map((n) => view(n))
    }
  })

  r.route({
    method: 'GET',
    url: '/notes/:noteId',
    feature: 'notes.basic',
    permission: 'notes.view',
    handler: async (ctx, req) => {
      const { noteId } = req.params as { noteId: string }
      const [n] = await ctx.tx.select().from(notes).where(eq(notes.id, uuidOrNil(noteId)))
      if (!n) throw notFound('That note')
      return view(n)
    }
  })

  r.route({
    method: 'POST',
    url: '/notes',
    feature: 'notes.basic',
    permission: 'notes.write',
    handler: async (ctx, req) => {
      const body = parse(noteBody, req.body)
      const number = await nextNumber(ctx.tx, 'note')
      const [n] = await ctx.tx.insert(notes).values({ orgId: ctx.org.id, number, body: body.body, createdBy: ctx.user.id }).returning()
      await ctx.audit({ action: 'note.create', entity: 'note', entityId: n!.id, after: { number, body: body.body } })
      return view(n!)
    }
  })

  r.route({
    method: 'PATCH',
    url: '/notes/:noteId',
    feature: 'notes.basic',
    permission: 'notes.write',
    handler: async (ctx, req) => {
      const { noteId } = req.params as { noteId: string }
      const body = parse(noteBody, req.body)
      const [before] = await ctx.tx.select().from(notes).where(eq(notes.id, uuidOrNil(noteId)))
      if (!before) throw notFound('That note')
      const [n] = await ctx.tx.update(notes).set({ body: body.body }).where(and(eq(notes.id, before.id))).returning()
      await ctx.audit({ action: 'note.update', entity: 'note', entityId: before.id, before: { body: before.body }, after: { body: body.body } })
      return view(n!)
    }
  })

  r.route({
    method: 'DELETE',
    url: '/notes/:noteId',
    feature: 'notes.basic',
    permission: 'notes.write',
    handler: async (ctx, req) => {
      const { noteId } = req.params as { noteId: string }
      const [before] = await ctx.tx.select().from(notes).where(eq(notes.id, uuidOrNil(noteId)))
      if (!before) throw notFound('That note')
      await ctx.tx.delete(notes).where(eq(notes.id, before.id))
      await ctx.audit({ action: 'note.delete', entity: 'note', entityId: before.id, before: { number: before.number, body: before.body } })
      return { ok: true }
    }
  })
}
