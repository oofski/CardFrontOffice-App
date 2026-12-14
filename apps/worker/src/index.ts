import { PgBoss } from 'pg-boss'
import { appDatabaseUrl, createDb, createPool, PGBOSS_SCHEMA, purgeOldErrors, QUEUES, recordPlatformDay, type OrgJob } from '@cfo/db/platform'
import { expireSupportSessions, notesRecount, purgeOldInvitations } from './jobs'

/**
 * The background worker: imports, emails, syncing and nightly tasks, on a job
 * queue inside Postgres (pg-boss), so there is no Redis to run.
 *
 * Connects as app_user like the API. The queue's tables were created by the
 * migrate step, so this process never runs DDL (migrate/createSchema off).
 */
async function main(): Promise<void> {
  const url = appDatabaseUrl()
  const pool = createPool(url, 5)
  const db = createDb(pool)
  const boss = new PgBoss({ connectionString: url, schema: PGBOSS_SCHEMA, migrate: false, createSchema: false, max: 5 })
  boss.on('error', (e) => console.error('[worker] pg-boss error', e))
  await boss.start()

  await boss.work(QUEUES.supportExpire, async () => {
    const n = await expireSupportSessions(db)
    if (n) console.log(`[worker] ended ${n} expired support visit(s)`)
  })
  await boss.work(QUEUES.invitationsPurge, async () => {
    const n = await purgeOldInvitations(db)
    if (n) console.log(`[worker] purged ${n} old invitation(s)`)
  })
  // The CEO dashboard's charts: today's figures, every hour, in the platform's zone.
  const platformTimeZone = process.env.PLATFORM_TIME_ZONE || 'America/Chicago'
  await boss.work(QUEUES.platformHourly, async () => {
    await recordPlatformDay(db, platformTimeZone)
    const n = await purgeOldErrors(db)
    if (n) console.log(`[worker] deleted ${n} error record(s) older than 30 days`)
  })
  const recount = notesRecount(db)
  await boss.work<OrgJob>(QUEUES.notesRecount, async (jobs) => {
    for (const job of jobs) await recount(job.data)
  })

  await boss.schedule(QUEUES.supportExpire, '* * * * *')
  await boss.schedule(QUEUES.invitationsPurge, '17 9 * * *')
  await boss.schedule(QUEUES.platformHourly, '7 * * * *')
  console.log('[worker] running')

  const stop = async (): Promise<void> => {
    await boss.stop({ graceful: true })
    await pool.end()
    process.exit(0)
  }
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
}

main().catch((e) => {
  console.error('[worker] failed to start', e)
  process.exit(1)
})
