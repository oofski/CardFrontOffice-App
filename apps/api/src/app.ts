import fs from 'node:fs'
import path from 'node:path'
import Fastify, { type FastifyInstance } from 'fastify'
import multipart from '@fastify/multipart'
import fastifyStatic from '@fastify/static'
import type { Db } from '@cfo/db/platform'
import type { Auth } from './auth'
import type { Config } from './config'
import type { Mailer } from './mail'
import { HttpError } from './platform/errors'
import { recordServerError } from './platform/errorLog'
import { createOrgRouter, type RegisteredOrgRoute } from './platform/orgRoute'
import type { Storage } from './storage'
import { registerAuthRoutes } from './routes/auth'
import { registerWorkspaceRoutes } from './routes/workspaces'
import { registerContextRoutes } from './routes/org/context'
import { registerSettingsRoutes } from './routes/org/settings'
import { registerMemberRoutes } from './routes/org/members'
import { registerRoleRoutes } from './routes/org/roles'
import { registerHistoryRoutes } from './routes/org/history'
import { registerAdminRoutes } from './routes/admin'
import { registerSystemRoutes } from './routes/system'
import { registerModuleRoutes } from './modules'

export interface AppDeps {
  config: Config
  db: Db
  auth: Auth
  mailer: Mailer
  storage: Storage
  version: string
  /** false silences the request log (the seed, tests). */
  log?: boolean
}

declare module 'fastify' {
  interface FastifyInstance {
    orgRoutes: RegisteredOrgRoute[]
  }
}

/** Writes must carry this header. A cross-site form cannot set it, so it is our CSRF check for non-auth routes. */
export const CSRF_HEADER = 'x-cfo-request'

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { config } = deps
  const production = config.NODE_ENV === 'production'
  const app = Fastify({
    logger: config.NODE_ENV === 'test' || deps.log === false ? false : { level: production ? 'info' : 'debug', redact: ['req.headers.cookie', 'req.headers.authorization'] },
    trustProxy: true,
    bodyLimit: 1024 * 1024
  })

  await app.register(multipart, { limits: { fileSize: 5 * 1024 * 1024, files: 1 } })

  app.addHook('onRequest', async (req, reply) => {
    reply.header('x-content-type-options', 'nosniff')
    reply.header('referrer-policy', 'strict-origin-when-cross-origin')
    reply.header('x-frame-options', 'DENY')
    const isWrite = req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS'
    if (isWrite && req.url.startsWith('/api/') && !req.url.startsWith('/api/auth/') && req.headers[CSRF_HEADER] !== '1') {
      return reply.status(403).send({ code: 'csrf', message: 'Missing request header.' })
    }
  })

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) {
      if (err.status >= 500) void recordServerError(deps.db, { method: req.method, route: req.routeOptions?.url ?? 'unknown', status: err.status, code: err.code, message: err.message })
      return reply.status(err.status).send({ code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) })
    }
    const e = err as { statusCode?: number; code?: string; message?: string }
    if (e.statusCode && e.statusCode < 500) {
      return reply.status(e.statusCode).send({ code: e.code ?? 'bad_request', message: e.message ?? 'Bad request.' })
    }
    req.log.error(err)
    const status = e.statusCode && e.statusCode >= 500 ? e.statusCode : 500
    void recordServerError(deps.db, { method: req.method, route: req.routeOptions?.url ?? 'unknown', status, code: e.code ?? null, message: e.message })
    return reply.status(status).send({ code: 'server_error', message: 'Something went wrong on our side. Try again; if it keeps happening, tell us.' })
  })

  registerSystemRoutes(app, { db: deps.db, storage: deps.storage, version: deps.version, appEnv: config.APP_ENV })
  registerAuthRoutes(app, { auth: deps.auth, db: deps.db, baseURL: config.BETTER_AUTH_URL })
  registerWorkspaceRoutes(app, { db: deps.db, auth: deps.auth })
  registerAdminRoutes(app, {
    db: deps.db,
    auth: deps.auth,
    mailer: deps.mailer,
    baseURL: config.BETTER_AUTH_URL,
    appEnv: config.APP_ENV,
    platformTimeZone: config.PLATFORM_TIME_ZONE,
    requireTwoFactor: config.requireTwoFactor,
    version: deps.version
  })

  // Every workspace route, platform and module alike, goes through the org router.
  const org = createOrgRouter(app, { db: deps.db, auth: deps.auth, production, requireTwoFactor: config.requireTwoFactor })
  registerContextRoutes(org)
  registerSettingsRoutes(org, { storage: deps.storage })
  registerMemberRoutes(org, { mailer: deps.mailer, baseURL: config.BETTER_AUTH_URL })
  registerRoleRoutes(org)
  registerHistoryRoutes(org)
  registerModuleRoutes(org, { storage: deps.storage })
  app.decorate('orgRoutes', org.registry)

  app.all('/api/*', async (_req, reply) => reply.status(404).send({ code: 'not_found', message: 'Not found.' }))

  // The built web app, with every unknown path answered by index.html for the client router.
  const webDist = config.WEB_DIST ?? path.resolve(process.cwd(), 'apps/web/dist')
  if (fs.existsSync(path.join(webDist, 'index.html'))) {
    await app.register(fastifyStatic, { root: webDist, wildcard: false, index: false })
    const indexHtml = fs.readFileSync(path.join(webDist, 'index.html'))
    app.setNotFoundHandler((req, reply) => {
      if (req.method !== 'GET') return reply.status(404).send({ code: 'not_found', message: 'Not found.' })
      const rel = decodeURIComponent(req.url.split('?')[0] ?? '/').replace(/^\/+/, '')
      const file = path.join(webDist, rel)
      if (rel && file.startsWith(webDist) && fs.existsSync(file) && fs.statSync(file).isFile()) {
        if (rel.startsWith('assets/')) reply.header('cache-control', 'public, max-age=31536000, immutable')
        return reply.sendFile(rel)
      }
      reply.header('cache-control', 'no-cache')
      return reply.type('text/html').send(indexHtml)
    })
  }

  return app
}
