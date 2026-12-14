import { expect, test, type Browser, type Page } from '@playwright/test'
import { SEED_PASSWORD, seededSecret, signIn } from './helpers'

/**
 * THE ROLES EDITOR: the owner of the seeded Sample Wholesale (Team plan) gives
 * the Sales role the purchase costs, then gives one salesperson an extra
 * permission from Settings → Members. The salesperson has both at once, and
 * still cannot open Settings. Invented people only.
 */

const SLUG = 'sample-wholesale'
const OWNER = 'morgan.owner@example.test'
const SALES = 'casey.sales@example.test'
const SHOTS = process.env.E2E_SHOTS

async function open(browser: Browser, email: string, path: string): Promise<Page> {
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  await signIn(page, email, SEED_PASSWORD, email === OWNER ? seededSecret(OWNER) : undefined)
  await page.waitForURL((u) => !u.pathname.startsWith('/sign-in') && !u.pathname.startsWith('/two-factor'))
  await page.goto(path)
  return page
}

/** The owner's morning brief can come up first; close it if it does. */
async function closeBriefIfDue(page: Page): Promise<void> {
  const brief = page.getByTestId('morning-brief')
  try {
    await brief.waitFor({ timeout: 3000 })
  } catch {
    return
  }
  await brief.getByRole('button', { name: 'Got it' }).click()
  await expect(brief).toHaveCount(0)
}

async function shoot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return
  await page.screenshot({ path: `${SHOTS}/${name}-desktop.png`, fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: `${SHOTS}/${name}-phone.png`, fullPage: true })
  await page.locator('.roles-matrix, [data-testid=individual-access], .table').first().scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${SHOTS}/${name}-phone-view.png` })
  await page.setViewportSize({ width: 1280, height: 720 })
}

test('the owner changes what Sales can do and gives one person an extra', async ({ browser }) => {
  const owner = await open(browser, OWNER, `/${SLUG}/settings/roles`)
  await closeBriefIfDue(owner)
  await expect(owner.getByRole('heading', { name: 'Permissions by role' })).toBeVisible()

  // The Owner column is fixed: plain ticks, no boxes.
  await expect(owner.getByLabel('See purchase costs: Owner')).toHaveCount(0)
  const costs = owner.getByLabel('See purchase costs: Sales')
  await expect(costs).not.toBeChecked()
  await costs.check()
  await expect(owner.getByText('1 change not saved')).toBeVisible()
  await owner.getByRole('button', { name: 'Save changes' }).click()
  await expect(owner.getByText('Saved 1 change.')).toBeVisible()
  await expect(owner.getByLabel('See purchase costs: Sales')).toBeChecked()
  await expect(owner.locator('.card').filter({ has: owner.getByRole('heading', { name: 'Sales', exact: true }) }).getByText('Changed here')).toBeVisible()
  await shoot(owner, 'roles')

  // Individual access on Members: Casey gets exports on top of the Sales role.
  await owner.getByRole('link', { name: 'Members' }).click()
  await owner.getByTestId('member-row').filter({ hasText: 'Casey Sales' }).getByRole('button', { name: 'Access' }).click()
  const panel = owner.getByTestId('individual-access')
  await expect(owner.getByLabel('Person')).toHaveValue(/.+/)
  await expect(panel.locator('.access-row').filter({ hasText: 'See purchase costs' })).toContainText('Via role')
  await expect(panel.locator('.access-row').filter({ hasText: 'See the P&L' })).not.toContainText('Via role')
  await panel.getByLabel('Export data to spreadsheets').check()
  await expect(panel.locator('.access-row').filter({ hasText: 'Export data to spreadsheets' })).toContainText('Granted')
  await panel.getByRole('button', { name: 'Save access' }).click()
  await expect(panel.getByText('Updated Casey’s access.')).toBeVisible()
  await expect(owner.getByTestId('member-row').filter({ hasText: 'Casey Sales' })).toContainText('+1 extra')
  await shoot(owner, 'members')

  // Casey has both straight away, and still no Settings.
  const sales = await open(browser, SALES, `/${SLUG}`)
  const ctx = await (await sales.request.get(`/api/o/${SLUG}`)).json()
  expect(ctx.permissions).toEqual(expect.arrayContaining(['costs.view', 'exports.run']))
  expect(ctx.permissions).not.toContain('roles.manage')
  await sales.goto(`/${SLUG}/settings/roles`)
  await expect(sales.getByTestId('no-access')).toBeVisible()
  expect((await sales.request.patch(`/api/o/${SLUG}/settings/roles`, { data: { changes: [{ role: 'sales', permission: 'finance.view', granted: true }] }, headers: { 'x-cfo-request': '1' } })).status()).toBe(403)
})
