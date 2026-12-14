import type { TestApp, ownerWithWorkspace } from '../../../../../tests/support/harness'

export type Owner = Awaited<ReturnType<typeof ownerWithWorkspace>>

/**
 * What a module's isolation fixture gets: workspace A (the one B reaches into),
 * workspace B, and the two maps the suite walks with.
 *
 *   ids     route param name -> an id of A's record, e.g. ids.productId
 *   bodies  'METHOD /url' -> a body that passes validation, so the request
 *           reaches the lookup (and must still answer 404)
 *
 * Fixtures run in module order, so a later module can use an earlier one's ids
 * (sales can use ids.productId from inventory).
 */
export interface FixtureContext {
  t: TestApp
  A: Owner
  B: Owner
  ids: Record<string, string>
  bodies: Record<string, unknown>
}

export type ModuleFixture = (c: FixtureContext) => Promise<void>

/** Throws with the response body, so a broken fixture says why. */
export function must<T extends { status: number; body: any }>(res: T, what: string): T {
  if (res.status !== 200) throw new Error(`fixture ${what} failed (${res.status}): ${JSON.stringify(res.body)}`)
  return res
}
