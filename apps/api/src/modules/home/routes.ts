import { and, asc, desc, eq, gte, isNull, or } from 'drizzle-orm'
import { z } from 'zod'
import {
  HOME_RECURRING_DEFAULT_LEAD_DAYS,
  HOME_REMINDER_DONE_DAYS,
  HOME_REMINDER_LIST_LIMIT,
  HOME_REMINDER_MAX_LENGTH,
  HOME_TODO_MAX_LENGTH,
  HOME_BRIEF_FROM_HOUR,
  businessToday,
  homeBriefIsDue,
  homeBriefNextDismissedDay,
  homeBusinessClock,
  homeRecurringCanTick,
  homeRecurringDue,
  homeRecurringDueList,
  homeRecurringEveryLabel,
  homeSortReminders,
  homeSortTodos,
  homeValidateRecurring,
  homeValidateReminder,
  homeValidateTodo,
  addDays,
  type HomeRecurringTask,
  type HomeReminder,
  type HomeTodo
} from '@cfo/domain'
import { homeBriefSeen, homeRecurringTasks, homeReminders, homeTodos } from '@cfo/db'
import type { ModuleDeps } from '..'
import type { OrgCtx, OrgRouter } from '../../platform/orgRoute'
import { badRequest, conflict, forbidden, notFound } from '../../platform/errors'
import { isWorkspaceMember, listWorkspaceMembers, namesOf } from '../../platform/memberDirectory'
import { parse, uuidOrNil } from '../../platform/validate'

/**
 * HOME: reminders, to-dos, repeating jobs and the morning brief. Ported from
 * RM's ownerIpc (reminders, todos, recurring) and morningBrief.
 *
 * Who may do what (RM's rules, in CFO permissions):
 *   - ANYONE in the workspace may SEND a reminder. The failure mode of an inbox
 *     is silence, so sending needs no permission beyond the plan's feature.
 *   - Reading and ticking the inbox needs home.inbox.
 *   - Everybody has their own list of to-dos and repeating jobs. Putting one on
 *     somebody else's list, or reading theirs, needs home.assign. Whose list it
 *     is comes from the session, never from trust in the body.
 *   - The morning brief is the Owner ROLE's, as in RM, and never shows to a
 *     Card Front Office support visit (closing it would hide the owner's).
 *
 * Every query runs on ctx.tx, scoped by withOrg; there is no "where org_id".
 * People's names come from the platform's member directory.
 */

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a date (YYYY-MM-DD)')

const reminderBody = z.object({
  body: z.string().max(HOME_REMINDER_MAX_LENGTH * 2),
  dueDate: day.nullish(),
  urgent: z.boolean().optional()
})
const reminderStatusBody = z.object({ status: z.enum(['open', 'done']) })

const todoCreateBody = z.object({ body: z.string().max(HOME_TODO_MAX_LENGTH * 2), assigneeId: z.string().nullish() })
const todoPatchBody = z.object({
  body: z.string().max(HOME_TODO_MAX_LENGTH * 2).optional(),
  done: z.boolean().optional(),
  assigneeId: z.string().optional()
})
const whoQuery = z.object({ who: z.string().optional() })
const clearDoneBody = z.object({ who: z.string().optional() })

const recurringCreateBody = z.object({
  title: z.string().max(400),
  everyDays: z.number().int(),
  anchorDate: day,
  leadDays: z.number().int().nullish(),
  assigneeId: z.string().nullish()
})
const recurringPatchBody = z.object({
  title: z.string().max(400).optional(),
  everyDays: z.number().int().optional(),
  anchorDate: day.optional(),
  leadDays: z.number().int().optional(),
  active: z.boolean().optional(),
  assigneeId: z.string().optional()
})
const occurrenceBody = z.object({ occurrence: day })
const briefCloseBody = z.object({ day })

type ReminderRow = typeof homeReminders.$inferSelect
type TodoRow = typeof homeTodos.$inferSelect
type RecurringRow = typeof homeRecurringTasks.$inferSelect

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null)

async function remindersView(ctx: OrgCtx, rows: ReminderRow[]): Promise<HomeReminder[]> {
  const names = await namesOf(ctx, rows.flatMap((r) => [r.fromUserId, r.doneBy]))
  return homeSortReminders(
    rows.map((r) => ({
      id: r.id,
      body: r.body,
      fromId: r.fromUserId,
      fromName: r.fromUserId ? (names.get(r.fromUserId) ?? null) : null,
      status: r.status === 'done' ? ('done' as const) : ('open' as const),
      dueDate: r.dueDate,
      urgent: r.urgent,
      createdAt: r.createdAt.toISOString(),
      doneAt: iso(r.doneAt),
      doneById: r.doneBy,
      doneByName: r.doneBy ? (names.get(r.doneBy) ?? null) : null
    }))
  )
}

async function todosView(ctx: OrgCtx, rows: TodoRow[]): Promise<HomeTodo[]> {
  const names = await namesOf(ctx, rows.flatMap((r) => [r.assigneeUserId, r.createdBy]))
  return homeSortTodos(
    rows.map((r) => ({
      id: r.id,
      body: r.body,
      done: r.done,
      assigneeId: r.assigneeUserId,
      assigneeName: names.get(r.assigneeUserId) ?? null,
      createdById: r.createdBy,
      createdByName: r.createdBy ? (names.get(r.createdBy) ?? null) : null,
      createdAt: r.createdAt.toISOString(),
      doneAt: iso(r.doneAt)
    }))
  )
}

function asTask(r: RecurringRow): HomeRecurringTask {
  return { id: r.id, title: r.title, everyDays: r.everyDays, anchorDate: r.anchorDate, leadDays: r.leadDays, lastDoneOn: r.lastDoneOn, active: r.active }
}

async function recurringView(ctx: OrgCtx, rows: RecurringRow[], today: string) {
  const names = await namesOf(ctx, rows.flatMap((r) => [r.assigneeUserId, r.lastDoneBy, r.createdBy]))
  return rows.map((r) => ({
    ...asTask(r),
    assigneeId: r.assigneeUserId,
    assigneeName: names.get(r.assigneeUserId) ?? null,
    previousDoneOn: r.previousDoneOn,
    lastDoneByName: r.lastDoneBy ? (names.get(r.lastDoneBy) ?? null) : null,
    createdByName: r.createdBy ? (names.get(r.createdBy) ?? null) : null,
    everyLabel: homeRecurringEveryLabel(r.everyDays),
    due: homeRecurringDue(asTask(r), today)
  }))
}

/**
 * Whose list a request is about. Your own by default; anybody else's (or
 * 'all') needs home.assign and must name a member of this workspace.
 */
async function resolveWho(ctx: OrgCtx, who: string | undefined | null): Promise<string | 'all'> {
  if (!who || who === 'me' || who === ctx.user.id) return ctx.user.id
  if (!ctx.can('home.assign')) throw forbidden('Only people who hand out work can see other people’s lists.')
  if (who === 'all') return 'all'
  if (!(await isWorkspaceMember(ctx, who))) throw notFound('That person')
  return who
}

/** The person a new item goes to: yourself, or (with home.assign) another member. */
async function resolveAssignee(ctx: OrgCtx, assigneeId: string | null | undefined): Promise<string> {
  if (!assigneeId || assigneeId === ctx.user.id) return ctx.user.id
  if (!ctx.can('home.assign')) throw forbidden('Only people who hand out work can put things on other people’s lists.')
  if (!(await isWorkspaceMember(ctx, assigneeId))) throw badRequest('That person is not in this workspace.', 'not_a_member')
  return assigneeId
}

/** Your own item, or anybody's with home.assign. Anything else reads as not found. */
function mayTouch(ctx: OrgCtx, assigneeUserId: string): boolean {
  return assigneeUserId === ctx.user.id || ctx.can('home.assign')
}

export function registerHomeRoutes(r: OrgRouter, _deps: ModuleDeps): void {
  // ------------------------------------------------------------------ reminders

  r.route({
    method: 'GET',
    url: '/home/reminders',
    feature: 'home.reminders',
    permission: 'home.inbox',
    handler: async (ctx) => {
      const cutoff = new Date(Date.now() - HOME_REMINDER_DONE_DAYS * 86_400_000)
      const rows = await ctx.tx
        .select()
        .from(homeReminders)
        .where(or(eq(homeReminders.status, 'open'), isNull(homeReminders.doneAt), gte(homeReminders.doneAt, cutoff)))
        .orderBy(desc(homeReminders.createdAt))
        .limit(HOME_REMINDER_LIST_LIMIT)
      const reminders = await remindersView(ctx, rows)
      const open = reminders.filter((x) => x.status === 'open')
      return { reminders, open: open.length, urgent: open.filter((x) => x.urgent).length }
    }
  })

  r.route({
    method: 'POST',
    url: '/home/reminders',
    feature: 'home.reminders',
    handler: async (ctx, req) => {
      const body = parse(reminderBody, req.body)
      const problem = homeValidateReminder({ body: body.body, dueDate: body.dueDate ?? null })
      if (problem) throw badRequest(problem, 'invalid_reminder')
      const values = { body: body.body.trim(), dueDate: body.dueDate ?? null, urgent: body.urgent === true }
      const [row] = await ctx.tx
        .insert(homeReminders)
        .values({ orgId: ctx.org.id, fromUserId: ctx.user.id, status: 'open', ...values })
        .returning()
      await ctx.audit({ action: 'home.reminder.create', entity: 'home_reminder', entityId: row!.id, after: values })
      const [view] = await remindersView(ctx, [row!])
      return view
    }
  })

  r.route({
    method: 'PATCH',
    url: '/home/reminders/:reminderId',
    feature: 'home.reminders',
    permission: 'home.inbox',
    handler: async (ctx, req) => {
      const { reminderId } = req.params as { reminderId: string }
      const body = parse(reminderStatusBody, req.body)
      const [before] = await ctx.tx.select().from(homeReminders).where(eq(homeReminders.id, uuidOrNil(reminderId)))
      if (!before) throw notFound('That reminder')
      const done = body.status === 'done'
      const [row] = await ctx.tx
        .update(homeReminders)
        .set({ status: body.status, doneAt: done ? new Date() : null, doneBy: done ? ctx.user.id : null })
        .where(eq(homeReminders.id, before.id))
        .returning()
      await ctx.audit({
        action: done ? 'home.reminder.done' : 'home.reminder.reopen',
        entity: 'home_reminder',
        entityId: before.id,
        before: { status: before.status, body: before.body },
        after: { status: body.status, body: before.body }
      })
      const [view] = await remindersView(ctx, [row!])
      return view
    }
  })

  r.route({
    method: 'DELETE',
    url: '/home/reminders/:reminderId',
    feature: 'home.reminders',
    permission: 'home.inbox',
    handler: async (ctx, req) => {
      const { reminderId } = req.params as { reminderId: string }
      const [before] = await ctx.tx.select().from(homeReminders).where(eq(homeReminders.id, uuidOrNil(reminderId)))
      if (!before) throw notFound('That reminder')
      await ctx.tx.delete(homeReminders).where(eq(homeReminders.id, before.id))
      await ctx.audit({ action: 'home.reminder.delete', entity: 'home_reminder', entityId: before.id, before: { body: before.body, status: before.status, urgent: before.urgent } })
      return { ok: true }
    }
  })

  // ------------------------------------------------------------------ to-dos

  r.route({
    method: 'GET',
    url: '/home/todos',
    feature: 'home.reminders',
    handler: async (ctx, req) => {
      const q = parse(whoQuery, req.query)
      const who = await resolveWho(ctx, q.who)
      const rows = await ctx.tx
        .select()
        .from(homeTodos)
        .where(who === 'all' ? undefined : eq(homeTodos.assigneeUserId, who))
        .orderBy(asc(homeTodos.createdAt))
        .limit(500)
      return { who, todos: await todosView(ctx, rows) }
    }
  })

  r.route({
    method: 'POST',
    url: '/home/todos',
    feature: 'home.reminders',
    handler: async (ctx, req) => {
      const body = parse(todoCreateBody, req.body)
      const problem = homeValidateTodo(body.body)
      if (problem) throw badRequest(problem, 'invalid_todo')
      const assignee = await resolveAssignee(ctx, body.assigneeId)
      const [row] = await ctx.tx
        .insert(homeTodos)
        .values({ orgId: ctx.org.id, assigneeUserId: assignee, body: body.body.trim(), createdBy: ctx.user.id })
        .returning()
      await ctx.audit({ action: 'home.todo.create', entity: 'home_todo', entityId: row!.id, after: { body: row!.body, assigneeUserId: assignee } })
      const [view] = await todosView(ctx, [row!])
      return view
    }
  })

  r.route({
    method: 'PATCH',
    url: '/home/todos/:todoId',
    feature: 'home.reminders',
    handler: async (ctx, req) => {
      const { todoId } = req.params as { todoId: string }
      const body = parse(todoPatchBody, req.body)
      const [before] = await ctx.tx.select().from(homeTodos).where(eq(homeTodos.id, uuidOrNil(todoId)))
      if (!before || !mayTouch(ctx, before.assigneeUserId)) throw notFound('That to-do')
      const patch: Partial<typeof homeTodos.$inferInsert> = {}
      if (body.body !== undefined) {
        const problem = homeValidateTodo(body.body)
        if (problem) throw badRequest(problem, 'invalid_todo')
        patch.body = body.body.trim()
      }
      if (body.done !== undefined && body.done !== before.done) {
        patch.done = body.done
        // Cleared on un-ticking: a task that is not finished has no "finished at".
        patch.doneAt = body.done ? new Date() : null
      }
      if (body.assigneeId !== undefined && body.assigneeId !== before.assigneeUserId) {
        patch.assigneeUserId = await resolveAssignee(ctx, body.assigneeId)
      }
      if (!Object.keys(patch).length) {
        const [view] = await todosView(ctx, [before])
        return view
      }
      const [row] = await ctx.tx.update(homeTodos).set(patch).where(eq(homeTodos.id, before.id)).returning()
      const onlyTick = patch.done !== undefined && patch.body === undefined && patch.assigneeUserId === undefined
      await ctx.audit({
        action: onlyTick ? (patch.done ? 'home.todo.done' : 'home.todo.reopen') : 'home.todo.update',
        entity: 'home_todo',
        entityId: before.id,
        before: { body: before.body, done: before.done, assigneeUserId: before.assigneeUserId },
        after: { body: row!.body, done: row!.done, assigneeUserId: row!.assigneeUserId }
      })
      const [view] = await todosView(ctx, [row!])
      return view
    }
  })

  r.route({
    method: 'DELETE',
    url: '/home/todos/:todoId',
    feature: 'home.reminders',
    handler: async (ctx, req) => {
      const { todoId } = req.params as { todoId: string }
      const [before] = await ctx.tx.select().from(homeTodos).where(eq(homeTodos.id, uuidOrNil(todoId)))
      if (!before || !mayTouch(ctx, before.assigneeUserId)) throw notFound('That to-do')
      await ctx.tx.delete(homeTodos).where(eq(homeTodos.id, before.id))
      await ctx.audit({ action: 'home.todo.delete', entity: 'home_todo', entityId: before.id, before: { body: before.body, done: before.done, assigneeUserId: before.assigneeUserId } })
      return { ok: true }
    }
  })

  r.route({
    method: 'POST',
    url: '/home/todos/clear-done',
    feature: 'home.reminders',
    handler: async (ctx, req) => {
      const body = parse(clearDoneBody, req.body)
      const who = await resolveWho(ctx, body.who)
      if (who === 'all') throw badRequest('Clear one person’s list at a time.', 'one_list')
      const gone = await ctx.tx
        .delete(homeTodos)
        .where(and(eq(homeTodos.assigneeUserId, who), eq(homeTodos.done, true)))
        .returning({ id: homeTodos.id, body: homeTodos.body })
      await ctx.audit({ action: 'home.todo.clear_done', entity: 'home_todo', entityId: null, before: { assigneeUserId: who, cleared: gone.length, bodies: gone.map((g) => g.body) } })
      return { cleared: gone.length }
    }
  })

  // ------------------------------------------------------------------ repeating jobs

  r.route({
    method: 'GET',
    url: '/home/recurring',
    feature: 'home.reminders',
    handler: async (ctx, req) => {
      const q = parse(whoQuery, req.query)
      const who = await resolveWho(ctx, q.who)
      const today = businessToday(ctx.org.timeZone)
      const rows = await ctx.tx
        .select()
        .from(homeRecurringTasks)
        .where(who === 'all' ? undefined : eq(homeRecurringTasks.assigneeUserId, who))
        .orderBy(asc(homeRecurringTasks.createdAt))
        .limit(500)
      const tasks = await recurringView(ctx, rows, today)
      return { who, today, tasks, due: homeRecurringDueList(rows.map(asTask), today) }
    }
  })

  r.route({
    method: 'POST',
    url: '/home/recurring',
    feature: 'home.reminders',
    handler: async (ctx, req) => {
      const body = parse(recurringCreateBody, req.body)
      const leadDays = body.leadDays ?? HOME_RECURRING_DEFAULT_LEAD_DAYS
      const problem = homeValidateRecurring({ title: body.title, everyDays: body.everyDays, anchorDate: body.anchorDate, leadDays })
      if (problem) throw badRequest(problem, 'invalid_job')
      const assignee = await resolveAssignee(ctx, body.assigneeId)
      const values = { title: body.title.trim(), everyDays: body.everyDays, anchorDate: body.anchorDate, leadDays, assigneeUserId: assignee }
      const [row] = await ctx.tx
        .insert(homeRecurringTasks)
        .values({ orgId: ctx.org.id, createdBy: ctx.user.id, ...values })
        .returning()
      await ctx.audit({ action: 'home.recurring.create', entity: 'home_recurring_task', entityId: row!.id, after: values })
      const [view] = await recurringView(ctx, [row!], businessToday(ctx.org.timeZone))
      return view
    }
  })

  r.route({
    method: 'PATCH',
    url: '/home/recurring/:taskId',
    feature: 'home.reminders',
    handler: async (ctx, req) => {
      const { taskId } = req.params as { taskId: string }
      const body = parse(recurringPatchBody, req.body)
      const [before] = await ctx.tx.select().from(homeRecurringTasks).where(eq(homeRecurringTasks.id, uuidOrNil(taskId)))
      if (!before || !mayTouch(ctx, before.assigneeUserId)) throw notFound('That job')
      const next = {
        title: body.title !== undefined ? body.title.trim() : before.title,
        everyDays: body.everyDays ?? before.everyDays,
        anchorDate: body.anchorDate ?? before.anchorDate,
        leadDays: body.leadDays ?? before.leadDays,
        active: body.active ?? before.active,
        assigneeUserId: before.assigneeUserId
      }
      const problem = homeValidateRecurring(next)
      if (problem) throw badRequest(problem, 'invalid_job')
      if (body.assigneeId !== undefined && body.assigneeId !== before.assigneeUserId) next.assigneeUserId = await resolveAssignee(ctx, body.assigneeId)
      // A new rhythm is a new series: the old ticks no longer name its occurrences.
      const seriesChanged = next.everyDays !== before.everyDays || next.anchorDate !== before.anchorDate
      const [row] = await ctx.tx
        .update(homeRecurringTasks)
        .set({ ...next, ...(seriesChanged ? { lastDoneOn: null, previousDoneOn: null, lastDoneBy: null } : {}) })
        .where(eq(homeRecurringTasks.id, before.id))
        .returning()
      const pick = (x: RecurringRow) => ({ title: x.title, everyDays: x.everyDays, anchorDate: x.anchorDate, leadDays: x.leadDays, active: x.active, assigneeUserId: x.assigneeUserId })
      await ctx.audit({ action: 'home.recurring.update', entity: 'home_recurring_task', entityId: before.id, before: pick(before), after: pick(row!) })
      const [view] = await recurringView(ctx, [row!], businessToday(ctx.org.timeZone))
      return view
    }
  })

  r.route({
    method: 'POST',
    url: '/home/recurring/:taskId/done',
    feature: 'home.reminders',
    handler: async (ctx, req) => {
      const { taskId } = req.params as { taskId: string }
      const body = parse(occurrenceBody, req.body)
      const [before] = await ctx.tx.select().from(homeRecurringTasks).where(eq(homeRecurringTasks.id, uuidOrNil(taskId)))
      if (!before || !mayTouch(ctx, before.assigneeUserId)) throw notFound('That job')
      const problem = homeRecurringCanTick(before, body.occurrence)
      if (problem) throw conflict(problem, 'cannot_tick')
      // Only an occurrence that is on the list (due, late, or inside its notice) may be ticked.
      const today = businessToday(ctx.org.timeZone)
      if (body.occurrence > addDays(today, Math.max(0, before.leadDays))) throw conflict('That one is not due yet.', 'not_due')
      const [row] = await ctx.tx
        .update(homeRecurringTasks)
        .set({ lastDoneOn: body.occurrence, previousDoneOn: before.lastDoneOn, lastDoneBy: ctx.user.id })
        .where(eq(homeRecurringTasks.id, before.id))
        .returning()
      await ctx.audit({
        action: 'home.recurring.done',
        entity: 'home_recurring_task',
        entityId: before.id,
        before: { title: before.title, lastDoneOn: before.lastDoneOn },
        after: { title: before.title, lastDoneOn: body.occurrence }
      })
      const [view] = await recurringView(ctx, [row!], today)
      return view
    }
  })

  r.route({
    method: 'POST',
    url: '/home/recurring/:taskId/undo',
    feature: 'home.reminders',
    handler: async (ctx, req) => {
      const { taskId } = req.params as { taskId: string }
      const body = parse(occurrenceBody, req.body)
      const [before] = await ctx.tx.select().from(homeRecurringTasks).where(eq(homeRecurringTasks.id, uuidOrNil(taskId)))
      if (!before || !mayTouch(ctx, before.assigneeUserId)) throw notFound('That job')
      if (before.lastDoneOn !== body.occurrence) throw conflict('Only the last tick can be undone.', 'cannot_undo')
      const [row] = await ctx.tx
        .update(homeRecurringTasks)
        .set({ lastDoneOn: before.previousDoneOn, previousDoneOn: null, lastDoneBy: null })
        .where(eq(homeRecurringTasks.id, before.id))
        .returning()
      await ctx.audit({
        action: 'home.recurring.undo',
        entity: 'home_recurring_task',
        entityId: before.id,
        before: { title: before.title, lastDoneOn: before.lastDoneOn },
        after: { title: before.title, lastDoneOn: before.previousDoneOn }
      })
      const [view] = await recurringView(ctx, [row!], businessToday(ctx.org.timeZone))
      return view
    }
  })

  r.route({
    method: 'DELETE',
    url: '/home/recurring/:taskId',
    feature: 'home.reminders',
    handler: async (ctx, req) => {
      const { taskId } = req.params as { taskId: string }
      const [before] = await ctx.tx.select().from(homeRecurringTasks).where(eq(homeRecurringTasks.id, uuidOrNil(taskId)))
      if (!before || !mayTouch(ctx, before.assigneeUserId)) throw notFound('That job')
      await ctx.tx.delete(homeRecurringTasks).where(eq(homeRecurringTasks.id, before.id))
      await ctx.audit({
        action: 'home.recurring.delete',
        entity: 'home_recurring_task',
        entityId: before.id,
        before: { title: before.title, everyDays: before.everyDays, anchorDate: before.anchorDate, assigneeUserId: before.assigneeUserId }
      })
      return { ok: true }
    }
  })

  // ------------------------------------------------------------------ people to hand work to

  r.route({
    method: 'GET',
    url: '/home/people',
    feature: 'home.reminders',
    permission: 'home.assign',
    handler: async (ctx) => {
      const list = await listWorkspaceMembers(ctx)
      return list.map((m) => ({ userId: m.userId, name: m.name, roleLabel: m.roleLabel, isMe: m.userId === ctx.user.id }))
    }
  })

  // ------------------------------------------------------------------ the morning brief

  r.route({
    method: 'GET',
    url: '/home/brief',
    feature: 'home.dashboard',
    handler: async (ctx) => {
      const clock = homeBusinessClock(Date.now(), ctx.org.timeZone)
      const today = clock?.day ?? businessToday(ctx.org.timeZone)
      // The Owner role's, by role as in RM; never a support visit's.
      if (ctx.member.role !== 'owner' || ctx.impersonatorId) return { day: today, due: false, fromHour: HOME_BRIEF_FROM_HOUR, forYou: false }
      const [seen] = await ctx.tx
        .select()
        .from(homeBriefSeen)
        .where(and(eq(homeBriefSeen.userId, ctx.user.id), eq(homeBriefSeen.kind, 'brief')))
      return { day: today, due: homeBriefIsDue(clock, seen?.day ?? null), fromHour: HOME_BRIEF_FROM_HOUR, forYou: true }
    }
  })

  r.route({
    method: 'POST',
    url: '/home/brief/close',
    feature: 'home.dashboard',
    noAuditBecause: 'closing the brief is the reader’s own bookkeeping, not a change to the business',
    handler: async (ctx, req) => {
      const body = parse(briefCloseBody, req.body)
      if (ctx.member.role !== 'owner') throw forbidden('The morning brief is the owner’s.')
      if (ctx.impersonatorId) throw forbidden('A support visit cannot close the owner’s brief.', 'support_access')
      const today = businessToday(ctx.org.timeZone)
      const [seen] = await ctx.tx
        .select()
        .from(homeBriefSeen)
        .where(and(eq(homeBriefSeen.userId, ctx.user.id), eq(homeBriefSeen.kind, 'brief')))
      const next = homeBriefNextDismissedDay(seen?.day ?? null, body.day, today)
      if (!next) throw badRequest('That brief is not for a day that has happened.', 'bad_day')
      await ctx.tx
        .insert(homeBriefSeen)
        .values({ orgId: ctx.org.id, userId: ctx.user.id, kind: 'brief', day: next })
        .onConflictDoUpdate({ target: [homeBriefSeen.orgId, homeBriefSeen.userId, homeBriefSeen.kind], set: { day: next } })
      return { day: next }
    }
  })
}
