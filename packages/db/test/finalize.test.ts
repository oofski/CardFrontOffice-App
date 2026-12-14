import { describe, expect, it } from 'vitest'
import { unsafeAppRole } from '../src/scripts/finalize'

const safe = { rolsuper: false, rolbypassrls: false, rolcreatedb: false, rolcreaterole: false, rolcanlogin: true }

describe('the app role check', () => {
  it('passes a role that can only log in', () => {
    expect(unsafeAppRole(safe)).toEqual([])
    expect(unsafeAppRole({ ...safe, rolcanlogin: false })).toEqual([])
  })

  it('names everything that would let the app see past row-level security or make roles', () => {
    expect(unsafeAppRole({ ...safe, rolsuper: true })).toEqual(['SUPERUSER'])
    expect(unsafeAppRole({ ...safe, rolbypassrls: true })).toEqual(['BYPASSRLS'])
    expect(unsafeAppRole({ ...safe, rolcreaterole: true, rolcreatedb: true })).toEqual(['CREATEROLE', 'CREATEDB'])
  })
})
