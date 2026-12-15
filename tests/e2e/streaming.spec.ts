import { expect, test, type Page } from '@playwright/test'
import { SEED_PASSWORD, seededSecret, signIn } from './helpers'

/**
 * STREAMING: the owner logs a show, breaks a box on it off the shelf at real
 * cost, uploads the Whatnot ledger and reads profit per break. Seeded Sample
 * Wholesale (Team plan, New York); invented products and buyers only.
 */

const SLUG = 'sample-wholesale'
const OWNER = 'morgan.owner@example.test'
const PRODUCT = `Demo Stream Hobby Case ${Date.now().toString(36)}`

/** The owner's morning brief comes up once a day after 8 AM on the workspace's clock; close it if it is there. */
async function closeBriefIfDue(page: Page): Promise<void> {
  const brief = page.getByTestId('morning-brief')
  try {
    await brief.waitFor({ timeout: 3000 })
  } catch {
    return
  }
  await brief.getByRole('button', { name: 'Got it' }).click()
}

const q = (v: string): string => `"${v}"`
const line = (when: string, amount: string, message: string, type: string): string => [when, amount, 'L1', 'O1', message, 'COMPLETED', type, when].map(q).join(',')
const LEDGER = [
  'Created Date,Amount,Listing ID,Order ID,Message,Status,Transaction Type,Completed Date',
  line('Jul 16, 2026, 8:15:00 PM', '$46.53', 'Earnings for selling a 1x Demo Stream Hobby Box - Break #1 - Dallas Cowboys', 'SALES'),
  line('Jul 16, 2026, 8:20:00 PM', '$20.00', 'Earnings for selling a 1x Demo Stream Hobby Box - Break #1 - Chicago Bears', 'SALES'),
  line('Jul 16, 2026, 9:00:00 PM', '$5.00', 'Tip from a viewer', 'TIP')
].join('\n')

test('log a show, break a box at real cost, upload the ledger and read profit per break', async ({ page }) => {
  await signIn(page, OWNER, SEED_PASSWORD, seededSecret(OWNER))
  await page.waitForURL((u) => !u.pathname.startsWith('/sign-in') && !u.pathname.startsWith('/two-factor'))

  // A product with stock to break: 2 cases of 12 boxes at $1,200 a case ($100 a box).
  await page.goto(`/${SLUG}`)
  const made = await page.request.post(`/api/o/${SLUG}/inventory/products`, {
    headers: { 'x-cfo-request': '1' },
    data: { name: PRODUCT, unitType: 'case', boxesPerCase: 12, avgCostCents: 120000, opening: { quantity: 24 } }
  })
  expect(made.status()).toBe(200)

  await page.goto(`/${SLUG}/streaming`)
  await closeBriefIfDue(page)
  await expect(page.getByRole('heading', { name: 'Streaming' })).toBeVisible()

  // Log a show that already happened.
  await page.getByTestId('log-show').click()
  const modal = page.getByRole('dialog')
  await modal.getByLabel('Title').fill('Demo Thursday Breaks')
  await modal.getByLabel('Day').fill('2026-07-16')
  await modal.getByLabel('Started').fill('19:00')
  await modal.getByLabel('Ended').fill('23:30')
  await page.getByTestId('save-show').click()
  await expect(modal).toHaveCount(0)
  // A show logged afterwards opens straight away.
  await expect(page.getByTestId('show-title')).toHaveText('Demo Thursday Breaks')

  // Break one box off the shelf: its cost is the FIFO cost, $100.
  await page.getByLabel('Find a product').fill(PRODUCT)
  await page.getByRole('option', { name: new RegExp(PRODUCT) }).click()
  await page.getByTestId('item-qty').fill('1')
  await page.getByTestId('item-break').fill('1')
  await page.getByTestId('add-item').click()
  const breaks = page.getByTestId('items-break')
  await expect(breaks).toContainText(PRODUCT)
  await expect(breaks).toContainText('$100.00')

  // Upload the ledger: three rows filed to the show by time.
  await page.goto(`/${SLUG}/streaming/ledger`)
  await page.getByTestId('ledger-file').setInputFiles({ name: 'demo-week.csv', mimeType: 'text/csv', buffer: Buffer.from(LEDGER) })
  await page.getByTestId('ledger-upload').click()
  await expect(page.getByText('3 new rows')).toBeVisible()
  await expect(page.getByTestId('ledger-imports')).toContainText('demo-week.csv')

  // Profit: $71.53 paid out against $100 of product is a $28.47 loss on the day.
  await page.goto(`/${SLUG}/streaming/profit`)
  await page.getByLabel('From').fill('2026-07-01')
  await page.getByLabel('To').fill('2026-07-31')
  const days = page.getByTestId('profit-days')
  await expect(days).toContainText('Demo Thursday Breaks')
  await expect(page.getByTestId('period-net')).toHaveText('-$28.47')
  await days.getByRole('button', { name: 'Breaks' }).click()
  const table = page.getByTestId('break-table')
  await expect(table).toContainText('#1')
  await expect(table).toContainText('-$33.47')

  // The show itself says the same.
  await days.getByRole('link', { name: 'Demo Thursday Breaks' }).click()
  await expect(page.getByTestId('show-net')).toHaveText('-$28.47')
})
