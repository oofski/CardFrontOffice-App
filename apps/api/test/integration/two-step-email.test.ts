import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runOperatorCommand } from '../../src/platform/operator'
import { Client, createTestApp, enableTwoFactor, PASSWORD, signUp, type TestApp } from '../../../../tests/support/harness'

/**
 * Two-step by email: a six-digit code sent to the account's address, instead
 * of (or as well as) an authenticator app. Invented people only.
 */
let t: TestApp
beforeAll(async () => {
  t = await createTestApp()
})
afterAll(async () => {
  await t.close()
})

function lastCode(email: string): string {
  const m = t.mailbox.latestTo(email)
  expect(m?.subject).toMatch(/^Your Card Front Office code: \d{6}$/)
  return /(\d{6})/.exec(m!.subject)![1]!
}

async function signIn(email: string): Promise<{ client: Client; body: any }> {
  const client = new Client(t.app)
  const r = await client.post('/api/auth/sign-in/email', { email, password: PASSWORD })
  expect(r.status).toBe(200)
  return { client, body: r.body }
}

describe('two-step by email', () => {
  it('turns on with an emailed code, and every later sign-in needs a fresh one', async () => {
    const p = await signUp(t.app, 'Jordan Email')
    expect((await p.client.post('/api/auth/two-factor/send-otp', {})).status).toBe(200)
    const first = lastCode(p.email)
    expect(t.mailbox.latestTo(p.email)!.text).toContain('for the next 10 minutes')

    const wrong = first === '000000' ? '111111' : '000000'
    expect((await p.client.post('/api/auth/two-factor/verify-otp', { code: wrong })).status).toBe(401)
    expect((await p.client.get('/api/me')).body.user.twoFactorEnabled).toBe(false)
    expect((await p.client.post('/api/auth/two-factor/verify-otp', { code: first })).status).toBe(200)
    expect((await p.client.get('/api/me')).body.user.twoFactorEnabled).toBe(true)

    // A platform admin who uses email codes gets into the console.
    await runOperatorCommand(t.db, 'grant-admin', p.email)
    const s = await signIn(p.email)
    expect(s.body).toMatchObject({ twoFactorRedirect: true, twoFactorMethods: ['otp'] })
    expect((await s.client.get('/api/admin/overview')).status).toBe(404) // password alone is not enough
    expect((await s.client.post('/api/auth/two-factor/send-otp', {})).status).toBe(200)
    const second = lastCode(p.email)
    expect((await s.client.post('/api/auth/two-factor/verify-otp', { code: second })).status).toBe(200)
    expect((await s.client.get('/api/admin/overview')).status).toBe(200)

    // A code works once: a new sign-in cannot reuse it.
    const again = await signIn(p.email)
    expect((await again.client.post('/api/auth/two-factor/verify-otp', { code: second })).status).not.toBe(200)
    expect((await again.client.get('/api/admin/overview')).status).toBe(404)
  })

  it('offers both ways to someone who also has an authenticator app', async () => {
    const p = await signUp(t.app, 'Avery Both')
    await enableTwoFactor(p.client)
    const s = await signIn(p.email)
    expect(s.body.twoFactorRedirect).toBe(true)
    expect([...s.body.twoFactorMethods].sort()).toEqual(['otp', 'totp'])
    expect((await s.client.post('/api/auth/two-factor/send-otp', {})).status).toBe(200)
    expect((await s.client.post('/api/auth/two-factor/verify-otp', { code: lastCode(p.email) })).status).toBe(200)
    expect((await s.client.get('/api/me')).body.user.email).toBe(p.email)
  })

  it('cannot be asked for without a password first', async () => {
    expect((await new Client(t.app).post('/api/auth/two-factor/send-otp', {})).status).toBe(401)
  })
})
