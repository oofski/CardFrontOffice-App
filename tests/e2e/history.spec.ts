import { expect, test, type Browser, type Page } from '@playwright/test'
import { SEED_PASSWORD, seededSecret, signIn } from './helpers'

/**
 * HISTORY: a salesperson writes a note and edits it; the owner finds it in
 * who-did-what by person, area and search, opens the note's own history and
 * sees what changed, then sees the salesperson's time on the app. Sales can
 * open neither. Seeded Sample Wholesale (Team plan); invented people only.
 */

const SLUG = 'sample-wholesale'
const OWNER = 'morgan.owner@example.test'
const SALES = 'casey.sales@example.test'

async function open(browser: Browser, email: string, path = `/${SLUG}`): Promise<Page> {
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  await signIn(page, email, SEED_PASSWORD, email === OWNER ? seededSecret(OWNER) : undefined)
  await page.waitForURL((u) => !u.pathname.startsWith('/sign-in') && !u.pathname.startsWith('/two-factor'))
  await page.goto(path)
  return page
}

/** After 8 AM on the workspace's clock the owner's morning brief comes up first, once a day. */
async function closeBriefIfDue(page: Page): Promise<void> {
  const brief = page.getByTestId('morning-brief')
  try {
    await brief.waitFor({ timeout: 3000 })
  } catch {
    return
  }
  await expect(brief).toContainText('Your day at a glance')
  await brief.getByRole('button', { name: 'Got it' }).click()
  await expect(brief).toHaveCount(0)
  // Closed for the day: a reload does not bring it back.
  await page.reload()
  await page.waitForLoadState('networkidle')
  await expect(brief).toHaveCount(0)
}

test('who did what, a record’s own history, and time on the app', async ({ browser }) => {
  // ---- Casey writes a note and edits it (and, by clicking about, is on the app).
  const sales = await open(browser, SALES, `/${SLUG}/notes`)
  await sales.getByLabel('New note').fill('Grading submission goes out on Thursday.')
  await sales.getByRole('button', { name: 'Add note' }).click()
  const row = sales.getByTestId('note-row').filter({ hasText: 'Grading submission' })
  await row.getByRole('button', { name: 'Edit' }).click()
  await sales.getByRole('dialog').getByRole('textbox').fill('Grading submission goes out on Friday.')
  await sales.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect(row).toContainText('Friday')

  // Sales has no History: not in the menu, and the address says so.
  await expect(sales.locator('.nav').getByRole('link', { name: 'History' })).toHaveCount(0)
  await sales.goto(`/${SLUG}/history`)
  await expect(sales.getByTestId('no-access')).toBeVisible()
  expect((await sales.request.get(`/api/o/${SLUG}/history`)).status()).toBe(403)

  // ---- The owner reads who did what.
  const owner = await open(browser, OWNER, `/${SLUG}/history`)
  await closeBriefIfDue(owner)
  await expect(owner.getByRole('heading', { name: 'History', exact: true })).toBeVisible()
  const lines = owner.getByTestId('history-line')
  await expect(lines.filter({ hasText: 'Edited a note' }).first()).toContainText('Casey Sales')

  // By person: only Casey's lines.
  await owner.getByLabel('Person').selectOption({ label: 'Casey Sales' })
  await expect(lines.first()).toContainText('Casey Sales')
  for (const text of await lines.allInnerTexts()) expect(text).toContain('Casey Sales')

  // By area and search.
  await owner.getByLabel('Area').selectOption({ label: 'Notes' })
  await owner.getByLabel('Search').fill('Friday')
  await expect(lines).toHaveCount(1)
  const edited = lines.first()
  await expect(edited).toContainText('Edited a note')
  await edited.getByRole('button', { name: /What changed/ }).click()
  await expect(edited.locator('.history-changes')).toContainText('Grading submission goes out on Thursday.')
  await expect(edited.locator('.history-changes')).toContainText('Grading submission goes out on Friday.')

  // The note's own history: written, then edited.
  await owner.getByRole('button', { name: 'Clear' }).click()
  await lines.filter({ hasText: 'Wrote a note' }).filter({ hasText: 'Casey Sales' }).first().locator('.history-record').click()
  await expect(owner.getByText('History of this note')).toBeVisible()
  await expect(lines).toHaveCount(2)
  await expect(lines.nth(0)).toContainText('Edited a note')
  await expect(lines.nth(1)).toContainText('Wrote a note')
  await owner.getByRole('link', { name: '← All history' }).click()
  await expect(owner.getByLabel('Search')).toBeVisible()

  // ---- Time on the app: Casey was on today.
  await owner.getByRole('link', { name: 'Time on the app' }).click()
  await expect(owner.getByTestId('activity-row').filter({ hasText: 'Casey Sales' })).toBeVisible()
  await expect(owner.getByTestId('days-row').filter({ hasText: 'Casey Sales' }).locator('td.num').first()).toHaveText('1')
})
