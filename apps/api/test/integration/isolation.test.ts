import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { BUSINESS_TABLES } from '../../../../packages/db/src/schema'
import { testAppUrl, testOwnerUrl } from '../../../../tests/support/db'
import { addMember, createTestApp, ownerWithWorkspace, setAddOns, setPlan, uniqueSlug, type Client, type TestApp } from '../../../../tests/support/harness'
import { describeProblems, rawQueryProblems, schemaProblems } from '../../../../tests/support/isolation'
import { MODULE_FIXTURES } from './fixtures'

/**
 * THE ISOLATION SUITE. It blocks a release when it fails.
 *
 *   1. Every workspace route, called by workspace B's owner against workspace
 *      A's records, answers 404. The list of routes is read from the running
 *      app (every route declared through orgRoute), so a new route is covered
 *      the day it is written; one with an id this file has no fixture for fails
 *      until a fixture is added.
 *   2. Every workspace route, called by B's owner with A's address, answers 404.
 *   3. As app_user with no workspace set, every business table returns zero rows.
 *   4. The schema: every table that is not a platform table has org_id, a
 *      forced row-level security policy on it, an index, org_id in every unique
 *      key, and no floating-point columns.
 *
 * And the half that makes it trustworthy: each check is shown to FAIL against
 * a deliberately broken policy, then the policy is restored.
 */

let t: TestApp
let A: Awaited<ReturnType<typeof ownerWithWorkspace>>
let B: Awaited<ReturnType<typeof ownerWithWorkspace>>
const ids: Record<string, string> = {}

beforeAll(async () => {
  t = await createTestApp()
  A = await ownerWithWorkspace(t.app, 'Alpha Breaks', uniqueSlug('alpha'))
  B = await ownerWithWorkspace(t.app, 'Bravo Wholesale', uniqueSlug('bravo'))
  // Enterprise with every add-on, on BOTH sides: every module's routes must be
  // open to B, or a 403 for a locked feature would hide a leak behind the gate.
  for (const w of [A, B]) {
    await setPlan(w.orgId, 'enterprise')
    await setAddOns(w.orgId, { website: true, pricing: true })
  }

  // Records in A for B to reach for.
  const note = await A.client.post(`/api/o/${A.slug}/notes`, { body: 'Alpha private note' })
  ids.noteId = note.body.id
  const packer = await addMember(t.app, A.client, A.slug, 'packer', 'Alpha Packer')
  ids.memberId = packer.memberId
  const inv = await A.client.post(`/api/o/${A.slug}/invitations`, { email: 'pending.alpha@example.test', role: 'sales' })
  if (inv.status !== 200) throw new Error(`fixture invitation failed: ${JSON.stringify(inv.body)}`)
  ids.invitationId = inv.body.id
  // And some in B, so "zero rows" is not trivially true.
  await B.client.post(`/api/o/${B.slug}/notes`, { body: 'Bravo note' })

  // Every module's records in A (and some in B), in module order.
  for (const fixture of MODULE_FIXTURES) await fixture({ t, A, B, ids, bodies: BODIES })
})

afterAll(async () => {
  await t.close()
})

/** A body that passes validation for each write route, so the request reaches the lookup. */
const BODIES: Record<string, unknown> = {
  'PATCH /notes/:noteId': { body: 'edited by the wrong workspace' },
  'PATCH /members/:memberId': { role: 'packer' },
  'PUT /members/:memberId/permissions': { permissions: ['exports.run'] }
}

async function walkAsB(client: Client, slugForB: string): Promise<string[]> {
  const leaks: string[] = []
  for (const r of t.app.orgRoutes) {
    if (!r.params.length) continue
    const missing = r.params.filter((p) => !ids[p])
    if (missing.length) {
      leaks.push(`${r.method} ${r.url}: no fixture for :${missing.join(', :')} (add one to isolation.test.ts)`)
      continue
    }
    const url = r.fullUrl.replace(':orgSlug', slugForB).replace(/:([A-Za-z0-9_]+)/g, (_, p: string) => ids[p]!)
    const res = await client.req(r.method as string, url, r.method === 'GET' || r.method === 'DELETE' ? undefined : (BODIES[`${r.method} ${r.url}`] ?? {}))
    if (res.status !== 404) leaks.push(`${r.method} ${r.url} answered ${res.status} for workspace A's ${r.params.join(', ')}`)
  }
  return leaks
}

describe('route isolation', () => {
  it('registers workspace routes through orgRoute (sanity)', () => {
    expect(t.app.orgRoutes.length).toBeGreaterThan(10)
    expect(t.app.orgRoutes.some((r) => r.params.includes('noteId'))).toBe(true)
  })

  it('every route answers 404 when workspace B asks for workspace A’s records', async () => {
    const leaks = await walkAsB(B.client, B.slug)
    expect(leaks, leaks.join('\n')).toEqual([])
  })

  it('every route answers 404 when workspace B uses workspace A’s address', async () => {
    const leaks: string[] = []
    for (const r of t.app.orgRoutes) {
      const url = r.fullUrl.replace(':orgSlug', A.slug).replace(/:([A-Za-z0-9_]+)/g, (_, p: string) => ids[p] ?? '00000000-0000-0000-0000-000000000000')
      const res = await B.client.req(r.method as string, url, r.method === 'GET' || r.method === 'DELETE' ? undefined : (BODIES[`${r.method} ${r.url}`] ?? {}))
      if (res.status !== 404) leaks.push(`${r.method} ${r.url} answered ${res.status}`)
    }
    expect(leaks, leaks.join('\n')).toEqual([])
  })

  it('A can still see its own records (the 404s are not a broken route)', async () => {
    const r = await A.client.get(`/api/o/${A.slug}/notes/${ids.noteId}`)
    expect(r.status).toBe(200)
    expect(r.body.body).toBe('Alpha private note')
  })
})

describe('role edits stay in their workspace', () => {
  it('workspace B changing its roles and extras never changes workspace A’s permissions', async () => {
    const aManager = await addMember(t.app, A.client, A.slug, 'manager', 'Alpha Manager')
    const bManager = await addMember(t.app, B.client, B.slug, 'manager', 'Bravo Manager')
    const before = (await aManager.client.get(`/api/o/${A.slug}`)).body.permissions as string[]
    const aRolesBefore = (await A.client.get(`/api/o/${A.slug}/settings/roles`)).body

    // B rewrites its Manager role both ways and gives its manager extras.
    const edit = await B.client.patch(`/api/o/${B.slug}/settings/roles`, {
      changes: [
        { role: 'manager', permission: 'inventory.view', granted: false },
        { role: 'manager', permission: 'finance.view', granted: true },
        { role: 'packer', permission: 'exports.run', granted: true }
      ]
    })
    expect(edit.status).toBe(200)
    expect((await B.client.put(`/api/o/${B.slug}/members/${bManager.memberId}/permissions`, { permissions: ['billing.manage', 'roles.manage'] })).status).toBe(200)
    const bPerms = (await bManager.client.get(`/api/o/${B.slug}`)).body.permissions as string[]
    expect(bPerms).toEqual(expect.arrayContaining(['finance.view', 'billing.manage', 'roles.manage']))
    expect(bPerms).not.toContain('inventory.view')

    // A is exactly as it was: the same manager permissions, the same roles view.
    expect((await aManager.client.get(`/api/o/${A.slug}`)).body.permissions).toEqual(before)
    expect((await A.client.get(`/api/o/${A.slug}/settings/roles`)).body).toEqual(aRolesBefore)
    // And B cannot reach A's people to give them anything.
    expect((await B.client.put(`/api/o/${B.slug}/members/${aManager.memberId}/permissions`, { permissions: ['exports.run'] })).status).toBe(404)
    expect((await B.client.put(`/api/o/${A.slug}/members/${aManager.memberId}/permissions`, { permissions: ['exports.run'] })).status).toBe(404)
    expect((await B.client.patch(`/api/o/${A.slug}/settings/roles`, { changes: [{ role: 'manager', permission: 'finance.view', granted: true }] })).status).toBe(404)
    expect((await aManager.client.get(`/api/o/${A.slug}`)).body.permissions).toEqual(before)
  })
})

describe('raw queries', () => {
  it('as app_user with no workspace set, every business table returns zero rows', async () => {
    const c = new pg.Client({ connectionString: testAppUrl() })
    await c.connect()
    try {
      const problems = await rawQueryProblems(c)
      expect(problems, describeProblems(problems)).toEqual([])
    } finally {
      await c.end()
    }
  })

  it('…and the rows really are there for the right workspace', async () => {
    const c = new pg.Client({ connectionString: testAppUrl() })
    await c.connect()
    try {
      await c.query('begin')
      await c.query(`select set_config('app.org_id', $1, true)`, [A.orgId])
      const r = await c.query(`select count(*)::int as n from notes`)
      expect(r.rows[0].n).toBeGreaterThan(0)
      const other = await c.query(`select count(*)::int as n from notes where org_id = $1`, [B.orgId])
      expect(other.rows[0].n).toBe(0)
      await c.query('rollback')
    } finally {
      await c.end()
    }
  })

  it('app_user cannot write a row into another workspace', async () => {
    const c = new pg.Client({ connectionString: testAppUrl() })
    await c.connect()
    try {
      await c.query('begin')
      await c.query(`select set_config('app.org_id', $1, true)`, [A.orgId])
      await expect(c.query(`insert into notes (id, org_id, number, body) values (gen_random_uuid(), $1, 999999, 'smuggled')`, [B.orgId])).rejects.toThrow(
        /row-level security/
      )
      await c.query('rollback')
    } finally {
      await c.end()
    }
  })

  it('app_user cannot switch row-level security off', async () => {
    const c = new pg.Client({ connectionString: testAppUrl() })
    await c.connect()
    try {
      const r = await c.query(`select rolbypassrls, rolsuper from pg_roles where rolname = current_user`)
      expect(r.rows[0]).toEqual({ rolbypassrls: false, rolsuper: false })
      await expect(c.query(`alter table notes disable row level security`)).rejects.toThrow()
    } finally {
      await c.end()
    }
  })
})

describe('schema', () => {
  it('every non-platform table follows the business-table rules', async () => {
    const c = new pg.Client({ connectionString: testOwnerUrl() })
    await c.connect()
    try {
      const problems = await schemaProblems(c)
      expect(problems, describeProblems(problems)).toEqual([])
    } finally {
      await c.end()
    }
  })

  it('knows every business table', () => {
    // Each table once; the live-schema check above proves none is missing.
    expect(new Set(BUSINESS_TABLES).size).toBe(BUSINESS_TABLES.length)
    expect(BUSINESS_TABLES).toEqual(expect.arrayContaining(['counters', 'notes']))
  })
})

describe('the suite can see a broken policy (mutation tests)', () => {
  it('the schema check fails on a table with no policy, no index and a float column', async () => {
    const c = new pg.Client({ connectionString: testOwnerUrl() })
    await c.connect()
    try {
      await c.query('begin')
      await c.query(`create table leaky (id uuid primary key, org_id uuid not null, price double precision, code text unique)`)
      const problems = await schemaProblems(c)
      const about = problems.filter((p) => p.table === 'leaky').map((p) => p.problem)
      expect(about).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/not listed in BUSINESS_TABLES/),
          expect.stringMatching(/not enabled/),
          expect.stringMatching(/not forced/),
          expect.stringMatching(/no FOR ALL policy/),
          expect.stringMatching(/no index starting with org_id/),
          expect.stringMatching(/does not include org_id/),
          expect.stringMatching(/double precision/)
        ])
      )
    } finally {
      await c.query('rollback')
      await c.end()
    }
  })

  it('the schema and raw-query checks fail when the notes policy is broken', async () => {
    const c = new pg.Client({ connectionString: testOwnerUrl() })
    await c.connect()
    try {
      await c.query('begin')
      await c.query(`alter policy notes_org_isolation on notes using (true) with check (true)`)
      const schema = await schemaProblems(c)
      expect(schema.some((p) => p.table === 'notes' && /no FOR ALL policy/.test(p.problem))).toBe(true)
      // Same transaction, now as the app's role: the broken policy shows every workspace's notes.
      await c.query('set local role app_user')
      const raw = await rawQueryProblems(c)
      expect(raw.some((p) => p.table === 'notes' && /returned \d+ rows/.test(p.problem))).toBe(true)
    } finally {
      await c.query('rollback')
      await c.end()
    }
  })

  it('the route walk fails when the notes policy is broken, and passes again once it is restored', async () => {
    const owner = new pg.Client({ connectionString: testOwnerUrl() })
    await owner.connect()
    try {
      await owner.query(`alter policy notes_org_isolation on notes using (true) with check (true)`)
      const broken = await walkAsB(B.client, B.slug)
      expect(broken.some((l) => l.includes('/notes/:noteId'))).toBe(true)
    } finally {
      await owner.query(
        `alter policy notes_org_isolation on notes
           using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
           with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid)`
      )
      await owner.end()
    }
    expect(await walkAsB(B.client, B.slug)).toEqual([])
  })
})
