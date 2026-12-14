import { appDatabaseUrl, createDb, createPool } from '@cfo/db/platform'
import { createAuth } from './auth'
import { buildApp } from './app'
import { loadConfig } from './config'
import { createMailer } from './mail'
import { createStorage, S3Storage } from './storage'

async function main(): Promise<void> {
  const config = loadConfig()
  // The app connects as app_user: it cannot bypass row-level security.
  const pool = createPool(appDatabaseUrl())
  const db = createDb(pool)
  const mailer = createMailer(config)
  const storage = createStorage(config)
  if (config.APP_ENV === 'local' && storage instanceof S3Storage) await storage.ensureBucket()
  const auth = createAuth({ db, mailer, baseURL: config.BETTER_AUTH_URL, secret: config.BETTER_AUTH_SECRET, production: config.NODE_ENV === 'production' })
  const version = process.env.RENDER_GIT_COMMIT?.slice(0, 7) ?? process.env.npm_package_version ?? 'dev'
  const app = await buildApp({ config, db, auth, mailer, storage, version })
  const close = async (): Promise<void> => {
    await app.close()
    await pool.end()
    process.exit(0)
  }
  process.on('SIGTERM', close)
  process.on('SIGINT', close)
  await app.listen({ port: config.PORT, host: config.HOST })
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
