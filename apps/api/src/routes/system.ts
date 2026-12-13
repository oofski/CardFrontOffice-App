import type { FastifyInstance } from 'fastify'
import { sql } from 'drizzle-orm'
import type { Db } from '@cfo/db/platform'
import { MemoryStorage, type Storage } from '../storage'

/** /health for Render and uptime checks, and the in-memory file store's signed links. */
export function registerSystemRoutes(app: FastifyInstance, deps: { db: Db; storage: Storage; version: string; appEnv: string }): void {
  app.get('/health', async (_req, reply) => {
    try {
      await deps.db.execute(sql`select 1`)
      return { ok: true, version: deps.version, env: deps.appEnv }
    } catch {
      return reply.status(503).send({ ok: false, version: deps.version, env: deps.appEnv, error: 'database unreachable' })
    }
  })

  if (deps.storage instanceof MemoryStorage) {
    const mem = deps.storage
    app.get('/api/storage/memory', async (req, reply) => {
      const q = req.query as { key?: string; exp?: string; sig?: string }
      const file = mem.read(String(q.key ?? ''), Number(q.exp), String(q.sig ?? ''))
      if (!file) return reply.status(403).send({ code: 'link_expired', message: 'That link has expired.' })
      reply.header('content-type', file.contentType).header('cache-control', 'private, max-age=60')
      return reply.send(file.body)
    })
  }
}
