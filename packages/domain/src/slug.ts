/**
 * Workspace short names: the part of the address after the domain,
 * app.cardfrontoffice.com/<slug>/inventory.
 *
 * Lowercase letters, digits and single hyphens, 3 to 40 characters, starting
 * with a letter. Some words are reserved because the app already uses them as
 * top-level paths; a workspace called "admin" would be unreachable.
 */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  'admin', 'api', 'app', 'assets', 'auth', 'account', 'accept-invite', 'billing', 'dev', 'docs',
  'health', 'help', 'login', 'logout', 'new', 'new-workspace', 'settings', 'sign-in', 'sign-up',
  'signin', 'signup', 'static', 'status', 'support', 'two-factor', 'welcome', 'www', 'reset-password',
  'forgot-password', 'magic-link', 'manifest', 'sw', 'favicon', 'robots', 'staging', 'card-front-office'
])

const SLUG = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/

/** Why this short name cannot be used, or null if it can. */
export function slugProblem(slug: string): string | null {
  if (typeof slug !== 'string' || slug.length < 3) return 'Use at least 3 characters.'
  if (slug.length > 40) return 'Use 40 characters or fewer.'
  if (!SLUG.test(slug)) return 'Use lowercase letters, numbers and single hyphens, starting with a letter.'
  if (RESERVED_SLUGS.has(slug)) return 'That name is reserved. Try another.'
  return null
}

/** A suggested short name from a business name: "Acme Breaks, LLC" -> "acme-breaks-llc". */
export function suggestSlug(name: string): string {
  const s = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/^[0-9-]+/, '')
    .slice(0, 40)
    .replace(/-+$/g, '')
  return s
}
