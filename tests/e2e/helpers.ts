import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, type Page } from '@playwright/test'
import * as OTPAuth from 'otpauth'

export const SEED_PASSWORD = 'demo-password-123'
export const PASSWORD = 'correct-horse-battery-staple'

let n = 0
/** Invented addresses only: example.test never delivers mail. */
export function uniqueEmail(prefix: string): string {
  n++
  return `${prefix}.${Date.now().toString(36)}${n}@example.test`
}

export function uniqueSlug(prefix: string): string {
  n++
  return `${prefix}-${Date.now().toString(36)}${n}`
}

/** The authenticator secret of a SEEDED account, from the file the e2e server wrote. */
export function seededSecret(email: string): string {
  const file = path.resolve(import.meta.dirname, '../../.e2e/otp.json')
  return (JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>)[email]!
}

/** A code for a SEEDED account. */
export function seededCode(email: string): string {
  return codeFor(seededSecret(email))
}

export function codeFor(base32: string): string {
  return new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(base32), digits: 6, period: 30 }).generate()
}

export async function signIn(page: Page, email: string, password: string, totpSecret?: string): Promise<void> {
  await page.goto('/sign-in')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  if (totpSecret !== undefined) {
    await page.waitForURL(/\/two-factor/)
    await page.getByLabel('Code').fill(codeFor(totpSecret))
    await page.getByRole('button', { name: 'Verify' }).click()
  }
}

/** Walk the two-step setup screen: password, read the key, type a code. Returns the secret. */
export async function enrollTwoStep(page: Page, password: string): Promise<string> {
  await page.getByLabel('Confirm your password').fill(password)
  await page.getByRole('button', { name: 'Set up two-step verification' }).click()
  const secret = (await page.getByTestId('totp-secret').innerText()).trim()
  expect(secret).toMatch(/^[A-Z2-7]+=*$/)
  await page.getByLabel('Code from the app').fill(codeFor(secret))
  await page.getByRole('button', { name: 'Turn on two-step verification' }).click()
  await expect(page.getByText('Two-step verification is on')).toBeVisible()
  return secret
}
