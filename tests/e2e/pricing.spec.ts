import { expect, test, type Page } from '@playwright/test'
import { SEED_PASSWORD, codeFor, seededSecret, signIn } from './helpers'

/**
 * PRICING: the platform admin turns on the Pricing add-on for Sample
 * Wholesale; the owner stocks a box, sends a store's price from the bookmark,
 * applies the website price it suggests, types a high bid on the daily
 * pricing tab and clears it, changes the margin, and prices the website.
 * eBay keys are not set here, so the screen says lookups are not connected.
 * Invented products and pages only; nothing leaves the machine.
 */

const SLUG = 'sample-wholesale'
const OWNER = 'morgan.owner@example.test'
const NAME = `2024 Invented Nebula Baseball Hobby Box ${Date.now().toString(36).slice(-4)}`

async function call(page: Page, method: 'GET' | 'POST' | 'PATCH', url: string, data?: unknown) {
  const res = await page.request.fetch(url, { method, data, headers: { 'x-cfo-request': '1' } })
  expect(res.ok(), `${method} ${url}: ${await res.text()}`).toBe(true)
  return res.json()
}

/** After 8 AM on the workspace's clock the owner's morning brief comes up first, once a day. */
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

test('price a box from a store, apply it, and keep the daily high bids', async ({ browser }) => {
  // ---- The platform admin turns the add-on on.
  const adminCtx = await browser.newContext()
  const admin = await adminCtx.newPage()
  await admin.goto('/sign-in')
  await admin.getByLabel('Email').fill('admin@example.test')
  await admin.getByLabel('Password').fill(SEED_PASSWORD)
  await admin.getByRole('button', { name: 'Sign in', exact: true }).click()
  await admin.waitForURL(/\/two-factor/)
  await admin.getByLabel('Code').fill(codeFor(seededSecret('admin@example.test')))
  await admin.getByRole('button', { name: 'Verify' }).click()
  await admin.waitForURL(/\/admin$/)
  const found = (await call(admin, 'GET', `/api/admin/workspaces?q=${SLUG}`)) as Array<{ id: string; slug: string }>
  const org = found.find((o) => o.slug === SLUG)!
  await call(admin, 'PATCH', `/api/admin/workspaces/${org.id}`, { addOns: { pricing: true } })
  await adminCtx.close()

  // ---- The owner stocks a box at $100.
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  await signIn(page, OWNER, SEED_PASSWORD, seededSecret(OWNER))
  await page.waitForURL((u) => !u.pathname.startsWith('/sign-in') && !u.pathname.startsWith('/two-factor'))
  const product = (await call(page, 'POST', `/api/o/${SLUG}/inventory/products`, {
    name: NAME,
    unitType: 'box',
    year: '2024',
    category: 'Baseball',
    avgCostCents: 10_000,
    opening: { quantity: 2 }
  })) as { id: string }
  expect(product.id).toBeTruthy()

  // ---- The Prices tab: our cost, and eBay not connected.
  await page.goto(`/${SLUG}/pricing`)
  await closeBriefIfDue(page)
  await expect(page.getByRole('heading', { name: 'Pricing' })).toBeVisible()
  await expect(page.getByText(/Pricing lookups are not connected yet/)).toBeVisible()
  const row = page.locator('tr').filter({ hasText: NAME })
  await expect(row).toContainText('$100.00')
  await expect(row).toContainText('Next one out')
  await expect(page.getByRole('button', { name: 'Scan eBay now' })).toBeDisabled()

  // ---- The bookmark sends a Dave & Adams page; the dialog picks our box.
  const ld = JSON.stringify({ '@type': 'Product', name: NAME, offers: { price: '149.95', priceCurrency: 'USD', availability: 'https://schema.org/InStock' } })
  const sent = { u: 'https://www.dacardworld.com/sports-cards/invented-nebula-hobby-box', t: NAME, h: `<script type="application/ld+json">${ld}</script>` }
  await page.goto(`/${SLUG}/pricing/stores#cfocap=${encodeURIComponent(JSON.stringify(sent))}`)
  const dialog = page.getByRole('dialog', { name: 'Price from Dave & Adams' })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('The page says $149.95.')
  await expect(dialog.getByRole('radio', { name: new RegExp(NAME) })).toBeChecked()
  await dialog.getByRole('button', { name: 'Save this price' }).click()
  await expect(page.getByText(`Saved $149.95 from Dave & Adams for ${NAME}.`)).toBeVisible()

  // ---- Back on Prices: 1.5% under the cheapest store, rounded down to the dollar.
  await page.getByRole('link', { name: 'Prices', exact: true }).click()
  await expect(row).toContainText('$149.95')
  await row.getByRole('button', { name: 'Apply website $147.00' }).click()
  await expect(page.getByText(`${NAME}: website price $147.00 applied.`)).toBeVisible()
  await expect(row).toContainText('On the website: $147.00')

  // ---- Daily pricing: a high bid typed in place, then cleared with the ×.
  await page.getByRole('link', { name: 'Daily pricing' }).click()
  await expect(page.getByRole('link', { name: 'Current pricing' })).toBeVisible()
  const bid = page.getByLabel(`High bid for ${NAME}`, { exact: true })
  await bid.fill('150')
  await bid.press('Enter')
  await expect(bid).toHaveValue('150.00')
  const daily = page.locator('tr').filter({ hasText: NAME })
  await expect(daily).toContainText('$300.00')
  await page.getByRole('button', { name: 'Unpriced' }).click()
  await expect(daily).toHaveCount(0)
  await page.getByRole('button', { name: 'Unpriced' }).click()
  await page.getByLabel(`Clear the high bid for ${NAME}`).click()
  await expect(bid).toHaveValue('')

  // ---- Settings: a margin typed as a percentage.
  await page.goto(`/${SLUG}/pricing/settings`)
  await page.getByLabel('The least we make (%)').fill('8')
  await page.getByRole('button', { name: 'Save settings' }).click()
  await expect(page.getByText('Saved.')).toBeVisible()

  // ---- Website pricing by hand: it finishes and says what it did.
  await page.getByRole('link', { name: 'Website pricing' }).click()
  await page.getByRole('button', { name: 'Price the website now' }).click()
  await expect(page.getByText('Finished', { exact: true }).first()).toBeVisible({ timeout: 20_000 })
  await ctx.close()
})
