/**
 * Background job queues (pg-boss). Created by the migrate step, as the owner,
 * so the running app (app_user) never needs to run DDL.
 *
 * A job that touches business data carries orgId in its payload and runs its
 * work inside withOrg, exactly like an API request.
 */
export const QUEUES = {
  /** Expire support-access visits whose hour is up, and log the end. Every minute. */
  supportExpire: 'support.expire',
  /** Delete invitations that expired more than 30 days ago. Nightly. */
  invitationsPurge: 'invitations.purge',
  /** Record today's platform numbers for the CEO dashboard's charts, and drop old error records. Hourly. */
  platformHourly: 'platform.hourly',
  /** Example org-scoped job: recount a workspace's notes into the audit log. */
  notesRecount: 'notes.recount'
} as const

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES]
export const QUEUE_NAMES = Object.values(QUEUES) as QueueName[]

export const PGBOSS_SCHEMA = 'pgboss'

/** Payload of every job that does a workspace's work. */
export interface OrgJob {
  orgId: string
  /** Who asked for it, if a person did. */
  userId?: string | null
}
