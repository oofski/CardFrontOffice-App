import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runOperatorCommand } from '../../src/platform/operator'
import { Client, createTestApp, enableTwoFactor, PASSWORD, signUp, type TestApp } from '../../../../tests/support/harness'

/**
 * The shell commands an operator runs on the server (cli.mjs). Invented
 * people only.
 */
let t: TestApp
beforeAll(async () => {
  t = await createTestApp()
})
afterAll(async () => {
  await t.close()
})

async function signIn(email: string): Promise<{ client: Client; twoFactor: boolean }> {
  const client = new Client(t.app)
  const r = await client.post('/api/auth/sign-in/email', { email, password: PASSWORD })
  expect(r.status).toBe(200)
  return { client, twoFactor: !!r.body?.twoFactorRedirect }
}

describe('operator commands', () => {
  it('grant-admin makes an admin who still needs two-step, and ends their sessions', async () => {
    const p = await signUp(t.app, 'Morgan Operator')
    expect(await runOperatorCommand(t.db, 'grant-admin', ` ${p.email.toUpperCase()} `)).toMatch(/is now a platform admin/)
    expect((await p.client.get('/api/me')).body?.user ?? null).toBeNull()

    const { client } = await signIn(p.email)
    const r = await client.get('/api/admin/overview')
    expect(r.status).toBe(403)
    expect(r.body.code).toBe('admin_two_factor_required')
  })

  it('reset-two-factor lets a locked-out person in with their password, to set two-step up again', async () => {
    const p = await signUp(t.app, 'Riley Locked')
    await enableTwoFactor(p.client)
    await runOperatorCommand(t.db, 'grant-admin', p.email)
    expect((await signIn(p.email)).twoFactor).toBe(true)

    expect(await runOperatorCommand(t.db, 'reset-two-factor', p.email)).toMatch(/Two-step verification is off/)
    const after = await signIn(p.email)
    expect(after.twoFactor).toBe(false)
    // Signed in, still an admin, and /admin asks for two-step again.
    const r = await after.client.get('/api/admin/overview')
    expect(r.status).toBe(403)
    expect(r.body.code).toBe('admin_two_factor_required')
    // Setting it up again works.
    await enableTwoFactor(after.client)
    expect((await after.client.get('/api/admin/overview')).status).toBe(200)
  })

  it('says so when there is no such account', async () => {
    await expect(runOperatorCommand(t.db, 'reset-two-factor', 'nobody.here@example.test')).rejects.toThrow(/No account for nobody.here@example.test/)
  })
})
