import { expect, test, type Page } from '@playwright/test'
import { SEED_PASSWORD, seededSecret, signIn } from './helpers'

/**
 * PURCHASE ORDERS: the owner raises an order with a supplier, part of it
 * arrives and is counted in, the rest is received, the supplier is paid, and
 * the order prints. Seeded Sample Wholesale; invented names only.
 */

const SLUG = 'sample-wholesale'
const OWNER = 'morgan.owner@example.test'
const SHOTS = process.env.PO_SHOTS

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

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return
  await page.waitForLoadState('networkidle')
  await page.screenshot({ path: `${SHOTS}/${name}-desktop.png`, fullPage: true })
  const size = page.viewportSize()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(200)
  await page.screenshot({ path: `${SHOTS}/${name}-phone.png`, fullPage: true })
  if (size) await page.setViewportSize(size)
}

test('raise a purchase order, receive part then the rest, pay it and print it', async ({ page }) => {
  await signIn(page, OWNER, SEED_PASSWORD, seededSecret(OWNER))
  await page.waitForURL((u) => !u.pathname.startsWith('/sign-in') && !u.pathname.startsWith('/two-factor'))
  await page.goto(`/${SLUG}`)
  await closeBriefIfDue(page)

  // A supplier and a product to buy, made through the API like any screen would.
  const tag = Date.now().toString(36).slice(-5)
  const headers = { 'x-cfo-request': '1' }
  const supplier = await page.request.post(`/api/o/${SLUG}/contacts`, { headers, data: { name: `Demo Distribution ${tag}`, email: `orders.${tag}@example.test`, isCustomer: false, isSupplier: true } })
  expect(supplier.status()).toBe(200)
  const product = await page.request.post(`/api/o/${SLUG}/inventory/products`, { headers, data: { name: `Demo Hobby Case ${tag}`, sku: `DHC-${tag}`, unitType: 'case', boxesPerCase: 12 } })
  expect(product.status()).toBe(200)

  // ---- Raise it.
  await page.goto(`/${SLUG}/purchasing`)
  await expect(page.getByRole('heading', { name: 'Purchase orders' })).toBeVisible()
  await page.getByTestId('po-new').click()
  await page.getByPlaceholder('Search suppliers').fill(`Demo Distribution ${tag}`)
  await page.getByRole('option', { name: new RegExp(`Demo Distribution ${tag}`) }).first().click()
  await page.getByPlaceholder('Search products by name, SKU or barcode').fill(`DHC-${tag}`)
  await page.getByRole('option', { name: new RegExp(`Demo Hobby Case ${tag}`) }).first().click()
  await page.getByLabel('Cases').fill('2')
  await page.getByLabel('Price per case').fill('1200')
  await expect(page.getByText('Total $2,400.00')).toBeVisible()
  await page.getByTestId('po-create').click()

  const order = page.getByTestId('po-order')
  await expect(order).toBeVisible()
  await expect(page.getByTestId('po-total')).toHaveText('$2,400.00')
  await expect(order).toContainText('Goods to arrive')
  await expect(order).toContainText('We owe $2,400.00')
  await shot(page, 'po-order')

  // ---- One case arrives: count it in.
  await page.getByLabel('Cases', { exact: true }).fill('1')
  await expect(page.getByTestId('po-record')).toHaveText('Record 1 unit')
  await page.getByTestId('po-record').click()
  await expect(order.getByRole('heading', { name: 'Received' })).toBeVisible()
  await expect(order).toContainText('Goods · 1 of 2 in')

  // ---- The rest arrives.
  await page.getByTestId('po-receive-all').click()
  await expect(page.getByRole('dialog')).toContainText(/Receive all 1 unit of PO-\d+/)
  await page.getByTestId('po-receive-confirm').click()
  await expect(order).toContainText('Received, not paid')

  // ---- Pay the supplier: a deposit, then the rest.
  await page.getByTestId('po-pay-amount').fill('400')
  await page.getByTestId('po-pay').click()
  await expect(page.getByTestId('po-owed')).toHaveText('$2,000.00')
  await page.getByTestId('po-mark-paid').click()
  await expect(page.getByTestId('po-owed')).toHaveText('$0.00')
  await expect(order).toContainText('Completed')

  // ---- It prints.
  const number = (await order.locator('h1').innerText()).split(/\s/)[0]!
  await page.getByRole('link', { name: 'Print' }).click()
  const sheet = page.getByTestId('po-sheet')
  await expect(sheet).toContainText(number)
  await expect(sheet).toContainText(`Demo Distribution ${tag}`)
  await expect(sheet).toContainText('$2,400.00')
  await shot(page, 'po-print')

  // ---- And sits in the Completed column on the board.
  await page.goto(`/${SLUG}/purchasing`)
  await expect(page.getByTestId('po-col-completed')).toContainText(number)
  await shot(page, 'po-board')
  await page.goto(`/${SLUG}/purchasing/incoming`)
  await shot(page, 'po-incoming')
  await page.goto(`/${SLUG}/purchasing/labels`)
  await expect(page.getByText(`Demo Hobby Case ${tag}`).first()).toBeVisible()
  await shot(page, 'po-labels')
  await page.goto(`/${SLUG}/purchasing/new`)
  await shot(page, 'po-new')
})
