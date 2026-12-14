import { describe, expect, it } from 'vitest'
import { mayCreateWorkspace, normalizeWorkspaceCode, workspaceCodeFromName, workspaceCodeOf, workspaceCodeProblem, workspaceTitle } from '../../packages/domain/src'

describe('workspace code', () => {
  it('takes initials from a name, skipping filler words', () => {
    expect(workspaceCodeFromName('Demo Breaks')).toBe('DB')
    expect(workspaceCodeFromName('The Sample Wholesale Co')).toBe('SW')
    expect(workspaceCodeFromName('Sample & Sons Card Shop LLC')).toBe('SSCS')
    expect(workspaceCodeFromName('Cardhouse')).toBe('CAR')
    expect(workspaceCodeFromName('a')).toBe('AW')
  })
  it('normalizes and validates what a person types', () => {
    expect(normalizeWorkspaceCode(' d-b ')).toBe('DB')
    expect(workspaceCodeProblem('DB')).toBeNull()
    expect(workspaceCodeProblem('D')).not.toBeNull()
    expect(workspaceCodeProblem('TOOLONGX')).not.toBeNull()
  })
  it('uses the stored code, else the name', () => {
    expect(workspaceCodeOf({ name: 'Demo Breaks', shortCode: 'DMO' })).toBe('DMO')
    expect(workspaceCodeOf({ name: 'Demo Breaks', shortCode: null })).toBe('DB')
    expect(workspaceTitle('DB')).toBe('Card Front Office - DB')
  })
  it('only owners, admins and new sign-ups may create workspaces', () => {
    expect(mayCreateWorkspace({ isPlatformAdmin: false, roles: [] })).toBe(true)
    expect(mayCreateWorkspace({ isPlatformAdmin: false, roles: ['owner', 'sales'] })).toBe(true)
    expect(mayCreateWorkspace({ isPlatformAdmin: false, roles: ['sales'] })).toBe(false)
    expect(mayCreateWorkspace({ isPlatformAdmin: false, roles: ['admin', 'packer'] })).toBe(false)
    expect(mayCreateWorkspace({ isPlatformAdmin: true, roles: ['packer'] })).toBe(true)
  })
})
