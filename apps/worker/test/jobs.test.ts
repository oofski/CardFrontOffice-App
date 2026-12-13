import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { testOwnerUrl } from '../../../tests/support/db'
import { createTestApp, ownerWithWorkspace, signUp, enableTwoFactor, uniqueSlug, type TestApp } from '../../../tests/support/harness'
import { expireSupportSessions, notesRecount, orgJob, purgeOldInvitations } from '../src/jobs'

let t: TestApp
async function ownerSql<T = any>(text: string, params: unknown[] = []): Promise<T[]> {
  const c = new pg.Client({ connectionString: testOwnerUrl() })
  await c.connect()
  try {
    return (await c.query(text, params)).rows as T[]
  } finally {
    await c.end()
  }
}

beforeAll(async () => {
  t = await createTestApp()
})
afterAll(async () => {
  await t.close()
})

describe('worker jobs', () => {
  it('an org job runs inside withOrg and sees only its own workspace', async () => {
    const A = await ownerWithWorkspace(t.app, 'Job A', uniqueSlug('joba'))
    const B = await ownerWithWorkspace(t.app, 'Job B', uniqueSlug('jobb'))
    await A.client.post(`/api/o/${A.slug}/notes`, { body: 'a1' })
    await A.client.post(`/api/o/${A.slug}/notes`, { body: 'a2' })
    await B.client.post(`/api/o/${B.slug}/notes`, { body: 'b1' })
    await notesRecount(t.db)({ orgId: A.orgId })
    const rows = await ownerSql(`select after from audit_log where org_id = $1 and action = 'job.notes.recount'`, [A.orgId])
    expect(rows[0].after).toEqual({ count: 2 })
  })

  it('refuses an org job without a workspace', async () => {
    await expect(orgJob(t.db, async () => undefined)({ orgId: 'not-a-uuid' })).rejects.toThrow(/orgId/)
  })

  it('ends expired support visits and deletes their sessions', async () => {
    const W = await ownerWithWorkspace(t.app, 'Expiring', uniqueSlug('expiring'))
    const a = await signUp(t.app, 'Job Admin')
    await ownerSql(`update users set role = 'admin' where id = $1`, [a.userId])
    await enableTwoFactor(a.client)
    const r = await a.client.post(`/api/admin/workspaces/${W.orgId}/support`, { userId: W.userId, reason: 'Testing the expiry job' })
    expect(r.status).toBe(200)
    await ownerSql(`update support_sessions set expires_at = now() - interval '1 minute' where org_id = $1`, [W.orgId])
    expect(await expireSupportSessions(t.db)).toBeGreaterThanOrEqual(1)
    const s = await ownerSql(`select end_reason, auth_session_id from support_sessions where org_id = $1`, [W.orgId])
    expect(s[0].end_reason).toBe('expired')
    expect(await ownerSql(`select 1 from sessions where id = $1`, [s[0].auth_session_id])).toHaveLength(0)
  })

  it('purges invitations long expired', async () => {
    const W = await ownerWithWorkspace(t.app, 'Purgey', uniqueSlug('purgey'))
    const inv = await W.client.post(`/api/o/${W.slug}/invitations`, { email: 'old@example.test', role: 'packer' })
    await ownerSql(`update invitations set expires_at = now() - interval '40 days' where id = $1`, [inv.body.id])
    expect(await purgeOldInvitations(t.db)).toBeGreaterThanOrEqual(1)
    expect(await ownerSql(`select 1 from invitations where id = $1`, [inv.body.id])).toHaveLength(0)
  })
})
