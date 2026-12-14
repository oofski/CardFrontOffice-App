/**
 * PLATFORM-ONLY: the raw database handle and connection helpers.
 *
 * Module routes may not import this file (eslint.config.js enforces it). The
 * only code that holds a Db is the platform layer: auth, the workspace
 * middleware that calls withOrg, the admin console, migrations and the seed.
 */
export { createDb, createPool, appDatabaseUrl, ownerDatabaseUrl, type Db, type Schema } from './client'
export * from './withOrg'
export * from './numbers'
export * from './schema'
export * from './queues'
export * from './platformStats'
