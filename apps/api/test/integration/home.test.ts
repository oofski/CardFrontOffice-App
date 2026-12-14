import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { addDays, businessToday } from '@cfo/domain'
import { testOwnerUrl } from '../../../../tests/support/db'
import { addMember, Client, createTestApp, enableTwoFactor, ownerWithWorkspace, setPlan, signUp, uniqueSlug, type TestApp } from '../../../../tests/support/harness'

/**
 * HOME: reminders, to-dos, repeating jobs and the morning brief, over HTTP.
 * Invented people only.
 */

let t: TestApp
let W: Awaited<ReturnType<typeof ownerWithWorkspace>>
let manager: Awaited<ReturnType<typeof addMember>>
let packer: Awaited<ReturnType<typeof addMember>>
let sales: Awaited<ReturnType<typeof addMember>>
let other: Awaited<ReturnType<typeof ownerWithWorkspace>>
const base = () => `/api/o/${W.slug}/home`
const today = () => businessToday('America/Chicago')

async function ownerSql<T = any>(text: string, params: unknown[] = []): Promise<T[]> {
  const c = new pg.Client({ connectionString: testOwnerUrl() })
  await c.connect()
  try {
    return (await c.query(text, params)).rows as T[]
  } finally {
    await c.end()
  }
}

beforeAll(async () => {
  t = await createTestApp()
  W = await ownerWithWorkspace(t.app, 'Demo Breaks', uniqueSlug('demo'))
  await setPlan(W.orgId, 'team')
  manager = await addMember(t.app, W.client, W.slug, 'manager', 'Morgan Manager')
  packer = await addMember(t.app, W.client, W.slug, 'packer', 'Pat Packer')
  sales = await addMember(t.app, W.client, W.slug, 'sales', 'Sam Seller')
  other = await ownerWithWorkspace(t.app, 'Sample Wholesale', uniqueSlug('sample'))
  await setPlan(other.orgId, 'team')
})
afterAll(async () => {
  await t.close()
})

describe('reminders', () => {
  it('anyone may send one; only people with the inbox may read it', async () => {
    const sent = await packer.client.post(`${base()}/reminders`, { body: '  Out of bubble mailers  ' })
    expect(sent.status).toBe(200)
    expect(sent.body).toMatchObject({ body: 'Out of bubble mailers', fromName: 'Pat Packer', status: 'open', urgent: false })

    expect((await packer.client.get(`${base()}/reminders`)).status).toBe(403)
    expect((await sales.client.get(`${base()}/reminders`)).status).toBe(403)
    const inbox = await manager.client.get(`${base()}/reminders`)
    expect(inbox.status).toBe(200)
    expect(inbox.body.reminders.map((r: any) => r.body)).toContain('Out of bubble mailers')
  })

  it('lists open before done, urgent first, oldest first', async () => {
    const a = await sales.client.post(`${base()}/reminders`, { body: 'Plain one' })
    const b = await sales.client.post(`${base()}/reminders`, { body: 'Urgent one', urgent: true })
    const c = await sales.client.post(`${base()}/reminders`, { body: 'Finished one' })
    expect((await W.client.patch(`${base()}/reminders/${c.body.id}`, { status: 'done' })).body).toMatchObject({ status: 'done', doneByName: 'Demo Breaks Owner' })
    const list = (await W.client.get(`${base()}/reminders`)).body
    const order = list.reminders.map((r: any) => r.body)
    expect(order.indexOf('Urgent one')).toBe(0)
    expect(order.indexOf('Out of bubble mailers')).toBeLessThan(order.indexOf('Plain one'))
    expect(order.indexOf('Plain one')).toBeLessThan(order.indexOf('Finished one'))
    expect(list.urgent).toBe(1)
    expect(list.open).toBeGreaterThanOrEqual(3)
    void a
    void b
  })

  it('reopens, deletes, and keeps done ones only two weeks', async () => {
    const r = await sales.client.post(`${base()}/reminders`, { body: 'Old news' })
    await W.client.patch(`${base()}/reminders/${r.body.id}`, { status: 'done' })
    await ownerSql(`update home_reminders set done_at = now() - interval '15 days' where id = $1`, [r.body.id])
    expect((await W.client.get(`${base()}/reminders`)).body.reminders.some((x: any) => x.id === r.body.id)).toBe(false)

    const s = await sales.client.post(`${base()}/reminders`, { body: 'Undo me' })
    await W.client.patch(`${base()}/reminders/${s.body.id}`, { status: 'done' })
    const back = await W.client.patch(`${base()}/reminders/${s.body.id}`, { status: 'open' })
    expect(back.body).toMatchObject({ status: 'open', doneAt: null, doneByName: null })
    expect((await W.client.delete(`${base()}/reminders/${s.body.id}`)).status).toBe(200)
    expect((await W.client.patch(`${base()}/reminders/${s.body.id}`, { status: 'done' })).status).toBe(404)
  })

  it('refuses an empty or over-long reminder, and a bad date', async () => {
    expect((await sales.client.post(`${base()}/reminders`, { body: '   ' })).status).toBe(400)
    expect((await sales.client.post(`${base()}/reminders`, { body: 'x'.repeat(501) })).status).toBe(400)
    expect((await sales.client.post(`${base()}/reminders`, { body: 'Date', dueDate: '2026-02-30' })).status).toBe(400)
  })

  it('writes every change to the audit log', async () => {
    const r = await sales.client.post(`${base()}/reminders`, { body: 'Audited' })
    await manager.client.patch(`${base()}/reminders/${r.body.id}`, { status: 'done' })
    const rows = await ownerSql(`select action, user_id from audit_log where entity_id = $1 order by created_at`, [r.body.id])
    expect(rows).toEqual([
      { action: 'home.reminder.create', user_id: sales.userId },
      { action: 'home.reminder.done', user_id: manager.userId }
    ])
  })
})

describe('to-dos', () => {
  it('everyone has their own list', async () => {
    const mine = await packer.client.post(`${base()}/todos`, { body: 'Tape the boxes' })
    expect(mine.status).toBe(200)
    expect(mine.body).toMatchObject({ body: 'Tape the boxes', assigneeId: packer.userId, done: false })
    const list = await packer.client.get(`${base()}/todos`)
    expect(list.body.todos.map((x: any) => x.body)).toEqual(['Tape the boxes'])
    // Nobody else's to-dos show on your own list.
    expect((await sales.client.get(`${base()}/todos`)).body.todos.some((x: any) => x.body === 'Tape the boxes')).toBe(false)
  })

  it('only people who hand out work may use somebody else’s list', async () => {
    expect((await sales.client.post(`${base()}/todos`, { body: 'For Pat', assigneeId: packer.userId })).status).toBe(403)
    expect((await sales.client.get(`${base()}/todos?who=${packer.userId}`)).status).toBe(403)
    expect((await sales.client.get(`${base()}/todos?who=all`)).status).toBe(403)

    const given = await manager.client.post(`${base()}/todos`, { body: 'Count the singles', assigneeId: packer.userId })
    expect(given.status).toBe(200)
    expect(given.body).toMatchObject({ assigneeName: 'Pat Packer', createdByName: 'Morgan Manager' })
    expect((await packer.client.get(`${base()}/todos`)).body.todos.map((x: any) => x.body)).toContain('Count the singles')
    expect((await manager.client.get(`${base()}/todos?who=${packer.userId}`)).body.todos.length).toBe(2)
    expect((await W.client.get(`${base()}/todos?who=all`)).body.who).toBe('all')
  })

  it('will not put a to-do on the list of someone outside the workspace', async () => {
    const r = await manager.client.post(`${base()}/todos`, { body: 'Nope', assigneeId: other.userId })
    expect(r.status).toBe(400)
    expect(r.body.code).toBe('not_a_member')
    expect((await manager.client.get(`${base()}/todos?who=${other.userId}`)).status).toBe(404)
  })

  it('another person’s to-do reads as not found without the permission', async () => {
    const item = (await packer.client.get(`${base()}/todos`)).body.todos[0]
    expect((await sales.client.patch(`${base()}/todos/${item.id}`, { done: true })).status).toBe(404)
    expect((await sales.client.delete(`${base()}/todos/${item.id}`)).status).toBe(404)
  })

  it('ticks, un-ticks, edits, and clears the ticked ones', async () => {
    const item = (await packer.client.post(`${base()}/todos`, { body: 'Sweep up' })).body
    const done = await packer.client.patch(`${base()}/todos/${item.id}`, { done: true })
    expect(done.body.done).toBe(true)
    expect(done.body.doneAt).not.toBeNull()
    const undone = await packer.client.patch(`${base()}/todos/${item.id}`, { done: false })
    expect(undone.body).toMatchObject({ done: false, doneAt: null })
    expect((await packer.client.patch(`${base()}/todos/${item.id}`, { body: 'Sweep up the back room' })).body.body).toBe('Sweep up the back room')
    expect((await packer.client.patch(`${base()}/todos/${item.id}`, { body: '' })).status).toBe(400)
    await packer.client.patch(`${base()}/todos/${item.id}`, { done: true })

    const list = (await packer.client.get(`${base()}/todos`)).body.todos
    expect(list[list.length - 1].id).toBe(item.id)

    const cleared = await packer.client.post(`${base()}/todos/clear-done`, {})
    expect(cleared.body.cleared).toBe(1)
    expect((await packer.client.get(`${base()}/todos`)).body.todos.some((x: any) => x.id === item.id)).toBe(false)
    const actions = (await ownerSql(`select action from audit_log where entity_id = $1 order by created_at`, [item.id])).map((x) => x.action)
    expect(actions).toEqual(['home.todo.create', 'home.todo.done', 'home.todo.reopen', 'home.todo.update', 'home.todo.done'])
  })
})

describe('repeating jobs', () => {
  it('asks for the occurrence that is due today in the workspace’s zone', async () => {
    const anchor = addDays(today(), -14)
    const r = await W.client.post(`${base()}/recurring`, { title: 'Run payroll', everyDays: 7, anchorDate: anchor })
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ everyLabel: 'Every week', leadDays: 2, lastDoneOn: null })
    expect(r.body.due).toMatchObject({ dueOn: today(), daysLate: 0 })
    const list = await W.client.get(`${base()}/recurring`)
    expect(list.body.today).toBe(today())
    expect(list.body.due.map((d: any) => d.title)).toContain('Run payroll')
  })

  it('stays on the list when missed, ticks the day it was due, and undoes', async () => {
    const anchor = addDays(today(), -3)
    const job = (await W.client.post(`${base()}/recurring`, { title: 'Count the till', everyDays: 7, anchorDate: anchor, leadDays: 1 })).body
    expect(job.due).toMatchObject({ dueOn: anchor, daysLate: 3 })

    // Ticking Friday for a Tuesday job would drift the series: refused.
    const wrong = await W.client.post(`${base()}/recurring/${job.id}/done`, { occurrence: addDays(anchor, 1) })
    expect(wrong.status).toBe(409)
    expect(wrong.body.code).toBe('cannot_tick')

    const ticked = await W.client.post(`${base()}/recurring/${job.id}/done`, { occurrence: anchor })
    expect(ticked.status).toBe(200)
    expect(ticked.body).toMatchObject({ lastDoneOn: anchor, previousDoneOn: null, lastDoneByName: 'Demo Breaks Owner', due: null })

    // The next one is four days out, beyond its one day of notice.
    const early = await W.client.post(`${base()}/recurring/${job.id}/done`, { occurrence: addDays(anchor, 7) })
    expect(early.status).toBe(409)
    expect(early.body.code).toBe('not_due')

    expect((await W.client.post(`${base()}/recurring/${job.id}/done`, { occurrence: anchor })).body.code).toBe('cannot_tick')
    expect((await W.client.post(`${base()}/recurring/${job.id}/undo`, { occurrence: addDays(anchor, -7) })).body.code).toBe('cannot_undo')
    const undone = await W.client.post(`${base()}/recurring/${job.id}/undo`, { occurrence: anchor })
    expect(undone.body).toMatchObject({ lastDoneOn: null, due: { dueOn: anchor, daysLate: 3 } })
  })

  it('a new rhythm is a new series: the ticks are reset', async () => {
    const anchor = today()
    const job = (await W.client.post(`${base()}/recurring`, { title: 'Order supplies', everyDays: 14, anchorDate: anchor })).body
    await W.client.post(`${base()}/recurring/${job.id}/done`, { occurrence: anchor })
    const renamed = await W.client.patch(`${base()}/recurring/${job.id}`, { title: 'Order shipping supplies' })
    expect(renamed.body).toMatchObject({ title: 'Order shipping supplies', lastDoneOn: anchor })
    const moved = await W.client.patch(`${base()}/recurring/${job.id}`, { everyDays: 7 })
    expect(moved.body).toMatchObject({ everyDays: 7, lastDoneOn: null, previousDoneOn: null })
    const paused = await W.client.patch(`${base()}/recurring/${job.id}`, { active: false })
    expect(paused.body.due).toBeNull()
  })

  it('refuses bad jobs and keeps other people’s jobs to people who hand out work', async () => {
    expect((await W.client.post(`${base()}/recurring`, { title: '', everyDays: 7, anchorDate: today() })).status).toBe(400)
    expect((await W.client.post(`${base()}/recurring`, { title: 'x', everyDays: 0, anchorDate: today() })).status).toBe(400)
    expect((await W.client.post(`${base()}/recurring`, { title: 'x', everyDays: 400, anchorDate: today() })).status).toBe(400)
    expect((await W.client.post(`${base()}/recurring`, { title: 'x', everyDays: 7, anchorDate: today(), leadDays: 61 })).status).toBe(400)

    const forPat = await manager.client.post(`${base()}/recurring`, { title: 'Restock the packing bench', everyDays: 1, anchorDate: today(), assigneeId: packer.userId })
    expect(forPat.body.assigneeName).toBe('Pat Packer')
    const patSees = (await packer.client.get(`${base()}/recurring`)).body
    expect(patSees.tasks.map((x: any) => x.title)).toEqual(['Restock the packing bench'])
    expect((await packer.client.post(`${base()}/recurring/${forPat.body.id}/done`, { occurrence: today() })).status).toBe(200)
    expect((await sales.client.post(`${base()}/recurring/${forPat.body.id}/undo`, { occurrence: today() })).status).toBe(404)
    expect((await sales.client.post(`${base()}/recurring`, { title: 'x', everyDays: 7, anchorDate: today(), assigneeId: packer.userId })).status).toBe(403)
  })

  it('people to hand work to are this workspace’s members only', async () => {
    expect((await sales.client.get(`${base()}/people`)).status).toBe(403)
    const people = (await manager.client.get(`${base()}/people`)).body
    expect(people.map((p: any) => p.name).sort()).toEqual(['Demo Breaks Owner', 'Morgan Manager', 'Pat Packer', 'Sam Seller'])
    expect(people.find((p: any) => p.isMe).name).toBe('Morgan Manager')
  })
})

describe('morning brief', () => {
  it('is the owner role’s only', async () => {
    const mgr = await manager.client.get(`${base()}/brief`)
    expect(mgr.body).toMatchObject({ forYou: false, due: false })
    expect((await manager.client.post(`${base()}/brief/close`, { day: today() })).status).toBe(403)
    const own = await W.client.get(`${base()}/brief`)
    expect(own.body).toMatchObject({ forYou: true, day: today(), fromHour: 8 })
  })

  it('closes for the day it was for, and refuses a day still to come', async () => {
    expect((await W.client.post(`${base()}/brief/close`, { day: addDays(today(), 1) })).status).toBe(400)
    const closed = await W.client.post(`${base()}/brief/close`, { day: today() })
    expect(closed.body.day).toBe(today())
    expect((await W.client.get(`${base()}/brief`)).body.due).toBe(false)
    // An older day never moves the record back.
    expect((await W.client.post(`${base()}/brief/close`, { day: addDays(today(), -1) })).body.day).toBe(today())
  })

  it('never shows to a support visit', async () => {
    const a = await signUp(t.app, 'Riley Support')
    await ownerSql(`update users set role = 'admin' where id = $1`, [a.userId])
    await enableTwoFactor(a.client)
    const visit = new Client(t.app)
    visit.cookies = new Map(a.client.cookies)
    expect((await visit.post(`/api/admin/workspaces/${W.orgId}/support`, { userId: W.userId, reason: 'Checking the home screen' })).status).toBe(200)
    expect((await visit.get(`${base()}/brief`)).body.forYou).toBe(false)
    const close = await visit.post(`${base()}/brief/close`, { day: today() })
    expect(close.status).toBe(403)
    expect(close.body.code).toBe('support_access')
    // A visit's writes are the owner's, with the admin as impersonator.
    const sent = await visit.post(`${base()}/reminders`, { body: 'Left by support' })
    const rows = await ownerSql(`select user_id, impersonator_id from audit_log where entity_id = $1`, [sent.body.id])
    expect(rows[0]).toEqual({ user_id: W.userId, impersonator_id: a.userId })
    await visit.post('/api/support/end')
  })
})

describe('plans', () => {
  it('reminders and lists need Solo or above', async () => {
    const small = await ownerWithWorkspace(t.app, 'Tiny Breaks', uniqueSlug('tiny'))
    const r = await small.client.get(`/api/o/${small.slug}/home/todos`)
    expect(r.status).toBe(403)
    expect(r.body.code).toBe('not_in_plan')
    expect((await small.client.get(`/api/o/${small.slug}/home/brief`)).status).toBe(403)
  })
})
