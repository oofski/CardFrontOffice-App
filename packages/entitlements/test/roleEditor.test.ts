import { describe, expect, it } from 'vitest'
import {
  countRoleChanges,
  editableRoles,
  effectivePermissions,
  PERMISSION_KEYS,
  permissionsForRole,
  planExtrasEdit,
  planRoleEdits,
  resolveEntitlements,
  roleChangeRows,
  rolePermissionsWith,
  workspaceRoleMatrix,
  type RoleChange
} from '../src'

const ent = (plan: 'break_desk' | 'solo' | 'team' | 'enterprise') =>
  resolveEntitlements({ orgId: 'x', plan, addOns: {}, overrides: [], releaseFlags: [], isInternal: false })

const actor = (role: string, plan: 'solo' | 'team' | 'enterprise' = 'team', extras: string[] = [], roleChanges: RoleChange[] = []) => {
  const entitlements = ent(plan)
  return { role, entitlements, permissions: effectivePermissions({ role, extras, roleChanges, entitlements }) }
}

describe('role changes', () => {
  it('apply on top of the defaults, both ways', () => {
    const changes: RoleChange[] = [
      { role: 'sales', permission: 'costs.view', granted: true },
      { role: 'sales', permission: 'pricing.use', granted: false },
      { role: 'packer', permission: 'exports.run', granted: true }
    ]
    const sales = rolePermissionsWith('sales', changes)
    expect(sales).toContain('costs.view')
    expect(sales).not.toContain('pricing.use')
    expect(sales).not.toContain('exports.run')
    expect(rolePermissionsWith('packer', changes)).toContain('exports.run')
  })

  it('never touch the Owner role, whatever is stored', () => {
    const changes: RoleChange[] = [{ role: 'owner', permission: 'billing.manage', granted: false }]
    expect(rolePermissionsWith('owner', changes)).toEqual(PERMISSION_KEYS)
    expect(effectivePermissions({ role: 'owner', roleChanges: changes, entitlements: ent('team') })).toContain('billing.manage')
  })

  it('ignore unknown roles and permissions', () => {
    expect(rolePermissionsWith('superuser', [{ role: 'superuser', permission: 'billing.manage', granted: true }])).toEqual([])
    expect(rolePermissionsWith('sales', [{ role: 'sales', permission: 'made.up', granted: true }])).toEqual(permissionsForRole('sales').sort((a, b) => PERMISSION_KEYS.indexOf(a) - PERMISSION_KEYS.indexOf(b)))
  })

  it('count only while the plan has the roles editor, and come back when it does', () => {
    const roleChanges: RoleChange[] = [{ role: 'sales', permission: 'costs.view', granted: true }]
    const extras = ['exports.run']
    expect(effectivePermissions({ role: 'sales', roleChanges, extras, entitlements: ent('team') })).toEqual(expect.arrayContaining(['costs.view', 'exports.run']))
    const solo = effectivePermissions({ role: 'sales', roleChanges, extras, entitlements: ent('solo') })
    expect(solo).not.toContain('costs.view')
    expect(solo).not.toContain('exports.run')
  })

  it('never unlock a feature the plan lacks', () => {
    const roleChanges: RoleChange[] = [{ role: 'manager', permission: 'supplierShops.manage', granted: true }]
    expect(effectivePermissions({ role: 'manager', roleChanges, extras: ['corrections.make'], entitlements: ent('team') })).not.toEqual(
      expect.arrayContaining(['supplierShops.manage'])
    )
    expect(effectivePermissions({ role: 'manager', extras: ['corrections.make'], entitlements: ent('team') })).not.toContain('corrections.make')
  })

  it('are stored as differences from the defaults', () => {
    const wanted = [...permissionsForRole('sales').filter((p) => p !== 'pricing.use'), 'costs.view' as const]
    const rows = roleChangeRows('sales', wanted)
    expect(rows).toEqual(
      expect.arrayContaining([
        { role: 'sales', permission: 'pricing.use', granted: false },
        { role: 'sales', permission: 'costs.view', granted: true }
      ])
    )
    expect(rows).toHaveLength(2)
    expect(roleChangeRows('sales', permissionsForRole('sales'))).toEqual([])
    expect(roleChangeRows('owner', [])).toEqual([])
    expect(countRoleChanges(rows)).toBe(2)
  })

  it('show in the workspace matrix, next to the defaults', () => {
    const m = workspaceRoleMatrix([{ role: 'sales', permission: 'costs.view', granted: true }], ent('team'))
    const costs = m.find((r) => r.permission === 'costs.view')!
    expect(costs.roles).toContain('sales')
    expect(costs.defaultRoles).not.toContain('sales')
    const onSolo = workspaceRoleMatrix([{ role: 'sales', permission: 'costs.view', granted: true }], ent('solo'))
    expect(onSolo.find((r) => r.permission === 'costs.view')!.roles).not.toContain('sales')
    expect(m.find((r) => r.permission === 'supplierShops.manage')!.inPlan).toBe(false)
  })
})

describe('who may change a role', () => {
  it('only roles at or below your rank, never Owner', () => {
    expect(editableRoles('owner')).toEqual(['admin', 'manager', 'sales', 'packer', 'bookkeeper'])
    expect(editableRoles('admin')).toEqual(['admin', 'manager', 'sales', 'packer', 'bookkeeper'])
    expect(editableRoles('manager')).toEqual(['manager', 'sales', 'packer', 'bookkeeper'])
    expect(editableRoles('packer')).toEqual(['sales', 'packer', 'bookkeeper'])
  })

  it('refuses the Owner role outright', () => {
    const r = planRoleEdits(actor('owner'), [], [{ role: 'owner', permission: 'billing.manage', granted: false }])
    expect(r).toMatchObject({ ok: false, code: 'owner_fixed' })
  })

  it('refuses a role ranked above your own', () => {
    const manager = actor('manager', 'team', ['roles.manage'])
    const r = planRoleEdits(manager, [], [{ role: 'admin', permission: 'inventory.view', granted: false }])
    expect(r).toMatchObject({ ok: false, code: 'rank' })
  })

  it('refuses giving or taking away a permission you do not hold', () => {
    const manager = actor('manager', 'team', ['roles.manage'])
    expect(planRoleEdits(manager, [], [{ role: 'sales', permission: 'finance.view', granted: true }])).toMatchObject({ ok: false, code: 'not_yours' })
    // Bookkeepers have exports.run by default; a manager does not hold it, so cannot take it away either.
    expect(planRoleEdits(manager, [], [{ role: 'bookkeeper', permission: 'exports.run', granted: false }])).toMatchObject({ ok: false, code: 'not_yours' })
    const ok = planRoleEdits(manager, [], [{ role: 'sales', permission: 'inventory.manage', granted: true }])
    expect(ok).toMatchObject({ ok: true })
  })

  it('refuses a permission whose feature the plan lacks, even for the owner', () => {
    const r = planRoleEdits(actor('owner'), [], [{ role: 'manager', permission: 'supplierShops.manage', granted: true }])
    expect(r).toMatchObject({ ok: false, code: 'not_in_plan' })
  })

  it('ignores ticks that change nothing, so they need no permission', () => {
    const manager = actor('manager', 'team', ['roles.manage'])
    const r = planRoleEdits(manager, [], [{ role: 'bookkeeper', permission: 'exports.run', granted: true }])
    expect(r).toEqual({ ok: true, edits: [] })
  })

  it('works out before, after and the rows to store', () => {
    const r = planRoleEdits(actor('owner'), [{ role: 'sales', permission: 'costs.view', granted: true }], [
      { role: 'sales', permission: 'costs.view', granted: false },
      { role: 'sales', permission: 'exports.run', granted: true }
    ])
    if (!r.ok) throw new Error(r.message)
    expect(r.edits).toHaveLength(1)
    const e = r.edits[0]!
    expect(e.before).toContain('costs.view')
    expect(e.after).not.toContain('costs.view')
    expect(e.added).toEqual(['exports.run'])
    expect(e.removed).toEqual(['costs.view'])
    expect(e.rows).toEqual([{ role: 'sales', permission: 'exports.run', granted: true }])
  })
})

describe('per-person extras', () => {
  it('cannot be set for an owner, or for someone ranked above you', () => {
    expect(planExtrasEdit(actor('admin'), { role: 'owner' }, [], ['exports.run'])).toMatchObject({ ok: false, code: 'owner_fixed' })
    expect(planExtrasEdit(actor('manager', 'team', ['roles.manage']), { role: 'admin' }, [], ['inventory.view'])).toMatchObject({ ok: false, code: 'rank' })
  })

  it('only hand out and take back what you hold, and leave the rest alone', () => {
    const manager = actor('manager', 'team', ['roles.manage'])
    expect(planExtrasEdit(manager, { role: 'packer' }, [], ['exports.run'])).toMatchObject({ ok: false, code: 'not_yours' })
    expect(planExtrasEdit(manager, { role: 'packer' }, ['exports.run'], [])).toMatchObject({ ok: false, code: 'not_yours' })
    const keep = planExtrasEdit(manager, { role: 'packer' }, ['exports.run'], ['exports.run', 'inventory.view'])
    expect(keep).toMatchObject({ ok: true, added: ['inventory.view'], removed: [] })
  })

  it('only ever add to what the role gives', () => {
    const p = effectivePermissions({ role: 'packer', extras: [], entitlements: ent('team') })
    expect(p).toContain('shipping.pack')
    const withExtra = effectivePermissions({ role: 'packer', extras: ['inventory.view'], entitlements: ent('team') })
    expect(withExtra).toEqual(expect.arrayContaining([...p, 'inventory.view']))
  })
})
