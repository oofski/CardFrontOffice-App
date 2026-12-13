import { describe, expect, it } from 'vitest'
import { formatSeriesNumber, isSeriesKey, validateSeriesStart } from '../src/numbering'
import { isUuidV7, newId } from '../src/ids'
import { slugProblem, suggestSlug } from '../src/slug'

describe('document numbers', () => {
  it('prints with prefix and padding, widening past it', () => {
    expect(formatSeriesNumber('sales_order', 1042)).toBe('SO-1042')
    expect(formatSeriesNumber('purchase_order', 7)).toBe('PO-0007')
    expect(formatSeriesNumber('sales_order', 123456)).toBe('SO-123456')
    expect(formatSeriesNumber('invoice', 1043)).toBe('1043')
  })

  it('only lets a start move forward, and says why', () => {
    const state = { series: 'sales_order' as const, next: 1043, issued: 1042 }
    expect(validateSeriesStart(state, 1043)).toBeNull()
    expect(validateSeriesStart(state, 5000)).toBeNull()
    expect(validateSeriesStart(state, 1000)).toMatch(/SO-1042 has already been issued.*SO-1043/)
    expect(validateSeriesStart(state, 1.5)).toMatch(/whole number/)
    expect(validateSeriesStart({ series: 'invoice', next: 1, issued: 0 }, 0)).toMatch(/at least 1/)
  })

  it('knows its series', () => {
    expect(isSeriesKey('note')).toBe(true)
    expect(isSeriesKey('toString')).toBe(false)
  })
})

describe('ids', () => {
  it('mints sortable v7 ids', () => {
    const a = newId()
    const b = newId()
    expect(isUuidV7(a)).toBe(true)
    expect(a < b || a.slice(0, 13) === b.slice(0, 13)).toBe(true)
  })
})

describe('workspace short names', () => {
  it('suggests from a business name', () => {
    expect(suggestSlug('Acme Breaks, LLC')).toBe('acme-breaks-llc')
    expect(suggestSlug('Café & Cards')).toBe('cafe-and-cards')
    expect(suggestSlug('99 Problems Breaks')).toBe('problems-breaks')
  })

  it('refuses reserved and malformed names', () => {
    expect(slugProblem('admin')).toMatch(/reserved/)
    expect(slugProblem('ab')).toMatch(/at least 3/)
    expect(slugProblem('Acme')).toMatch(/lowercase/)
    expect(slugProblem('acme--breaks')).toMatch(/lowercase/)
    expect(slugProblem('demo-breaks')).toBeNull()
  })
})
