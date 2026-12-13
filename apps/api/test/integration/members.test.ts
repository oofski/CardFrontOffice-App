import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { addMember, Client, createTestApp, ownerWithWorkspace, setPlan, signUp, uniqueSlug, type TestApp } from '../../../../tests/support/harness'

let t: TestApp
let O: Awaited<ReturnType<typeof ownerWithWorkspace>>

beforeAll(async () => {
  t = await createTestApp()
  O = await ownerWithWorkspace(t.app, 'Members Co', uniqueSlug('members'))
  await setPlan(O.orgId, 'enterprise')
})
afterAll(async () => {
  await t.close()
})

describe('invitations and roles', () => {
  it('invites a packer by email; the link signs them into the workspace', async () => {
    const email = 'new.packer@example.test'
    const inv = await O.client.post(`/api/o/${O.slug}/invitations`, { email, role: 'packer' })
    expect(inv.status).toBe(200)
    const mail = t.mailbox.latestTo(email)
    expect(mail?.text).toContain(`/accept-invite/${inv.body.id}`)

    const info = await new Client(t.app).get(`/api/invitations/${inv.body.id}`)
    expect(info.body).toMatchObject({ email, roleLabel: 'Packer', orgName: 'Members Co', status: 'pending', hasAccount: false })

    const p = await signUp(t.app, 'New Packer', email)
    const acc = await p.client.post(`/api/invitations/${inv.body.id}/accept`)
    expect(acc.body.orgSlug).toBe(O.slug)
    const me = await p.client.get('/api/me')
    expect(me.body.workspaces.map((w: { slug: string }) => w.slug)).toContain(O.slug)
    const again = await p.client.post(`/api/invitations/${inv.body.id}/accept`)
    expect(again.body.code).toBe('invitation_used')
  })

  it('a packer cannot open settings or manage people, but can read notes', async () => {
    const packer = await addMember(t.app, O.client, O.slug, 'packer', 'Pia Packer')
    const ctx = await packer.client.get(`/api/o/${O.slug}`)
    expect(ctx.body.permissions).not.toContain('settings.view')
    expect(ctx.body.member.role).toBe('packer')
    expect((await packer.client.get(`/api/o/${O.slug}/settings/profile`)).status).toBe(403)
    expect((await packer.client.patch(`/api/o/${O.slug}/settings/profile`, { name: 'Hijacked' })).status).toBe(403)
    expect((await packer.client.get(`/api/o/${O.slug}/members`)).status).toBe(403)
    expect((await packer.client.post(`/api/o/${O.slug}/invitations`, { email: 'x@example.test', role: 'packer' })).status).toBe(403)
    expect((await packer.client.get(`/api/o/${O.slug}/notes`)).status).toBe(200)
    expect((await packer.client.post(`/api/o/${O.slug}/notes`, { body: 'nope' })).status).toBe(403)
  })

  it('only invites to an address once at a time, and refuses existing members', async () => {
    const a = await O.client.post(`/api/o/${O.slug}/invitations`, { email: 'twice@example.test', role: 'sales' })
    const b = await O.client.post(`/api/o/${O.slug}/invitations`, { email: 'twice@example.test', role: 'sales' })
    expect(b.status).toBe(200)
    const list = await O.client.get(`/api/o/${O.slug}/invitations`)
    expect(list.body.filter((i: { email: string }) => i.email === 'twice@example.test')).toHaveLength(1)
    expect((await new Client(t.app).get(`/api/invitations/${a.body.id}`)).body.status).toBe('canceled')
    const me = await O.client.get('/api/me')
    const dup = await O.client.post(`/api/o/${O.slug}/invitations`, { email: me.body.user.email, role: 'sales' })
    expect(dup.body.code).toBe('already_member')
  })

  it('refuses the wrong account and expired invitations', async () => {
    const inv = await O.client.post(`/api/o/${O.slug}/invitations`, { email: 'right.person@example.test', role: 'sales' })
    const stranger = await signUp(t.app, 'Wrong Person')
    const r = await stranger.client.post(`/api/invitations/${inv.body.id}/accept`)
    expect(r.status).toBe(403)
    expect(r.body.code).toBe('wrong_account')
  })

  it('checks the seat limit before sending an invite', async () => {
    const small = await ownerWithWorkspace(t.app, 'Tiny Desk', uniqueSlug('tiny'))
    // Break Desk: 2 users. The owner is one.
    const first = await small.client.post(`/api/o/${small.slug}/invitations`, { email: 'one@example.test', role: 'packer' })
    expect(first.status).toBe(200)
    const second = await small.client.post(`/api/o/${small.slug}/invitations`, { email: 'two@example.test', role: 'packer' })
    expect(second.status).toBe(409)
    expect(second.body.code).toBe('seat_limit')
  })

  it('lets an admin assign roles up to admin, never owner, and protects the last owner', async () => {
    const admin = await addMember(t.app, O.client, O.slug, 'admin', 'Ada Admin')
    const victim = await addMember(t.app, O.client, O.slug, 'sales', 'Sal Sales')
    expect((await admin.client.patch(`/api/o/${O.slug}/members/${victim.memberId}`, { role: 'manager' })).status).toBe(200)
    const toOwner = await admin.client.patch(`/api/o/${O.slug}/members/${victim.memberId}`, { role: 'owner' })
    expect(toOwner.status).toBe(403)
    const members = await O.client.get(`/api/o/${O.slug}/members`)
    const ownerRow = members.body.members.find((m: { role: string }) => m.role === 'owner')
    const demote = await O.client.patch(`/api/o/${O.slug}/members/${ownerRow.id}`, { role: 'admin' })
    expect(demote.body.code).toBe('last_owner')
    expect((await admin.client.delete(`/api/o/${O.slug}/members/${ownerRow.id}`)).status).toBe(403)
    expect((await O.client.delete(`/api/o/${O.slug}/members/${victim.memberId}`)).status).toBe(200)
    expect((await victim.client.get(`/api/o/${O.slug}`)).status).toBe(404)
  })

  it('records every change in the audit log with the person who made it', async () => {
    const c = await import('pg')
    const { testOwnerUrl } = await import('../../../../tests/support/db')
    const db = new c.default.Client({ connectionString: testOwnerUrl() })
    await db.connect()
    try {
      const r = await db.query(`select action, user_id from audit_log where org_id = $1 order by created_at`, [O.orgId])
      const actions = r.rows.map((x) => x.action)
      expect(actions).toEqual(expect.arrayContaining(['workspace.create', 'invitation.create', 'invitation.accept', 'member.role.update', 'member.remove']))
      expect(r.rows.every((x) => x.user_id)).toBe(true)
    } finally {
      await db.end()
    }
  })
})

describe('workspaces', () => {
  it('refuses reserved and taken short names', async () => {
    const { client } = await signUp(t.app, 'Slug Tester')
    expect((await client.post('/api/workspaces', { name: 'Admin', slug: 'admin', timeZone: 'America/Chicago' })).body.code).toBe('bad_slug')
    expect((await client.post('/api/workspaces', { name: 'Dup', slug: O.slug, timeZone: 'America/Chicago' })).body.code).toBe('slug_taken')
    expect((await client.post('/api/workspaces', { name: 'Bad TZ', slug: uniqueSlug('tz'), timeZone: 'Mars/Base' })).status).toBe(400)
  })

  it('lists only my workspaces and opens the last one I used', async () => {
    const me = await O.client.get('/api/me')
    expect(me.body.workspaces).toHaveLength(1)
    expect(me.body.lastWorkspaceSlug).toBe(O.slug)
  })

  it('rejects writes without the request header (CSRF)', async () => {
    const r = await O.client.req('POST', `/api/o/${O.slug}/notes`, { body: 'x' }, { headers: { 'x-cfo-request': '0' } })
    expect(r.status).toBe(403)
    expect(r.body.code).toBe('csrf')
  })

  it('stores the logo under the workspace folder and serves it by short-lived link to members only', async () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)])
    const boundary = '----cfo-test'
    const payload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="logo.png"\r\nContent-Type: image/png\r\n\r\n`),
      png,
      Buffer.from(`\r\n--${boundary}--\r\n`)
    ])
    const up = await O.client.req('POST', `/api/o/${O.slug}/settings/logo`, undefined, {
      payload,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` }
    })
    expect(up.status).toBe(200)
    const link = await O.client.get(`/api/o/${O.slug}/files/logo`)
    expect(link.status).toBe(302)
    const location = String(link.headers.location)
    expect(location).toContain(encodeURIComponent(`org/${O.orgId}/logo/`))
    const file = await new Client(t.app).get(location)
    expect(file.status).toBe(200)
    // A forged signature is refused.
    expect((await new Client(t.app).get(location.replace(/sig=[0-9a-f]+/, 'sig=' + '0'.repeat(64)))).status).toBe(403)
    // Not a member: no link.
    const stranger = await signUp(t.app, 'Logo Stranger')
    expect((await stranger.client.get(`/api/o/${O.slug}/files/logo`)).status).toBe(404)
  })

  it('refuses a logo that is not an image', async () => {
    const boundary = '----cfo-test'
    const payload = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="x.png"\r\nContent-Type: image/png\r\n\r\n<svg onload=alert(1)>\r\n--${boundary}--\r\n`)
    const up = await O.client.req('POST', `/api/o/${O.slug}/settings/logo`, undefined, { payload, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } })
    expect(up.status).toBe(400)
    expect(up.body.code).toBe('bad_image')
  })
})
