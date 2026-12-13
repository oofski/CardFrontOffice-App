import { z } from 'zod'
import { badRequest } from './errors'

/** Parse a request body or query with zod, answering 400 with the first problem in plain words. */
export function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const r = schema.safeParse(value ?? {})
  if (!r.success) {
    const issue = r.error.issues[0]
    const field = issue?.path.join('.') || 'input'
    throw badRequest(`${field}: ${issue?.message ?? 'invalid'}`, 'invalid_input', { field })
  }
  return r.data
}

const NIL = '00000000-0000-0000-0000-000000000000'

/**
 * A route id that is not a uuid can never match a row. Turn it into the nil
 * uuid, which also matches nothing, rather than let Postgres answer a cast
 * error with a 500: a junk id is simply "not found".
 */
export function uuidOrNil(id: string): string {
  return z.uuid().safeParse(id).success ? id : NIL
}
