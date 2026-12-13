import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import pg from 'pg'
import { describe, expect, it } from 'vitest'
import { seed, SEED_PEOPLE } from '../../src/scripts/seed'
import { testAppUrl, testOwnerUrl } from '../../../../tests/support/db'

describe('seed', () => {
  it('creates the two invented workspaces, their people, and refuses outside local', async () => {
    process.env.DEV_OTP_FILE = path.join(mkdtempSync(path.join(tmpdir(), 'cfo-seed-')), 'otp.json')
    await seed({ databaseUrl: testAppUrl(), quiet: true })
    const c = new pg.Client({ connectionString: testOwnerUrl() })
    await c.connect()
    try {
      const orgs = await c.query(`select o.slug, s.plan, count(m.id)::int as members from organizations o join subscriptions s on s.org_id = o.id join members m on m.organization_id = o.id where o.slug in ('demo-breaks','sample-wholesale') group by o.slug, s.plan order by o.slug`)
      expect(orgs.rows).toEqual([
        { slug: 'demo-breaks', plan: 'break_desk', members: 2 },
        { slug: 'sample-wholesale', plan: 'team', members: 4 }
      ])
      const notes = await c.query(`select o.slug, count(*)::int as n from notes join organizations o on o.id = notes.org_id where o.slug in ('demo-breaks','sample-wholesale') group by o.slug order by o.slug`)
      expect(notes.rows).toEqual([
        { slug: 'demo-breaks', n: 3 },
        { slug: 'sample-wholesale', n: 2 }
      ])
      const people = await c.query(`select email from users where email = any($1)`, [Object.values(SEED_PEOPLE).map((p) => p.email)])
      expect(people.rowCount).toBe(Object.keys(SEED_PEOPLE).length)
      for (const r of people.rows) expect(r.email).toMatch(/@example\.test$/)
    } finally {
      await c.end()
    }
    // Running it twice is harmless.
    await seed({ databaseUrl: testAppUrl(), quiet: true })

    const before = process.env.APP_ENV
    process.env.APP_ENV = 'staging'
    try {
      await expect(seed({ databaseUrl: testAppUrl(), quiet: true })).rejects.toThrow(/Refusing to seed/)
    } finally {
      if (before === undefined) delete process.env.APP_ENV
      else process.env.APP_ENV = before
    }
  })
})
