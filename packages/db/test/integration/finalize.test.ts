import pg from 'pg'
import { afterAll, describe, expect, it } from 'vitest'
import { runMigrations } from '../../src/scripts/migrate'
import { APP_DB_PASSWORD, ownerServerUrl, withDatabase } from '../../../../tests/support/db'

/**
 * Migrations as a database owner that is NOT a superuser, which is what Render
 * gives you. Locally and in CI the owner is a superuser, so without this test
 * nothing would notice a statement only a superuser may run. It happened:
 * "alter role app_user nosuperuser" passed every local run and failed every
 * Render deploy after the first ("Only roles with the SUPERUSER attribute may
 * change the SUPERUSER attribute").
 */
const ROLE = 'cfo_render_like_owner'
const DB = 'cfo_render_like'

async function asSuperuser<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: ownerServerUrl() })
  await c.connect()
  try {
    return await fn(c)
  } finally {
    await c.end()
  }
}

afterAll(async () => {
  await asSuperuser(async (c) => {
    await c.query(`select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()`, [DB])
    await c.query(`drop database if exists ${DB}`)
  })
})

describe('migrations as a non-superuser owner (as on Render)', () => {
  it('run on every deploy, not only the first, and leave app_user unable to bypass row-level security', async () => {
    const isSuper = await asSuperuser(async (c) => (await c.query(`select rolsuper from pg_roles where rolname = current_user`)).rows[0].rolsuper as boolean)
    if (!isSuper) return // already running as a non-superuser owner: every migration in this suite proves it

    await asSuperuser(async (c) => {
      await c.query(`do $$ begin
        if not exists (select 1 from pg_roles where rolname = '${ROLE}') then
          create role ${ROLE} login nosuperuser nobypassrls createdb createrole password '${ROLE}';
        end if; end $$`)
      // The role that created app_user holds ADMIN on it (Postgres 16 grants
      // that to the creator). Here app_user already exists, made by the
      // superuser owner, so hand this owner the same thing.
      await c.query(`grant app_user to ${ROLE} with admin option`)
      await c.query(`select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()`, [DB])
      await c.query(`drop database if exists ${DB}`)
      await c.query(`create database ${DB} owner ${ROLE}`)
    })
    const u = new URL(withDatabase(ownerServerUrl(), DB))
    u.username = ROLE
    u.password = ROLE
    const url = u.toString()

    // Two deploys in a row: the second is the one that used to fail.
    await runMigrations(url, { appPassword: APP_DB_PASSWORD, quiet: true })
    await runMigrations(url, { appPassword: APP_DB_PASSWORD, quiet: true })

    const flags = await asSuperuser(async (c) => (await c.query(`select rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolcanlogin from pg_roles where rolname = 'app_user'`)).rows[0])
    expect(flags).toEqual({ rolsuper: false, rolbypassrls: false, rolcreatedb: false, rolcreaterole: false, rolcanlogin: true })

    // And the tables it made are FORCED: the app sees nothing with no workspace set.
    const app = new URL(url)
    app.username = 'app_user'
    app.password = APP_DB_PASSWORD
    const c = new pg.Client({ connectionString: app.toString() })
    await c.connect()
    try {
      const forced = await c.query(`select count(*)::int as n from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity and not c.relforcerowsecurity`)
      expect(forced.rows[0].n).toBe(0)
    } finally {
      await c.end()
    }
  })
})
