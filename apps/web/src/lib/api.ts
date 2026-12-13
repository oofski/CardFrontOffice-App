/**
 * Talking to the API. Every request is same-origin with the session cookie;
 * every write carries the x-cfo-request header, which a cross-site form cannot
 * set (that is the CSRF check on the server).
 */
export const CSRF_HEADER = 'x-cfo-request'

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown
  ) {
    super(message)
  }
}

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'

export async function request<T>(method: Method, url: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {}
  let payload: BodyInit | undefined
  if (body instanceof FormData) payload = body
  else if (body !== undefined) {
    headers['content-type'] = 'application/json'
    payload = JSON.stringify(body)
  } else if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
    headers['content-type'] = 'application/json'
    payload = '{}'
  }
  if (method !== 'GET') headers[CSRF_HEADER] = '1'
  let res: Response
  try {
    res = await fetch(url, { method, headers, body: payload, credentials: 'same-origin' })
  } catch {
    throw new ApiError(0, 'offline', 'Could not reach Card Front Office. Check your connection and try again.')
  }
  const text = await res.text()
  let data: unknown = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = text
  }
  if (!res.ok) {
    const d = (data ?? {}) as { code?: string; message?: string; details?: unknown }
    throw new ApiError(res.status, d.code ?? `http_${res.status}`, d.message ?? `Request failed (${res.status}).`, d.details)
  }
  return data as T
}

export const api = {
  get: <T>(url: string) => request<T>('GET', url),
  post: <T>(url: string, body?: unknown) => request<T>('POST', url, body),
  patch: <T>(url: string, body?: unknown) => request<T>('PATCH', url, body),
  put: <T>(url: string, body?: unknown) => request<T>('PUT', url, body),
  del: <T>(url: string) => request<T>('DELETE', url)
}

/** The org-scoped API prefix for a workspace. */
export const orgApi = (slug: string, path = '') => `/api/o/${encodeURIComponent(slug)}${path}`

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message
  if (e instanceof Error) return e.message
  return 'Something went wrong.'
}

export function isApiError(e: unknown, code?: string, status?: number): e is ApiError {
  return e instanceof ApiError && (code === undefined || e.code === code) && (status === undefined || e.status === status)
}
