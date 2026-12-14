import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { businessToday } from '@cfo/domain'
import { recordPlatformDay } from '@cfo/db/platform'
import { recordServerError } from '../../src/platform/errorLog'
import { testOwnerUrl } from '../../../../tests/support/db'
import { Client, createTestApp, enableTwoFactor, ownerWithWorkspace, signUp, uniqueSlug, type TestApp } from '../../../../tests/support/harness'

/**
 * The console's CEO dashboard (revenue history, plan mix, health), its error
 * log, and workspaces an admin makes for themself. Invented businesses and
 * people only. Other test files share this database, so totals are checked as
 * changes or as agreements between two figures, never as fixed numbers.
 */

let t: TestApp
let admin: Client
let adminId: string
let client: { client: Client; orgId: string; slug: string }
const ZONE = 'America/Chicago'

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
  const a = await signUp(t.app, 'Morgan Metrics')
  admin = a.client
  adminId = a.userId
  await ownerSql(`update users set role = 'admin' where id = $1`, [adminId])
  await enableTwoFactor(admin)
  client = await ownerWithWorkspace(t.app, 'Lakeside Card Club', uniqueSlug('lakeside'))
})
afterAll(async () => {
  await t.close()
})

describe('who can reach the new console routes', () => {
  it('answers 404 to a client owner and to nobody', async () => {
    for (const p of ['/api/admin/badges', '/api/admin/errors']) {
      expect((await client.client.get(p)).status, `client owner GET ${p}`).toBe(404)
      expect((await new Client(t.app).get(p)).status, `anonymous GET ${p}`).toBe(404)
    }
  })
})

describe('a workspace the admin owns (a demo)', () => {
  it('makes the admin its owner at once, with no invitation, and it opens like any workspace', async () => {
    const slug = uniqueSlug('demo-shop')
    const before = await ownerSql(`select count(*)::int as n from invitations`)
    const r = await admin.post('/api/admin/workspaces', { name: 'Demo Breaks', slug, timeZone: ZONE, plan: 'team', owner: 'me' })
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ slug, inviteUrl: null })
    const after = await ownerSql(`select count(*)::int as n from invitations`)
    expect(after[0].n).toBe(before[0].n)

    const [m] = await ownerSql(`select role from members where organization_id = $1 and user_id = $2`, [r.body.id, adminId])
    expect(m?.role).toBe('owner')
    const me = (await admin.get('/api/me')).body
    expect(me.workspaces.map((w: { slug: string }) => w.slug)).toContain(slug)
    expect((await admin.get(`/api/o/${slug}`)).status).toBe(200)

    const [audit] = await ownerSql(`select action from audit_log where org_id = $1`, [r.body.id])
    expect(audit?.action).toBe('admin.workspace.create')
  })

  it("still needs the owner's email when the owner is a client", async () => {
    const r = await admin.post('/api/admin/workspaces', { name: 'Sample Wholesale', slug: uniqueSlug('sample'), timeZone: ZONE, plan: 'solo' })
    expect(r.status).toBe(400)
  })
})

describe('the CEO dashboard', () => {
  it("records today's figures, and the chart's last bar agrees with the headline", async () => {
    await admin.patch(`/api/admin/workspaces/${client.orgId}/profile`, { stage: 'active', monthlyPriceCents: 24_900 })
    await ownerSql(`update subscriptions set status = 'active' where org_id = $1`, [client.orgId])
    const d = (await admin.get('/api/admin/dashboard')).body
    const day = businessToday(ZONE)
    const [row] = await ownerSql(`select monthly_revenue_cents::bigint as cents, paying_clients from platform_daily_stats where day = $1`, [day])
    expect(Number(row.cents)).toBe(d.revenue.monthlyCents)
    expect(row.paying_clients).toBe(d.revenue.payingClients)

    expect(d.revenue.byMonth).toHaveLength(12)
    expect(d.revenue.byMonth.at(-1)).toMatchObject({ month: day.slice(0, 7), monthlyCents: d.revenue.monthlyCents })
    expect(d.revenue.byDay).toHaveLength(30)
    expect(d.revenue.byDay.at(-1)).toMatchObject({ day, monthlyCents: d.revenue.monthlyCents })
    expect(d.revenue.annualRunRateCents).toBe(d.revenue.monthlyCents * 12)
    expect(d.revenue.top.map((c: { id: string }) => c.id)).toContain(client.orgId)
  })

  it('splits revenue and clients by plan, adding up to the totals', async () => {
    const d = (await admin.get('/api/admin/dashboard')).body
    const sum = (k: 'monthlyCents' | 'clients') => d.revenue.byPlan.reduce((n: number, p: Record<string, number>) => n + p[k]!, 0)
    expect(sum('monthlyCents')).toBe(d.revenue.monthlyCents)
    expect(sum('clients')).toBe(d.clients.total)
  })

  it('counts a new client in this month, and leaves internal workspaces out', async () => {
    const thisMonth = (b: { clients: { newByMonth: Array<{ month: string; count: number }> } }) => b.clients.newByMonth.at(-1)!.count
    const before = (await admin.get('/api/admin/dashboard')).body
    await ownerWithWorkspace(t.app, 'Riverside Collectibles', uniqueSlug('riverside'))
    await admin.post('/api/admin/workspaces', { name: 'Our Test Desk', slug: uniqueSlug('test-desk'), timeZone: ZONE, plan: 'solo', owner: 'me', isInternal: true })
    const after = (await admin.get('/api/admin/dashboard')).body
    expect(thisMonth(after) - thisMonth(before)).toBe(1)
    expect(after.clients.total - before.clients.total).toBe(1)
  })

  it('writing the day twice keeps one row for it', async () => {
    await recordPlatformDay(t.db, ZONE)
    await recordPlatformDay(t.db, ZONE)
    const rows = await ownerSql(`select count(*)::int as n from platform_daily_stats where day = $1`, [businessToday(ZONE)])
    expect(rows[0].n).toBe(1)
  })

  it('shows recent activity and the health panel', async () => {
    const d = (await admin.get('/api/admin/dashboard')).body
    expect(d.activity.length).toBeGreaterThan(0)
    expect(d.activity.map((e: { action: string }) => e.action)).toContain('admin.workspace.create')
    expect(d.system).toMatchObject({ database: 'ok', mail: 'dev' })
    expect(typeof d.system.version).toBe('string')
  })
})

describe('the error log', () => {
  it('keeps a cleaned record of server errors, and counts it on the dashboard and the menu', async () => {
    const before = (await admin.get('/api/admin/badges')).body.errorsLast24h
    await recordServerError(t.db, {
      method: 'POST',
      route: '/api/o/:orgSlug/notes',
      status: 500,
      code: '23505',
      message: 'duplicate key value violates unique constraint "users_email_key" Key (email)=(someone@example.test) already exists, contact someone@example.test'
    })
    const errors = (await admin.get('/api/admin/errors')).body
    const mine = errors.recent.find((e: { route: string; code: string }) => e.route === '/api/o/:orgSlug/notes' && e.code === '23505')
    expect(mine).toBeTruthy()
    expect(mine.message).not.toContain('example.test')
    expect(mine.message).toContain('(email)=(…)')
    expect(errors.last24h).toBeGreaterThan(0)
    expect(errors.byRoute.some((r: { route: string }) => r.route === '/api/o/:orgSlug/notes')).toBe(true)
    expect((await admin.get('/api/admin/badges')).body.errorsLast24h).toBe(before + 1)
    expect((await admin.get('/api/admin/dashboard')).body.system.errorsLast24h).toBeGreaterThan(0)
  })
})
