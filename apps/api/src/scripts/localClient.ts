import type { FastifyInstance, InjectOptions } from 'fastify'
import { CSRF_HEADER } from '../app'

/**
 * A signed-in "browser" for scripts that drive the real app in-process (the
 * seed). It keeps cookies between calls and sends the CSRF header, so every
 * write goes through exactly the routes, checks and audit log a person's
 * click would.
 */
export class LocalClient {
  private cookies = new Map<string, string>()
  constructor(
    private readonly app: FastifyInstance,
    private readonly origin: string
  ) {}

  async call<T = any>(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { origin: this.origin }
    if (this.cookies.size) headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ')
    if (method !== 'GET' && !url.startsWith('/api/auth/')) headers[CSRF_HEADER] = '1'
    const res = await this.app.inject({ method, url, headers, ...(body !== undefined ? { payload: body as InjectOptions['payload'] } : {}) })
    const set = res.headers['set-cookie']
    for (const c of Array.isArray(set) ? set : set ? [set] : []) {
      const [pair] = String(c).split(';')
      const i = pair!.indexOf('=')
      const name = pair!.slice(0, i).trim()
      const value = pair!.slice(i + 1)
      if (/max-age=0/i.test(String(c)) || value === '') this.cookies.delete(name)
      else this.cookies.set(name, value)
    }
    const parsed = res.body ? (JSON.parse(res.body) as T) : (null as T)
    if (res.statusCode >= 400) throw new Error(`${method} ${url} -> ${res.statusCode} ${res.body}`)
    return parsed
  }
}
