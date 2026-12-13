import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client, createTestApp, enableTwoFactor, signUp, uniqueSlug, type TestApp } from '../../../../tests/support/harness'

let t: TestApp
beforeAll(async () => {
  t = await createTestApp()
})
afterAll(async () => {
  await t.close()
})

describe('smoke', () => {
  it('answers /health', async () => {
    const r = await new Client(t.app).get('/health')
    expect(r.status).toBe(200)
    expect(r.body.ok).toBe(true)
  })

  it('signs up, creates a workspace, gates the owner on two-step, then lets them in', async () => {
    const { client } = await signUp(t.app, 'Pat Example')
    const me = await client.get('/api/me')
    expect(me.body.user.name).toBe('Pat Example')
    const slug = uniqueSlug('smoke')
    const w = await client.post('/api/workspaces', { name: 'Smoke Breaks', slug, timeZone: 'America/Chicago' })
    expect(w.status).toBe(200)
    const ctx = await client.get(`/api/o/${slug}`)
    expect(ctx.status).toBe(200)
    expect(ctx.body.needsTwoFactor).toBe(true)
    const blocked = await client.get(`/api/o/${slug}/notes`)
    expect(blocked.status).toBe(403)
    expect(blocked.body.code).toBe('two_factor_required')
    await enableTwoFactor(client)
    const notes = await client.get(`/api/o/${slug}/notes`)
    expect(notes.status).toBe(200)
    const created = await client.post(`/api/o/${slug}/notes`, { body: 'First note' })
    expect(created.status).toBe(200)
    expect(created.body.label).toBe('N-1001')
    const second = await client.post(`/api/o/${slug}/notes`, { body: 'Second note' })
    expect(second.body.label).toBe('N-1002')
  })
})
