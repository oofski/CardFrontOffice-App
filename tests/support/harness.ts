import type { FastifyInstance, InjectOptions } from 'fastify'
import * as OTPAuth from 'otpauth'
import { createDb, createPool, type Db } from '../../packages/db/src/platform'
import { buildApp } from '../../apps/api/src/app'
import { createAuth } from '../../apps/api/src/auth'
import { loadConfig } from '../../apps/api/src/config'
import { DevMailbox } from '../../apps/api/src/mail'
import { MemoryStorage } from '../../apps/api/src/storage'
import { testAppUrl } from './db'

export const PASSWORD = 'correct-horse-battery-staple'
export const BASE_URL = 'http://localhost:5173'

export interface TestApp {
  app: FastifyInstance
  db: Db
  mailbox: DevMailbox
  storage: MemoryStorage
  close(): Promise<void>
}

/** The real app, connected as app_user to the test database, with an in-memory mailbox and file store. */
export async function createTestApp(env: Record<string, string> = {}): Promise<TestApp> {
  // Two-step is required in tests unless a test turns it off, as production requires it.
  // An empty value in env removes the setting, to test the default.
  const merged: Record<string, string> = { NODE_ENV: 'test', BETTER_AUTH_URL: BASE_URL, STORAGE_ADAPTER: 'memory', MAIL_ADAPTER: 'dev', REQUIRE_TWO_FACTOR: 'true', ...env }
  for (const k of Object.keys(merged)) if (merged[k] === '') delete merged[k]
  const config = loadConfig(merged as NodeJS.ProcessEnv)
  const pool = createPool(testAppUrl(), 5)
  const db = createDb(pool)
  const mailbox = new DevMailbox({ log: false })
  const storage = new MemoryStorage(config.BETTER_AUTH_SECRET)
  const auth = createAuth({ db, mailer: mailbox, baseURL: BASE_URL, secret: config.BETTER_AUTH_SECRET, production: false })
  const app = await buildApp({ config, db, auth, mailer: mailbox, storage, version: 'test' })
  await app.ready()
  return {
    app,
    db,
    mailbox,
    storage,
    close: async () => {
      await app.close()
      await pool.end()
    }
  }
}

export interface Res<T = any> {
  status: number
  body: T
  headers: Record<string, unknown>
}

/** A browser stand-in: keeps cookies between requests and sends the CSRF header on writes. */
export class Client {
  cookies = new Map<string, string>()
  constructor(readonly app: FastifyInstance) {}

  async req<T = any>(method: string, url: string, body?: unknown, extra: Partial<InjectOptions> = {}): Promise<Res<T>> {
    const headers: Record<string, string> = { origin: BASE_URL, ...((extra.headers as Record<string, string>) ?? {}) }
    if (this.cookies.size) headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ')
    if (method !== 'GET' && !url.startsWith('/api/auth/') && headers['x-cfo-request'] === undefined) headers['x-cfo-request'] = '1'
    const res = await this.app.inject({
      method: method as InjectOptions['method'],
      url,
      headers,
      ...(body !== undefined ? { payload: body as InjectOptions['payload'] } : {}),
      ...(extra.payload ? { payload: extra.payload } : {})
    })
    const set = res.headers['set-cookie']
    for (const c of Array.isArray(set) ? set : set ? [set] : []) {
      const [pair] = String(c).split(';')
      const i = pair!.indexOf('=')
      const name = pair!.slice(0, i).trim()
      const value = pair!.slice(i + 1)
      if (/max-age=0/i.test(String(c)) || value === '') this.cookies.delete(name)
      else this.cookies.set(name, value)
    }
    let parsed: unknown = res.body
    try {
      parsed = res.body ? JSON.parse(res.body) : null
    } catch {
      /* not JSON */
    }
    return { status: res.statusCode, body: parsed as T, headers: res.headers as Record<string, unknown> }
  }

  get<T = any>(url: string) {
    return this.req<T>('GET', url)
  }
  post<T = any>(url: string, body?: unknown) {
    return this.req<T>('POST', url, body ?? {})
  }
  patch<T = any>(url: string, body?: unknown) {
    return this.req<T>('PATCH', url, body ?? {})
  }
  put<T = any>(url: string, body?: unknown) {
    return this.req<T>('PUT', url, body ?? {})
  }
  delete<T = any>(url: string) {
    return this.req<T>('DELETE', url)
  }
}

let seq = 0
export function uniqueEmail(prefix: string): string {
  seq++
  return `${prefix}.${Date.now().toString(36)}${seq}@example.test`
}

/** Sign up a new person and return a signed-in client. */
export async function signUp(app: FastifyInstance, name: string, email = uniqueEmail(name.toLowerCase().replace(/\s+/g, '.'))): Promise<{ client: Client; email: string; userId: string }> {
  const client = new Client(app)
  const r = await client.post('/api/auth/sign-up/email', { name, email, password: PASSWORD })
  if (r.status !== 200) throw new Error(`sign-up failed ${r.status} ${JSON.stringify(r.body)}`)
  return { client, email, userId: r.body.user.id }
}

export function totpFromUri(uri: string): OTPAuth.TOTP {
  return OTPAuth.URI.parse(uri) as OTPAuth.TOTP
}

/** Turn on two-step for a signed-in client, through Better Auth's own endpoints. Returns the authenticator. */
export async function enableTwoFactor(client: Client): Promise<OTPAuth.TOTP> {
  const r = await client.post('/api/auth/two-factor/enable', { password: PASSWORD })
  if (r.status !== 200) throw new Error(`2fa enable failed ${r.status} ${JSON.stringify(r.body)}`)
  const totp = totpFromUri(r.body.totpURI)
  const v = await client.post('/api/auth/two-factor/verify-totp', { code: totp.generate() })
  if (v.status !== 200) throw new Error(`2fa verify failed ${v.status} ${JSON.stringify(v.body)}`)
  return totp
}

/** A workspace with a 2FA-enabled owner, ready to use. */
export async function ownerWithWorkspace(app: FastifyInstance, name: string, slug: string, plan?: string): Promise<{ client: Client; email: string; userId: string; orgId: string; slug: string; totp: OTPAuth.TOTP }> {
  const owner = await signUp(app, `${name} Owner`)
  const totp = await enableTwoFactor(owner.client)
  const w = await owner.client.post('/api/workspaces', { name, slug, timeZone: 'America/Chicago' })
  if (w.status !== 200) throw new Error(`workspace failed ${w.status} ${JSON.stringify(w.body)}`)
  void plan
  return { ...owner, totp, orgId: w.body.id, slug: w.body.slug }
}

/** Invite someone and have them accept: returns their signed-in client. */
export async function addMember(app: FastifyInstance, owner: Client, slug: string, role: string, name: string): Promise<{ client: Client; email: string; userId: string; memberId: string }> {
  const email = uniqueEmail(name.toLowerCase().replace(/\s+/g, '.'))
  const inv = await owner.post(`/api/o/${slug}/invitations`, { email, role })
  if (inv.status !== 200) throw new Error(`invite failed ${inv.status} ${JSON.stringify(inv.body)}`)
  const person = await signUp(app, name, email)
  const acc = await person.client.post(`/api/invitations/${inv.body.id}/accept`)
  if (acc.status !== 200) throw new Error(`accept failed ${acc.status} ${JSON.stringify(acc.body)}`)
  const m = await owner.get(`/api/o/${slug}/members`)
  const member = m.body.members.find((x: { email: string }) => x.email === email)
  return { ...person, memberId: member.id }
}

let slugSeq = 0
export function uniqueSlug(prefix: string): string {
  slugSeq++
  return `${prefix}-${Date.now().toString(36)}${slugSeq}`.slice(0, 40)
}

/** Put a workspace on a plan directly (as the owner role), for tests that need more than Break Desk. */
/** Switch add-ons on or off for a workspace, as billing would. */
export async function setAddOns(orgId: string, addOns: Record<string, boolean>): Promise<void> {
  const { default: pgMod } = await import('pg')
  const { testOwnerUrl } = await import('./db')
  const c = new pgMod.Client({ connectionString: testOwnerUrl() })
  await c.connect()
  try {
    await c.query(`update subscriptions set add_ons = $2::jsonb where org_id = $1`, [orgId, JSON.stringify(addOns)])
  } finally {
    await c.end()
  }
}

export async function setPlan(orgId: string, plan: string): Promise<void> {
  const { default: pgMod } = await import('pg')
  const { testOwnerUrl } = await import('./db')
  const c = new pgMod.Client({ connectionString: testOwnerUrl() })
  await c.connect()
  try {
    await c.query(`update subscriptions set plan = $2 where org_id = $1`, [orgId, plan])
  } finally {
    await c.end()
  }
}
