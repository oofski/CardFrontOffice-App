/**
 * Errors the API answers with. Every one carries a stable `code` the screens
 * switch on, and a sentence a person can read.
 *
 * NOT FOUND, NOT FORBIDDEN, across workspaces: asking for another workspace's
 * record answers 404 exactly as if it did not exist. A 403 would confirm that
 * it does.
 */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>
  ) {
    super(message)
  }
}

export const notFound = (what = 'That'): HttpError => new HttpError(404, 'not_found', `${what} was not found.`)
export const unauthorized = (): HttpError => new HttpError(401, 'unauthorized', 'Please sign in.')
export const forbidden = (message = 'You do not have access to that.', code = 'forbidden'): HttpError => new HttpError(403, code, message)
export const badRequest = (message: string, code = 'bad_request', details?: Record<string, unknown>): HttpError =>
  new HttpError(400, code, message, details)
export const conflict = (message: string, code = 'conflict'): HttpError => new HttpError(409, code, message)
