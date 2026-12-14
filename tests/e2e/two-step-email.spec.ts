import { expect, test, type Page } from '@playwright/test'
import { PASSWORD, SEED_PASSWORD, seededSecret, signIn, uniqueEmail } from './helpers'

/**
 * Two-step by email, in the browser: turn it on from the account page with an
 * emailed code, then sign in again with a fresh one. Mail stays in the dev
 * outbox here; the seeded platform admin reads it, standing in for an inbox.
 */
test('two-step by email: turn it on, then sign in with an emailed code', async ({ browser }) => {
  const adminCtx = await browser.newContext()
  const admin = await adminCtx.newPage()
  await signIn(admin, 'admin@example.test', SEED_PASSWORD, seededSecret('admin@example.test'))
  await admin.waitForURL(/\/admin$/)
  const latestCode = async (to: string): Promise<string> => {
    const r = await admin.request.get('/api/admin/outbox')
    const m = ((await r.json()) as { messages: Array<{ to: string; subject: string }> }).messages.find((x) => x.to === to)
    expect(m?.subject).toMatch(/^Your Card Front Office code: \d{6}$/)
    return /(\d{6})/.exec(m!.subject)![1]!
  }

  // A new person signs up and turns two-step on by email.
  const email = uniqueEmail('email.twostep')
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  await page.goto('/sign-up')
  await page.getByLabel('Your name').fill('Quinn Email')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Create account' }).click()
  await page.waitForURL(/\/welcome$/)
  await page.goto('/account')
  await page.getByRole('button', { name: 'Email me a code' }).click()
  await expect(page.getByText(`We sent a six-digit code to ${email}`)).toBeVisible()
  await page.getByLabel('Code from the email').fill(await latestCode(email))
  await page.getByRole('button', { name: 'Turn on two-step verification' }).click()
  await expect(page.getByText('Each time you sign in, we will email you a code.')).toBeVisible()
  await ctx.close()

  // Signing in again asks for an emailed code, and offers nothing that needs an app.
  const ctx2 = await browser.newContext()
  const again: Page = await ctx2.newPage()
  await signIn(again, email, PASSWORD)
  await again.waitForURL(/\/two-factor\?.*method=email/)
  await expect(again.getByRole('button', { name: 'Use a backup code instead' })).toHaveCount(0)
  await again.getByRole('button', { name: 'Email me a code' }).click()
  await expect(again.getByText('Code sent.')).toBeVisible()
  await again.getByLabel('Code from the email').fill(await latestCode(email))
  await again.getByRole('button', { name: 'Verify' }).click()
  await again.waitForURL(/\/welcome$/)

  await ctx2.close()
  await adminCtx.close()
})
