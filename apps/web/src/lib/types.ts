/** Response shapes, as the API sends them (dates arrive as ISO strings). */

export interface Me {
  user: {
    id: string
    name: string
    email: string
    twoFactorEnabled: boolean
    isPlatformAdmin: boolean
    theme: string | null
  } | null
  workspaces?: Array<{ id: string; slug: string; name: string; shortCode: string; role: string }>
  /** False for someone who only joined other people's workspaces: they may not make one. */
  canCreateWorkspace?: boolean
  lastWorkspaceSlug?: string | null
  pendingInvitations?: Array<{ id: string; orgName: string; role: string }>
  support?: SupportInfo | null
}

export interface SupportInfo {
  adminName: string
  targetName: string
  endsAt: string
  orgSlug: string | null
  reason: string
}

export interface WorkspaceContext {
  org: { id: string; slug: string; name: string; shortCode: string; timeZone: string; hasLogo: boolean; logoVersion: string | null }
  member: { id: string; role: string; roleLabel: string }
  permissions: string[]
  entitlements: {
    plan: string
    paidPlan: string
    modules: string[]
    features: Record<string, boolean>
    limits: Record<string, number | null>
  }
  needsTwoFactor: boolean
  supportAccess: boolean
  assignableRoles: string[]
}

export interface Note {
  id: string
  number: number
  label: string
  body: string
  createdAt: string
  updatedAt: string
  createdBy: string | null
}

export interface Member {
  id: string
  userId: string
  name: string
  email: string
  role: string
  roleLabel: string
  joinedAt: string
  twoFactorEnabled: boolean
  /** Extra permissions on top of the role (roles editor); switched off on a plan without it. */
  extras: string[]
}

export interface Invitation {
  id: string
  email: string
  role: string
  roleLabel: string
  status: string
  expiresAt: string
  createdAt: string
  expired: boolean
  url: string | null
}

export interface PublicInvitation {
  id: string
  email: string
  orgName: string
  orgSlug: string
  role: string
  roleLabel: string
  inviterName: string | null
  status: 'pending' | 'accepted' | 'canceled' | 'expired' | string
  hasAccount: boolean
}

export interface AuditRow {
  id: string
  createdAt: string
  orgId: string | null
  orgName: string | null
  userId: string | null
  userName: string | null
  impersonatorId: string | null
  impersonatorName: string | null
  action: string
  entity: string
  entityId: string | null
  before: unknown
  after: unknown
  ip: string | null
}
