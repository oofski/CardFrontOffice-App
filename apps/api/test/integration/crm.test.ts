import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { addDays, businessToday } from '@cfo/domain'
import { testOwnerUrl } from '../../../../tests/support/db'
import { Client, createTestApp, enableTwoFactor, ownerWithWorkspace, signUp, uniqueSlug, type TestApp } from '../../../../tests/support/harness'

/**
 * The console's CRM and CEO dashboard. Invented businesses and people only.
 * Other test files share this database, so dashboard numbers are checked as
 * changes (before and after), never as totals.
 */

let t: TestApp
let admin: Client
let adminId: string
let client: { client: Client; orgId: string; slug: string }

async function ownerSql<T = any>(text: string, params: unknown[] = []): Promise<T[]> {
  const c = new pg.Client({ connectionString: testOwnerUrl() })
  await c.connect()
  try {
    return (await c.query(text, params)).rows as T[]
  } finally {
    await c.end()
  }
}

const today = () => businessToday('America/Chicago')

beforeAll(async () => {
  t = await createTestApp()
  const a = await signUp(t.app, 'Casey Console')
  admin = a.client
  adminId = a.userId
  await ownerSql(`update users set role = 'admin' where id = $1`, [adminId])
  await enableTwoFactor(admin)
  client = await ownerWithWorkspace(t.app, 'Harbor Card Shop', uniqueSlug('harbor'))
})
afterAll(async () => {
  await t.close()
})

describe('who can reach the CRM', () => {
  it('answers 404 to the client, to other people and to nobody', async () => {
    const paths = ['/api/admin/dashboard', '/api/admin/tasks', '/api/admin/staff', `/api/admin/workspaces/${client.orgId}/crm`]
    for (const p of paths) {
      expect((await client.client.get(p)).status, `client owner GET ${p}`).toBe(404)
      expect((await new Client(t.app).get(p)).status, `anonymous GET ${p}`).toBe(404)
    }
    expect((await client.client.patch(`/api/admin/workspaces/${client.orgId}/profile`, { stage: 'churned' })).status).toBe(404)
    expect((await client.client.post(`/api/admin/workspaces/${client.orgId}/activities`, { kind: 'note', body: 'x' })).status).toBe(404)
  })
})

describe('a client’s relationship record', () => {
  it('starts as onboarding with nothing recorded', async () => {
    const r = await admin.get(`/api/admin/workspaces/${client.orgId}/crm`)
    expect(r.status).toBe(200)
    expect(r.body.profile).toMatchObject({ stage: 'onboarding', ownerUserId: null, monthlyPriceCents: null, tags: [] })
    expect(r.body.contacts).toEqual([])
    // The workspace's own history is already on the timeline.
    expect(r.body.timeline.some((e: { type: string; action: string }) => e.type === 'event' && e.action === 'workspace.create')).toBe(true)
  })

  it('records stage, owner, price and tags, and audits the change', async () => {
    const r = await admin.patch(`/api/admin/workspaces/${client.orgId}/profile`, {
      stage: 'active',
      ownerUserId: adminId,
      monthlyPriceCents: 14900,
      tags: ['Card Show', 'wholesale', 'wholesale']
    })
    expect(r.status).toBe(200)
    const crm = await admin.get(`/api/admin/workspaces/${client.orgId}/crm`)
    expect(crm.body.profile).toMatchObject({ stage: 'active', ownerUserId: adminId, monthlyPriceCents: 14900, tags: ['card-show', 'wholesale'] })
    // A partial update keeps the rest.
    await admin.patch(`/api/admin/workspaces/${client.orgId}/profile`, { stage: 'at_risk' })
    const again = await admin.get(`/api/admin/workspaces/${client.orgId}/crm`)
    expect(again.body.profile).toMatchObject({ stage: 'at_risk', monthlyPriceCents: 14900, ownerUserId: adminId })
    const audit = await ownerSql(`select action, user_id from audit_log where org_id = $1 and action = 'admin.crm.profile.update' order by created_at`, [client.orgId])
    expect(audit).toHaveLength(2)
    expect(audit[0].user_id).toBe(adminId)
    // The CRM's own bookkeeping stays off the client's timeline.
    expect(again.body.timeline.some((e: { action?: string }) => e.action?.startsWith('admin.crm.'))).toBe(false)
  })

  it('refuses a price that is not whole cents, a bad tag, an unknown stage, and an owner from outside the team', async () => {
    const p = `/api/admin/workspaces/${client.orgId}/profile`
    expect((await admin.patch(p, { monthlyPriceCents: 149.5 })).status).toBe(400)
    expect((await admin.patch(p, { monthlyPriceCents: -100 })).status).toBe(400)
    expect((await admin.patch(p, { tags: ['no/slashes'] })).status).toBe(400)
    expect((await admin.patch(p, { stage: 'happy' })).status).toBe(400)
    const outsider = await signUp(t.app, 'Not Staff')
    const r = await admin.patch(p, { ownerUserId: outsider.userId })
    expect(r.status).toBe(400)
    expect(r.body.code).toBe('not_staff')
  })

  it('keeps contacts, with one primary at a time', async () => {
    const base = `/api/admin/workspaces/${client.orgId}/contacts`
    const a = await admin.post(base, { name: 'Robin Example', title: 'Owner', email: 'robin@harbor.example.test', phone: '555-0100', isPrimary: true })
    expect(a.status).toBe(200)
    const b = await admin.post(base, { name: 'Sam Example', email: '', isPrimary: true })
    expect(b.status).toBe(200)
    expect(b.body.email).toBeNull()
    expect((await admin.post(base, { name: 'Bad Email', email: 'not-an-email' })).status).toBe(400)
    let crm = await admin.get(`/api/admin/workspaces/${client.orgId}/crm`)
    expect(crm.body.contacts.filter((c: { isPrimary: boolean }) => c.isPrimary).map((c: { name: string }) => c.name)).toEqual(['Sam Example'])
    expect((await admin.patch(`${base}/${a.body.id}`, { isPrimary: true, title: 'Owner and buyer' })).status).toBe(200)
    crm = await admin.get(`/api/admin/workspaces/${client.orgId}/crm`)
    expect(crm.body.contacts[0]).toMatchObject({ name: 'Robin Example', isPrimary: true, title: 'Owner and buyer' })
    expect((await admin.delete(`${base}/${b.body.id}`)).status).toBe(200)
    expect((await admin.delete(`${base}/${b.body.id}`)).status).toBe(404)
  })

  it('does not let one client’s contact be changed through another client’s address', async () => {
    const other = await ownerWithWorkspace(t.app, 'Lighthouse Breaks', uniqueSlug('lighthouse'))
    const c = await admin.post(`/api/admin/workspaces/${client.orgId}/contacts`, { name: 'Pat Example' })
    expect((await admin.patch(`/api/admin/workspaces/${other.orgId}/contacts/${c.body.id}`, { name: 'Moved' })).status).toBe(404)
    expect((await admin.delete(`/api/admin/workspaces/${other.orgId}/contacts/${c.body.id}`)).status).toBe(404)
  })

  it('puts notes on the timeline, newest first, with who wrote them', async () => {
    const base = `/api/admin/workspaces/${client.orgId}/activities`
    expect((await admin.post(base, { kind: 'call', body: 'Walked them through invitations.' })).status).toBe(200)
    const n = await admin.post(base, { kind: 'note', body: 'Wants the pricing add-on next month.' })
    expect((await admin.post(base, { kind: 'fax', body: 'x' })).status).toBe(400)
    expect((await admin.post(base, { kind: 'note', body: '   ' })).status).toBe(400)
    const crm = await admin.get(`/api/admin/workspaces/${client.orgId}/crm`)
    const notes = crm.body.timeline.filter((e: { type: string }) => e.type === 'activity')
    expect(notes[0]).toMatchObject({ kind: 'note', body: 'Wants the pricing add-on next month.', authorName: 'Casey Console' })
    expect(notes[1]).toMatchObject({ kind: 'call' })
    expect((await admin.delete(`${base}/${n.body.id}`)).status).toBe(200)
  })
})

describe('follow-ups', () => {
  it('are due on calendar days in the platform’s time zone, and leave the list when done', async () => {
    const yesterday = addDays(today(), -1)
    const late = await admin.post('/api/admin/tasks', { orgId: client.orgId, title: 'Call about the trial', dueDate: yesterday })
    expect(late.status).toBe(200)
    expect(late.body.assigneeId).toBe(adminId) // whoever writes it owns it, unless told otherwise
    const now = await admin.post('/api/admin/tasks', { orgId: client.orgId, title: 'Send the setup guide', dueDate: today(), assigneeId: null })
    expect(now.body.assigneeId).toBeNull()
    await admin.post('/api/admin/tasks', { title: 'Not about one client', dueDate: addDays(today(), 3) })
    expect((await admin.post('/api/admin/tasks', { title: 'Bad date', dueDate: '2026-02-30' })).status).toBe(400)

    const open = await admin.get('/api/admin/tasks?view=open')
    const mine = open.body.tasks.find((x: { id: string }) => x.id === late.body.id)
    expect(mine).toMatchObject({ overdue: true, dueToday: false, orgName: 'Harbor Card Shop' })
    expect(open.body.tasks.find((x: { id: string }) => x.id === now.body.id)).toMatchObject({ overdue: false, dueToday: true })

    expect((await admin.patch(`/api/admin/tasks/${late.body.id}`, { done: true })).status).toBe(200)
    const after = await admin.get('/api/admin/tasks?view=open')
    expect(after.body.tasks.some((x: { id: string }) => x.id === late.body.id)).toBe(false)
    const done = await admin.get('/api/admin/tasks?view=done')
    expect(done.body.tasks.some((x: { id: string }) => x.id === late.body.id)).toBe(true)
    expect((await admin.patch(`/api/admin/tasks/${late.body.id}`, { done: false })).status).toBe(200)
    expect((await admin.get('/api/admin/tasks?view=open')).body.tasks.some((x: { id: string }) => x.id === late.body.id)).toBe(true)
    await admin.patch(`/api/admin/tasks/${late.body.id}`, { done: true })
  })
})

describe('the CEO dashboard', () => {
  it('counts revenue from paying clients only, shows trials as projected, and leaves out internal workspaces', async () => {
    const before = (await admin.get('/api/admin/dashboard')).body

    const paying = await ownerWithWorkspace(t.app, 'Northside Collectibles', uniqueSlug('northside'))
    await admin.patch(`/api/admin/workspaces/${paying.orgId}`, { status: 'active' })
    await admin.patch(`/api/admin/workspaces/${paying.orgId}/profile`, { monthlyPriceCents: 9900 })

    const unpriced = await ownerWithWorkspace(t.app, 'Riverbend Cards', uniqueSlug('riverbend'))
    await admin.patch(`/api/admin/workspaces/${unpriced.orgId}`, { status: 'active' })

    const trial = await ownerWithWorkspace(t.app, 'Summit Breaks', uniqueSlug('summit'))
    await admin.patch(`/api/admin/workspaces/${trial.orgId}`, { status: 'trialing' })
    await admin.patch(`/api/admin/workspaces/${trial.orgId}/profile`, { monthlyPriceCents: 4900 })
    await ownerSql(`update subscriptions set current_period_end = now() + interval '3 days' where org_id = $1`, [trial.orgId])

    const internal = await ownerWithWorkspace(t.app, 'Our Test Shop', uniqueSlug('ourtest'))
    await admin.patch(`/api/admin/workspaces/${internal.orgId}`, { status: 'active', isInternal: true })
    await admin.patch(`/api/admin/workspaces/${internal.orgId}/profile`, { monthlyPriceCents: 100000 })

    const late = await ownerWithWorkspace(t.app, 'Valley Cards', uniqueSlug('valley'))
    await admin.patch(`/api/admin/workspaces/${late.orgId}`, { status: 'past_due' })
    await admin.patch(`/api/admin/workspaces/${late.orgId}/profile`, { monthlyPriceCents: 2500 })

    const after = (await admin.get('/api/admin/dashboard')).body
    expect(after.today).toBe(today())
    expect(after.clients.total - before.clients.total).toBe(4) // the internal one is not a client
    expect(after.clients.newLast7Days - before.clients.newLast7Days).toBe(4)
    expect(after.revenue.monthlyCents - before.revenue.monthlyCents).toBe(9900 + 2500) // active and past due
    expect(after.revenue.payingClients - before.revenue.payingClients).toBe(3)
    expect(after.revenue.trialMonthlyCents - before.revenue.trialMonthlyCents).toBe(4900)
    expect(after.revenue.projectedMonthlyCents - before.revenue.projectedMonthlyCents).toBe(9900 + 2500 + 4900)
    expect(after.revenue.unpriced.map((c: { name: string }) => c.name)).toContain('Riverbend Cards')
    expect(after.attention.trialsEnding.map((c: { name: string }) => c.name)).toContain('Summit Breaks')
    expect(after.attention.paymentProblems.map((c: { name: string }) => c.name)).toContain('Valley Cards')
    const allNames = JSON.stringify(after)
    expect(allNames).not.toContain('Our Test Shop')
    // Four owners joined; each counts once.
    expect(after.people.total - before.people.total).toBe(4)
  })

  it('lists follow-ups due today or earlier, and at-risk clients', async () => {
    const d = (await admin.get('/api/admin/dashboard')).body
    const titles = d.attention.followUpsDue.map((x: { title: string }) => x.title)
    expect(titles).toContain('Send the setup guide')
    expect(titles).not.toContain('Call about the trial') // done
    expect(titles).not.toContain('Not about one client') // due in three days
    expect(d.attention.atRisk.map((c: { name: string }) => c.name)).toContain('Harbor Card Shop')
  })

  it('calls a client quiet only once they have gone unused for 14 days, counting from creation if nobody ever signed in', async () => {
    const fresh = await ownerWithWorkspace(t.app, 'Lakeshore Cards', uniqueSlug('lakeshore'))
    const old = await ownerWithWorkspace(t.app, 'Pinecrest Breaks', uniqueSlug('pinecrest'))
    for (const c of [fresh, old]) await admin.patch(`/api/admin/workspaces/${c.orgId}`, { status: 'active' })
    // Nobody has signed in to either; one was made today, the other long ago.
    await ownerSql(`update organizations set last_active_at = null where id = any($1::uuid[])`, [[fresh.orgId, old.orgId]])
    await ownerSql(`update organizations set created_at = now() - interval '400 days' where id = $1`, [old.orgId])

    const quiet = (await admin.get('/api/admin/dashboard')).body.attention.quiet.map((c: { name: string }) => c.name)
    expect(quiet).toContain('Pinecrest Breaks')
    expect(quiet).not.toContain('Lakeshore Cards')

    const flag = async (name: string) => (await admin.get(`/api/admin/workspaces?q=${encodeURIComponent(name)}`)).body[0].flags.noLoginIn7Days
    expect(await flag('Pinecrest Breaks')).toBe(true)
    expect(await flag('Lakeshore Cards')).toBe(false)
  })

  it('shows the client list with stage, price, owner and next follow-up', async () => {
    const r = await admin.get('/api/admin/workspaces?q=Harbor')
    expect(r.status).toBe(200)
    expect(r.body[0]).toMatchObject({ name: 'Harbor Card Shop', stage: 'at_risk', monthlyPriceCents: 14900, ownerName: 'Casey Console', members: 1, nextDue: today() })
  })
})
