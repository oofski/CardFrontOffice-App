import type pg from 'pg'
import { PGBOSS_SCHEMA } from '../queues'

/**
 * Run after every migration, as the OWNER. Idempotent.
 *
 * 1. app_user exists, can log in, and CANNOT bypass row-level security.
 * 2. app_user may read and write the tables (rows are still filtered by RLS).
 * 3. Every table with row-level security enabled has it FORCED, so even the
 *    table owner is subject to the policy. drizzle-kit can enable RLS and
 *    create policies but cannot force it, so it is done here for every table,
 *    and the schema test fails if any business table is missed.
 */
export async function finalize(client: pg.ClientBase, opts: { appPassword?: string | undefined; database: string }): Promise<void> {
  const exists = await client.query(`select 1 from pg_roles where rolname = 'app_user'`)
  const pw = opts.appPassword
  if (exists.rowCount === 0) {
    if (!pw) throw new Error('APP_DB_PASSWORD is required to create the app_user role.')
    try {
      await client.query(`create role app_user login nosuperuser nobypassrls nocreatedb nocreaterole password ${lit(pw)}`)
    } catch (e) {
      throw new Error(
        `Could not create role app_user (${(e as Error).message}). The owner connection needs CREATEROLE. ` +
          'On Render the database owner has it; locally, docker-compose makes cfo_owner a superuser.'
      )
    }
  } else {
    // CHECK the role rather than re-asserting it. A non-superuser owner (Render's
    // database owner is one) may not even mention SUPERUSER or BYPASSRLS in
    // ALTER ROLE, not even to turn them off, so "alter role ... nosuperuser"
    // failed every deploy after the first. Reading the flags instead keeps the
    // guarantee and fails closed: a role that could see past row-level
    // security stops the deploy.
    const { rows } = await client.query<RoleFlags>(
      `select rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolcanlogin from pg_roles where rolname = 'app_user'`
    )
    const unsafe = unsafeAppRole(rows[0]!)
    if (unsafe.length) {
      throw new Error(
        `Refusing to continue: app_user has ${unsafe.join(', ')}. It must not, or one workspace could see another's rows. ` +
          'Remove it as a superuser (alter role app_user nosuperuser nobypassrls nocreatedb nocreaterole), then deploy again.'
      )
    }
    if (!rows[0]!.rolcanlogin) await client.query(`alter role app_user login`)
    if (pw) await client.query(`alter role app_user password ${lit(pw)}`)
  }

  await client.query(`grant connect on database ${ident(opts.database)} to app_user`)
  await client.query(`grant usage on schema public to app_user`)
  await client.query(`grant select, insert, update, delete on all tables in schema public to app_user`)
  await client.query(`grant usage, select on all sequences in schema public to app_user`)
  await client.query(`alter default privileges in schema public grant select, insert, update, delete on tables to app_user`)
  await client.query(`alter default privileges in schema public grant usage, select on sequences to app_user`)

  // Job queue: app_user sends and works jobs but never changes the queue's shape.
  const boss = await client.query(`select 1 from pg_namespace where nspname = $1`, [PGBOSS_SCHEMA])
  if (boss.rowCount) {
    const s = ident(PGBOSS_SCHEMA)
    await client.query(`grant usage on schema ${s} to app_user`)
    await client.query(`grant select, insert, update, delete on all tables in schema ${s} to app_user`)
    await client.query(`grant usage, select on all sequences in schema ${s} to app_user`)
    await client.query(`grant execute on all functions in schema ${s} to app_user`)
    await client.query(`alter default privileges in schema ${s} grant select, insert, update, delete on tables to app_user`)
  }

  const rls = await client.query<{ relname: string }>(`
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity and not c.relforcerowsecurity`)
  for (const { relname } of rls.rows) {
    await client.query(`alter table public.${ident(relname)} force row level security`)
  }
}

export interface RoleFlags {
  rolsuper: boolean
  rolbypassrls: boolean
  rolcreatedb: boolean
  rolcreaterole: boolean
  rolcanlogin: boolean
}

/** What app_user must never have. Empty means safe. */
export function unsafeAppRole(r: RoleFlags): string[] {
  const out: string[] = []
  if (r.rolsuper) out.push('SUPERUSER')
  if (r.rolbypassrls) out.push('BYPASSRLS')
  if (r.rolcreaterole) out.push('CREATEROLE')
  if (r.rolcreatedb) out.push('CREATEDB')
  return out
}

function ident(name: string): string {
  return '"' + name.replace(/"/g, '""') + '"'
}

function lit(value: string): string {
  return "'" + value.replace(/'/g, "''") + "'"
}
