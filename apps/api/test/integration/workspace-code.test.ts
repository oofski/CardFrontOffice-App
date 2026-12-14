import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { addMember, createTestApp, ownerWithWorkspace, setPlan, uniqueSlug, type TestApp } from '../../../../tests/support/harness'

/**
 * Who may make a workspace, and the code a workspace goes by
 * ("Card Front Office - DB").
 */

let t: TestApp
let owner: Awaited<ReturnType<typeof ownerWithWorkspace>>

beforeAll(async () => {
  t = await createTestApp()
  owner = await ownerWithWorkspace(t.app, 'Demo Breaks', uniqueSlug('demo'))
  await setPlan(owner.orgId, 'team')
})

afterAll(async () => {
  await t.close()
})

describe('workspace code', () => {
  it('is taken from the name when none is given, and shows in the workspace context and /api/me', async () => {
    const ctx = await owner.client.get(`/api/o/${owner.slug}`)
    expect(ctx.status).toBe(200)
    expect(ctx.body.org.shortCode).toBe('DB')
    const me = await owner.client.get('/api/me')
    expect(me.body.workspaces.find((w: { slug: string }) => w.slug === owner.slug).shortCode).toBe('DB')
  })

  it('can be chosen at creation and changed in settings, tidied to capitals', async () => {
    const w = await owner.client.post('/api/workspaces', { name: 'Sample Wholesale', shortCode: 'sw-1', slug: uniqueSlug('sample'), timeZone: 'America/Chicago' })
    expect(w.status).toBe(200)
    const ctx = await owner.client.get(`/api/o/${w.body.slug}`)
    expect(ctx.body.org.shortCode).toBe('SW1')

    const bad = await owner.client.patch(`/api/o/${owner.slug}/settings/profile`, { shortCode: 'X' })
    expect(bad.status).toBe(400)
    const ok = await owner.client.patch(`/api/o/${owner.slug}/settings/profile`, { shortCode: 'dmo' })
    expect(ok.status).toBe(200)
    const after = await owner.client.get(`/api/o/${owner.slug}/settings/profile`)
    expect(after.body.shortCode).toBe('DMO')
  })
})

describe('who may create a workspace', () => {
  it('an owner may; a person who only joined someone else’s workspace may not', async () => {
    const me = await owner.client.get('/api/me')
    expect(me.body.canCreateWorkspace).toBe(true)

    const packer = await addMember(t.app, owner.client, owner.slug, 'packer', 'Joined Packer')
    const theirs = await packer.client.get('/api/me')
    expect(theirs.body.canCreateWorkspace).toBe(false)
    const tried = await packer.client.post('/api/workspaces', { name: 'Side Shop', slug: uniqueSlug('side'), timeZone: 'America/Chicago' })
    expect(tried.status).toBe(403)
    expect(tried.body.code).toBe('cannot_create_workspace')

    const manager = await addMember(t.app, owner.client, owner.slug, 'admin', 'Joined Admin')
    const tried2 = await manager.client.post('/api/workspaces', { name: 'Other Shop', slug: uniqueSlug('other'), timeZone: 'America/Chicago' })
    expect(tried2.status).toBe(403)
  })
})
