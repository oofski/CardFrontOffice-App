import { runMigrations } from '../../packages/db/src/scripts/migrate'
import { APP_DB_PASSWORD, recreateDatabase, TEST_DB_NAME, testOwnerUrl } from './db'

/** Once per integration run: a fresh database, migrated, with app_user. */
export default async function setup(): Promise<void> {
  await recreateDatabase(TEST_DB_NAME)
  await runMigrations(testOwnerUrl(), { appPassword: APP_DB_PASSWORD, quiet: true })
}
