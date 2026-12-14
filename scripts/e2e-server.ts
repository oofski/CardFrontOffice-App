import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import pg from 'pg'
import { runMigrations } from '../packages/db/src/scripts/migrate'
import { seed } from '../apps/api/src/scripts/seed'

/**
 * The server Playwright tests against: a FRESH database (cfo_e2e), migrated
 * and seeded, then the PRODUCTION bundles (apps/api/dist serving apps/web/dist)
 * on :3100. Run `pnpm build` first; `pnpm test:e2e` does.
 */
const root = path.resolve(import.meta.dirname, '..')
const ownerBase = process.env.DATABASE_URL ?? 'postgres://cfo_owner:cfo_owner@localhost:5432/cfo'
const appPassword = process.env.APP_DB_PASSWORD ?? 'app_user'
const PORT = process.env.E2E_PORT ?? '3100'
const DB = process.env.E2E_DB ?? 'cfo_e2e'

const withDb = (url: string, db: string, user?: string, password?: string): string => {
  const u = new URL(url)
  u.pathname = `/${db}`
  if (user) u.username = user
  if (password) u.password = password
  return u.toString()
}

async function main(): Promise<void> {
  const admin = new pg.Client({ connectionString: withDb(ownerBase, 'postgres') })
  await admin.connect()
  await admin.query(`drop database if exists ${DB} with (force)`)
  await admin.query(`create database ${DB}`)
  await admin.end()

  const ownerUrl = withDb(ownerBase, DB)
  const appUrl = withDb(ownerBase, DB, 'app_user', appPassword)
  await runMigrations(ownerUrl, { appPassword, quiet: true })
  mkdirSync(path.join(root, '.e2e'), { recursive: true })
  process.env.DEV_OTP_FILE = path.join(root, '.e2e', 'otp.json')
  await seed({ databaseUrl: appUrl, quiet: true })

  const child = spawn(process.execPath, [path.join(root, 'apps/api/dist/server.mjs')], {
    stdio: 'inherit',
    env: {
      ...process.env,
      NODE_ENV: 'development',
      APP_ENV: 'local',
      // The browser tests walk the required two-step setup, as production has it.
      REQUIRE_TWO_FACTOR: 'true',
      PORT,
      HOST: '127.0.0.1',
      APP_DATABASE_URL: appUrl,
      BETTER_AUTH_URL: `http://localhost:${PORT}`,
      STORAGE_ADAPTER: 'memory',
      MAIL_ADAPTER: 'dev',
      WEB_DIST: path.join(root, 'apps/web/dist')
    }
  })
  const stop = (): void => {
    child.kill('SIGTERM')
  }
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
  child.on('exit', (code) => process.exit(code ?? 0))
}

main().catch((e) => {
  console.error('[e2e-server]', e)
  process.exit(1)
})
