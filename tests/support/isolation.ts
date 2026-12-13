import type pg from 'pg'
import { BUSINESS_TABLES, PLATFORM_TABLES } from '../../packages/db/src/schema'

/**
 * The isolation checks, as functions that RETURN problems rather than assert.
 * The suite asserts they find none on the real schema; the mutation tests
 * break a policy on purpose and assert they find it. A check that cannot see
 * a broken policy is worth nothing, so both halves are run every time.
 */

export interface Problem {
  table: string
  problem: string
}

/** Every public table that is not on the platform allow-list must follow the business-table rules. */
export async function schemaProblems(client: pg.ClientBase): Promise<Problem[]> {
  const problems: Problem[] = []
  const platform = new Set<string>(PLATFORM_TABLES)
  const tables = await client.query<{ relname: string; oid: number; rls: boolean; forced: boolean }>(`
    select c.relname, c.oid, c.relrowsecurity as rls, c.relforcerowsecurity as forced
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')
    order by c.relname`)

  const declared = new Set<string>(BUSINESS_TABLES)
  for (const t of tables.rows) {
    if (platform.has(t.relname)) continue
    const name = t.relname
    if (!declared.has(name)) problems.push({ table: name, problem: 'is not listed in BUSINESS_TABLES (or PLATFORM_TABLES)' })

    const col = await client.query<{ data_type: string; is_nullable: string }>(
      `select data_type, is_nullable from information_schema.columns where table_schema = 'public' and table_name = $1 and column_name = 'org_id'`,
      [name]
    )
    const orgCol = col.rows[0]
    if (!orgCol) problems.push({ table: name, problem: 'has no org_id column' })
    else {
      if (orgCol.data_type !== 'uuid') problems.push({ table: name, problem: `org_id is ${orgCol.data_type}, not uuid` })
      if (orgCol.is_nullable !== 'NO') problems.push({ table: name, problem: 'org_id is nullable' })
    }

    if (!t.rls) problems.push({ table: name, problem: 'row-level security is not enabled' })
    if (!t.forced) problems.push({ table: name, problem: 'row-level security is not forced' })

    const pol = await client.query<{ polname: string; qual: string | null; with_check: string | null; cmd: string; permissive: boolean }>(
      `select polname, pg_get_expr(polqual, polrelid) as qual, pg_get_expr(polwithcheck, polrelid) as with_check,
              polcmd::text as cmd, polpermissive as permissive
       from pg_policy where polrelid = $1`,
      [t.oid]
    )
    const good = pol.rows.find(
      (p) =>
        p.cmd === '*' &&
        p.permissive &&
        /org_id\s*=/.test(p.qual ?? '') &&
        /app\.org_id/.test(p.qual ?? '') &&
        /org_id\s*=/.test(p.with_check ?? '') &&
        /app\.org_id/.test(p.with_check ?? '')
    )
    if (!good) problems.push({ table: name, problem: 'has no FOR ALL policy comparing org_id to app.org_id (USING and WITH CHECK)' })
    // A second permissive policy would be OR-ed with ours and could open the table.
    const others = pol.rows.filter((p) => p !== good && p.permissive)
    for (const o of others) problems.push({ table: name, problem: `has an extra permissive policy ${o.polname}, which widens access` })

    // org_id must lead an index.
    const idx = await client.query(
      `select 1 from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
       where i.indrelid = $1 and a.attname = 'org_id'`,
      [t.oid]
    )
    if (!idx.rowCount) problems.push({ table: name, problem: 'has no index starting with org_id' })

    // Every unique key (primary key included) must include org_id, except a lone surrogate id.
    const uniques = await client.query<{ conname: string; cols: string[]; isPk: boolean }>(
      `select ci.relname as conname, i.indisprimary as "isPk",
              array(select a.attname::text from unnest(i.indkey) k join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k) as cols
       from pg_index i join pg_class ci on ci.oid = i.indexrelid
       where i.indrelid = $1 and i.indisunique`,
      [t.oid]
    )
    for (const u of uniques.rows) {
      const isSurrogatePk = u.isPk && u.cols.length === 1 && u.cols[0] === 'id'
      if (!isSurrogatePk && !u.cols.includes('org_id')) problems.push({ table: name, problem: `unique key ${u.conname} (${u.cols.join(', ')}) does not include org_id` })
    }

    // Money is integer cents: no floating-point or numeric columns in business tables.
    const floats = await client.query<{ column_name: string; data_type: string }>(
      `select column_name, data_type from information_schema.columns
       where table_schema = 'public' and table_name = $1 and data_type in ('real', 'double precision', 'numeric')`,
      [name]
    )
    for (const f of floats.rows) problems.push({ table: name, problem: `column ${f.column_name} is ${f.data_type}; money is integer cents and quantities are integers` })
  }

  for (const d of declared) if (!tables.rows.some((t) => t.relname === d)) problems.push({ table: d, problem: 'is in BUSINESS_TABLES but does not exist' })
  return problems
}

/**
 * As app_user, with NO workspace set, every business table must look empty,
 * however many rows it really holds. Run on a client already connected as
 * app_user (or after SET ROLE app_user inside a transaction).
 */
export async function rawQueryProblems(client: pg.ClientBase): Promise<Problem[]> {
  const problems: Problem[] = []
  for (const t of BUSINESS_TABLES) {
    const r = await client.query<{ n: string }>(`select count(*)::text as n from public."${t}"`)
    const n = Number(r.rows[0]?.n ?? 0)
    if (n !== 0) problems.push({ table: t, problem: `returned ${n} rows with no workspace set` })
  }
  return problems
}

export function describeProblems(problems: Problem[]): string {
  return problems.map((p) => `  - ${p.table}: ${p.problem}`).join('\n')
}
