import { expect, test, type Browser, type Page } from '@playwright/test'
import { SEED_PASSWORD, seededSecret, signIn, uniqueSlug } from './helpers'

/**
 * CONTACTS AND INVENTORY: the owner adds a supplier, puts a case product in the
 * catalog, adds stock at a cost, sells a box over the counter, logs and
 * receives a shipment, scans a box in and undoes it, finds a box by its
 * number, and checks the overview; a salesperson sees the stock but no cost.
 * Seeded Sample Wholesale (Team plan); invented names only.
 */

const SLUG = 'sample-wholesale'
const OWNER = 'morgan.owner@example.test'
const SALES = 'casey.sales@example.test'

async function open(browser: Browser, email: string): Promise<Page> {
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  await signIn(page, email, SEED_PASSWORD, email === OWNER ? seededSecret(OWNER) : undefined)
  await page.waitForURL((u) => !u.pathname.startsWith('/sign-in') && !u.pathname.startsWith('/two-factor'))
  return page
}

test('contacts and inventory: catalog, stock, shipments, scanning, boxes and costs', async ({ browser }) => {
  const owner = await open(browser, OWNER)
  const tag = uniqueSlug('e2e').slice(-6).toUpperCase()

  // ---- Contacts: add a supplier and find them again.
  await owner.goto(`/${SLUG}/contacts`)
  await expect(owner.getByRole('heading', { name: 'Contacts' })).toBeVisible()
  await owner.getByRole('button', { name: 'Add contact' }).click()
  await owner.getByLabel('Name', { exact: true }).fill(`Demo Distribution ${tag}`)
  await owner.getByLabel('Supplier').check()
  await owner.getByLabel('Email').fill(`orders.${tag.toLowerCase()}@example.test`)
  await owner.getByRole('dialog').getByRole('button', { name: 'Add contact' }).click()
  await expect(owner.getByRole('heading', { name: `Demo Distribution ${tag}` })).toBeVisible()
  await owner.getByLabel('Terms').selectOption('Net 30')
  await owner.getByRole('button', { name: 'Save' }).click()
  await expect(owner.getByText('Saved.')).toBeVisible()
  await owner.getByRole('link', { name: 'Contacts' }).first().click()
  await owner.getByRole('tab', { name: /Suppliers/ }).click()
  await owner.getByLabel('Search contacts').fill(tag)
  await expect(owner.getByTestId('contact-row')).toHaveCount(1)
  await expect(owner.getByTestId('contact-row')).toContainText('Net 30')

  // ---- Catalog: a case of 12 boxes, with a barcode.
  await owner.goto(`/${SLUG}/inventory/products`)
  await owner.getByRole('button', { name: 'Add product' }).click()
  await owner.getByLabel('Product name').fill(`Demo Hobby Case ${tag}`)
  await owner.getByLabel('SKU').fill(`DH-${tag}`)
  await owner.getByLabel('UPC / barcode').fill('036000291452')
  await owner.getByLabel('Sold as').selectOption('case')
  await owner.getByLabel('Boxes per case').fill('12')
  await owner.getByLabel('High bid (market, per case)').fill('1800')
  await owner.getByRole('dialog').getByRole('button', { name: 'Add product' }).click()
  await expect(owner.getByRole('heading', { name: `Demo Hobby Case ${tag}` })).toBeVisible()
  await expect(owner.getByTestId('on-hand')).toHaveText('0 cases')

  // ---- Add two cases at $1,200 a case, then sell one box over the counter.
  await owner.getByRole('button', { name: 'Add stock' }).click()
  await owner.getByLabel('How many: cases').fill('2')
  await owner.getByLabel('Cost per case').fill('1200')
  await owner.getByRole('dialog').getByRole('button', { name: 'Add stock' }).click()
  await expect(owner.getByTestId('on-hand')).toHaveText('2 cases')
  await expect(owner.getByText('$2,400.00').first()).toBeVisible()

  await owner.getByRole('button', { name: 'Sell' }).click()
  await owner.getByLabel('and boxes (12 a case)').fill('1')
  await owner.getByLabel('Price per box').fill('150')
  await owner.getByRole('dialog').getByRole('button', { name: 'Record sale' }).click()
  await expect(owner.getByTestId('on-hand')).toHaveText('1 case + 11 boxes')
  await expect(owner.getByTestId('txn-table')).toContainText('Counter sale')

  // ---- A shipment logged by hand, then received.
  await owner.getByRole('link', { name: 'Incoming' }).click()
  await owner.getByRole('button', { name: 'Log a shipment' }).click()
  await owner.getByLabel('Find a product').fill(`DH-${tag}`)
  await owner.getByRole('option', { name: new RegExp(`Demo Hobby Case ${tag}`) }).click()
  await owner.getByLabel('Quantity coming in: cases').fill('1')
  await owner.getByLabel('Reference (optional)').fill(`TRACK-${tag}`)
  await owner.getByRole('button', { name: 'Log incoming' }).click()
  await expect(owner.getByTestId('incoming-table')).toContainText(`TRACK-${tag}`)
  await owner.getByTestId('incoming-table').getByRole('row', { name: new RegExp(`TRACK-${tag}`) }).getByRole('button', { name: 'Receive' }).click()
  await expect(owner.getByText(/Received 1 case of Demo Hobby Case/)).toBeVisible()

  // ---- The scan station: scan the SKU in, then undo it.
  await owner.getByRole('link', { name: 'Scan' }).click()
  await owner.getByLabel('Scan a barcode, or type one and press Enter').fill(`DH-${tag}`)
  await owner.keyboard.press('Enter')
  await expect(owner.getByTestId('scan-lines')).toContainText(`Demo Hobby Case ${tag}`)
  await owner.getByRole('button', { name: 'Add to stock' }).click()
  await expect(owner.getByTestId('scan-flash')).toContainText('Added 1 unit')
  await owner.getByRole('button', { name: 'Undo' }).first().click()
  await expect(owner.getByTestId('scan-flash')).toContainText(`Undid 1 × Demo Hobby Case ${tag}`)

  // ---- Find a box: the first case received has its own number; its boxes follow it.
  await owner.getByRole('link', { name: 'Find a box' }).click()
  await owner.getByLabel('Box or case number').fill(`Demo Hobby Case ${tag}`)
  await owner.getByTestId('serials-table').getByRole('link', { name: /^\d+$/ }).first().click()
  await expect(owner.getByTestId('serial-where')).toContainText('On the shelf')
  await expect(owner.getByText('Boxes in this case')).toBeVisible()

  // ---- The overview counts it all, at cost and market.
  await owner.getByRole('link', { name: 'Overview' }).click()
  await expect(owner.getByTestId('tile-value')).toBeVisible()

  // ---- A salesperson sees the stock and never a cost.
  const sales = await open(browser, SALES)
  await sales.goto(`/${SLUG}/inventory/products`)
  await sales.getByLabel('Search products').fill(`DH-${tag}`)
  await expect(sales.getByTestId('product-row')).toHaveCount(1)
  await expect(sales.getByTestId('catalog-table')).not.toContainText('Avg cost')
  await expect(sales.getByRole('button', { name: 'Add product' })).toHaveCount(0)
  const api = await sales.request.get(`/api/o/${SLUG}/inventory/products?q=DH-${tag}`)
  expect(JSON.stringify(await api.json())).not.toContain('avgCostCents')
})
