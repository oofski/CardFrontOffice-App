import { auditLog } from '@cfo/db'
import type { OrgTx } from '@cfo/db'

/**
 * THE AUDIT LOG: every write records who, as whom, what, and the before/after.
 *
 * Org routes get ctx.audit(), which fills in the workspace, the person and the
 * platform admin behind a support-access visit, and writes in the SAME
 * transaction as the change, so a change and its record commit or fail
 * together. A write route that finishes without calling it fails loudly
 * outside production (see orgRoute in platform/orgRoute.ts).
 */
export interface AuditEntry {
  orgId: string | null
  userId: string | null
  impersonatorId?: string | null
  action: string
  entity: string
  entityId?: string | null
  before?: unknown
  after?: unknown
  ip?: string | null
}

type Executor = Pick<OrgTx, 'insert'>

export async function writeAudit(exec: Executor, e: AuditEntry): Promise<void> {
  await exec.insert(auditLog).values({
    orgId: e.orgId,
    userId: e.userId,
    impersonatorId: e.impersonatorId ?? null,
    action: e.action,
    entity: e.entity,
    entityId: e.entityId ?? null,
    before: e.before === undefined ? null : scrub(e.before),
    after: e.after === undefined ? null : scrub(e.after),
    ip: e.ip ?? null
  })
}

const SECRET_KEYS = /password|secret|token|backup/i

/** Never write a secret into the log, however it got into the object. */
function scrub(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value
  if (value instanceof Date) return value.toISOString()
  if (Array.isArray(value)) return value.map(scrub)
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = SECRET_KEYS.test(k) ? '[redacted]' : scrub(v)
  return out
}
