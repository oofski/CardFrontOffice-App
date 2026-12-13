import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { eq, inArray } from 'drizzle-orm'
import * as OTPAuth from 'otpauth'
import { appDatabaseUrl, createDb, createPool, organizations, subscriptions, users } from '@cfo/db/platform'
import { createAuth } from '../auth'
import { buildApp } from '../app'
import { loadConfig } from '../config'
import { DevMailbox } from '../mail'
import { MemoryStorage } from '../storage'
import { LocalClient } from './localClient'

/**
 * LOCAL DEMO DATA: two invented workspaces and the people in them.
 *
 *   Demo Breaks       (demo-breaks)       Break Desk plan: an owner and a packer.
 *   Sample Wholesale  (sample-wholesale)  Team plan: an owner, a manager, sales
 *                                         and a bookkeeper. The Demo Breaks
 *                                         owner is ALSO its manager, so the
 *                                         workspace switcher has two entries.
 *   A platform admin, for /admin.
 *
 * Every name and address is made up (example.test is reserved and never
 * delivers mail). Every account has the same password, printed at the end,
 * which is why this refuses to run anywhere but a developer's machine or CI.
 *
 * Owners and the admin have two-step turned on, as the app requires. Their
 * authenticator secrets are written to .dev-otp.json (git-ignored) and
 * `pnpm otp <email>` prints the current six-digit code.
 *
 * It drives the real app in-process, through the same routes a person's clicks
 * use, so the seed cannot create a state the app itself could not.
 */

export const SEED_PASSWORD = 'demo-password-123'
const ORIGIN = 'http://localhost:5173'

export const SEED_PEOPLE = {
  admin: { name: 'Pat Platform', email: 'admin@example.test' },
  demoOwner: { name: 'Avery Owner', email: 'avery.owner@example.test' },
  demoPacker: { name: 'Jordan Packer', email: 'jordan.packer@example.test' },
  wholesaleOwner: { name: 'Morgan Owner', email: 'morgan.owner@example.test' },
  wholesaleSales: { name: 'Casey Sales', email: 'casey.sales@example.test' },
  wholesaleBooks: { name: 'Robin Books', email: 'robin.books@example.test' }
} as const

/** Read at call time, not import time, so a test can point it elsewhere before seeding. */
function otpFile(): string {
  return path.resolve(process.cwd(), process.env.DEV_OTP_FILE ?? findRepoRoot() + '/.dev-otp.json')
}

function findRepoRoot(): string {
  let dir = process.cwd()
  for (let i = 0; i < 6; i++) {
    if (existsSync(path.join(dir, 'pnpm-workspace.yaml'))) return dir
    dir = path.dirname(dir)
  }
  return process.cwd()
}

export async function seed(opts: { databaseUrl?: string; quiet?: boolean } = {}): Promise<void> {
  const env = process.env.APP_ENV ?? 'local'
  if (env !== 'local' || process.env.NODE_ENV === 'production') {
    throw new Error(`Refusing to seed: APP_ENV is "${env}". The seed creates accounts with a published password and is for local machines and CI only.`)
  }
  const log = (m: string): void => {
    if (!opts.quiet) console.log(m)
  }
  const config = loadConfig({ ...process.env, NODE_ENV: 'development', STORAGE_ADAPTER: 'memory', MAIL_ADAPTER: 'dev' } as NodeJS.ProcessEnv)
  const pool = createPool(opts.databaseUrl ?? appDatabaseUrl(), 3)
  const db = createDb(pool)
  const mailbox = new DevMailbox({ log: false })
  const auth = createAuth({ db, mailer: mailbox, baseURL: ORIGIN, secret: config.BETTER_AUTH_SECRET, production: false })
  const app = await buildApp({ config, db, auth, mailer: mailbox, storage: new MemoryStorage(config.BETTER_AUTH_SECRET), version: 'seed', log: false })
  await app.ready()
  try {
    const existing = await db.select({ slug: organizations.slug }).from(organizations).where(inArray(organizations.slug, ['demo-breaks', 'sample-wholesale']))
    if (existing.length) {
      log('[seed] already seeded (demo-breaks exists). Run `pnpm db:reset` for a fresh copy.')
      return
    }
    const OTP_FILE = otpFile()
    const secrets: Record<string, string> = existsSync(OTP_FILE) ? JSON.parse(readFileSync(OTP_FILE, 'utf8')) : {}

    const signUp = async (p: { name: string; email: string }): Promise<LocalClient> => {
      const c = new LocalClient(app, ORIGIN)
      await c.call('POST', '/api/auth/sign-up/email', { name: p.name, email: p.email, password: SEED_PASSWORD })
      return c
    }
    const twoStep = async (c: LocalClient, email: string): Promise<void> => {
      const r = await c.call<{ totpURI: string }>('POST', '/api/auth/two-factor/enable', { password: SEED_PASSWORD })
      const totp = OTPAuth.URI.parse(r.totpURI) as OTPAuth.TOTP
      await c.call('POST', '/api/auth/two-factor/verify-totp', { code: totp.generate() })
      secrets[email] = totp.secret.base32
    }
    const invite = async (owner: LocalClient, slug: string, who: LocalClient, email: string, role: string): Promise<void> => {
      const inv = await owner.call<{ id: string }>('POST', `/api/o/${slug}/invitations`, { email, role })
      await who.call('POST', `/api/invitations/${inv.id}/accept`)
    }

    // The platform admin.
    const admin = await signUp(SEED_PEOPLE.admin)
    await db.update(users).set({ role: 'admin' }).where(eq(users.email, SEED_PEOPLE.admin.email))
    await twoStep(admin, SEED_PEOPLE.admin.email)

    // Demo Breaks.
    const avery = await signUp(SEED_PEOPLE.demoOwner)
    await twoStep(avery, SEED_PEOPLE.demoOwner.email)
    const demo = await avery.call<{ id: string; slug: string }>('POST', '/api/workspaces', { name: 'Demo Breaks', slug: 'demo-breaks', timeZone: 'America/Chicago' })
    const jordan = await signUp(SEED_PEOPLE.demoPacker)
    await invite(avery, demo.slug, jordan, SEED_PEOPLE.demoPacker.email, 'packer')
    for (const body of ['Box the Friday break orders before 3 pm.', 'Reorder top loaders (the 35pt ones).', 'Stream starts at 7. Camera two needs a new battery.']) {
      await avery.call('POST', `/api/o/${demo.slug}/notes`, { body })
    }

    // Sample Wholesale.
    const morgan = await signUp(SEED_PEOPLE.wholesaleOwner)
    await twoStep(morgan, SEED_PEOPLE.wholesaleOwner.email)
    const wholesale = await morgan.call<{ id: string; slug: string }>('POST', '/api/workspaces', { name: 'Sample Wholesale', slug: 'sample-wholesale', timeZone: 'America/New_York' })
    await db.update(subscriptions).set({ plan: 'team', status: 'active' }).where(eq(subscriptions.orgId, wholesale.id))
    const casey = await signUp(SEED_PEOPLE.wholesaleSales)
    await invite(morgan, wholesale.slug, casey, SEED_PEOPLE.wholesaleSales.email, 'sales')
    const robin = await signUp(SEED_PEOPLE.wholesaleBooks)
    await invite(morgan, wholesale.slug, robin, SEED_PEOPLE.wholesaleBooks.email, 'bookkeeper')
    await invite(morgan, wholesale.slug, avery, SEED_PEOPLE.demoOwner.email, 'manager')
    for (const body of ['Hobby case allocation call on Tuesday.', 'Month-end: match the card processor deposits.']) {
      await morgan.call('POST', `/api/o/${wholesale.slug}/notes`, { body })
    }

    writeFileSync(OTP_FILE, JSON.stringify(secrets, null, 2) + '\n')
    log('[seed] done. Every account\'s password is ' + SEED_PASSWORD)
    log('[seed]   ' + Object.values(SEED_PEOPLE).map((p) => p.email).join(', '))
    log('[seed] Two-step codes for owners and the admin: pnpm otp <email>')
  } finally {
    await app.close()
    await pool.end()
  }
}

const entry = process.argv[1] ?? ''
if (/seed\.(ts|mjs|js)$/.test(entry)) {
  seed().catch((e) => {
    console.error('[seed] FAILED:', e instanceof Error ? e.message : e)
    process.exit(1)
  })
}
