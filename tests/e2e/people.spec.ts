import { expect, test, type Page } from '@playwright/test'
import { SEED_PASSWORD, seededSecret, signIn } from './helpers'

/**
 * People, the main flow, in the seeded Team-plan workspace: the owner puts a
 * salesperson on the team and the rota, publishes, clocks in and out, reads
 * a timesheet and its spreadsheet, sets pay, messages everyone and sends the
 * salesperson a test payroll lock; the salesperson signs it and sees their
 * shift and the message.
 */
const SLUG = 'sample-wholesale'
const ZONE = 'America/New_York'

function tab(page: Page, name: string | RegExp) {
  return page.locator('.tabs').getByRole('link', typeof name === 'string' ? { name, exact: true } : { name })
}

test('people: team, rota, time clock, timesheet, pay, messages and payroll sign-off', async ({ browser }) => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE }).format(new Date())
  const ownerEmail = 'morgan.owner@example.test'

  const ownerCtx = await browser.newContext()
  const owner = await ownerCtx.newPage()
  await signIn(owner, ownerEmail, SEED_PASSWORD, seededSecret(ownerEmail))
  await owner.waitForURL((u) => !u.pathname.includes('two-factor') && !u.pathname.includes('sign-in'))
  await owner.goto(`/${SLUG}/people`)
  await expect(owner.getByRole('heading', { name: 'People', exact: true })).toBeVisible()

  // Team: put the salesperson on the team before they have opened People.
  await tab(owner, 'Team').click()
  await owner.getByRole('button', { name: 'Add to the team' }).click()
  await owner.getByLabel('Member').selectOption({ label: 'Casey Sales · Sales' })
  await owner.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(owner.getByTestId('team-row').filter({ hasText: 'Casey Sales' })).toBeVisible()

  // Rota: a shift today, a draft until published.
  await tab(owner, 'Rota').click()
  await owner.getByTestId(`slot-Casey Sales-${today}`).click()
  await owner.getByLabel('From').fill('09:00')
  await owner.getByLabel('Until').fill('17:00')
  await owner.getByLabel('Note').fill('Pack bench')
  await owner.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(owner.getByTestId(`slot-Casey Sales-${today}`)).toContainText('Not published')
  await owner.getByTestId('publish').click()
  await expect(owner.getByText('1 shift published.')).toBeVisible()
  await expect(owner.getByTestId(`slot-Casey Sales-${today}`)).not.toContainText('Not published')

  // My hours: clock in and out.
  await tab(owner, 'My hours').click()
  await owner.getByRole('button', { name: 'Clock in' }).click()
  await expect(owner.getByTestId('time-clock')).toContainText('On the clock')
  await owner.getByRole('button', { name: 'Clock out' }).click()
  await expect(owner.getByTestId('time-clock')).toContainText('Clocked out')

  // Timesheets: the punch is there, and so is its spreadsheet.
  await tab(owner, 'Timesheets').click()
  await owner.getByTestId('timesheet-row').filter({ hasText: 'Morgan Owner' }).getByRole('link', { name: 'Morgan Owner' }).click()
  await expect(owner.getByTestId('entry-row')).toHaveCount(1)
  const csvLink = owner.getByRole('link', { name: 'Timesheet CSV' })
  const href = await csvLink.getAttribute('href')
  expect(href).toMatch(/\/people\/hours\/staff\/.+\/timesheet\.csv\?from=/)
  const csv = await owner.request.get(href!)
  expect(csv.ok()).toBe(true)
  expect(await csv.text()).toContain('Employee,Company ID,Email,Date,Clock in,Clock out,Hours,Source,Note')

  // Pay: an hourly rate, typed in dollars, kept in cents.
  await tab(owner, 'Pay').click()
  await owner.getByTestId('pay-row').filter({ hasText: 'Casey Sales' }).getByRole('button', { name: 'Set pay' }).click()
  await owner.getByLabel('Hourly rate').fill('18.50')
  await owner.getByRole('button', { name: 'Save pay' }).click()
  await expect(owner.getByTestId('pay-row').filter({ hasText: 'Casey Sales' })).toContainText('$18.50/hr')

  // Messages: one message to everybody.
  await tab(owner, 'Messages').click()
  await owner.getByRole('button', { name: 'Notify everyone' }).click()
  await owner.getByLabel('Message', { exact: true }).fill('Stock count starts at nine on Friday.')
  await owner.getByRole('button', { name: 'Send to everyone' }).click()
  await expect(owner.getByTestId('thread')).toContainText('Stock count starts at nine on Friday.')

  // Payroll sign-off: choose the salesperson and send them a test lock.
  await tab(owner, 'Payroll sign-off').click()
  await owner.getByLabel('Who signs off').selectOption({ label: 'Casey Sales' })
  await expect(owner.getByTestId('signoff-status')).toContainText('Not locked.')
  await owner.getByRole('button', { name: 'Lock now (test)' }).click()
  await expect(owner.getByTestId('signoff-status')).toContainText('Locked now.')

  // The salesperson finds People locked until they sign.
  const caseyCtx = await browser.newContext()
  const casey = await caseyCtx.newPage()
  await signIn(casey, 'casey.sales@example.test', SEED_PASSWORD)
  await casey.waitForURL((u) => !u.pathname.includes('sign-in'))
  await casey.goto(`/${SLUG}/people`)
  await expect(casey.getByTestId('payroll-lock')).toBeVisible()
  await expect(casey.getByText('A test, sent by the owner')).toBeVisible()
  const sign = casey.getByRole('button', { name: 'Sign and continue' })
  await expect(sign).toBeDisabled()
  await casey.getByRole('checkbox').check()
  await casey.getByLabel('Your initials').fill('cs')
  await sign.click()
  await expect(casey.getByTestId('payroll-lock')).toHaveCount(0)

  // Their published shift, today; no rota or pay tabs for them.
  await expect(casey.getByText('Pack bench')).toBeVisible()
  await expect(casey.getByText('TODAY', { exact: true })).toBeVisible()
  await expect(tab(casey, 'Rota')).toHaveCount(0)
  await expect(tab(casey, 'Pay')).toHaveCount(0)

  // And the message, unread until opened.
  // The tab carries the unread count, so its name is "Messages" and a number.
  await expect(tab(casey, /^Messages/)).toContainText('1')
  await tab(casey, /^Messages/).click()
  await casey.getByTestId('thread-link').first().click()
  await expect(casey.getByTestId('thread')).toContainText('Stock count starts at nine on Friday.')

  // The owner sees it signed.
  await owner.reload()
  await expect(owner.getByTestId('signoff-history').first()).toContainText('Signed CS')

  await caseyCtx.close()
  await ownerCtx.close()
})
