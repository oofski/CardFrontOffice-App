import { describe, expect, it } from 'vitest'
import {
  contactAliasesAfterRename,
  contactCombine,
  contactDefaultCombinePicks,
  contactMatches,
  contactParseAddress,
  contactParseGrid,
  contactParseSheet,
  contactSplitPhones,
  type ContactFold
} from '../../packages/domain/src/contacts'

const fold = (over: Partial<ContactFold> & { id: string; name: string }): ContactFold => ({
  email: null,
  phone: null,
  mobile: null,
  terms: 'Due on receipt',
  location: null,
  className: null,
  message: null,
  notes: null,
  filedUnder: null,
  bill: null,
  ship: null,
  isCustomer: true,
  isSupplier: false,
  taxExempt: false,
  taxExemptId: null,
  alsoKnownAs: [],
  ...over
})

describe('contacts: search', () => {
  it('matches words in any order, punctuation ignored, and old names', () => {
    const c = { name: "O'Rourke, Sam", email: 'sam@example.test', phone: '(555) 010-0100', alsoKnownAs: ['Demo Breaks'] }
    expect(contactMatches('sam orourke', c)).toBe(true)
    expect(contactMatches('demo breaks', c)).toBe(true)
    expect(contactMatches('sam@example', c)).toBe(true)
    expect(contactMatches('555 010', c)).toBe(true)
    expect(contactMatches('pat', c)).toBe(false)
  })

  it('keeps the old name when a contact is renamed', () => {
    expect(contactAliasesAfterRename('Sam', 'Sam Demo', [])).toEqual(['Sam'])
    expect(contactAliasesAfterRename('Sam', 'SAM', [])).toEqual([])
  })
})

describe('contacts: combine', () => {
  it('keeps every detail: picked values in place, the rest in the notes', () => {
    const a = fold({ id: 'a', name: 'Demo Breaks', email: 'one@example.test', phone: '555-010-0100' })
    const b = fold({ id: 'b', name: 'Demo Breaks LLC', email: 'two@example.test', terms: 'Net 30', isSupplier: true, notes: 'Pays by check' })
    const picks = contactDefaultCombinePicks([a, b], 'a')
    expect(picks.fields.terms).toBe('b')
    const r = contactCombine([a, b], picks, { leftoversToNotes: true })
    expect(r.name).toBe('Demo Breaks')
    expect(r.email).toBe('one@example.test')
    expect(r.terms).toBe('Net 30')
    expect(r.isSupplier).toBe(true)
    expect(r.alsoKnownAs).toEqual(['Demo Breaks LLC'])
    expect(r.notes).toContain('Pays by check')
    expect(r.notes).toContain('Also emailed at two@example.test')
  })
})

describe('contacts: spreadsheet import', () => {
  it('reads a report with a title above the header and quoted multi-line addresses', () => {
    const csv = [
      'Sample Wholesale',
      'Customer Contact List',
      '',
      'Customer full name,Phone numbers,Email,Full name,Bill address,Ship address',
      '"Pat Demo (DB-01) Demo Breaks",Phone:(555) 010-0100 Mobile:(555) 010-0199,pat@example.test,Pat Demo,"12 Elm St',
      'Springfield IL 62701",',
      'Only A Name,,,,,'
    ].join('\n')
    const sheet = contactParseSheet(contactParseGrid(csv))
    expect(sheet.error).toBeNull()
    expect(sheet.contacts).toHaveLength(1)
    const c = sheet.contacts[0]!
    expect(c.name).toBe('Pat Demo (DB-01) Demo Breaks')
    expect(c.phone).toBe('(555) 010-0100')
    expect(c.mobile).toBe('(555) 010-0199')
    expect(c.bill).toMatchObject({ line1: '12 Elm St', city: 'Springfield', region: 'IL', postalCode: '62701' })
    expect(sheet.skipped.map((s) => s.label)).toEqual(['Only A Name'])
  })

  it('reads a supplier sheet with address parts in their own columns', () => {
    const csv = 'Vendor,Street,City,State,ZIP\nSample Wholesale,1 Main St,Springfield,Illinois,2701\n'
    const sheet = contactParseSheet(contactParseGrid(csv), 'suppliers')
    expect(sheet.contacts[0]?.bill).toMatchObject({ line1: '1 Main St', region: 'IL', postalCode: '02701' })
  })

  it('never guesses a city it cannot place', () => {
    const r = contactParseAddress('12 Elm St, Suite 4 Springfield IL 62701')
    expect(r.address?.city).toBeNull()
    expect(r.warnings.length).toBe(1)
    expect(contactSplitPhones('555 010 0100').phone).toBe('555 010 0100')
  })
})
