import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import {
  PEOPLE_MESSAGE_PREVIEW,
  peopleIsThreadKind,
  peopleThreadKindFor,
  peopleThreadTitle,
  peopleValidateMessage,
  peopleValidateThread,
  type PeopleThreadKind
} from '@cfo/domain'
import { peopleMessageParticipants, peopleMessages, peopleMessageThreads, peopleStaff } from '@cfo/db'
import type { OrgCtx, OrgRouter } from '../../platform/orgRoute'
import { badRequest, forbidden, notFound } from '../../platform/errors'
import { parse, uuidOrNil } from '../../platform/validate'
import { ensureMe, isCurrent, type StaffRow } from './common'
import { currentStaff } from './staffRoutes'

/**
 * TEAM MESSAGES. Everybody with messages.use reads and replies to the
 * conversations they are in. Starting a conversation, messaging everyone and
 * adding people need messages.broadcast. A conversation answers 404 to
 * anybody not in it. Audit entries record who wrote to which conversation,
 * never what they wrote.
 */

type ThreadRow = typeof peopleMessageThreads.$inferSelect

async function participantsFor(ctx: OrgCtx, threadIds: string[]) {
  if (threadIds.length === 0) return new Map<string, Array<{ staffId: string; name: string; role: string; lastReadAt: string | null }>>()
  const rows = await ctx.tx
    .select({ threadId: peopleMessageParticipants.threadId, staffId: peopleMessageParticipants.staffId, lastReadAt: peopleMessageParticipants.lastReadAt, name: peopleStaff.name, role: peopleStaff.role })
    .from(peopleMessageParticipants)
    .innerJoin(peopleStaff, eq(peopleStaff.id, peopleMessageParticipants.staffId))
    .where(inArray(peopleMessageParticipants.threadId, threadIds))
    .orderBy(asc(peopleStaff.name))
  const out = new Map<string, Array<{ staffId: string; name: string; role: string; lastReadAt: string | null }>>()
  for (const r of rows) {
    const list = out.get(r.threadId) ?? []
    list.push({ staffId: r.staffId, name: r.name, role: r.role, lastReadAt: r.lastReadAt?.toISOString() ?? null })
    out.set(r.threadId, list)
  }
  return out
}

function kindOf(v: string): PeopleThreadKind {
  return peopleIsThreadKind(v) ? v : 'group'
}

async function summaries(ctx: OrgCtx, me: StaffRow, only?: string) {
  const threads = await ctx.tx
    .select({ thread: peopleMessageThreads })
    .from(peopleMessageThreads)
    .innerJoin(peopleMessageParticipants, and(eq(peopleMessageParticipants.threadId, peopleMessageThreads.id), eq(peopleMessageParticipants.staffId, me.id)))
    .where(only ? eq(peopleMessageThreads.id, only) : undefined)
    .orderBy(desc(sql`coalesce(${peopleMessageThreads.lastMessageAt}, ${peopleMessageThreads.createdAt})`))
  const ids = threads.map((t) => t.thread.id)
  const people = await participantsFor(ctx, ids)
  const unread = new Map<string, number>()
  if (ids.length) {
    const rows = await ctx.tx
      .select({ threadId: peopleMessages.threadId, n: sql<number>`count(*)::int` })
      .from(peopleMessages)
      .innerJoin(peopleMessageParticipants, and(eq(peopleMessageParticipants.threadId, peopleMessages.threadId), eq(peopleMessageParticipants.staffId, me.id)))
      .where(
        and(
          inArray(peopleMessages.threadId, ids),
          sql`${peopleMessages.authorStaffId} is distinct from ${me.id}`,
          sql`(${peopleMessageParticipants.lastReadAt} is null or ${peopleMessages.createdAt} > ${peopleMessageParticipants.lastReadAt})`
        )
      )
      .groupBy(peopleMessages.threadId)
    for (const r of rows) unread.set(r.threadId, r.n)
  }
  return threads.map(({ thread: t }) => summary(t, people.get(t.id) ?? [], unread.get(t.id) ?? 0, me.id))
}

function summary(t: ThreadRow, participants: Array<{ staffId: string; name: string; role: string; lastReadAt: string | null }>, unread: number, meId: string) {
  const kind = kindOf(t.kind)
  return {
    id: t.id,
    kind,
    title: t.title,
    displayTitle: peopleThreadTitle({ title: t.title, kind, participants }, meId),
    participants,
    lastMessage: t.lastMessage,
    lastMessageAt: t.lastMessageAt?.toISOString() ?? null,
    lastMessageByStaffId: t.lastMessageByStaffId,
    unread,
    createdAt: t.createdAt.toISOString()
  }
}

/** The thread, if the caller is in it; 404 otherwise (as if it did not exist). */
async function threadForMe(ctx: OrgCtx, me: StaffRow, threadId: string): Promise<ThreadRow> {
  const [row] = await ctx.tx
    .select({ thread: peopleMessageThreads })
    .from(peopleMessageThreads)
    .innerJoin(peopleMessageParticipants, and(eq(peopleMessageParticipants.threadId, peopleMessageThreads.id), eq(peopleMessageParticipants.staffId, me.id)))
    .where(eq(peopleMessageThreads.id, uuidOrNil(threadId)))
  if (!row) throw notFound('That conversation')
  return row.thread
}

async function markRead(ctx: OrgCtx, threadId: string, staffId: string, at = new Date()): Promise<void> {
  await ctx.tx
    .update(peopleMessageParticipants)
    .set({ lastReadAt: sql`greatest(coalesce(${peopleMessageParticipants.lastReadAt}, ${at}), ${at})`, updatedAt: at })
    .where(and(eq(peopleMessageParticipants.threadId, threadId), eq(peopleMessageParticipants.staffId, staffId)))
}

async function post(ctx: OrgCtx, threadId: string, me: StaffRow, text: string) {
  const at = new Date()
  const [m] = await ctx.tx.insert(peopleMessages).values({ orgId: ctx.org.id, threadId, authorStaffId: me.id, body: text, createdAt: at }).returning()
  await ctx.tx
    .update(peopleMessageThreads)
    .set({ lastMessageAt: at, lastMessageByStaffId: me.id, lastMessage: text.slice(0, PEOPLE_MESSAGE_PREVIEW), updatedAt: at })
    .where(eq(peopleMessageThreads.id, threadId))
  await markRead(ctx, threadId, me.id, at)
  return m!
}

/** Look up every id through ctx.tx: only current members of this team can be added. */
async function currentPeople(ctx: OrgCtx, ids: readonly string[]): Promise<StaffRow[]> {
  const clean = [...new Set(ids.map((i) => uuidOrNil(i)))]
  if (clean.length === 0) return []
  const rows = await ctx.tx.select().from(peopleStaff).where(inArray(peopleStaff.id, clean))
  if (rows.length !== clean.length || rows.some((r) => !isCurrent(r))) throw notFound('One of those people')
  return rows
}

async function start(ctx: OrgCtx, me: StaffRow, people: StaffRow[], kind: PeopleThreadKind, title: string, body: string | null) {
  const everyone = new Map(people.map((p) => [p.id, p]))
  everyone.set(me.id, me)
  const [thread] = await ctx.tx.insert(peopleMessageThreads).values({ orgId: ctx.org.id, kind, title, createdByStaffId: me.id }).returning()
  await ctx.tx
    .insert(peopleMessageParticipants)
    .values([...everyone.keys()].map((staffId) => ({ orgId: ctx.org.id, threadId: thread!.id, staffId, addedByStaffId: me.id })))
  await markRead(ctx, thread!.id, me.id)
  if (body) await post(ctx, thread!.id, me, body)
  await ctx.audit({
    action: 'people.thread.create',
    entity: 'people_message_thread',
    entityId: thread!.id,
    after: { kind, title, participants: [...everyone.keys()], firstMessageCharacters: body?.length ?? 0 }
  })
  return (await summaries(ctx, me, thread!.id))[0]!
}

const newThread = z.object({
  participantIds: z.array(z.string()).max(500),
  title: z.string().max(200).nullable().optional(),
  body: z.string().max(10_000).nullable().optional()
})
const sendBody = z.object({ body: z.string().max(10_000) })
const addBody = z.object({ staffIds: z.array(z.string()).min(1).max(500) })
const broadcastBody = z.object({ title: z.string().max(200).nullable().optional(), body: z.string().max(10_000) })

export function registerMessageRoutes(r: OrgRouter): void {
  r.route({
    method: 'GET',
    url: '/people/messages',
    feature: 'people.messages',
    permission: 'messages.use',
    handler: async (ctx) => summaries(ctx, await ensureMe(ctx))
  })

  /** One conversation with its newest 500 messages, oldest first. */
  r.route({
    method: 'GET',
    url: '/people/messages/:peopleThreadId',
    feature: 'people.messages',
    permission: 'messages.use',
    handler: async (ctx, req) => {
      const { peopleThreadId } = req.params as { peopleThreadId: string }
      const me = await ensureMe(ctx)
      const thread = await threadForMe(ctx, me, peopleThreadId)
      const rows = await ctx.tx
        .select({ m: peopleMessages, name: peopleStaff.name })
        .from(peopleMessages)
        .leftJoin(peopleStaff, eq(peopleStaff.id, peopleMessages.authorStaffId))
        .where(eq(peopleMessages.threadId, thread.id))
        .orderBy(desc(peopleMessages.createdAt), desc(peopleMessages.id))
        .limit(500)
      const people = await participantsFor(ctx, [thread.id])
      return {
        ...summary(thread, people.get(thread.id) ?? [], 0, me.id),
        messages: rows.reverse().map(({ m, name }) => ({
          id: m.id,
          authorStaffId: m.authorStaffId,
          authorName: name ?? 'Former colleague',
          body: m.body,
          createdAt: m.createdAt.toISOString(),
          mine: m.authorStaffId === me.id
        }))
      }
    }
  })

  /** Start a conversation. Two people make a direct one; more make a group. */
  r.route({
    method: 'POST',
    url: '/people/messages',
    feature: 'people.messages',
    permission: 'messages.broadcast',
    handler: async (ctx, req) => {
      const body = parse(newThread, req.body)
      const problem = peopleValidateThread({ participantIds: body.participantIds, title: body.title, body: body.body })
      if (problem) throw badRequest(problem)
      const me = await ensureMe(ctx)
      const people = (await currentPeople(ctx, body.participantIds)).filter((p) => p.id !== me.id)
      if (people.length === 0) throw badRequest('Pick at least one person.')
      return start(ctx, me, people, peopleThreadKindFor(people.length + 1), (body.title ?? '').trim(), body.body?.trim() || null)
    }
  })

  /** One message to everybody on the team right now, as a new conversation. */
  r.route({
    method: 'POST',
    url: '/people/messages/broadcast',
    feature: 'people.messages',
    permission: 'messages.broadcast',
    handler: async (ctx, req) => {
      const body = parse(broadcastBody, req.body)
      const problem = peopleValidateMessage(body.body)
      if (problem) throw badRequest(problem)
      const me = await ensureMe(ctx)
      const everyone = (await currentStaff(ctx)).filter((p) => p.id !== me.id)
      if (everyone.length === 0) throw badRequest('There is nobody else on the team yet.')
      return start(ctx, me, everyone, 'broadcast', (body.title ?? '').trim() || 'Everyone', body.body.trim())
    }
  })

  /** Reply. Only somebody in the conversation can. */
  r.route({
    method: 'POST',
    url: '/people/messages/:peopleThreadId/messages',
    feature: 'people.messages',
    permission: 'messages.use',
    handler: async (ctx, req) => {
      const { peopleThreadId } = req.params as { peopleThreadId: string }
      const me = await ensureMe(ctx)
      const thread = await threadForMe(ctx, me, peopleThreadId)
      const body = parse(sendBody, req.body)
      const problem = peopleValidateMessage(body.body)
      if (problem) throw badRequest(problem)
      const m = await post(ctx, thread.id, me, body.body.trim())
      await ctx.audit({ action: 'people.message.send', entity: 'people_message', entityId: m.id, after: { threadId: thread.id, characters: m.body.length } })
      return { id: m.id, authorStaffId: me.id, authorName: me.name, body: m.body, createdAt: m.createdAt.toISOString(), mine: true }
    }
  })

  /** Mark a conversation read up to now. */
  r.route({
    method: 'POST',
    url: '/people/messages/:peopleThreadId/read',
    feature: 'people.messages',
    permission: 'messages.use',
    noAuditBecause: 'Marking a conversation read moves only the reader’s own place in it.',
    handler: async (ctx, req) => {
      const { peopleThreadId } = req.params as { peopleThreadId: string }
      const me = await ensureMe(ctx)
      const thread = await threadForMe(ctx, me, peopleThreadId)
      await markRead(ctx, thread.id, me.id)
      return { ok: true }
    }
  })

  /** Add people to a conversation the caller is in. */
  r.route({
    method: 'POST',
    url: '/people/messages/:peopleThreadId/people',
    feature: 'people.messages',
    permission: 'messages.use',
    handler: async (ctx, req) => {
      const { peopleThreadId } = req.params as { peopleThreadId: string }
      const me = await ensureMe(ctx)
      const thread = await threadForMe(ctx, me, peopleThreadId)
      if (!ctx.can('messages.broadcast')) throw forbidden('Adding people to a conversation needs permission to start conversations.')
      const body = parse(addBody, req.body)
      const people = await currentPeople(ctx, body.staffIds)
      const added = await ctx.tx
        .insert(peopleMessageParticipants)
        .values(people.map((p) => ({ orgId: ctx.org.id, threadId: thread.id, staffId: p.id, addedByStaffId: me.id })))
        .onConflictDoNothing()
        .returning({ staffId: peopleMessageParticipants.staffId })
      if (thread.kind === 'direct' && added.length) await ctx.tx.update(peopleMessageThreads).set({ kind: 'group' }).where(eq(peopleMessageThreads.id, thread.id))
      await ctx.audit({ action: 'people.thread.add', entity: 'people_message_thread', entityId: thread.id, after: { added: added.map((a) => a.staffId) } })
      return (await summaries(ctx, me, thread.id))[0]
    }
  })

  /** Leave a conversation. It stays for everybody else. */
  r.route({
    method: 'POST',
    url: '/people/messages/:peopleThreadId/leave',
    feature: 'people.messages',
    permission: 'messages.use',
    handler: async (ctx, req) => {
      const { peopleThreadId } = req.params as { peopleThreadId: string }
      const me = await ensureMe(ctx)
      const thread = await threadForMe(ctx, me, peopleThreadId)
      await ctx.tx.delete(peopleMessageParticipants).where(and(eq(peopleMessageParticipants.threadId, thread.id), eq(peopleMessageParticipants.staffId, me.id)))
      await ctx.audit({ action: 'people.thread.leave', entity: 'people_message_thread', entityId: thread.id, before: { staffId: me.id } })
      return { ok: true }
    }
  })
}
