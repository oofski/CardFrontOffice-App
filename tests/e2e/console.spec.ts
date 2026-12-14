import { expect, test } from '@playwright/test'
import { SEED_PASSWORD, seededCode, uniqueSlug } from './helpers'

/**
 * The console as its owner uses it day to day: the dashboard's panels, making
 * a demo workspace of their own and opening it, coming back, the error log,
 * and signing out (which really ends the session).
 */
test('admin makes a demo workspace, opens it, comes back and signs out', async ({ page }) => {
  await page.goto('/sign-in')
  await page.getByLabel('Email').fill('admin@example.test')
  await page.getByLabel('Password').fill(SEED_PASSWORD)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.waitForURL(/\/two-factor/)
  await page.getByLabel('Code').fill(seededCode('admin@example.test'))
  await page.getByRole('button', { name: 'Verify' }).click()
  await page.waitForURL(/\/admin$/)

  // The dashboard's panels.
  await expect(page.getByTestId('mrr')).toContainText('Monthly recurring revenue')
  for (const panel of ['Monthly revenue', 'Projected monthly revenue', 'People using it', 'Revenue by plan', 'Top clients by revenue', 'Recent activity', 'System health']) {
    await expect(page.getByText(panel, { exact: true }).first(), panel).toBeVisible()
  }
  await page.getByRole('tab', { name: '30 days' }).click()
  await expect(page.getByRole('tab', { name: '30 days', selected: true })).toBeVisible()

  // "Open the app" offers a demo workspace; make one and open it.
  await page.getByRole('button', { name: 'Open the app' }).click()
  await page.getByRole('menuitem', { name: /New demo workspace/ }).click()
  await expect(page.getByTestId('owner-me')).toBeChecked()
  const slug = uniqueSlug('demo')
  await page.getByLabel('Business name').fill('Demo Card Shop')
  await page.getByLabel('Short name').fill(slug)
  await page.getByRole('button', { name: 'Create my workspace' }).click()
  await page.getByTestId('open-demo-workspace').click()
  await page.waitForURL(new RegExp(`/${slug}$`))
  await expect(page.getByRole('heading', { name: 'Demo Card Shop' })).toBeVisible()

  // Back to the console from the workspace's menu; the demo is now listed under "Open the app".
  await page.getByRole('link', { name: 'Admin console' }).click()
  await page.waitForURL(/\/admin$/)
  await page.getByRole('button', { name: 'Open the app' }).click()
  await expect(page.getByRole('menuitem', { name: /Demo Card Shop/ })).toBeVisible()
  await page.keyboard.press('Escape')

  // The error log opens.
  await page.getByRole('link', { name: /^Errors/ }).click()
  await expect(page.getByRole('heading', { name: 'Errors', exact: true })).toBeVisible()
  await expect(page.getByTestId('errors-24h')).toBeVisible()

  // Sign out ends the session: the console is gone until signing in again.
  await page.getByTestId('admin-sign-out').click()
  await page.waitForURL(/\/sign-in/)
  await page.goto('/admin')
  await page.waitForURL(/\/sign-in\?next=%2Fadmin/)
  expect((await page.request.get('/api/admin/overview')).status()).toBe(404)
  // A signed-out visit to a workspace address goes to sign-in too (it used to freeze the tab).
  await page.goto(`/${slug}`)
  await page.waitForURL(new RegExp(`/sign-in\\?next=%2F${slug}`))
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
})
