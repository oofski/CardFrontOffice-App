import { describe, expect, it } from 'vitest'
import { CLIENT_STAGE_LABELS, CLIENT_STAGES, isClientStage, normalizeTag, REVENUE_STATUSES } from '../src/clients'

describe('client stages', () => {
  it('has a label for every stage and recognises only real ones', () => {
    for (const s of CLIENT_STAGES) expect(CLIENT_STAGE_LABELS[s]).toBeTruthy()
    expect(isClientStage('at_risk')).toBe(true)
    expect(isClientStage('happy')).toBe(false)
    expect(isClientStage(undefined)).toBe(false)
  })

  it('counts only active and past-due subscriptions as revenue, never trials', () => {
    expect([...REVENUE_STATUSES].sort()).toEqual(['active', 'past_due'])
  })
})

describe('normalizeTag', () => {
  it('lower-cases and turns spaces into hyphens', () => {
    expect(normalizeTag('  Card Show ')).toBe('card-show')
    expect(normalizeTag('VIP')).toBe('vip')
  })

  it('refuses anything else', () => {
    expect(normalizeTag('')).toBeNull()
    expect(normalizeTag('no/slashes')).toBeNull()
    expect(normalizeTag('-leading')).toBeNull()
    expect(normalizeTag('x'.repeat(31))).toBeNull()
  })
})
