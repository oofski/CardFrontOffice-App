/**
 * THE WORKSPACE CODE: the short abbreviation a workspace goes by inside the
 * product, shown as "Card Front Office - DB" for Demo Breaks. Two to six
 * capital letters or digits. Chosen when the workspace is made (or taken from
 * the name's initials) and changeable in Settings.
 */

export const PRODUCT_NAME = 'Card Front Office'

const CODE_RE = /^[A-Z0-9]{2,6}$/

/** Words that add nothing to an abbreviation ("The Card Shop LLC" -> "CS"). */
const FILLER = new Set(['THE', 'AND', 'OF', 'LLC', 'INC', 'LTD', 'CO', 'CORP', 'COMPANY', '&'])

/** A code from a name: the initials of its words, or its first letters for a one-word name. */
export function workspaceCodeFromName(name: string): string {
  const words = name
    .toUpperCase()
    .replace(/[^A-Z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
  const meaningful = words.filter((w) => !FILLER.has(w))
  const use = meaningful.length ? meaningful : words
  let code = use.length >= 2 ? use.map((w) => w[0]).join('') : (use[0] ?? '').slice(0, 3)
  code = code.slice(0, 6)
  if (code.length < 2) code = (code + 'WS').slice(0, 2)
  return code
}

/** Tidy what a person typed: capitals, no spaces or punctuation. */
export function normalizeWorkspaceCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '')
}

/** Why a code cannot be used, or null if it can. */
export function workspaceCodeProblem(code: string): string | null {
  if (!CODE_RE.test(code)) return 'Use 2 to 6 letters or digits, like DB.'
  return null
}

/** The stored code, or one made from the name when none was ever set. */
export function workspaceCodeOf(org: { name: string; shortCode?: string | null }): string {
  return org.shortCode && CODE_RE.test(org.shortCode) ? org.shortCode : workspaceCodeFromName(org.name)
}

/** "Card Front Office - DB": the product's name inside one workspace. */
export function workspaceTitle(code: string): string {
  return `${PRODUCT_NAME} - ${code}`
}

/**
 * May this person make a new workspace? Platform admins and people who own a
 * workspace may; so may someone with no workspace yet (a new sign-up). A person
 * who only JOINED other people's workspaces may not: their account belongs to
 * that business, and a new workspace is its owner's decision.
 */
export function mayCreateWorkspace(input: { isPlatformAdmin: boolean; roles: readonly string[] }): boolean {
  if (input.isPlatformAdmin) return true
  if (!input.roles.length) return true
  return input.roles.includes('owner')
}
