import { v7 as uuidv7, validate, version } from 'uuid'

/**
 * Every row id in this app is a UUIDv7 (tenancy rule 8).
 *
 * v7 rather than v4 because its first 48 bits are a millisecond timestamp, so
 * ids sort roughly by creation time and new rows land at the right-hand edge of
 * the primary-key index instead of scattering across it. The other 74 bits are
 * random, which is what keeps an id unguessable: knowing when a row was made
 * tells you nothing usable about its id.
 *
 * Human-facing numbers (SO-1042) are a different thing entirely and come from
 * the per-workspace counter table; an id is never shown as a document number.
 */
export function newId(): string {
  return uuidv7()
}

/** Is this a well-formed UUID of any version? Used to reject junk route params early. */
export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && validate(value)
}

/** Is this specifically a v7 id, as everything this app mints should be? */
export function isUuidV7(value: unknown): value is string {
  return isUuid(value) && version(value) === 7
}
