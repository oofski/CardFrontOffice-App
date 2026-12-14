import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runOperatorCommand } from '../../src/platform/operator'
import { Client, createTestApp, PASSWORD, signUp, uniqueSlug, type TestApp } from '../../../../tests/support/harness'

/**
 * Staging, where the owner chose to make two-step optional for now
 * (REQUIRE_TWO_FACTOR unset outside production). Production always requires
 * it; loadConfig refuses otherwise (unit test). Invented people only.
 */
let t: TestApp
beforeAll(async () => {
  t = await createTestApp({ APP_ENV: 'staging', REQUIRE_TWO_FACTOR: '' })
})
afterAll(async () => {
  await t.close()
})

describe('two-step optional (staging)', () => {
  it('lets a platform admin open the console with a password only, and says so', async () => {
    const p = await signUp(t.app, 'Sam Staging')
    await runOperatorCommand(t.db, 'grant-admin', p.email)
    const again = await signUp(t.app, 'Not An Admin')
    expect((await again.client.get('/api/admin/overview')).status).toBe(404) // still admins only

    const c = new Client(t.app)
    expect((await c.post('/api/auth/sign-in/email', { email: p.email, password: PASSWORD })).status).toBe(200)
    const r = await c.get('/api/admin/overview')
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ environment: 'staging', requireTwoFactor: false })
  })

  it('lets a workspace owner in without two-step', async () => {
    const p = await signUp(t.app, 'Owner Staging')
    const slug = uniqueSlug('staging')
    expect((await p.client.post('/api/workspaces', { name: 'Demo Breaks', slug, timeZone: 'America/Chicago' })).status).toBe(200)
    expect((await p.client.get(`/api/o/${slug}`)).status).toBe(200)
  })
})
