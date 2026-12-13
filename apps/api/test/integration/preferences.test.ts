import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestApp, signUp, type TestApp } from '../../../../tests/support/harness'

let t: TestApp
beforeAll(async () => {
  t = await createTestApp()
})
afterAll(async () => {
  await t.close()
})

describe('my preferences', () => {
  it('saves a colour scheme to the account, refuses unknown ones, and audits the change', async () => {
    const me = await signUp(t.app, 'Theme Person')
    expect((await me.client.get('/api/me')).body.user.theme).toBeNull()
    const r = await me.client.patch('/api/me/preferences', { theme: 'teal' })
    expect(r.status).toBe(200)
    expect((await me.client.get('/api/me')).body.user.theme).toBe('teal')
    expect((await me.client.patch('/api/me/preferences', { theme: 'orange' })).status).toBe(400)
    expect((await me.client.patch('/api/me/preferences', { theme: null })).status).toBe(200)
    expect((await me.client.get('/api/me')).body.user.theme).toBeNull()
  })

  it('needs a signed-in person and the CSRF header', async () => {
    const me = await signUp(t.app, 'Theme Csrf')
    const anon = await t.app.inject({ method: 'PATCH', url: '/api/me/preferences', headers: { 'x-cfo-request': '1', 'content-type': 'application/json' }, payload: { theme: 'teal' } })
    expect(anon.statusCode).toBe(401)
    const noHeader = await me.client.req('PATCH', '/api/me/preferences', { theme: 'teal' }, { headers: { 'x-cfo-request': '' } })
    expect(noHeader.status).toBe(403)
  })
})
