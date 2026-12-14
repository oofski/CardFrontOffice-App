/**
 * THE CONSOLE'S VIEW OF A CLIENT: Card Front Office's own relationship with
 * each business it serves. None of this is ever shown to the client.
 *
 * A client's STAGE is the relationship (are they settling in, doing well,
 * drifting away); their subscription STATUS (trialing, active, past_due ...)
 * is billing. The two are separate on purpose: a client can pay on time and
 * still be at risk of leaving.
 */

export const CLIENT_STAGES = ['onboarding', 'active', 'at_risk', 'paused', 'churned'] as const
export type ClientStage = (typeof CLIENT_STAGES)[number]

export const CLIENT_STAGE_LABELS: Record<ClientStage, string> = {
  onboarding: 'Onboarding',
  active: 'Active',
  at_risk: 'At risk',
  paused: 'Paused',
  churned: 'Churned'
}

export function isClientStage(value: unknown): value is ClientStage {
  return typeof value === 'string' && (CLIENT_STAGES as readonly string[]).includes(value)
}

/** What a timeline entry records: a note, or a call, email or meeting with the client. */
export const ACTIVITY_KINDS = ['note', 'call', 'email', 'meeting'] as const
export type ActivityKind = (typeof ACTIVITY_KINDS)[number]

export const ACTIVITY_KIND_LABELS: Record<ActivityKind, string> = {
  note: 'Note',
  call: 'Call',
  email: 'Email',
  meeting: 'Meeting'
}

/**
 * Subscription statuses that count toward monthly revenue. A trial is not
 * revenue yet; it shows separately as projected revenue.
 */
export const REVENUE_STATUSES = ['active', 'past_due'] as const

/** A tag on a client: short, lower-case words and hyphens. */
export function normalizeTag(raw: string): string | null {
  const t = raw.trim().toLowerCase().replace(/\s+/g, '-')
  return /^[a-z0-9][a-z0-9-]{0,29}$/.test(t) ? t : null
}
