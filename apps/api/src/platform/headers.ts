import type { FastifyReply, FastifyRequest } from 'fastify'

/** Fastify's incoming headers as a Fetch Headers object, which Better Auth expects. */
export function toHeaders(req: FastifyRequest): Headers {
  const h = new Headers()
  for (const [k, v] of Object.entries(req.headers)) {
    if (v === undefined) continue
    if (Array.isArray(v)) for (const x of v) h.append(k, x)
    else h.set(k, String(v))
  }
  return h
}

/** Copy Set-Cookie (and only that) from a Better Auth call onto our reply. */
export function forwardCookies(from: Headers, reply: FastifyReply): void {
  const cookies = typeof from.getSetCookie === 'function' ? from.getSetCookie() : []
  if (cookies.length) reply.header('set-cookie', cookies)
}
