import { expect, test, type Browser, type Page } from '@playwright/test'
import { SEED_PASSWORD, seededSecret, signIn } from './helpers'

/**
 * HOME: a salesperson sends the owner a reminder and keeps their own list; the
 * owner ticks the reminder off, sets up a repeating job, ticks and undoes it,
 * and puts a to-do on the salesperson's list. Seeded Sample Wholesale (Team
 * plan); invented people only.
 */

const SLUG = 'sample-wholesale'
const OWNER = 'morgan.owner@example.test'
const SALES = 'casey.sales@example.test'

async function open(browser: Browser, email: string): Promise<Page> {
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  await signIn(page, email, SEED_PASSWORD, email === OWNER ? seededSecret(OWNER) : undefined)
  await page.waitForURL((u) => !u.pathname.startsWith('/sign-in') && !u.pathname.startsWith('/two-factor'))
  await page.goto(`/${SLUG}`)
  return page
}

/** The owner's morning brief comes up after 8 AM on the workspace's clock until closed for the day. */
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
}

/** Today in the workspace's zone (Sample Wholesale is in New York), as YYYY-MM-DD. */
function workspaceToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
}

test('reminders, lists and repeating jobs on Home', async ({ browser }) => {
  // ---- The salesperson: their own list, and a reminder for the inbox.
  const sales = await open(browser, SALES)
  await expect(sales.getByTestId('home-greeting')).toContainText('Casey')
  await expect(sales.locator('[data-tile="reminders"]')).toHaveCount(0) // no inbox for Sales
  const send = sales.locator('[data-tile="send-reminder"]')
  await send.getByLabel('Reminder', { exact: true }).fill('Out of penny sleeves at the packing bench')
  await send.getByText('Urgent').click()
  await send.getByRole('button', { name: 'Send reminder' }).click()
  await expect(send.getByText('Sent.')).toBeVisible()

  const mine = sales.locator('[data-tile="your-list"]')
  await mine.getByLabel('New to-do').fill('Call back the card show organiser')
  await mine.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(mine.getByTestId('todo')).toContainText('Call back the card show organiser')
  await mine.getByRole('button', { name: 'Done: Call back the card show organiser' }).click()
  await expect(mine.getByRole('button', { name: 'Not done: Call back the card show organiser' })).toBeVisible()

  // ---- The owner: the inbox, urgent first.
  const owner = await open(browser, OWNER)
  await closeBriefIfDue(owner)
  const inbox = owner.locator('[data-tile="reminders"]')
  const line = inbox.getByTestId('reminder-open').filter({ hasText: 'Out of penny sleeves at the packing bench' })
  await expect(line).toContainText('Urgent')
  await expect(line).toContainText('Casey Sales')
  await expect(owner.getByTestId('pill-reminders')).toContainText('urgent')
  await line.getByRole('button', { name: /Tick off/ }).click()
  await expect(inbox.getByTestId('reminder-open').filter({ hasText: 'Out of penny sleeves' })).toHaveCount(0)
  await inbox.getByRole('button', { name: /Done \(/ }).click()
  await expect(inbox.getByTestId('reminder-done').filter({ hasText: 'Out of penny sleeves' })).toContainText('by Morgan Owner')

  // ---- Lists: a repeating job due today, ticked and undone.
  await owner.getByRole('tab', { name: 'Lists' }).click()
  await owner.getByRole('button', { name: 'New repeating job' }).click()
  const dialog = owner.getByRole('dialog', { name: 'New repeating job' })
  await dialog.getByLabel('Job').fill('Run payroll')
  await dialog.getByLabel('Repeats').selectOption({ label: 'Every 2 weeks' })
  await dialog.getByLabel('Next due').fill(workspaceToday())
  await dialog.getByRole('button', { name: 'Add job' }).click()
  const job = owner.getByTestId('job-row').filter({ hasText: 'Run payroll' })
  await expect(job).toContainText('Every 2 weeks')
  await expect(job).toContainText('Due today')
  await job.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(job).toContainText('last done for')
  await expect(job).not.toContainText('Due today')
  await job.getByRole('button', { name: 'Undo last' }).click()
  await expect(job).toContainText('Due today')

  // It is on Today's list too, and ticks from there.
  await owner.getByRole('tab', { name: 'Today' }).click()
  const today = owner.locator('[data-tile="your-list"]')
  await today.getByRole('button', { name: /Done: Run payroll/ }).click()
  await expect(today.getByTestId('job-ticked')).toContainText('Run payroll')

  // ---- A to-do on somebody else's list.
  await owner.getByRole('tab', { name: 'Lists' }).click()
  await owner.getByLabel('Whose list', { exact: true }).selectOption({ label: 'Casey Sales · Sales' })
  await owner.getByLabel('New to-do').fill('Restock the team bags')
  await owner.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(owner.getByTestId('todo').filter({ hasText: 'Restock the team bags' })).toBeVisible()

  await sales.reload()
  await expect(sales.locator('[data-tile="your-list"]').getByTestId('todo').filter({ hasText: 'Restock the team bags' })).toContainText('from Morgan Owner')

  // The salesperson cannot look at anybody else's list: no choice of whose.
  await sales.getByRole('tab', { name: 'Lists' }).click()
  await expect(sales.getByLabel('Whose list', { exact: true })).toHaveCount(0)
})
