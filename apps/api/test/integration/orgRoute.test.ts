import Fastify from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createAuth } from '../../src/auth'
import { createOrgRouter } from '../../src/platform/orgRoute'
import { BASE_URL, createTestApp, ownerWithWorkspace, uniqueSlug, Client, type TestApp } from '../../../../tests/support/harness'

let t: TestApp
beforeAll(async () => {
  t = await createTestApp()
})
afterAll(async () => {
  await t.close()
})

describe('orgRoute guarantees', () => {
  it('a write route that does not write the audit log fails outside production', async () => {
    const W = await ownerWithWorkspace(t.app, 'Audit Guard', uniqueSlug('auditguard'))
    const app = Fastify()
    const auth = createAuth({ db: t.db, mailer: t.mailbox, baseURL: BASE_URL, secret: 'dev-only-secret-change-me-dev-only-secret', production: false })
    const r = createOrgRouter(app, { db: t.db, auth, production: false, requireTwoFactor: true })
    r.route({ method: 'POST', url: '/sneaky', handler: async () => ({ ok: true }) })
    r.route({ method: 'POST', url: '/honest', handler: async (ctx) => { await ctx.audit({ action: 'x.y', entity: 'x' }); return { ok: true } } })
    app.setErrorHandler((err: Error, _req, reply) => reply.status(500).send({ message: err.message }))
    await app.ready()
    const c = new Client(app)
    c.cookies = W.client.cookies
    const bad = await c.post(`/api/o/${W.slug}/sneaky`)
    expect(bad.status).toBe(500)
    expect(bad.body.message).toMatch(/without writing the audit log/)
    expect((await c.post(`/api/o/${W.slug}/honest`)).status).toBe(200)
    await app.close()
  })

  it('every workspace gets its own number series', async () => {
    const A = await ownerWithWorkspace(t.app, 'Series A', uniqueSlug('seriesa'))
    const B = await ownerWithWorkspace(t.app, 'Series B', uniqueSlug('seriesb'))
    const a = await A.client.post(`/api/o/${A.slug}/notes`, { body: 'one' })
    const b = await B.client.post(`/api/o/${B.slug}/notes`, { body: 'one' })
    expect(a.body.label).toBe('N-1001')
    expect(b.body.label).toBe('N-1001')
    const many = await Promise.all(Array.from({ length: 8 }, (_, i) => A.client.post(`/api/o/${A.slug}/notes`, { body: `n${i}` })))
    const labels = many.map((m) => m.body.label).sort()
    expect(new Set(labels).size).toBe(8)
  })

  it('junk ids are simply not found', async () => {
    const W = await ownerWithWorkspace(t.app, 'Junk Ids', uniqueSlug('junk'))
    expect((await W.client.get(`/api/o/${W.slug}/notes/not-a-uuid`)).status).toBe(404)
    expect((await W.client.get(`/api/o/no-such-workspace-here/notes`)).status).toBe(404)
  })
})
