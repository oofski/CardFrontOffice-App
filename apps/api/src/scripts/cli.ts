import { eq } from 'drizzle-orm'
import { appDatabaseUrl, auditLog, createDb, createPool, sessions, users } from '@cfo/db/platform'

/**
 * Operator commands, run on the server's shell (Render → the web service →
 * Shell) or locally:
 *
 *   node apps/api/dist/cli.mjs grant-admin someone@example.test
 *   node apps/api/dist/cli.mjs revoke-admin someone@example.test
 *
 * grant-admin is how the very first platform admin is made: the person signs
 * up in the app like anyone else, then this flips the flag. They must still
 * turn on two-step before /admin opens. Both commands are written to the audit
 * log with no workspace and no acting user, and end the person's sessions so
 * the change applies at their next sign-in.
 */
async function main(): Promise<void> {
  const [cmd, emailArg] = process.argv.slice(2)
  if ((cmd !== 'grant-admin' && cmd !== 'revoke-admin') || !emailArg) {
    console.error('Usage: cli.mjs grant-admin|revoke-admin <email>')
    process.exit(2)
  }
  const email = emailArg.trim().toLowerCase()
  const pool = createPool(appDatabaseUrl(), 1)
  const db = createDb(pool)
  try {
    const [u] = await db.select({ id: users.id, role: users.role }).from(users).where(eq(users.email, email)).limit(1)
    if (!u) {
      console.error(`No account for ${email}. They must sign up first.`)
      process.exitCode = 1
      return
    }
    const role = cmd === 'grant-admin' ? 'admin' : 'user'
    await db.transaction(async (tx) => {
      await tx.update(users).set({ role }).where(eq(users.id, u.id))
      await tx.delete(sessions).where(eq(sessions.userId, u.id))
      await tx.insert(auditLog).values({ orgId: null, userId: null, action: `platform.${cmd}`, entity: 'user', entityId: u.id, before: { role: u.role }, after: { role } })
    })
    console.log(`${email} is now ${role === 'admin' ? 'a platform admin' : 'an ordinary user'}. Their sessions were ended.`)
  } finally {
    await pool.end()
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
