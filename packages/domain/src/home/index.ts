/** Home: pure logic shared by the API and the screens. Every export is prefixed home/HOME_ so modules never collide. */
export * from './tasks'
export * from './inbox'
export * from './brief'

/**
 * Roles that get the FLOOR home rather than the office home. By role, not by
 * permission, as in RM: a packer with one extra permission is still a packer,
 * and the floor's page answers a different question from the office's.
 */
export const HOME_FLOOR_ROLES: readonly string[] = ['packer']

export function homeBoardFor(role: string): 'floor' | 'office' {
  return HOME_FLOOR_ROLES.includes(role) ? 'floor' : 'office'
}
