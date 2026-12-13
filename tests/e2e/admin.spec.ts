import { expect, test } from '@playwright/test'
import { codeFor, PASSWORD, SEED_PASSWORD, uniqueEmail, uniqueSlug } from './helpers'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const seededSecret = (email: string): string =>
  (JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../../.e2e/otp.json'), 'utf8')) as Record<string, string>)[email]!

/**
 * Phase 1, "done when" part two: open /admin, create a workspace for a
 * customer, open it via support access with a reason, see the banner, and
 * find the visit in the audit log.
 */
test('admin creates a customer workspace and opens it through support access', async ({ browser }) => {
  const adminCtx = await browser.newContext()
  const admin = await adminCtx.newPage()

  // Platform admin signs in (password + two-step).
  await admin.goto('/sign-in')
  await admin.getByLabel('Email').fill('admin@example.test')
  await admin.getByLabel('Password').fill(SEED_PASSWORD)
  await admin.getByRole('button', { name: 'Sign in', exact: true }).click()
  await admin.waitForURL(/\/two-factor/)
  await admin.getByLabel('Code').fill(codeFor(seededSecret('admin@example.test')))
  await admin.getByRole('button', { name: 'Verify' }).click()
  // A platform admin with no workspace of their own lands on /admin.
  await admin.waitForURL(/\/admin$/)
  await expect(admin.getByRole('heading', { name: 'Workspaces' })).toBeVisible()

  // Create a workspace for a customer.
  const slug = uniqueSlug('customer')
  const ownerEmail = uniqueEmail('customer.owner')
  await admin.getByRole('link', { name: 'New workspace' }).first().click()
  await admin.getByLabel('Business name').fill('Example Wholesale Co')
  await admin.getByLabel('Short name').fill(slug)
  await admin.getByLabel('Plan').selectOption('solo')
  await admin.getByLabel("Owner's email").fill(ownerEmail)
  await admin.getByRole('button', { name: 'Create workspace and invite owner' }).click()
  const link = (await admin.getByTestId('owner-invite-link').innerText()).trim()

  // The customer accepts the owner invitation.
  const customerCtx = await browser.newContext()
  const customer = await customerCtx.newPage()
  await customer.goto(new URL(link).pathname)
  await customer.getByLabel('Your name').fill('Jamie Customer')
  await customer.getByLabel('Choose a password').fill(PASSWORD)
  await customer.getByRole('button', { name: 'Create account and join' }).click()
  await customer.waitForURL(new RegExp(`/${slug}$`))
  await customerCtx.close()

  // Support access: a reason is required, then the orange banner.
  await admin.getByRole('link', { name: 'Open workspace detail' }).click()
  await admin.getByRole('button', { name: 'Open as Jamie' }).click()
  const start = admin.getByRole('button', { name: 'Start support access' })
  await expect(start).toBeDisabled()
  await admin.getByRole('dialog').getByLabel('Reason').fill('Customer asked for help setting up their team.')
  await start.click()
  await admin.waitForURL(new RegExp(`/${slug}$`))
  const banner = admin.getByTestId('support-banner')
  await expect(banner).toContainText('Support access as Jamie Customer, ends at')
  await expect(banner.getByRole('button', { name: 'End' })).toBeVisible()
  await expect(admin.getByRole('heading', { name: 'Example Wholesale Co' })).toBeVisible()

  // Support cannot touch the customer's password.
  const pw = await admin.request.post('/api/auth/change-password', { data: { currentPassword: PASSWORD, newPassword: 'another-password-1' } })
  expect(pw.status()).toBe(403)

  // End the visit: back to the admin console as the admin.
  await banner.getByRole('button', { name: 'End' }).click()
  await admin.waitForURL(/\/admin$/)
  await expect(admin.getByTestId('support-banner')).toHaveCount(0)

  // The audit log shows the visit, under the customer AND the admin.
  await admin.getByRole('link', { name: 'Audit log' }).click()
  await admin.getByLabel('Action contains').fill('support.')
  const startRow = admin.locator('[data-testid=audit-row][data-action="support.start"]').filter({ hasText: 'Example Wholesale Co' })
  await expect(startRow).toHaveCount(1)
  await expect(startRow).toContainText('via support: Pat Platform')
  await expect(admin.locator('[data-testid=audit-row][data-action="support.end"]').filter({ hasText: 'Example Wholesale Co' })).toHaveCount(1)

  await adminCtx.close()
})
