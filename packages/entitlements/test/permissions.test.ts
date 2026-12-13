import { describe, expect, it } from 'vitest'
import { assignableRoles, effectivePermissions, hasPermission, MODULE_KEYS, MODULE_PERMISSIONS, permissionsForRole, resolveEntitlements, roleMatrix, roleOpensModule, ROLE_KEYS, PERMISSION_KEYS } from '../src'

const ent = (plan: 'break_desk' | 'solo' | 'team' | 'enterprise') =>
  resolveEntitlements({ orgId: 'x', plan, addOns: {}, overrides: [], releaseFlags: [], isInternal: false })

describe('roles', () => {
  it('owner has everything the plan allows', () => {
    const perms = effectivePermissions({ role: 'owner', entitlements: ent('enterprise') })
    expect(perms).toContain('billing.manage')
    expect(perms).toContain('workspace.delete')
    expect(perms).toContain('support.manage')
  })

  it('admin has everything except billing, deletion and the support switch', () => {
    const perms = effectivePermissions({ role: 'admin', entitlements: ent('enterprise') })
    expect(perms).not.toContain('billing.manage')
    expect(perms).not.toContain('workspace.delete')
    expect(perms).toContain('members.manage')
    expect(perms).toContain('settings.manage')
  })

  it('packer cannot open settings or see money', () => {
    const ctx = { role: 'packer', entitlements: ent('team') }
    expect(hasPermission(ctx, 'settings.view')).toBe(false)
    expect(hasPermission(ctx, 'costs.view')).toBe(false)
    expect(hasPermission(ctx, 'finance.view')).toBe(false)
    expect(hasPermission(ctx, 'shipping.pack')).toBe(true)
  })

  it('sales cannot see costs or the P&L', () => {
    const ctx = { role: 'sales', entitlements: ent('team') }
    expect(hasPermission(ctx, 'costs.view')).toBe(false)
    expect(hasPermission(ctx, 'finance.view')).toBe(false)
    expect(hasPermission(ctx, 'orders.writeOwn')).toBe(true)
    expect(hasPermission(ctx, 'orders.write')).toBe(false)
  })

  it('bookkeeper cannot change stock or orders', () => {
    const ctx = { role: 'bookkeeper', entitlements: ent('team') }
    expect(hasPermission(ctx, 'inventory.manage')).toBe(false)
    expect(hasPermission(ctx, 'orders.write')).toBe(false)
    expect(hasPermission(ctx, 'payments.manage')).toBe(true)
    expect(hasPermission(ctx, 'quickbooks.manage')).toBe(true)
  })

  it('manager has no money screens unless granted', () => {
    expect(hasPermission({ role: 'manager', entitlements: ent('team') }, 'finance.view')).toBe(false)
    expect(hasPermission({ role: 'manager', extras: ['finance.view'], entitlements: ent('team') }, 'finance.view')).toBe(true)
  })

  it('a role never unlocks what the plan does not include', () => {
    const ctx = { role: 'owner', entitlements: ent('break_desk') }
    expect(hasPermission(ctx, 'inventory.manage')).toBe(false)
    expect(hasPermission(ctx, 'roles.manage')).toBe(false)
    expect(hasPermission(ctx, 'streaming.manage')).toBe(true)
  })

  it('support access never reaches billing or the support switch', () => {
    const ctx = { role: 'owner', entitlements: ent('enterprise'), supportAccess: true }
    expect(hasPermission(ctx, 'billing.manage')).toBe(false)
    expect(hasPermission(ctx, 'support.manage')).toBe(false)
    expect(hasPermission(ctx, 'members.manage')).toBe(true)
  })

  it('unknown roles and extras get nothing', () => {
    expect(permissionsForRole('superuser')).toEqual([])
    expect(effectivePermissions({ role: 'packer', extras: ['made.up'], entitlements: ent('team') })).not.toContain('made.up')
  })

  it('only an owner can make an owner', () => {
    expect(assignableRoles('owner')).toContain('owner')
    expect(assignableRoles('admin')).not.toContain('owner')
    expect(assignableRoles('admin')).toContain('admin')
    expect(assignableRoles('manager')).toEqual(['manager', 'sales', 'packer', 'bookkeeper'])
    expect(assignableRoles('packer')).toEqual(['sales', 'packer', 'bookkeeper'])
  })

  it('the roles screen lists every permission against every role', () => {
    const m = roleMatrix()
    expect(m.length).toBe(PERMISSION_KEYS.length)
    for (const row of m) for (const r of row.roles) expect(ROLE_KEYS).toContain(r)
  })
})

describe('module access', () => {
  it('names a real permission for every module, and everyone may open Home and Notes', () => {
    for (const m of MODULE_KEYS) {
      const need = MODULE_PERMISSIONS[m]
      if (need) for (const p of need) expect(PERMISSION_KEYS).toContain(p)
    }
    for (const r of ROLE_KEYS) {
      expect(roleOpensModule('home', permissionsForRole(r))).toBe(true)
      expect(roleOpensModule('notes', permissionsForRole(r))).toBe(true)
    }
  })

  it('keeps a packer out of the money screens', () => {
    const held = permissionsForRole('packer')
    expect(roleOpensModule('finance', held)).toBe(false)
    expect(roleOpensModule('quickbooks', held)).toBe(false)
    expect(roleOpensModule('shipping', held)).toBe(true)
  })
})
