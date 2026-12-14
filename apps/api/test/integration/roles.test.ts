import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PERMISSION_KEYS } from '@cfo/entitlements'
import { testOwnerUrl } from '../../../../tests/support/db'
import { addMember, Client, createTestApp, enableTwoFactor, ownerWithWorkspace, setPlan, signUp, uniqueSlug, type TestApp } from '../../../../tests/support/harness'

/**
 * THE ROLES EDITOR. Each hard rule has a test here:
 *   - the Owner role always has everything and cannot be edited;
 *   - nothing whose feature the plan lacks can be handed out;
 *   - only roles.manage, on a plan with the roles editor, may change roles;
 *   - nobody hands out (or takes away) what they do not hold, or edits a role above their own;
 *   - every change is audited with before and after;
 *   - a support-access visit cannot change roles;
 *   - a downgrade below Team switches the edits off but keeps them;
 *   - per-person extras only add.
 * (Workspace B's edits never reaching workspace A is in isolation.test.ts.)
 */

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

type Person = Awaited<ReturnType<typeof addMember>>

async function permsOf(c: Client, slug: string): Promise<string[]> {
  const r = await c.get(`/api/o/${slug}`)
  expect(r.status).toBe(200)
  return r.body.permissions
}

describe('changing what a role can do', () => {
  let O: Awaited<ReturnType<typeof ownerWithWorkspace>>
  let sales: Person
  let admin: Person
  let manager: Person

  beforeAll(async () => {
    O = await ownerWithWorkspace(t.app, 'Demo Breaks', uniqueSlug('roles'))
    await setPlan(O.orgId, 'team')
    sales = await addMember(t.app, O.client, O.slug, 'sales', 'Sam Sales')
    admin = await addMember(t.app, O.client, O.slug, 'admin', 'Ada Admin')
    manager = await addMember(t.app, O.client, O.slug, 'manager', 'Max Manager')
  })

  it('shows every permission against every role, editable for the owner', async () => {
    const r = await O.client.get(`/api/o/${O.slug}/settings/roles`)
    expect(r.status).toBe(200)
    expect(r.body.matrix).toHaveLength(PERMISSION_KEYS.length)
    expect(r.body.editor).toMatchObject({ inPlan: true, canEdit: true, savedChanges: 0 })
    expect(r.body.editor.editableRoles).toEqual(['admin', 'manager', 'sales', 'packer', 'bookkeeper'])
    const ownerCard = r.body.roles.find((x: { key: string }) => x.key === 'owner')
    expect(ownerCard.changed).toBe(false)
    // Team lacks the Enterprise features: those rows say so.
    expect(r.body.matrix.find((m: { permission: string }) => m.permission === 'supplierShops.manage').inPlan).toBe(false)
  })

  it('the owner gives Sales the purchase costs and takes away writing notes; Sales feels it at once', async () => {
    expect(await permsOf(sales.client, O.slug)).not.toContain('costs.view')
    const r = await O.client.patch(`/api/o/${O.slug}/settings/roles`, {
      changes: [
        { role: 'sales', permission: 'costs.view', granted: true },
        { role: 'sales', permission: 'notes.write', granted: false }
      ]
    })
    expect(r.status).toBe(200)
    expect(r.body.changed).toEqual([{ role: 'sales', added: ['costs.view'], removed: ['notes.write'] }])
    const p = await permsOf(sales.client, O.slug)
    expect(p).toContain('costs.view')
    expect(p).not.toContain('notes.write')
    expect((await sales.client.post(`/api/o/${O.slug}/notes`, { body: 'not any more' })).status).toBe(403)
    // The roles screen shows the same thing.
    const view = await O.client.get(`/api/o/${O.slug}/settings/roles`)
    const costs = view.body.matrix.find((m: { permission: string }) => m.permission === 'costs.view')
    expect(costs.roles).toContain('sales')
    expect(costs.defaultRoles).not.toContain('sales')
    expect(view.body.roles.find((x: { key: string }) => x.key === 'sales').changed).toBe(true)
    expect(view.body.editor.savedChanges).toBe(2)
  })

  it('records the change in the audit log with before and after', async () => {
    const rows = await ownerSql(`select user_id, entity, entity_id, before, after from audit_log where org_id = $1 and action = 'role.permissions.update' order by created_at`, [O.orgId])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ user_id: O.userId, entity: 'role', entity_id: 'sales' })
    expect(rows[0].before.permissions).toContain('notes.write')
    expect(rows[0].before.permissions).not.toContain('costs.view')
    expect(rows[0].after.permissions).toContain('costs.view')
    expect(rows[0].after.permissions).not.toContain('notes.write')
    expect(rows[0].after).toMatchObject({ label: 'Sales', added: ['costs.view'], removed: ['notes.write'] })
  })

  it('ticks that change nothing are accepted and write nothing', async () => {
    const r = await O.client.patch(`/api/o/${O.slug}/settings/roles`, { changes: [{ role: 'sales', permission: 'costs.view', granted: true }] })
    expect(r.status).toBe(200)
    expect(r.body.changed).toEqual([])
    const rows = await ownerSql(`select 1 from audit_log where org_id = $1 and action = 'role.permissions.update'`, [O.orgId])
    expect(rows).toHaveLength(1)
  })

  it('the Owner role always has every permission and cannot be edited', async () => {
    const r = await O.client.patch(`/api/o/${O.slug}/settings/roles`, { changes: [{ role: 'owner', permission: 'billing.manage', granted: false }] })
    expect(r.status).toBe(403)
    expect(r.body.code).toBe('owner_fixed')
    // Not even a row smuggled into the table counts.
    await ownerSql(`insert into role_permission_changes (id, org_id, role, permission, granted) values (gen_random_uuid(), $1, 'owner', 'members.manage', false)`, [O.orgId])
    const p = await permsOf(O.client, O.slug)
    expect(p).toContain('members.manage')
    expect(p).toContain('billing.manage')
    expect(p).toContain('roles.manage')
    await ownerSql(`delete from role_permission_changes where org_id = $1 and role = 'owner'`, [O.orgId])
  })

  it('nobody can hand out a permission whose feature the plan lacks', async () => {
    const r = await O.client.patch(`/api/o/${O.slug}/settings/roles`, { changes: [{ role: 'manager', permission: 'supplierShops.manage', granted: true }] })
    expect(r.status).toBe(403)
    expect(r.body.code).toBe('not_in_plan')
    const e = await O.client.put(`/api/o/${O.slug}/members/${sales.memberId}/permissions`, { permissions: ['corrections.make'] })
    expect(e.status).toBe(403)
    expect(e.body.code).toBe('not_in_plan')
  })

  it('only someone with roles.manage may change roles (an admin may; a manager may not)', async () => {
    expect(await permsOf(manager.client, O.slug)).not.toContain('roles.manage')
    const m = await manager.client.patch(`/api/o/${O.slug}/settings/roles`, { changes: [{ role: 'sales', permission: 'inventory.manage', granted: true }] })
    expect(m.status).toBe(403)
    expect((await manager.client.put(`/api/o/${O.slug}/members/${sales.memberId}/permissions`, { permissions: ['inventory.manage'] })).status).toBe(403)
    const a = await admin.client.patch(`/api/o/${O.slug}/settings/roles`, { changes: [{ role: 'packer', permission: 'inventory.view', granted: true }] })
    expect(a.status).toBe(200)
    // An admin may not touch billing even on a role below them: they do not hold it.
    const b = await admin.client.patch(`/api/o/${O.slug}/settings/roles`, { changes: [{ role: 'manager', permission: 'billing.manage', granted: true }] })
    expect(b.status).toBe(403)
    expect(b.body.code).toBe('not_yours')
  })

  it('refuses unknown roles and permissions', async () => {
    expect((await O.client.patch(`/api/o/${O.slug}/settings/roles`, { changes: [{ role: 'boss', permission: 'notes.view', granted: true }] })).status).toBe(400)
    expect((await O.client.patch(`/api/o/${O.slug}/settings/roles`, { changes: [{ role: 'sales', permission: 'everything', granted: true }] })).status).toBe(400)
    expect((await O.client.put(`/api/o/${O.slug}/members/${sales.memberId}/permissions`, { permissions: ['everything'] })).status).toBe(400)
  })

  describe('a manager given roles.manage', () => {
    let packer: Person

    beforeAll(async () => {
      packer = await addMember(t.app, O.client, O.slug, 'packer', 'Pat Packer')
      const r = await O.client.put(`/api/o/${O.slug}/members/${manager.memberId}/permissions`, { permissions: ['roles.manage'] })
      expect(r.status).toBe(200)
      expect(await permsOf(manager.client, O.slug)).toContain('roles.manage')
    })

    it('can open the roles view and sees only the roles at or below their own', async () => {
      const r = await manager.client.get(`/api/o/${O.slug}/settings/roles`)
      expect(r.status).toBe(200)
      expect(r.body.editor.editableRoles).toEqual(['manager', 'sales', 'packer', 'bookkeeper'])
      expect(r.body.editor.changeable).not.toContain('finance.view')
    })

    it('cannot grant a permission they do not hold, to a role or to a person', async () => {
      const r = await manager.client.patch(`/api/o/${O.slug}/settings/roles`, { changes: [{ role: 'sales', permission: 'finance.view', granted: true }] })
      expect(r.status).toBe(403)
      expect(r.body.code).toBe('not_yours')
      const e = await manager.client.put(`/api/o/${O.slug}/members/${packer.memberId}/permissions`, { permissions: ['exports.run'] })
      expect(e.status).toBe(403)
      expect(e.body.code).toBe('not_yours')
      expect(await permsOf(packer.client, O.slug)).not.toContain('exports.run')
    })

    it('cannot take away a permission they do not hold either', async () => {
      const r = await manager.client.patch(`/api/o/${O.slug}/settings/roles`, { changes: [{ role: 'bookkeeper', permission: 'finance.view', granted: false }] })
      expect(r.status).toBe(403)
      expect(r.body.code).toBe('not_yours')
    })

    it('cannot edit a role, or a person, ranked above their own', async () => {
      const r = await manager.client.patch(`/api/o/${O.slug}/settings/roles`, { changes: [{ role: 'admin', permission: 'inventory.view', granted: false }] })
      expect(r.status).toBe(403)
      expect(r.body.code).toBe('rank')
      const e = await manager.client.put(`/api/o/${O.slug}/members/${admin.memberId}/permissions`, { permissions: ['inventory.view'] })
      expect(e.status).toBe(403)
      expect(e.body.code).toBe('rank')
      const ownerMember = (await O.client.get(`/api/o/${O.slug}`)).body.member.id
      expect((await manager.client.put(`/api/o/${O.slug}/members/${ownerMember}/permissions`, { permissions: [] })).body.code).toBe('owner_fixed')
    })

    it('can pass on what they hold, to a role at or below their own', async () => {
      const r = await manager.client.patch(`/api/o/${O.slug}/settings/roles`, { changes: [{ role: 'packer', permission: 'contacts.view', granted: true }] })
      expect(r.status).toBe(200)
      expect(await permsOf(packer.client, O.slug)).toContain('contacts.view')
    })

    it('leaves extras they could not have given alone when changing others', async () => {
      // The owner gives the packer exports.run; the manager then adds inventory.manage and keeps exports.run in the list.
      expect((await O.client.put(`/api/o/${O.slug}/members/${packer.memberId}/permissions`, { permissions: ['exports.run'] })).status).toBe(200)
      const r = await manager.client.put(`/api/o/${O.slug}/members/${packer.memberId}/permissions`, { permissions: ['exports.run', 'inventory.manage'] })
      expect(r.status).toBe(200)
      expect(r.body.added).toEqual(['inventory.manage'])
      expect(await permsOf(packer.client, O.slug)).toEqual(expect.arrayContaining(['exports.run', 'inventory.manage']))
    })
  })
})

describe('extra permissions for one person', () => {
  let O: Awaited<ReturnType<typeof ownerWithWorkspace>>
  let packer: Person

  beforeAll(async () => {
    O = await ownerWithWorkspace(t.app, 'Sample Wholesale', uniqueSlug('extras'))
    await setPlan(O.orgId, 'team')
    packer = await addMember(t.app, O.client, O.slug, 'packer', 'Paz Packer')
  })

  it('adds to what the role gives, shows on the member list, and is audited', async () => {
    const r = await O.client.put(`/api/o/${O.slug}/members/${packer.memberId}/permissions`, { permissions: ['exports.run', 'contacts.view'] })
    expect(r.status).toBe(200)
    expect(r.body.extras).toEqual(['contacts.view', 'exports.run'])
    const p = await permsOf(packer.client, O.slug)
    expect(p).toEqual(expect.arrayContaining(['exports.run', 'contacts.view', 'shipping.pack']))
    const list = await O.client.get(`/api/o/${O.slug}/members`)
    expect(list.body.members.find((m: { id: string }) => m.id === packer.memberId).extras).toEqual(['contacts.view', 'exports.run'])
    const rows = await ownerSql(`select entity_id, before, after from audit_log where org_id = $1 and action = 'member.permissions.update'`, [O.orgId])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ entity_id: packer.memberId, before: { extraPermissions: [] }, after: { extraPermissions: ['contacts.view', 'exports.run'] } })
  })

  it('only ever add: an extra keeps a permission the role later loses, and an empty list takes nothing from the role', async () => {
    await O.client.put(`/api/o/${O.slug}/members/${packer.memberId}/permissions`, { permissions: ['exports.run', 'contacts.view', 'shipping.view'] })
    await O.client.patch(`/api/o/${O.slug}/settings/roles`, { changes: [{ role: 'packer', permission: 'shipping.view', granted: false }] })
    expect(await permsOf(packer.client, O.slug)).toContain('shipping.view')
    await O.client.put(`/api/o/${O.slug}/members/${packer.memberId}/permissions`, { permissions: [] })
    const p = await permsOf(packer.client, O.slug)
    expect(p).not.toContain('shipping.view')
    expect(p).not.toContain('exports.run')
    expect(p).toEqual(expect.arrayContaining(['shipping.pack', 'inventory.receive']))
  })

  it('an owner needs none, and the list refuses to take any', async () => {
    const me = await O.client.get(`/api/o/${O.slug}`)
    const r = await O.client.put(`/api/o/${O.slug}/members/${me.body.member.id}/permissions`, { permissions: ['exports.run'] })
    expect(r.status).toBe(403)
    expect(r.body.code).toBe('owner_fixed')
  })

  it('go with the membership when someone is removed', async () => {
    const temp = await addMember(t.app, O.client, O.slug, 'sales', 'Tem Porary')
    await O.client.put(`/api/o/${O.slug}/members/${temp.memberId}/permissions`, { permissions: ['exports.run'] })
    expect((await O.client.delete(`/api/o/${O.slug}/members/${temp.memberId}`)).status).toBe(200)
    expect(await ownerSql(`select 1 from member_permissions where member_id = $1`, [temp.memberId])).toHaveLength(0)
  })
})

describe('a downgrade below Team', () => {
  let O: Awaited<ReturnType<typeof ownerWithWorkspace>>
  let sales: Person

  beforeAll(async () => {
    O = await ownerWithWorkspace(t.app, 'Downgrade Breaks', uniqueSlug('downgrade'))
    await setPlan(O.orgId, 'team')
    sales = await addMember(t.app, O.client, O.slug, 'sales', 'Sid Sales')
    expect((await O.client.patch(`/api/o/${O.slug}/settings/roles`, { changes: [{ role: 'sales', permission: 'costs.view', granted: true }] })).status).toBe(200)
    expect((await O.client.put(`/api/o/${O.slug}/members/${sales.memberId}/permissions`, { permissions: ['exports.run'] })).status).toBe(200)
    expect(await permsOf(sales.client, O.slug)).toEqual(expect.arrayContaining(['costs.view', 'exports.run']))
  })

  it('switches the edits off, keeps them, and refuses new ones', async () => {
    await setPlan(O.orgId, 'solo')
    const p = await permsOf(sales.client, O.slug)
    expect(p).not.toContain('costs.view')
    expect(p).not.toContain('exports.run')
    const view = await O.client.get(`/api/o/${O.slug}/settings/roles`)
    expect(view.body.editor).toMatchObject({ inPlan: false, canEdit: false, savedChanges: 1, plan: 'team' })
    expect(view.body.matrix.find((m: { permission: string }) => m.permission === 'costs.view').roles).not.toContain('sales')
    const r = await O.client.patch(`/api/o/${O.slug}/settings/roles`, { changes: [{ role: 'sales', permission: 'exports.run', granted: true }] })
    expect(r.status).toBe(403)
    expect(r.body.code).toBe('not_in_plan')
    expect((await O.client.put(`/api/o/${O.slug}/members/${sales.memberId}/permissions`, { permissions: [] })).status).toBe(403)
    expect(await ownerSql(`select 1 from role_permission_changes where org_id = $1`, [O.orgId])).toHaveLength(1)
    expect(await ownerSql(`select 1 from member_permissions where org_id = $1`, [O.orgId])).toHaveLength(1)
  })

  it('switches them back on when the plan includes the roles editor again', async () => {
    await setPlan(O.orgId, 'team')
    expect(await permsOf(sales.client, O.slug)).toEqual(expect.arrayContaining(['costs.view', 'exports.run']))
  })
})

describe('support access', () => {
  let O: Awaited<ReturnType<typeof ownerWithWorkspace>>
  let sales: Person
  let visit: Client

  beforeAll(async () => {
    O = await ownerWithWorkspace(t.app, 'Helped Roles', uniqueSlug('helproles'))
    await setPlan(O.orgId, 'team')
    sales = await addMember(t.app, O.client, O.slug, 'sales', 'Sue Sales')
    const a = await signUp(t.app, 'Avery Support')
    await ownerSql(`update users set role = 'admin' where id = $1`, [a.userId])
    await enableTwoFactor(a.client)
    visit = a.client
    const r = await visit.post(`/api/admin/workspaces/${O.orgId}/support`, { userId: O.userId, reason: 'Owner asked for help with roles' })
    expect(r.status).toBe(200)
  })

  it('cannot change roles or anyone’s extras, even as the owner', async () => {
    const ctx = await visit.get(`/api/o/${O.slug}`)
    expect(ctx.body.supportAccess).toBe(true)
    expect(ctx.body.permissions).not.toContain('roles.manage')
    const r = await visit.patch(`/api/o/${O.slug}/settings/roles`, { changes: [{ role: 'sales', permission: 'costs.view', granted: true }] })
    expect(r.status).toBe(403)
    expect(r.body.code).toBe('in_support_access')
    const e = await visit.put(`/api/o/${O.slug}/members/${sales.memberId}/permissions`, { permissions: ['exports.run'] })
    expect(e.status).toBe(403)
    expect(e.body.code).toBe('in_support_access')
    const view = await visit.get(`/api/o/${O.slug}/settings/roles`)
    expect(view.body.editor).toMatchObject({ canEdit: false, supportAccess: true })
    expect(await ownerSql(`select 1 from role_permission_changes where org_id = $1`, [O.orgId])).toHaveLength(0)
    expect(await ownerSql(`select 1 from member_permissions where org_id = $1`, [O.orgId])).toHaveLength(0)
    expect(await permsOf(sales.client, O.slug)).not.toContain('costs.view')
  })
})
