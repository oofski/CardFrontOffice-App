import { existsSync, readFileSync } from 'node:fs'
import * as OTPAuth from 'otpauth'

/** `pnpm otp <email>`: the current two-step code for a SEEDED local account (secrets in .dev-otp.json). */
const file = new URL('../.dev-otp.json', import.meta.url)
const email = process.argv[2]?.toLowerCase()
if (!existsSync(file)) {
  console.error('No .dev-otp.json yet. Run `pnpm db:seed` first.')
  process.exit(1)
}
const secrets = JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>
const list = email ? [email] : Object.keys(secrets)
for (const e of list) {
  const s = secrets[e]
  if (!s) {
    console.error(`No two-step secret for ${e}. Seeded accounts: ${Object.keys(secrets).join(', ')}`)
    process.exit(1)
  }
  const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(s), digits: 6, period: 30 })
  console.log(`${totp.generate()}  ${e}`)
}
