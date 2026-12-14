import { expect, test } from '@playwright/test'
import { enrollTwoStep, PASSWORD, uniqueEmail, uniqueSlug } from './helpers'

/**
 * Phase 1, "done when" part one: sign up, create a workspace, invite a second
 * person as Packer, and see that the packer cannot open Settings.
 */
test('sign up, create a workspace, invite a packer who cannot open settings', async ({ browser }) => {
  const ownerCtx = await browser.newContext()
  const owner = await ownerCtx.newPage()
  const ownerEmail = uniqueEmail('owner')
  const slug = uniqueSlug('e2e-breaks')

  // Sign up.
  await owner.goto('/sign-up')
  await owner.getByLabel('Your name').fill('Riley Example')
  await owner.getByLabel('Email').fill(ownerEmail)
  await owner.getByLabel('Password').fill(PASSWORD)
  await owner.getByRole('button', { name: 'Create account' }).click()

  // Create a workspace.
  await owner.waitForURL(/\/welcome/)
  await owner.getByLabel('Business name').fill('Example Card Breaks')
  await owner.getByLabel('Short name').fill(slug)
  await owner.getByRole('button', { name: 'Create workspace' }).click()

  // Owners must turn on two-step before the workspace opens.
  await owner.waitForURL(new RegExp(`/${slug}$`))
  await expect(owner.getByRole('heading', { name: 'Turn on two-step verification' })).toBeVisible()
  await enrollTwoStep(owner, PASSWORD)
  await owner.getByRole('button', { name: 'Continue' }).click()
  await expect(owner.getByRole('heading', { name: 'Example Card Breaks' })).toBeVisible()

  // A note, through the example module.
  await owner.getByRole('link', { name: 'Notes' }).first().click()
  await owner.getByLabel('New note').fill('Pack the Friday orders first.')
  await owner.getByRole('button', { name: 'Add note' }).click()
  await expect(owner.getByTestId('note-row')).toContainText('N-1001')

  // Invite a packer.
  await owner.getByRole('link', { name: 'Settings' }).click()
  await owner.getByRole('link', { name: 'Members' }).click()
  const packerEmail = uniqueEmail('packer')
  await owner.getByLabel('Email').fill(packerEmail)
  await owner.getByLabel('Role').selectOption('packer')
  await owner.getByRole('button', { name: 'Send invitation' }).click()
  const link = (await owner.getByTestId('invite-link').innerText()).trim()
  expect(link).toContain('/accept-invite/')

  // The packer accepts from the link, in a separate browser.
  const packerCtx = await browser.newContext()
  const packer = await packerCtx.newPage()
  await packer.goto(new URL(link).pathname)
  await expect(packer.getByRole('heading', { name: 'Join Example Card Breaks' })).toBeVisible()
  await packer.getByLabel('Your name').fill('Sam Packer')
  await packer.getByLabel('Choose a password').fill(PASSWORD)
  await packer.getByRole('button', { name: 'Create account and join' }).click()
  await packer.waitForURL(new RegExp(`/${slug}$`))
  await expect(packer.locator('.ws-role')).toHaveText('Packer')
  // The app goes by "Card Front Office - <code>" (ECB from the name).
  await expect(packer.getByTestId('workspace-title')).toHaveText('Card Front Office - ECB')
  await expect(packer).toHaveTitle('Card Front Office - ECB')
  // Someone who joined a workspace cannot make one of their own.
  await expect(packer.getByText('+ Create a workspace')).toHaveCount(0)
  await packer.goto('/welcome')
  await expect(packer.getByTestId('cannot-create-workspace')).toBeVisible()
  await packer.goto(`/${slug}`)

  // No Settings in the menu, and the address itself is refused, on screen and by the API.
  await expect(packer.locator('.nav').getByRole('link', { name: 'Settings' })).toHaveCount(0)
  await packer.goto(`/${slug}/settings`)
  await expect(packer.getByTestId('no-access')).toContainText("You don't have access to Settings")
  const api = await packer.request.get(`/api/o/${slug}/settings/profile`)
  expect(api.status()).toBe(403)

  // The owner sees them as a member.
  await owner.reload()
  await expect(owner.getByTestId('member-row').filter({ hasText: packerEmail })).toContainText('Packer')

  // Each person picks their own colour scheme; it is saved to the account and
  // survives a reload, and the packer's screen keeps the default.
  await owner.goto('/account')
  await owner.getByTestId('theme-teal').click()
  await expect(owner.getByText('Saved to your account.')).toBeVisible()
  await owner.goto(`/${slug}`)
  await expect(owner.locator('html')).toHaveAttribute('data-theme', 'teal')
  await packer.reload()
  await expect(packer.locator('html')).not.toHaveAttribute('data-theme', /.+/)

  await ownerCtx.close()
  await packerCtx.close()
})
