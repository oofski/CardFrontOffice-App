import { describe, expect, it } from 'vitest'
import { applyBasisPoints, centsToDecimalString, formatCents, isCents, parseMoneyToCents, splitCents } from '../src/money'

describe('money is integer cents', () => {
  it('parses what people type', () => {
    expect(parseMoneyToCents('12')).toBe(1200)
    expect(parseMoneyToCents('12.5')).toBe(1250)
    expect(parseMoneyToCents('$1,234.56')).toBe(123456)
    expect(parseMoneyToCents('-3.10')).toBe(-310)
    expect(parseMoneyToCents('.99')).toBe(99)
    expect(parseMoneyToCents('0.1')).toBe(10)
  })

  it('refuses amounts it would have to guess at', () => {
    expect(parseMoneyToCents('1.239')).toBeNull()
    expect(parseMoneyToCents('abc')).toBeNull()
    expect(parseMoneyToCents('')).toBeNull()
    expect(parseMoneyToCents('1e5')).toBeNull()
  })

  it('never produces a float', () => {
    // 0.1 + 0.2 is the classic; in cents it is exact.
    const a = parseMoneyToCents('0.10')!
    const b = parseMoneyToCents('0.20')!
    expect(a + b).toBe(30)
    expect(isCents(a + b)).toBe(true)
    expect(isCents(0.5)).toBe(false)
  })

  it('formats for people and for files', () => {
    expect(formatCents(123450)).toBe('$1,234.50')
    expect(formatCents(-5)).toBe('-$0.05')
    expect(centsToDecimalString(123450)).toBe('1234.50')
    expect(centsToDecimalString(-5)).toBe('-0.05')
  })

  it('applies a rate with explicit rounding', () => {
    expect(applyBasisPoints(10000, 290)).toBe(290) // 2.9% of $100
    expect(applyBasisPoints(1999, 290)).toBe(58) // 57.971 -> 58
    expect(applyBasisPoints(-1999, 290)).toBe(-58)
    expect(applyBasisPoints(50, 100)).toBe(1) // 0.5 rounds away from zero
  })

  it('splits so the parts add back up exactly', () => {
    expect(splitCents(100, 3)).toEqual([34, 33, 33])
    expect(splitCents(-100, 3)).toEqual([-34, -33, -33])
    const parts = splitCents(123457, 7)
    expect(parts.reduce((a, b) => a + b, 0)).toBe(123457)
  })
})
