import type { FastifyInstance } from 'fastify'
import type { Auth } from '../auth'
import { readSession } from '../platform/session'
import type { Db } from '@cfo/db/platform'

/**
 * Better Auth's HTTP endpoints, behind an allowlist.
 *
 * Only the endpoints the web app actually calls are reachable. Everything else
 * Better Auth can do (create organizations, invite, change roles, impersonate,
 * set user roles, ban) is reachable only from our own routes, server-side,
 * after our checks. A new client feature that needs another endpoint adds it
 * here on purpose.
 */
export const AUTH_PATHS: ReadonlyArray<string | RegExp> = [
  '/sign-up/email',
  '/sign-in/email',
  '/sign-in/magic-link',
  '/magic-link/verify',
  '/sign-out',
  '/get-session',
  '/request-password-reset',
  /^\/reset-password(\/[A-Za-z0-9_-]+)?$/,
  '/change-password',
  '/update-user',
  '/list-sessions',
  '/revoke-other-sessions',
  '/two-factor/enable',
  '/two-factor/disable',
  '/two-factor/get-totp-uri',
  '/two-factor/verify-totp',
  '/two-factor/verify-backup-code',
  '/two-factor/generate-backup-codes',
  '/two-factor/send-otp',
  '/two-factor/verify-otp',
  '/ok',
  '/error'
]

/** What a support-access visit may not touch: the customer's password, two-step and sessions. */
const BLOCKED_DURING_SUPPORT: ReadonlyArray<string | RegExp> = [
  '/change-password',
  '/update-user',
  '/revoke-other-sessions',
  /^\/two-factor\//
]

const matches = (list: ReadonlyArray<string | RegExp>, path: string): boolean =>
  list.some((p) => (typeof p === 'string' ? p === path : p.test(path)))

export function registerAuthRoutes(app: FastifyInstance, deps: { auth: Auth; db: Db; baseURL: string }): void {
  app.route({
    method: ['GET', 'POST'],
    url: '/api/auth/*',
    handler: async (req, reply) => {
      const url = new URL(req.url, deps.baseURL)
      const path = url.pathname.replace(/^\/api\/auth/, '') || '/'
      if (!matches(AUTH_PATHS, path)) return reply.status(404).send({ code: 'not_found', message: 'Not found.' })
      if (matches(BLOCKED_DURING_SUPPORT, path)) {
        const s = await readSession(deps, req)
        if (s?.support) {
          return reply.status(403).send({ code: 'in_support_access', message: 'Support access cannot change passwords, two-step or sessions.' })
        }
      }
      const headers = new Headers()
      for (const [k, v] of Object.entries(req.headers)) {
        // The body is re-serialised below, so its original length no longer applies.
        if (v === undefined || k === 'content-length' || k === 'transfer-encoding') continue
        if (Array.isArray(v)) for (const x of v) headers.append(k, x)
        else headers.set(k, String(v))
      }
      const body = req.method === 'GET' || req.body === undefined ? undefined : JSON.stringify(req.body)
      const response = await deps.auth.handler(new Request(url.toString(), { method: req.method, headers, ...(body ? { body } : {}) }))
      reply.status(response.status)
      response.headers.forEach((value, key) => {
        if (key.toLowerCase() === 'set-cookie') return
        reply.header(key, value)
      })
      const cookies = response.headers.getSetCookie()
      if (cookies.length) reply.header('set-cookie', cookies)
      const text = await response.text()
      return reply.send(text.length ? text : null)
    }
  })
}
