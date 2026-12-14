import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { addDays, businessToday, newId } from '@cfo/domain'
import { testOwnerUrl } from '../../../../tests/support/db'
import { addMember, Client, createTestApp, enableTwoFactor, ownerWithWorkspace, setPlan, signUp, uniqueSlug, type TestApp } from '../../../../tests/support/harness'

/**
 * HISTORY: who did what (read from the audit log) and time on the app.
 * Invented people only.
 */

let t: TestApp
let W: Awaited<ReturnType<typeof ownerWithWorkspace>>
let other: Awaited<ReturnType<typeof ownerWithWorkspace>>
let admin: Awaited<ReturnType<typeof addMember>>
let manager: Awaited<ReturnType<typeof addMember>>
let staff: { client: Client; userId: string }
const url = (path = '') => `/api/o/${W.slug}/history${path}`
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
  other = await ownerWithWorkspace(t.app, 'Sample Wholesale', uniqueSlug('sample'))
  for (const w of [W, other]) await setPlan(w.orgId, 'team')
  admin = await addMember(t.app, W.client, W.slug, 'admin', 'Alex Admin')
  manager = await addMember(t.app, W.client, W.slug, 'manager', 'Morgan Manager')

  // A platform admin, for the console's own lines and a support visit.
  const s = await signUp(t.app, 'Casey Console')
  await ownerSql(`update users set role = 'admin' where id = $1`, [s.userId])
  await enableTwoFactor(s.client)
  staff = s

  await W.client.post(`/api/o/${W.slug}/notes`, { body: 'Reorder top loaders' })
  await other.client.post(`/api/o/${other.slug}/notes`, { body: 'Other workspace secret note' })
})
afterAll(async () => {
  await t.close()
})

describe('who did what', () => {
  it('reads the workspace’s own lines in plain words, newest first', async () => {
    const r = await W.client.get(url())
    expect(r.status).toBe(200)
    const first = r.body.entries[0]
    expect(first).toMatchObject({ action: 'note.create', words: 'Wrote a note', area: 'note', areaLabel: 'Notes', record: 'N-1001' })
    expect(first.changes).toContainEqual({ field: 'body', label: 'Body', from: null, to: 'Reorder top loaders' })
    expect(first.by).toEqual({ id: W.userId, name: 'Demo Breaks Owner' })
    expect(first.impersonator).toBeNull()
    expect(r.body.entries.map((e: any) => e.action)).toContain('workspace.create')
    expect(JSON.stringify(r.body)).not.toContain('Other workspace secret note')
  })

  it('NEVER shows the console’s admin.* or platform.* lines, even when searched for', async () => {
    // A console note about this client, written with its org_id: staff's words.
    await ownerSql(
      `insert into audit_log (id, org_id, user_id, action, entity, entity_id, after) values ($1, $2, $3, 'admin.crm.activity.create', 'client_activity', $4, $5)`,
      [newId(), W.orgId, staff.userId, newId(), JSON.stringify({ body: 'Console only: pricing talk' })]
    )
    await ownerSql(`insert into audit_log (id, org_id, action, entity, after) values ($1, $2, 'platform.reindex', 'org', $3)`, [newId(), W.orgId, JSON.stringify({ note: 'Console only: operator' })])

    const all = await W.client.get(url('?limit=200'))
    const actions = all.body.entries.map((e: any) => e.action as string)
    expect(actions.some((a: string) => a.startsWith('admin.') || a.startsWith('platform.'))).toBe(false)
    expect(JSON.stringify(all.body)).not.toContain('Console only')
    expect((await W.client.get(url('?q=Console'))).body.entries).toEqual([])
    expect((await W.client.get(url('?q=admin.crm'))).body.entries).toEqual([])
    expect((await W.client.get(url('?area=admin'))).body.entries).toEqual([])
    expect((await W.client.get(url('?area=platform'))).body.entries).toEqual([])
    expect((await W.client.get(url(`?who=${staff.userId}`))).body.entries).toEqual([])
    const filters = await W.client.get(url('/filters'))
    expect(filters.body.areas.map((a: any) => a.key)).not.toContain('admin')
    expect(filters.body.people.map((p: any) => p.id)).not.toContain(staff.userId)
  })

  it('shows support visits with the visiting admin, but not staff’s reason', async () => {
    const visit = new Client(t.app)
    visit.cookies = new Map(staff.client.cookies)
    expect((await visit.post(`/api/admin/workspaces/${W.orgId}/support`, { userId: W.userId, reason: 'Private reason from staff' })).status).toBe(200)
    const note = await visit.post(`/api/o/${W.slug}/notes`, { body: 'Fixed by support' })
    await visit.post('/api/support/end')

    const r = await W.client.get(url())
    const byVisit = r.body.entries.find((e: any) => e.entityId === note.body.id)
    expect(byVisit.by.name).toBe('Demo Breaks Owner')
    expect(byVisit.impersonator).toEqual({ id: staff.userId, name: 'Casey Console' })
    const start = r.body.entries.find((e: any) => e.action === 'support.start')
    expect(start).toMatchObject({ words: 'Card Front Office support opened the workspace', record: null, changes: [] })
    expect(start.impersonator.name).toBe('Casey Console')
    expect(JSON.stringify(r.body)).not.toContain('Private reason')
    expect((await W.client.get(url('?q=Private'))).body.entries).toEqual([])
  })

  it('filters by person, area, record and dates, and shows a record’s own history', async () => {
    const n = await manager.client.post(`/api/o/${W.slug}/notes`, { body: 'Manager note' })
    await manager.client.patch(`/api/o/${W.slug}/notes/${n.body.id}`, { body: 'Manager note, edited' })

    const byManager = (await W.client.get(url(`?who=${manager.userId}`))).body.entries
    expect(byManager.length).toBeGreaterThanOrEqual(3) // accepted the invitation, wrote, edited
    expect(byManager.every((e: any) => e.by.id === manager.userId)).toBe(true)

    const record = (await W.client.get(url(`?entity=note&entityId=${n.body.id}`))).body.entries
    expect(record.map((e: any) => e.action)).toEqual(['note.update', 'note.create'])
    expect(record[0].changes).toEqual([{ field: 'body', label: 'Body', from: 'Manager note', to: 'Manager note, edited' }])

    const access = (await W.client.get(url('?area=access'))).body.entries
    expect(access.length).toBeGreaterThan(0)
    expect(access.every((e: any) => e.action.startsWith('invitation.') || e.action.startsWith('member.'))).toBe(true)

    expect((await W.client.get(url(`?from=${today()}&to=${today()}`))).body.entries.length).toBeGreaterThan(0)
    expect((await W.client.get(url(`?from=${addDays(today(), 1)}`))).body.entries).toEqual([])
    expect((await W.client.get(url(`?to=${addDays(today(), -1)}`))).body.entries).toEqual([])
    expect((await W.client.get(url('?q=edited'))).body.entries.map((e: any) => e.entityId)).toContain(n.body.id)
  })

  it('names the people in a line’s details, never their ids', async () => {
    const todo = await W.client.post(`/api/o/${W.slug}/home/todos`, { body: 'Count the singles', assigneeId: manager.userId })
    const [line] = (await W.client.get(url(`?entity=home_todo&entityId=${todo.body.id}`))).body.entries
    expect(line.changes).toContainEqual({ field: 'assigneeUserId', label: 'Assignee', from: null, to: 'Morgan Manager' })
    expect(JSON.stringify(line)).not.toContain(manager.userId)
  })

  it('pages with Show older and never reaches into another workspace’s cursor', async () => {
    const first = (await W.client.get(url('?limit=2'))).body
    expect(first.entries.length).toBe(2)
    expect(first.more).toBe(true)
    const second = (await W.client.get(url(`?limit=2&before=${first.next}`))).body
    expect(second.entries[0].id).not.toBe(first.entries[0].id)
    expect(new Date(second.entries[0].at).getTime()).toBeLessThanOrEqual(new Date(first.entries[1].at).getTime())
    const otherTop = (await other.client.get(`/api/o/${other.slug}/history?limit=1`)).body.entries[0]
    expect((await W.client.get(url(`?before=${otherTop.id}`))).body.entries).toEqual([])
  })

  it('needs history.view and the Team plan', async () => {
    expect((await manager.client.get(url())).status).toBe(403)
    expect((await admin.client.get(url())).status).toBe(200)
    const small = await ownerWithWorkspace(t.app, 'Tiny Breaks', uniqueSlug('tiny'))
    await setPlan(small.orgId, 'solo')
    const r = await small.client.get(`/api/o/${small.slug}/history`)
    expect(r.status).toBe(403)
    expect(r.body.code).toBe('not_in_plan')
  })
})

describe('time on the app', () => {
  it('records pings per person and device, and only the owner role reads them', async () => {
    expect((await manager.client.post(url('/activity/ping'), { device: 'phone-0001' })).body.recorded).toBe(true)
    expect((await manager.client.post(url('/activity/ping'), { device: 'desk-0001' })).body.recorded).toBe(true)
    // A second ping within seconds is not worth a write.
    expect((await manager.client.post(url('/activity/ping'), { device: 'desk-0001' })).body.recorded).toBe(false)
    expect((await manager.client.post(url('/activity/ping'), { device: 'bad id!' })).status).toBe(400)

    expect((await admin.client.get(url('/activity'))).status).toBe(403)
    const day = await W.client.get(url('/activity'))
    expect(day.status).toBe(200)
    expect(day.body).toMatchObject({ day: today(), today: true, idleAfterMinutes: 5, awayAfterMinutes: 90 })
    const m = day.body.people.find((p: any) => p.userId === manager.userId)
    expect(m).toMatchObject({ name: 'Morgan Manager', roleLabel: 'Manager', devices: 2, now: 'active' })
    expect(day.body.absent.map((p: any) => p.name)).toContain('Alex Admin')
  })

  it('counts days active over a range', async () => {
    const yesterday = addDays(today(), -1)
    const start = `${yesterday}T15:00:00.000Z`
    const end = `${yesterday}T16:30:00.000Z`
    await ownerSql(
      `insert into history_activity_days (id, org_id, user_id, day, device, first_at, last_at, spans) values ($1, $2, $3, $4, 'desk-0001', $5, $6, $7)`,
      [newId(), W.orgId, manager.userId, yesterday, start, end, JSON.stringify([[start, end]])]
    )
    const r = await W.client.get(url('/activity/days'))
    expect(r.body.to).toBe(today())
    const m = r.body.people.find((p: any) => p.userId === manager.userId)
    expect(m.daysActive).toBe(2)
    expect(m.days.find((d: any) => d.day === yesterday).activeMinutes).toBe(90)
    expect(r.body.people.find((p: any) => p.userId === admin.userId).daysActive).toBe(0)
    expect((await W.client.get(url(`/activity/days?from=${addDays(today(), -200)}`))).body.code).toBe('range_too_long')
    expect((await W.client.get(url(`/activity?day=${yesterday}`))).body.people[0]).toMatchObject({ userId: manager.userId, now: null, onAppMinutes: 90 })
  })

  it('keeps each workspace’s activity to itself, and records nothing for a support visit', async () => {
    await other.client.post(`/api/o/${other.slug}/history/activity/ping`, { device: 'other-0001' })
    const mine = (await W.client.get(url('/activity'))).body
    expect(mine.people.some((p: any) => p.userId === other.userId)).toBe(false)
    const theirs = (await other.client.get(`/api/o/${other.slug}/history/activity`)).body
    expect(theirs.people.map((p: any) => p.userId)).toEqual([other.userId])

    const visit = new Client(t.app)
    visit.cookies = new Map(staff.client.cookies)
    await visit.post(`/api/admin/workspaces/${W.orgId}/support`, { userId: W.userId, reason: 'Checking the activity card' })
    expect((await visit.post(url('/activity/ping'), { device: 'visit-0001' })).body.recorded).toBe(false)
    await visit.post('/api/support/end')
    const rows = await ownerSql(`select count(*)::int as n from history_activity_days where device = 'visit-0001'`)
    expect(rows[0].n).toBe(0)
  })
})
