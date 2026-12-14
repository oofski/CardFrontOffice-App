import { platformErrors, type Db } from '@cfo/db/platform'

/**
 * Keep a short record of each server error (HTTP 5xx) for the admin console.
 *
 * What is kept: the method, the ROUTE PATTERN (never the address, which can
 * carry ids), the status, the error's code and a cleaned message. What is
 * not: bodies, headers, cookies, query strings, who asked. The message is cut
 * to 300 characters and anything that looks like an email address, or like
 * the values Postgres echoes back in a constraint error ("Key (email)=(...)"),
 * is blanked, so a stored error never carries a person's details.
 */
export function cleanErrorMessage(raw: unknown): string {
  const text = String(raw ?? '').replace(/\s+/g, ' ').trim() || 'Unknown error'
  return text
    .replace(/\(([^()]*)\)=\(([^()]*)\)/g, '($1)=(…)')
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '<email>')
    .replace(/\b(bearer|token|password|secret|key)=\S+/gi, '$1=…')
    .slice(0, 300)
}

export async function recordServerError(db: Db, e: { method: string; route: string; status: number; code?: string | null; message: unknown }): Promise<void> {
  try {
    await db.insert(platformErrors).values({
      method: e.method.slice(0, 10),
      route: e.route.slice(0, 200),
      status: e.status,
      code: e.code ? String(e.code).slice(0, 60) : null,
      message: cleanErrorMessage(e.message)
    })
  } catch {
    // The error log must never turn one failure into two (the database may be the thing that is down).
  }
}
