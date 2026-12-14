import { expect, test, type Page } from '@playwright/test'
import { demoSlipPdf, tinyPng } from '../support/slipPdf'
import { SEED_PASSWORD, seededSecret, signIn } from './helpers'

/**
 * Shipping, the main flow in a real browser: upload a show's packing slips,
 * check the flag the reader raised, work both breaks through the bench steps,
 * pick and pack every package at a bench station, finish the show and open
 * its saved report. Demo Breaks is on the Break Desk plan, so the Team-only
 * crew handout is not offered.
 */

const OWNER = 'avery.owner@example.test'
const WS = '/demo-breaks/shipping'

async function workBreak(page: Page, index: number): Promise<void> {
  await page.goto(`${WS}/orders`)
  await page.getByTestId('break-chip').nth(index).click()
  await expect(page.getByRole('heading', { name: /^Break \d/ })).toBeVisible()
  // Bagging is refused until the break is sleeved and sorted.
  await expect(page.getByRole('button', { name: 'Bag all', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: 'Mark done' }).first().click()
  await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(1)
  await page.getByRole('button', { name: 'Mark done' }).first().click()
  await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(2)
  await page.getByRole('button', { name: 'Bag all', exact: true }).click()
  await expect(page.getByText('Off the bench').first()).toBeVisible()
}

test('upload slips, bag the breaks, pick and pack at the bench, finish the show', async ({ page }) => {
  await signIn(page, OWNER, SEED_PASSWORD, seededSecret(OWNER))
  await page.waitForURL((u) => !u.pathname.includes('two-factor'))

  await page.goto(WS)
  await expect(page.getByRole('heading', { name: 'Nothing on the floor' })).toBeVisible()

  // Upload the show's packing slips (a PDF the server reads with pdf.js).
  await page.getByRole('link', { name: 'Packing slips' }).first().click()
  await expect(page.getByRole('link', { name: 'Crew' })).toHaveCount(0)
  await page.getByTestId('slip-input').setInputFiles({ name: 'friday-slips.pdf', mimeType: 'application/pdf', buffer: demoSlipPdf('51', true) })
  await page.getByLabel('Show name').fill('Friday night breaks')
  await page.getByRole('button', { name: 'Upload' }).click()
  await expect(page.getByText('Read 1 show.')).toBeVisible()
  await expect(page.getByText(/2 packages for 2 buyers, 2 breaks, 8 cards/)).toBeVisible()
  await expect(page.getByTestId('slip-show-row')).toContainText('Friday night breaks')

  // The reader could not match one team: a person checks it against the paper.
  await page.getByRole('link', { name: /^Flags/ }).click()
  await expect(page.getByTestId('flag-row')).toContainText('Gotham Rockets')
  await page.getByLabel('Note').fill('Checked the paper: house team')
  await page.getByRole('button', { name: 'Mark handled' }).click()
  await expect(page.getByRole('heading', { name: 'Nothing to check' })).toBeVisible()

  // Today shows the floor.
  await page.getByRole('link', { name: 'Today', exact: true }).click()
  await expect(page.getByTestId('show-row')).toContainText('Friday night breaks')
  await expect(page.getByTestId('break-chip')).toHaveCount(2)

  // Both breaks through steps 1 to 3.
  await workBreak(page, 0)
  await workBreak(page, 1)

  // A pack photo on the first package.
  await page.goto(`${WS}/orders/packages`)
  await expect(page.getByTestId('package-row')).toHaveCount(2)
  await page.getByTestId('package-row').first().getByRole('link').first().click()
  await page.getByTestId('photo-input-products').setInputFiles({ name: 'products.png', mimeType: 'image/png', buffer: tinyPng(7) })
  await expect(page.getByText('Products (1)')).toBeVisible()

  // The bench: pick both packages, then pack them.
  await page.getByRole('link', { name: 'Bench' }).click()
  await expect(page.getByRole('heading', { name: 'Who is at this bench?' })).toBeVisible()
  await page.getByRole('button', { name: /^Picking/ }).click()
  await expect(page.getByTestId('bench-advance')).toHaveText('Picked · next order')
  await page.getByTestId('bench-advance').click()
  await expect(page.getByText('1/2 picked')).toBeVisible()
  await page.getByTestId('bench-advance').click()
  await expect(page.getByText('That was the last one to pick. Every order is picked.')).toBeVisible()
  await page.getByRole('button', { name: 'Switch job' }).click()
  await page.getByRole('button', { name: /^Packing/ }).click()
  await expect(page.getByTestId('bench-advance')).toHaveText('Packed · next')
  await page.getByTestId('bench-advance').click()
  await expect(page.getByText('1/2 packed')).toBeVisible()
  await page.getByTestId('bench-advance').click()
  await expect(page.getByRole('heading', { name: 'Every order is picked and packed.' })).toBeVisible()

  // Finish the show: its report is saved and it leaves the floor.
  await page.getByRole('link', { name: 'Back to Today' }).click()
  await expect(page.getByTestId('show-row')).toContainText('2/2 packed')
  await page.getByRole('button', { name: 'Finish show' }).click()
  await page.getByRole('button', { name: 'Finish and save the report' }).click()
  await expect(page.getByText(/is finished and saved as the report/)).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Nothing on the floor' })).toBeVisible()

  await page.getByRole('link', { name: 'Reports' }).click()
  await page.getByTestId('snapshot-row').first().getByRole('link').click()
  await expect(page.getByText('@demo_buyer_one')).toBeVisible()
  await expect(page.getByText('@demo_buyer_two')).toBeVisible()
})
