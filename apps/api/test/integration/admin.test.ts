import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { testOwnerUrl } from '../../../../tests/support/db'
import { addMember, Client, createTestApp, enableTwoFactor, ownerWithWorkspace, signUp, uniqueSlug, type TestApp } from '../../../../tests/support/harness'

let t: TestApp
let admin: Client
let adminId: string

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
  const a = await signUp(t.app, 'Avery Admin')
  admin = a.client
  adminId = a.userId
  await ownerSql(`update users set role = 'admin' where id = $1`, [adminId])
})
afterAll(async () => {
  await t.close()
})

describe('admin console access', () => {
  it('is invisible to everyone who is not a platform admin', async () => {
    const { client } = await signUp(t.app, 'Not Admin')
    expect((await client.get('/api/admin/workspaces')).status).toBe(404)
    expect((await new Client(t.app).get('/api/admin/workspaces')).status).toBe(404)
  })

  it('demands two-step verification from platform admins', async () => {
    const r = await admin.get('/api/admin/workspaces')
    expect(r.status).toBe(403)
    expect(r.body.code).toBe('admin_two_factor_required')
    await enableTwoFactor(admin)
    expect((await admin.get('/api/admin/workspaces')).status).toBe(200)
  })

  it('cannot reach Better Auth’s own admin or organization endpoints over HTTP', async () => {
    expect((await admin.post('/api/auth/admin/impersonate-user', { userId: adminId })).status).toBe(404)
    expect((await admin.post('/api/auth/admin/set-role', { userId: adminId, role: 'admin' })).status).toBe(404)
    expect((await admin.post('/api/auth/organization/create', { name: 'x', slug: 'x-y-z' })).status).toBe(404)
  })
})

describe('white-glove workspace', () => {
  it('creates a workspace for a customer and invites its owner', async () => {
    const slug = uniqueSlug('acme')
    const r = await admin.post('/api/admin/workspaces', {
      name: 'Acme Cards',
      slug,
      timeZone: 'America/New_York',
      plan: 'team',
      ownerEmail: 'owner@acme.example.test',
      freeDays: 60
    })
    expect(r.status).toBe(200)
    const mail = t.mailbox.latestTo('owner@acme.example.test')
    expect(mail?.subject).toContain('Acme Cards')
    const invId = r.body.inviteUrl.split('/').pop()
    const owner = await signUp(t.app, 'Acme Owner', 'owner@acme.example.test')
    expect((await owner.client.post(`/api/invitations/${invId}/accept`)).status).toBe(200)
    const ctx = await owner.client.get(`/api/o/${slug}`)
    expect(ctx.body.member.role).toBe('owner')
    expect(ctx.body.entitlements.plan).toBe('team')
    expect(ctx.body.org.timeZone).toBe('America/New_York')

    const list = await admin.get('/api/admin/workspaces')
    const row = list.body.find((w: { slug: string }) => w.slug === slug)
    expect(row).toMatchObject({ plan: 'team', status: 'trialing', members: 1 })
    const audit = await admin.get(`/api/admin/audit?orgId=${row.id}`)
    expect(audit.body.map((a: { action: string }) => a.action)).toEqual(expect.arrayContaining(['admin.workspace.create', 'invitation.accept']))
  })
})

describe('plans, overrides and release switches', () => {
  it('an override switches a feature on with a reason and end date, and revoking it switches it off', async () => {
    const w = await ownerWithWorkspace(t.app, 'Override Co', uniqueSlug('override'))
    const before = await w.client.get(`/api/o/${w.slug}`)
    expect(before.body.entitlements.modules).not.toContain('inventory')

    const noReason = await admin.post(`/api/admin/workspaces/${w.orgId}/overrides`, { kind: 'feature', key: 'inventory.catalog', enabled: true, reason: '' })
    expect(noReason.status).toBe(400)

    const o = await admin.post(`/api/admin/workspaces/${w.orgId}/overrides`, {
      kind: 'feature',
      key: 'inventory.catalog',
      enabled: true,
      reason: 'Design partner trial of inventory',
      expiresAt: new Date(Date.now() + 86400_000).toISOString()
    })
    expect(o.status).toBe(200)
    const during = await w.client.get(`/api/o/${w.slug}`)
    expect(during.body.entitlements.modules).toContain('inventory')
    expect(during.body.permissions).toContain('inventory.manage')

    await admin.delete(`/api/admin/workspaces/${w.orgId}/overrides/${o.body.id}`)
    const after = await w.client.get(`/api/o/${w.slug}`)
    expect(after.body.entitlements.modules).not.toContain('inventory')
  })

  it('a plan override lifts the user limit; the admin can change plan and add-ons', async () => {
    const w = await ownerWithWorkspace(t.app, 'Planful', uniqueSlug('planful'))
    await admin.post(`/api/admin/workspaces/${w.orgId}/overrides`, { kind: 'plan', plan: 'enterprise', reason: 'Enterprise pilot for 30 days', expiresAt: new Date(Date.now() + 30 * 86400_000).toISOString() })
    expect((await w.client.get(`/api/o/${w.slug}`)).body.entitlements.limits.users).toBeNull()
    await admin.patch(`/api/admin/workspaces/${w.orgId}`, { plan: 'solo', addOns: { pricing: true } })
    const detail = await admin.get(`/api/admin/workspaces/${w.orgId}`)
    expect(detail.body.subscription.plan).toBe('solo')
    expect(detail.body.entitlements.features['pricing.soldPrices'].enabled).toBe(true)
  })

  it('a release switch set to off removes a feature from every plan, and removing the switch restores it', async () => {
    const w = await ownerWithWorkspace(t.app, 'Switchy', uniqueSlug('switchy'))
    expect((await admin.put('/api/admin/release-flags/notes.basic', { mode: 'off' })).status).toBe(200)
    const blocked = await w.client.get(`/api/o/${w.slug}/notes`)
    expect(blocked.status).toBe(403)
    expect(blocked.body.code).toBe('not_in_plan')
    await admin.put('/api/admin/release-flags/notes.basic', { mode: 'allowlist', allowlist: [w.orgId] })
    expect((await w.client.get(`/api/o/${w.slug}/notes`)).status).toBe(200)
    await admin.delete('/api/admin/release-flags/notes.basic')
    expect((await w.client.get(`/api/o/${w.slug}/notes`)).status).toBe(200)
  })
})

describe('support access', () => {
  let W: Awaited<ReturnType<typeof ownerWithWorkspace>>
  let other: Awaited<ReturnType<typeof ownerWithWorkspace>>
  let supportClient: Client

  beforeAll(async () => {
    W = await ownerWithWorkspace(t.app, 'Helped Breaks', uniqueSlug('helped'))
    other = await ownerWithWorkspace(t.app, 'Other Breaks', uniqueSlug('other'))
  })

  it('needs a reason', async () => {
    const r = await admin.post(`/api/admin/workspaces/${W.orgId}/support`, { userId: W.userId, reason: 'fix' })
    expect(r.status).toBe(400)
  })

  it('is refused when the owner has turned it off', async () => {
    await W.client.patch(`/api/o/${W.slug}/settings/support-access`, { allowSupportAccess: false })
    const r = await admin.post(`/api/admin/workspaces/${W.orgId}/support`, { userId: W.userId, reason: 'Owner asked for help with invites' })
    expect(r.status).toBe(409)
    expect(r.body.code).toBe('support_access_off')
    await W.client.patch(`/api/o/${W.slug}/settings/support-access`, { allowSupportAccess: true })
  })

  it('opens the workspace as the member, for at most an hour, with the banner details', async () => {
    supportClient = new Client(t.app)
    supportClient.cookies = new Map(admin.cookies)
    const r = await supportClient.post(`/api/admin/workspaces/${W.orgId}/support`, { userId: W.userId, reason: 'Owner asked for help with invites' })
    expect(r.status).toBe(200)
    expect(r.body.orgSlug).toBe(W.slug)
    const endsAt = new Date(r.body.endsAt).getTime()
    expect(endsAt - Date.now()).toBeLessThanOrEqual(60 * 60_000)
    expect(endsAt - Date.now()).toBeGreaterThan(59 * 60_000)

    const me = await supportClient.get('/api/me')
    expect(me.body.user.id).toBe(W.userId)
    expect(me.body.support).toMatchObject({ adminName: 'Avery Admin', targetName: 'Helped Breaks Owner', orgSlug: W.slug })
    expect(me.body.user.isPlatformAdmin).toBe(false)
  })

  it('can work in that workspace, and every write names the admin as impersonator', async () => {
    const n = await supportClient.post(`/api/o/${W.slug}/notes`, { body: 'Left by support' })
    expect(n.status).toBe(200)
    const rows = await ownerSql(`select user_id, impersonator_id from audit_log where entity_id = $1`, [n.body.id])
    expect(rows[0]).toEqual({ user_id: W.userId, impersonator_id: adminId })
  })

  it('cannot reach any other workspace, billing, passwords or the admin console', async () => {
    expect((await supportClient.get(`/api/o/${other.slug}`)).status).toBe(404)
    const ctx = await supportClient.get(`/api/o/${W.slug}`)
    expect(ctx.body.supportAccess).toBe(true)
    expect(ctx.body.permissions).not.toContain('billing.manage')
    expect(ctx.body.permissions).not.toContain('support.manage')
    expect((await supportClient.patch(`/api/o/${W.slug}/settings/support-access`, { allowSupportAccess: true })).status).toBe(403)
    const pw = await supportClient.post('/api/auth/change-password', { currentPassword: 'x', newPassword: 'y-long-enough-1' })
    expect(pw.status).toBe(403)
    expect(pw.body.code).toBe('in_support_access')
    // Nor the customer's own preferences.
    const prefs = await supportClient.patch('/api/me/preferences', { theme: 'teal' })
    expect(prefs.status).toBe(403)
    expect(prefs.body.code).toBe('in_support_access')
    expect((await supportClient.post('/api/auth/two-factor/disable', { password: 'x' })).status).toBe(403)
    expect((await supportClient.get('/api/admin/workspaces')).status).toBe(404)
  })

  it('shows the visit to the owner in Settings', async () => {
    const visits = await W.client.get(`/api/o/${W.slug}/settings/support-sessions`)
    expect(visits.body[0]).toMatchObject({ reason: 'Owner asked for help with invites', adminName: 'Avery Admin', endedAt: null })
  })

  it('ends with the End button and returns the admin to their own session', async () => {
    const r = await supportClient.post('/api/support/end')
    expect(r.body).toMatchObject({ ended: true, signInAgain: false })
    const me = await supportClient.get('/api/me')
    expect(me.body.user.id).toBe(adminId)
    expect(me.body.support).toBeNull()
    const actions = (await ownerSql(`select action from audit_log where org_id = $1 and action like 'support.%' order by created_at`, [W.orgId])).map((x) => x.action)
    expect(actions).toEqual(['support.start', 'support.end'])
  })

  it('stops working the moment the hour is up, even if the session cookie lives on', async () => {
    const c = new Client(t.app)
    c.cookies = new Map(admin.cookies)
    const r = await c.post(`/api/admin/workspaces/${W.orgId}/support`, { userId: W.userId, reason: 'Checking an expiry edge case' })
    expect(r.status).toBe(200)
    await ownerSql(`update support_sessions set expires_at = now() - interval '1 second' where ended_at is null and org_id = $1`, [W.orgId])
    expect((await c.get(`/api/o/${W.slug}`)).status).toBe(401)
    expect((await c.get('/api/me')).body.user).toBeNull()
  })

  it('cannot open another platform admin', async () => {
    const w2 = await ownerWithWorkspace(t.app, 'Admin Owned', uniqueSlug('adminowned'))
    const second = await addMember(t.app, w2.client, w2.slug, 'admin', 'Second Admin')
    await ownerSql(`update users set role = 'admin' where id = $1`, [second.userId])
    const r = await admin.post(`/api/admin/workspaces/${w2.orgId}/support`, { userId: second.userId, reason: 'Trying to open a fellow admin' })
    expect(r.status).toBe(403)
  })
})
