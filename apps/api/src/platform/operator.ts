import { eq } from 'drizzle-orm'
import { auditLog, sessions, twoFactors, users, type Db } from '@cfo/db/platform'

/**
 * Commands only someone with the server's shell can run (Render → the web
 * service → Shell, or locally): `apps/api/dist/cli.mjs <command> <email>`.
 * Each is written to the audit log with no workspace and no acting user, and
 * ends the person's sessions so the change applies at their next sign-in.
 *
 * - grant-admin: how the very first platform admin is made. The person signs
 *   up like anyone else, then this flips the flag. They must still turn on
 *   two-step before /admin opens.
 * - revoke-admin: the reverse.
 * - reset-two-factor: turns two-step off for someone who is locked out (the
 *   app was set up with an old code, the phone is lost and the backup codes
 *   with it). They sign in with their password and set two-step up again;
 *   a platform admin cannot open /admin until they do.
 */
export const OPERATOR_COMMANDS = ['grant-admin', 'revoke-admin', 'reset-two-factor'] as const
export type OperatorCommand = (typeof OPERATOR_COMMANDS)[number]

export const isOperatorCommand = (v: string | undefined): v is OperatorCommand => !!v && (OPERATOR_COMMANDS as readonly string[]).includes(v)

/** Runs one command and returns what to print. Throws if there is no such account. */
export async function runOperatorCommand(db: Db, cmd: OperatorCommand, emailArg: string): Promise<string> {
  const email = emailArg.trim().toLowerCase()
  const [u] = await db.select({ id: users.id, role: users.role, twoFactorEnabled: users.twoFactorEnabled }).from(users).where(eq(users.email, email)).limit(1)
  if (!u) throw new Error(`No account for ${email}. They must sign up first.`)

  if (cmd === 'reset-two-factor') {
    await db.transaction(async (tx) => {
      await tx.update(users).set({ twoFactorEnabled: false }).where(eq(users.id, u.id))
      await tx.delete(twoFactors).where(eq(twoFactors.userId, u.id))
      await tx.delete(sessions).where(eq(sessions.userId, u.id))
      await tx.insert(auditLog).values({
        orgId: null,
        userId: null,
        action: 'platform.reset-two-factor',
        entity: 'user',
        entityId: u.id,
        before: { twoFactorEnabled: !!u.twoFactorEnabled },
        after: { twoFactorEnabled: false }
      })
    })
    return `Two-step verification is off for ${email}. Their sessions were ended. They sign in with their password and set it up again.`
  }

  const role = cmd === 'grant-admin' ? 'admin' : 'user'
  await db.transaction(async (tx) => {
    await tx.update(users).set({ role }).where(eq(users.id, u.id))
    await tx.delete(sessions).where(eq(sessions.userId, u.id))
    await tx.insert(auditLog).values({ orgId: null, userId: null, action: `platform.${cmd}`, entity: 'user', entityId: u.id, before: { role: u.role }, after: { role } })
  })
  return `${email} is now ${role === 'admin' ? 'a platform admin' : 'an ordinary user'}. Their sessions were ended.`
}
