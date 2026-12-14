import { and, asc, desc, eq, isNotNull, isNull, lte, notLike, sql } from 'drizzle-orm'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { ACTIVITY_KINDS, businessToday, CLIENT_STAGES, isBusinessDate, normalizeTag, REVENUE_STATUSES } from '@cfo/domain'
import {
  auditLog,
  clientActivities,
  clientContacts,
  clientProfiles,
  clientTasks,
  members,
  organizations,
  subscriptions,
  supportSessions,
  users,
  type Db
} from '@cfo/db/platform'
import type { Auth } from '../../auth'
import { writeAudit } from '../../audit'
import { badRequest, notFound } from '../../platform/errors'
import { requirePlatformAdmin } from '../../platform/session'
import { parse, uuidOrNil } from '../../platform/validate'

/**
 * THE CONSOLE'S CRM AND DASHBOARD: Card Front Office's own records about each
 * client, and the numbers that run the business.
 *
 * Platform admins only, through requirePlatformAdmin like every /api/admin
 * route. Every write is audited under an action starting 'admin.crm.', which
 * a client-facing audit view must never show (see CLAUDE.md). Nothing here is
 * reachable from a workspace route.
 */

export interface CrmDeps {
  db: Db
  auth: Auth
  /** The console's "today": follow-ups fall due on calendar days in this zone. */
  platformTimeZone: string
  requireTwoFactor?: boolean
}

const DAY = 86400_000

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => v || null)
    .nullable()
    .optional()

const optEmail = optText(200).refine((v) => v == null || z.email().safeParse(v).success, 'Enter a real email address')

const profileBody = z.object({
  stage: z.enum(CLIENT_STAGES).optional(),
  ownerUserId: z.uuid().nullable().optional(),
  monthlyPriceCents: z.number().int().min(0).max(100_000_000).nullable().optional(),
  tags: z.array(z.string().max(40)).max(12).optional()
})

const contactBody = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(120),
  title: optText(120),
  email: optEmail,
  phone: optText(40),
  isPrimary: z.boolean().optional()
})

const activityBody = z.object({ kind: z.enum(ACTIVITY_KINDS), body: z.string().trim().min(1, 'Write something first').max(5000) })

const dueDate = z.string().refine(isBusinessDate, 'Choose a date').nullable().optional()

const taskBody = z.object({
  orgId: z.uuid().nullable().optional(),
  title: z.string().trim().min(1, 'Say what needs doing').max(200),
  dueDate,
  assigneeId: z.uuid().nullable().optional()
})

const taskPatch = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  dueDate,
  assigneeId: z.uuid().nullable().optional(),
  done: z.boolean().optional()
})

const nameOf = (col: unknown) => sql<string | null>`(select u.name from ${users} u where u.id = ${col})`

export function registerCrmRoutes(app: FastifyInstance, deps: CrmDeps): void {
  const { db } = deps
  const admin = (req: FastifyRequest) => requirePlatformAdmin(deps, req)
  const today = () => businessToday(deps.platformTimeZone)

  async function orgOr404(orgId: string): Promise<{ id: string; name: string }> {
    const [org] = await db.select({ id: organizations.id, name: organizations.name }).from(organizations).where(eq(organizations.id, uuidOrNil(orgId)))
    if (!org) throw notFound('That client')
    return org
  }

  async function assertStaff(userId: string): Promise<void> {
    const [u] = await db.select({ role: users.role }).from(users).where(eq(users.id, userId))
    if (u?.role !== 'admin') throw badRequest('Choose someone on the Card Front Office team.', 'not_staff')
  }

  function cleanTags(raw: string[]): string[] {
    const out: string[] = []
    for (const r of raw) {
      if (!r.trim()) continue
      const t = normalizeTag(r)
      if (!t) throw badRequest(`"${r}" is not a usable tag: letters, numbers and hyphens, up to 30.`, 'bad_tag')
      if (!out.includes(t)) out.push(t)
    }
    return out
  }

  const dueFlags = (t: { dueDate: string | null; doneAt: Date | null }, now: string) => ({
    overdue: !t.doneAt && !!t.dueDate && t.dueDate < now,
    dueToday: !t.doneAt && t.dueDate === now
  })

  /** The Card Front Office team, for "looked after by" and "assigned to". */
  app.get('/api/admin/staff', async (req) => {
    await admin(req)
    return db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(eq(users.role, 'admin')).orderBy(users.name)
  })

  // ------------------------------------------------------------------ one client

  app.get<{ Params: { orgId: string } }>('/api/admin/workspaces/:orgId/crm', async (req) => {
    await admin(req)
    const org = await orgOr404(req.params.orgId)
    const now = today()
    const [profile] = await db.select().from(clientProfiles).where(eq(clientProfiles.orgId, org.id))
    const contacts = await db.select().from(clientContacts).where(eq(clientContacts.orgId, org.id)).orderBy(desc(clientContacts.isPrimary), asc(clientContacts.name))
    const tasks = await db
      .select({
        id: clientTasks.id,
        title: clientTasks.title,
        dueDate: clientTasks.dueDate,
        assigneeId: clientTasks.assigneeId,
        assigneeName: nameOf(clientTasks.assigneeId),
        doneAt: clientTasks.doneAt,
        createdAt: clientTasks.createdAt
      })
      .from(clientTasks)
      .where(and(eq(clientTasks.orgId, org.id), sql`(${clientTasks.doneAt} is null or ${clientTasks.doneAt} > now() - interval '30 days')`))
      .orderBy(sql`${clientTasks.doneAt} nulls first`, sql`${clientTasks.dueDate} asc nulls last`, asc(clientTasks.createdAt))
    const notes = await db
      .select({ id: clientActivities.id, kind: clientActivities.kind, body: clientActivities.body, authorName: nameOf(clientActivities.authorId), createdAt: clientActivities.createdAt })
      .from(clientActivities)
      .where(eq(clientActivities.orgId, org.id))
      .orderBy(desc(clientActivities.createdAt))
      .limit(100)
    // What happened in or to the workspace, from the audit log. The CRM's own
    // entries are left out: they are the notes above, or bookkeeping.
    const events = await db
      .select({
        id: auditLog.id,
        action: auditLog.action,
        userName: nameOf(auditLog.userId),
        impersonatorName: nameOf(auditLog.impersonatorId),
        createdAt: auditLog.createdAt
      })
      .from(auditLog)
      .where(and(eq(auditLog.orgId, org.id), notLike(auditLog.action, 'admin.crm.%')))
      .orderBy(desc(auditLog.createdAt))
      .limit(50)
    const timeline = [
      ...notes.map((n) => ({ type: 'activity' as const, ...n })),
      ...events.map((e) => ({ type: 'event' as const, ...e }))
    ]
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, 100)
    return {
      today: now,
      profile: profile ?? { orgId: org.id, stage: 'onboarding', ownerUserId: null, monthlyPriceCents: null, tags: [], updatedAt: null },
      contacts,
      tasks: tasks.map((t) => ({ ...t, ...dueFlags(t, now) })),
      timeline
    }
  })

  app.patch<{ Params: { orgId: string } }>('/api/admin/workspaces/:orgId/profile', async (req) => {
    const s = await admin(req)
    const org = await orgOr404(req.params.orgId)
    const body = parse(profileBody, req.body)
    if (body.ownerUserId) await assertStaff(body.ownerUserId)
    const tags = body.tags ? cleanTags(body.tags) : undefined
    await db.transaction(async (tx) => {
      const [before] = await tx.select().from(clientProfiles).where(eq(clientProfiles.orgId, org.id))
      const next = {
        orgId: org.id,
        stage: body.stage ?? before?.stage ?? 'onboarding',
        ownerUserId: body.ownerUserId !== undefined ? body.ownerUserId : (before?.ownerUserId ?? null),
        monthlyPriceCents: body.monthlyPriceCents !== undefined ? body.monthlyPriceCents : (before?.monthlyPriceCents ?? null),
        tags: tags ?? before?.tags ?? []
      }
      await tx
        .insert(clientProfiles)
        .values(next)
        .onConflictDoUpdate({ target: clientProfiles.orgId, set: { stage: next.stage, ownerUserId: next.ownerUserId, monthlyPriceCents: next.monthlyPriceCents, tags: next.tags, updatedAt: new Date() } })
      await writeAudit(tx, { orgId: org.id, userId: s.user.id, action: 'admin.crm.profile.update', entity: 'client_profile', entityId: org.id, before: before ?? null, after: next, ip: req.ip })
    })
    return { ok: true }
  })

  app.post<{ Params: { orgId: string } }>('/api/admin/workspaces/:orgId/contacts', async (req) => {
    const s = await admin(req)
    const org = await orgOr404(req.params.orgId)
    const body = parse(contactBody, req.body)
    return db.transaction(async (tx) => {
      if (body.isPrimary) await tx.update(clientContacts).set({ isPrimary: false }).where(eq(clientContacts.orgId, org.id))
      const [c] = await tx
        .insert(clientContacts)
        .values({ orgId: org.id, name: body.name, title: body.title ?? null, email: body.email ?? null, phone: body.phone ?? null, isPrimary: body.isPrimary ?? false })
        .returning()
      await writeAudit(tx, { orgId: org.id, userId: s.user.id, action: 'admin.crm.contact.create', entity: 'client_contact', entityId: c!.id, after: c, ip: req.ip })
      return c
    })
  })

  app.patch<{ Params: { orgId: string; contactId: string } }>('/api/admin/workspaces/:orgId/contacts/:contactId', async (req) => {
    const s = await admin(req)
    const org = await orgOr404(req.params.orgId)
    const body = parse(contactBody.partial(), req.body)
    return db.transaction(async (tx) => {
      const [before] = await tx
        .select()
        .from(clientContacts)
        .where(and(eq(clientContacts.id, uuidOrNil(req.params.contactId)), eq(clientContacts.orgId, org.id)))
      if (!before) throw notFound('That contact')
      if (body.isPrimary) await tx.update(clientContacts).set({ isPrimary: false }).where(eq(clientContacts.orgId, org.id))
      const [after] = await tx.update(clientContacts).set(body).where(eq(clientContacts.id, before.id)).returning()
      await writeAudit(tx, { orgId: org.id, userId: s.user.id, action: 'admin.crm.contact.update', entity: 'client_contact', entityId: before.id, before, after, ip: req.ip })
      return after
    })
  })

  app.delete<{ Params: { orgId: string; contactId: string } }>('/api/admin/workspaces/:orgId/contacts/:contactId', async (req) => {
    const s = await admin(req)
    const org = await orgOr404(req.params.orgId)
    await db.transaction(async (tx) => {
      const [before] = await tx
        .delete(clientContacts)
        .where(and(eq(clientContacts.id, uuidOrNil(req.params.contactId)), eq(clientContacts.orgId, org.id)))
        .returning()
      if (!before) throw notFound('That contact')
      await writeAudit(tx, { orgId: org.id, userId: s.user.id, action: 'admin.crm.contact.delete', entity: 'client_contact', entityId: before.id, before, ip: req.ip })
    })
    return { ok: true }
  })

  app.post<{ Params: { orgId: string } }>('/api/admin/workspaces/:orgId/activities', async (req) => {
    const s = await admin(req)
    const org = await orgOr404(req.params.orgId)
    const body = parse(activityBody, req.body)
    return db.transaction(async (tx) => {
      const [a] = await tx.insert(clientActivities).values({ orgId: org.id, authorId: s.user.id, kind: body.kind, body: body.body }).returning()
      await writeAudit(tx, { orgId: org.id, userId: s.user.id, action: 'admin.crm.activity.create', entity: 'client_activity', entityId: a!.id, after: a, ip: req.ip })
      return a
    })
  })

  app.delete<{ Params: { orgId: string; activityId: string } }>('/api/admin/workspaces/:orgId/activities/:activityId', async (req) => {
    const s = await admin(req)
    const org = await orgOr404(req.params.orgId)
    await db.transaction(async (tx) => {
      const [before] = await tx
        .delete(clientActivities)
        .where(and(eq(clientActivities.id, uuidOrNil(req.params.activityId)), eq(clientActivities.orgId, org.id)))
        .returning()
      if (!before) throw notFound('That entry')
      await writeAudit(tx, { orgId: org.id, userId: s.user.id, action: 'admin.crm.activity.delete', entity: 'client_activity', entityId: before.id, before, ip: req.ip })
    })
    return { ok: true }
  })

  // ------------------------------------------------------------------ follow-ups

  app.get('/api/admin/tasks', async (req) => {
    const s = await admin(req)
    const q = parse(z.object({ view: z.enum(['open', 'mine', 'done']).default('open') }), req.query)
    const now = today()
    const cond =
      q.view === 'done' ? isNotNull(clientTasks.doneAt) : q.view === 'mine' ? and(isNull(clientTasks.doneAt), eq(clientTasks.assigneeId, s.user.id)) : isNull(clientTasks.doneAt)
    const rows = await db
      .select({
        id: clientTasks.id,
        orgId: clientTasks.orgId,
        orgName: organizations.name,
        title: clientTasks.title,
        dueDate: clientTasks.dueDate,
        assigneeId: clientTasks.assigneeId,
        assigneeName: nameOf(clientTasks.assigneeId),
        doneAt: clientTasks.doneAt,
        createdAt: clientTasks.createdAt
      })
      .from(clientTasks)
      .leftJoin(organizations, eq(organizations.id, clientTasks.orgId))
      .where(cond)
      .orderBy(...(q.view === 'done' ? [desc(clientTasks.doneAt)] : [sql`${clientTasks.dueDate} asc nulls last`, asc(clientTasks.createdAt)]))
      .limit(300)
    return { today: now, tasks: rows.map((t) => ({ ...t, ...dueFlags(t, now) })) }
  })

  app.post('/api/admin/tasks', async (req) => {
    const s = await admin(req)
    const body = parse(taskBody, req.body)
    if (body.orgId) await orgOr404(body.orgId)
    // Unless told otherwise, a follow-up belongs to whoever wrote it.
    const assigneeId = body.assigneeId === undefined ? s.user.id : body.assigneeId
    if (assigneeId) await assertStaff(assigneeId)
    return db.transaction(async (tx) => {
      const [t] = await tx
        .insert(clientTasks)
        .values({ orgId: body.orgId ?? null, title: body.title, dueDate: body.dueDate ?? null, assigneeId, createdBy: s.user.id })
        .returning()
      await writeAudit(tx, { orgId: t!.orgId, userId: s.user.id, action: 'admin.crm.task.create', entity: 'client_task', entityId: t!.id, after: t, ip: req.ip })
      return t
    })
  })

  app.patch<{ Params: { taskId: string } }>('/api/admin/tasks/:taskId', async (req) => {
    const s = await admin(req)
    const body = parse(taskPatch, req.body)
    if (body.assigneeId) await assertStaff(body.assigneeId)
    return db.transaction(async (tx) => {
      const [before] = await tx.select().from(clientTasks).where(eq(clientTasks.id, uuidOrNil(req.params.taskId)))
      if (!before) throw notFound('That follow-up')
      const patch: Partial<typeof clientTasks.$inferInsert> = {}
      if (body.title !== undefined) patch.title = body.title
      if (body.dueDate !== undefined) patch.dueDate = body.dueDate
      if (body.assigneeId !== undefined) patch.assigneeId = body.assigneeId
      if (body.done === true && !before.doneAt) Object.assign(patch, { doneAt: new Date(), doneBy: s.user.id })
      if (body.done === false) Object.assign(patch, { doneAt: null, doneBy: null })
      if (!Object.keys(patch).length) return before
      const [after] = await tx.update(clientTasks).set(patch).where(eq(clientTasks.id, before.id)).returning()
      await writeAudit(tx, { orgId: before.orgId, userId: s.user.id, action: 'admin.crm.task.update', entity: 'client_task', entityId: before.id, before, after, ip: req.ip })
      return after
    })
  })

  // ------------------------------------------------------------------ dashboard

  /**
   * The CEO view: clients, money, use, and what needs attention today. Our own
   * test workspaces (is_internal) are left out of every number.
   *
   * Monthly revenue is the sum of the prices recorded on each client whose
   * subscription is active or past due; trials show separately as projected.
   * Stripe becomes the source of those prices when billing arrives.
   */
  app.get('/api/admin/dashboard', async (req) => {
    await admin(req)
    const now = Date.now()
    const day = today()
    const rows = await db
      .select({
        id: organizations.id,
        name: organizations.name,
        slug: organizations.slug,
        createdAt: organizations.createdAt,
        lastActiveAt: organizations.lastActiveAt,
        plan: subscriptions.plan,
        status: subscriptions.status,
        currentPeriodEnd: subscriptions.currentPeriodEnd,
        stage: clientProfiles.stage,
        price: clientProfiles.monthlyPriceCents,
        people: sql<number>`(select count(*)::int from ${members} m where m.organization_id = ${organizations.id})`
      })
      .from(organizations)
      .leftJoin(subscriptions, eq(subscriptions.orgId, organizations.id))
      .leftJoin(clientProfiles, eq(clientProfiles.orgId, organizations.id))
      .where(eq(organizations.isInternal, false))

    const ref = (r: (typeof rows)[number], detail?: string) => ({ id: r.id, name: r.name, ...(detail ? { detail } : {}) })
    const countBy = (key: (r: (typeof rows)[number]) => string) => rows.reduce<Record<string, number>>((m, r) => ((m[key(r)] = (m[key(r)] ?? 0) + 1), m), {})
    const sum = (list: typeof rows) => list.reduce((n, r) => n + (r.price ?? 0), 0)
    const isRevenue = (r: (typeof rows)[number]) => (REVENUE_STATUSES as readonly string[]).includes(r.status ?? '')

    const paying = rows.filter(isRevenue)
    const trialing = rows.filter((r) => r.status === 'trialing')
    const mrrCents = sum(paying)
    const trialCents = sum(trialing)

    const [people] = await db.execute<{ total: number; active: number }>(sql`
      select count(distinct m.user_id)::int as total,
             count(distinct m.user_id) filter (where u.last_seen_at > now() - interval '7 days')::int as active
      from ${members} m
      join ${users} u on u.id = m.user_id
      join ${organizations} o on o.id = m.organization_id
      where not o.is_internal`).then((r) => r.rows)

    const due = await db
      .select({ id: clientTasks.id, title: clientTasks.title, dueDate: clientTasks.dueDate, orgId: clientTasks.orgId, orgName: organizations.name, assigneeName: nameOf(clientTasks.assigneeId) })
      .from(clientTasks)
      .leftJoin(organizations, eq(organizations.id, clientTasks.orgId))
      .where(and(isNull(clientTasks.doneAt), lte(clientTasks.dueDate, day)))
      .orderBy(asc(clientTasks.dueDate))
      .limit(10)
    const [openTasks] = await db.select({ n: sql<number>`count(*)::int` }).from(clientTasks).where(isNull(clientTasks.doneAt))
    const [visits] = await db
      .select({
        week: sql<number>`count(*) filter (where ${supportSessions.startedAt} > now() - interval '7 days')::int`,
        now: sql<number>`count(*) filter (where ${supportSessions.endedAt} is null and ${supportSessions.expiresAt} > now())::int`
      })
      .from(supportSessions)

    // Quiet is measured from the last sign-in, or from the day the client was
    // created if nobody has signed in yet: a client made this morning is new,
    // not quiet.
    const quietSince = now - 14 * DAY
    const seenAt = (r: (typeof rows)[number]): number => (r.lastActiveAt ?? r.createdAt).getTime()
    const quiet = rows.filter((r) => ['active', 'trialing', 'past_due'].includes(r.status ?? '') && seenAt(r) < quietSince).sort((a, b) => seenAt(a) - seenAt(b))
    const trialsEnding = trialing
      .filter((r) => r.currentPeriodEnd && r.currentPeriodEnd.getTime() < now + 14 * DAY)
      .sort((a, b) => a.currentPeriodEnd!.getTime() - b.currentPeriodEnd!.getTime())

    return {
      today: day,
      timeZone: deps.platformTimeZone,
      clients: {
        total: rows.length,
        byStage: Object.fromEntries(CLIENT_STAGES.map((s) => [s, countBy((r) => r.stage ?? 'onboarding')[s] ?? 0])),
        byStatus: countBy((r) => r.status ?? 'none'),
        newLast7Days: rows.filter((r) => r.createdAt.getTime() > now - 7 * DAY).length,
        newLast30Days: rows.filter((r) => r.createdAt.getTime() > now - 30 * DAY).length,
        activeLast7Days: rows.filter((r) => r.lastActiveAt && r.lastActiveAt.getTime() > now - 7 * DAY).length,
        newest: [...rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, 5).map((r) => ({ ...ref(r), createdAt: r.createdAt, plan: r.plan }))
      },
      revenue: {
        monthlyCents: mrrCents,
        payingClients: paying.length,
        trialClients: trialing.length,
        trialMonthlyCents: trialCents,
        projectedMonthlyCents: mrrCents + trialCents,
        unpriced: paying.filter((r) => r.price == null).map((r) => ref(r))
      },
      people: { total: people?.total ?? 0, activeLast7Days: people?.active ?? 0 },
      attention: {
        followUpsDue: due.map((t) => ({ ...t, overdue: !!t.dueDate && t.dueDate < day })),
        openFollowUps: openTasks?.n ?? 0,
        trialsEnding: trialsEnding.map((r) => ({ ...ref(r), endsAt: r.currentPeriodEnd })),
        paymentProblems: rows.filter((r) => ['past_due', 'read_only', 'locked'].includes(r.status ?? '')).map((r) => ref(r, r.status ?? undefined)),
        atRisk: rows.filter((r) => r.stage === 'at_risk').map((r) => ref(r)),
        quiet: quiet.slice(0, 8).map((r) => ({ ...ref(r), lastActiveAt: r.lastActiveAt }))
      },
      support: { visitsLast7Days: visits?.week ?? 0, activeNow: visits?.now ?? 0 }
    }
  })

}
