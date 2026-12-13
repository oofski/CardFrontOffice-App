import { describe, expect, it } from 'vitest'
import {
  can,
  cheapestPlanFor,
  FEATURE_KEYS,
  FEATURES,
  hasModule,
  limit,
  resolveEntitlements,
  withinLimit,
  type EntitlementInputs,
  type PlanKey
} from '../src'

const ORG = '0193b6a0-0000-7000-8000-000000000001'
const base = (over: Partial<EntitlementInputs> = {}): EntitlementInputs => ({
  orgId: ORG,
  plan: 'break_desk',
  addOns: {},
  overrides: [],
  releaseFlags: [],
  isInternal: false,
  now: new Date('2026-12-13T12:00:00Z'),
  ...over
})

describe('tier matrix', () => {
  const on = (plan: PlanKey, f: Parameters<typeof can>[1]): boolean => can(resolveEntitlements(base({ plan })), f)

  it('gives every plan the break desk', () => {
    for (const plan of ['break_desk', 'solo', 'team', 'enterprise'] as const) {
      expect(on(plan, 'streaming.breaks')).toBe(true)
      expect(on(plan, 'shipping.packingBench')).toBe(true)
      expect(on(plan, 'finance.streamingPnl')).toBe(true)
      expect(on(plan, 'home.showNight')).toBe(true)
    }
  })

  it('starts inventory, POs, sales, QuickBooks and the complete P&L at Solo', () => {
    for (const f of ['inventory.fifo', 'purchasing.orders', 'sales.orders', 'sales.consignment', 'quickbooks.sync', 'finance.completePnl', 'finance.monthClose', 'home.dashboard'] as const) {
      expect(on('break_desk', f)).toBe(false)
      expect(on('solo', f)).toBe(true)
      expect(on('enterprise', f)).toBe(true)
    }
  })

  it('starts the team features at Team', () => {
    for (const f of ['team.sellingDesk', 'team.handoffs', 'people.timeClock', 'people.rolesEditor', 'history.whoDidWhat', 'shipping.crewHandout', 'shipping.sharedBenchAccounts'] as const) {
      expect(on('solo', f)).toBe(false)
      expect(on('team', f)).toBe(true)
    }
  })

  it('keeps supplier shops and corrections for Enterprise', () => {
    expect(on('team', 'supplierShops.buying')).toBe(false)
    expect(on('enterprise', 'supplierShops.buying')).toBe(true)
    expect(on('enterprise', 'corrections.ownerCorrections')).toBe(true)
  })

  it('sets the limits from the plan', () => {
    const l = (plan: PlanKey, k: 'users' | 'stock_locations'): number | null => limit(resolveEntitlements(base({ plan })), k)
    expect(l('break_desk', 'users')).toBe(2)
    expect(l('solo', 'users')).toBe(2)
    expect(l('team', 'users')).toBe(5)
    expect(l('enterprise', 'users')).toBeNull()
    expect(l('solo', 'stock_locations')).toBe(1)
    expect(l('team', 'stock_locations')).toBe(3)
    expect(l('enterprise', 'stock_locations')).toBeNull()
  })

  it('every feature belongs to a real plan list or add-on', () => {
    for (const k of FEATURE_KEYS) {
      const f: { plans: readonly string[]; addOn?: unknown } = FEATURES[k]
      expect(f.plans.length > 0 || f.addOn !== undefined).toBe(true)
    }
  })

  it('names the cheapest plan for upgrade wording', () => {
    expect(cheapestPlanFor('streaming.breaks')).toBe('break_desk')
    expect(cheapestPlanFor('inventory.fifo')).toBe('solo')
    expect(cheapestPlanFor('pricing.soldPrices')).toBeNull()
  })
})

describe('add-ons', () => {
  it('switch on Website only where the plan may buy it', () => {
    expect(can(resolveEntitlements(base({ plan: 'solo', addOns: { website: true } })), 'website.store')).toBe(true)
    expect(can(resolveEntitlements(base({ plan: 'break_desk', addOns: { website: true } })), 'website.store')).toBe(false)
    expect(can(resolveEntitlements(base({ plan: 'enterprise' })), 'website.store')).toBe(true)
    expect(resolveEntitlements(base({ plan: 'solo', addOns: { website: true } })).features['website.store'].source).toBe('add_on')
  })

  it('switch on Pricing on any plan', () => {
    expect(can(resolveEntitlements(base({ plan: 'break_desk', addOns: { pricing: true } })), 'pricing.soldPrices')).toBe(true)
    expect(can(resolveEntitlements(base({ plan: 'enterprise' })), 'pricing.soldPrices')).toBe(false)
  })

  it('add extra users to Team', () => {
    const e = resolveEntitlements(base({ plan: 'team', addOns: { extra_users: 3 } }))
    expect(limit(e, 'users')).toBe(8)
    expect(withinLimit(e, 'users', 8)).toBe(true)
    expect(withinLimit(e, 'users', 9)).toBe(false)
    // Not on Solo: it is a Team add-on.
    expect(limit(resolveEntitlements(base({ plan: 'solo', addOns: { extra_users: 3 } })), 'users')).toBe(2)
  })
})

describe('overrides', () => {
  it('can put a design partner on Team for 60 days', () => {
    const o = { kind: 'plan' as const, plan: 'team' as const, expiresAt: '2027-02-11T00:00:00Z' }
    const e = resolveEntitlements(base({ plan: 'break_desk', overrides: [o] }))
    expect(e.plan).toBe('team')
    expect(e.paidPlan).toBe('break_desk')
    expect(can(e, 'team.sellingDesk')).toBe(true)
    // After it ends, back to what they pay for.
    const later = resolveEntitlements(base({ plan: 'break_desk', overrides: [o], now: new Date('2027-03-01T00:00:00Z') }))
    expect(later.plan).toBe('break_desk')
    expect(can(later, 'team.sellingDesk')).toBe(false)
  })

  it('switch one feature on or off, and stop when revoked', () => {
    const on = resolveEntitlements(base({ overrides: [{ kind: 'feature', key: 'inventory.fifo', enabled: true }] }))
    expect(can(on, 'inventory.fifo')).toBe(true)
    expect(on.features['inventory.fifo'].source).toBe('override')
    expect(hasModule(on, 'inventory')).toBe(true)
    const off = resolveEntitlements(base({ plan: 'team', overrides: [{ kind: 'feature', key: 'team.handoffs', enabled: false }] }))
    expect(can(off, 'team.handoffs')).toBe(false)
    const revoked = resolveEntitlements(base({ overrides: [{ kind: 'feature', key: 'inventory.fifo', enabled: true, revokedAt: '2026-12-01T00:00:00Z' }] }))
    expect(can(revoked, 'inventory.fifo')).toBe(false)
  })

  it('change a limit, including to unlimited', () => {
    expect(limit(resolveEntitlements(base({ overrides: [{ kind: 'limit', key: 'users', limitValue: 10 }] })), 'users')).toBe(10)
    expect(limit(resolveEntitlements(base({ overrides: [{ kind: 'limit', key: 'users', limitValue: null }] })), 'users')).toBeNull()
  })

  it('ignore junk keys rather than crash', () => {
    const e = resolveEntitlements(base({ overrides: [{ kind: 'feature', key: 'no.such', enabled: true }, { kind: 'limit', key: 'nope', limitValue: 3 }] }))
    expect(can(e, 'streaming.breaks')).toBe(true)
  })
})

describe('release switches (last word, regardless of plan)', () => {
  it('off beats the plan', () => {
    const e = resolveEntitlements(base({ plan: 'enterprise', releaseFlags: [{ feature: 'streaming.planner', mode: 'off' }] }))
    expect(can(e, 'streaming.planner')).toBe(false)
  })

  it('internal is on only for our test workspaces', () => {
    const flags = [{ feature: 'inventory.fifo' as const, mode: 'internal' as const }]
    expect(can(resolveEntitlements(base({ releaseFlags: flags, isInternal: true })), 'inventory.fifo')).toBe(true)
    expect(can(resolveEntitlements(base({ plan: 'enterprise', releaseFlags: flags })), 'inventory.fifo')).toBe(false)
  })

  it('allowlist adds named workspaces', () => {
    const flags = [{ feature: 'inventory.fifo' as const, mode: 'allowlist' as const, allowlist: [ORG] }]
    expect(can(resolveEntitlements(base({ releaseFlags: flags })), 'inventory.fifo')).toBe(true)
    expect(can(resolveEntitlements(base({ orgId: 'someone-else', releaseFlags: flags })), 'inventory.fifo')).toBe(false)
  })

  it('everyone is on for every workspace', () => {
    const e = resolveEntitlements(base({ releaseFlags: [{ feature: 'team.sellingDesk', mode: 'everyone' }] }))
    expect(can(e, 'team.sellingDesk')).toBe(true)
  })

  it('beats an override too: the switch is the last word', () => {
    const e = resolveEntitlements(
      base({ overrides: [{ kind: 'feature', key: 'streaming.planner', enabled: true }], releaseFlags: [{ feature: 'streaming.planner', mode: 'off' }] })
    )
    expect(can(e, 'streaming.planner')).toBe(false)
  })
})

describe('modules', () => {
  it('lists only modules with something switched on, in sidebar order', () => {
    const bd = resolveEntitlements(base())
    expect(bd.modules).toEqual(['home', 'streaming', 'shipping', 'finance', 'notes'])
    const ent = resolveEntitlements(base({ plan: 'enterprise' }))
    expect(ent.modules).toContain('supplier_shops')
    expect(ent.modules).not.toContain('pricing')
  })
})
