import { appDatabaseUrl, createDb, createPool } from '@cfo/db/platform'
import { isOperatorCommand, OPERATOR_COMMANDS, runOperatorCommand } from '../platform/operator'

/**
 * Operator commands, run on the server's shell (Render → the web service →
 * Shell) or locally:
 *
 *   node apps/api/dist/cli.mjs grant-admin someone@example.test
 *   node apps/api/dist/cli.mjs revoke-admin someone@example.test
 *   node apps/api/dist/cli.mjs reset-two-factor someone@example.test
 *
 * What each does is in platform/operator.ts.
 */
async function main(): Promise<void> {
  const [cmd, emailArg] = process.argv.slice(2)
  if (!isOperatorCommand(cmd) || !emailArg) {
    console.error(`Usage: cli.mjs ${OPERATOR_COMMANDS.join('|')} <email>`)
    process.exit(2)
  }
  const pool = createPool(appDatabaseUrl(), 1)
  try {
    console.log(await runOperatorCommand(createDb(pool), cmd, emailArg))
  } catch (e) {
    console.error(e instanceof Error ? e.message : e)
    process.exitCode = 1
  } finally {
    await pool.end()
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
