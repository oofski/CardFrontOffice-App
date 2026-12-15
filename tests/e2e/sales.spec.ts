import { expect, test, type Page } from '@playwright/test'
import { SEED_PASSWORD, seededSecret, signIn } from './helpers'

/**
 * SALES ORDERS: the owner of the seeded Sample Wholesale (Team plan) writes an
 * order for a product on the shelf, issues the invoice, takes a part payment,
 * adds a parcel, takes the rest, and sees the order completed and the stock
 * gone from the shelf. Invented names only.
 */

const SLUG = 'sample-wholesale'
const OWNER = 'morgan.owner@example.test'
const WRITE = { 'x-cfo-request': '1' }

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

test('an order from the shelf to invoiced, paid, shipped and completed', async ({ page }) => {
  await signIn(page, OWNER, SEED_PASSWORD, seededSecret(OWNER))
  await page.waitForURL((u) => !u.pathname.startsWith('/sign-in') && !u.pathname.startsWith('/two-factor'))

  // A product with five on the shelf, through the inventory API.
  const base = `/api/o/${SLUG}`
  const made = await page.request.post(`${base}/inventory/products`, { headers: WRITE, data: { name: 'Demo Hobby Box', sku: 'DEMO-HB-1', unitType: 'box', salePriceCents: 12000 } })
  expect(made.ok()).toBeTruthy()
  const product = (await made.json()) as { id: string }
  const received = await page.request.post(`${base}/inventory/products/${product.id}/receive`, { headers: WRITE, data: { quantity: 5, unitCostCents: 8000 } })
  expect(received.ok()).toBeTruthy()

  // Write the order.
  await page.goto(`/${SLUG}/sales`)
  await closeBriefIfDue(page)
  await expect(page.getByRole('heading', { name: 'Sales orders' })).toBeVisible()
  await page.getByRole('link', { name: 'New order' }).click()
  await page.getByRole('combobox', { name: 'Find a customer' }).fill('Demo Breaks')
  await page.getByRole('option', { name: /Add “Demo Breaks” as a new customer/ }).click()
  await expect(page.getByLabel("Buyer's email")).toBeVisible()
  await page.getByLabel("Buyer's email").fill('buyer@example.test')
  await page.getByRole('combobox', { name: 'Find a product' }).fill('Demo Hobby')
  await page.getByRole('option', { name: /Demo Hobby Box/ }).click()
  await expect(page.getByTestId('sales-line')).toHaveCount(1)
  await page.getByLabel('Quantity').fill('2')
  await expect(page.getByTestId('sales-form-total')).toHaveText('$240.00')
  await page.getByRole('button', { name: 'Pays upon delivery' }).click()
  await page.getByRole('button', { name: 'Save order' }).click()

  // The order took its stock from the shelf.
  const record = page.getByTestId('sales-record')
  await expect(record).toContainText('SO-1001')
  await expect(record).toContainText('Taken from the shelf')
  await expect(page.getByTestId('sales-stage')).toHaveText('Draft')

  // Issue the invoice.
  await page.getByRole('button', { name: 'Issue invoice' }).click()
  await expect(record).toContainText('Invoice 1001')
  await expect(page.getByTestId('sales-owed')).toHaveText('$240.00')

  // A part payment.
  await page.getByRole('button', { name: 'Record payment' }).click()
  const pay = page.getByRole('dialog')
  await pay.getByLabel('Amount received').fill('100')
  await pay.getByLabel('How they paid').selectOption('Zelle')
  await pay.getByRole('button', { name: 'Record payment' }).click()
  await expect(page.getByTestId('sales-owed')).toHaveText('$140.00')

  // The parcel goes out; the carrier comes from the tracking number.
  await page.getByRole('button', { name: 'Add parcel' }).click()
  const parcel = page.getByRole('dialog')
  await parcel.getByLabel('Tracking number').fill('1Z999AA10123456784')
  await parcel.getByRole('button', { name: 'Add parcel' }).click()
  await expect(page.getByTestId('sales-parcel')).toContainText('UPS')

  // The rest of the money: paid and shipped is completed.
  await page.getByRole('button', { name: 'Record payment' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Record payment' }).click()
  await expect(page.getByTestId('sales-owed')).toHaveText('$0.00')
  await expect(page.getByTestId('sales-stage')).toHaveText('Completed')

  // Two of the five left the shelf.
  const after = (await (await page.request.get(`${base}/inventory/products/${product.id}`)).json()) as { onHand: number }
  expect(after.onHand).toBe(3)

  // And the board shows it under Completed.
  await page.getByRole('link', { name: 'Board' }).click()
  await expect(page.getByTestId('sales-col-completed').getByTestId('sales-card')).toContainText('Demo Breaks')
})
