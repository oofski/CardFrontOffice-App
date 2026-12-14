import { sql } from 'drizzle-orm'
import { bigint, boolean, date, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { newId } from '@cfo/domain'

/**
 * PLATFORM TABLES (tenancy rule 4).
 *
 * Users, workspaces, memberships, subscriptions, overrides, release switches,
 * support sessions and the audit log. They sit OUTSIDE row-level security
 * because they are what decides which workspace a request belongs to; they are
 * touched only by platform code (the auth layer, the workspace middleware and
 * the admin console), never by a module route.
 *
 * The first eight are Better Auth's models (user, session, account,
 * verification, twoFactor, organization, member, invitation). Their JS property
 * names are the field names Better Auth expects; their SQL names are ours. Every
 * table name here is in PLATFORM_TABLES; the schema test fails on any table that
 * is in neither list.
 */

const id = () =>
  uuid('id')
    .primaryKey()
    .$defaultFn(() => newId())
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date())

// ---------------------------------------------------------------- Better Auth

export const users = pgTable('users', {
  id: id(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  twoFactorEnabled: boolean('two_factor_enabled').default(false),
  /** Platform role from Better Auth's admin plugin. 'admin' = platform admin (us). */
  role: text('role'),
  banned: boolean('banned').default(false),
  banReason: text('ban_reason'),
  banExpires: timestamp('ban_expires', { withTimezone: true }),
  /** The workspace that opens by default: the last one used. Ours, not Better Auth's. */
  lastOrgId: uuid('last_org_id'),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
  /** Colour scheme chosen in My account → Appearance (THEME_KEYS in @cfo/domain); null = the default. */
  theme: text('theme')
})

export const sessions = pgTable(
  'sessions',
  {
    id: id(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    token: text('token').notNull().unique(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    activeOrganizationId: uuid('active_organization_id'),
    /** Set on a support-access session: the platform admin behind it. */
    impersonatedBy: uuid('impersonated_by')
  },
  (t) => [index('sessions_user_id_idx').on(t.userId)]
)

export const accounts = pgTable(
  'accounts',
  {
    id: id(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
    scope: text('scope'),
    password: text('password'),
    createdAt: createdAt(),
    updatedAt: updatedAt()
  },
  (t) => [index('accounts_user_id_idx').on(t.userId)]
)

export const verifications = pgTable(
  'verifications',
  {
    id: id(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt()
  },
  (t) => [index('verifications_identifier_idx').on(t.identifier)]
)

export const twoFactors = pgTable(
  'two_factors',
  {
    id: id(),
    secret: text('secret').notNull(),
    backupCodes: text('backup_codes').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    verified: boolean('verified').default(true),
    failedVerificationCount: integer('failed_verification_count').default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true })
  },
  (t) => [index('two_factors_user_id_idx').on(t.userId), index('two_factors_secret_idx').on(t.secret)]
)

/** A workspace. Better Auth calls it an organization. */
export const organizations = pgTable('organizations', {
  id: id(),
  name: text('name').notNull(),
  /** The short name in every address: app.cardfrontoffice.com/<slug>/... */
  slug: text('slug').notNull().unique(),
  logo: text('logo'),
  createdAt: createdAt(),
  metadata: text('metadata'),
  // ---- ours
  /** The abbreviation in "Card Front Office - DB". Null means "from the name's initials" (workspaceCodeOf). */
  shortCode: text('short_code'),
  /** IANA zone. Every business date in this workspace is computed in it. */
  timeZone: text('time_zone').notNull().default('America/Chicago'),
  /** "Allow Card Front Office support to access this workspace." On by default; the owner can turn it off. */
  allowSupportAccess: boolean('allow_support_access').notNull().default(true),
  /** R2 key of the uploaded logo (org/{orgId}/logo/...). */
  logoKey: text('logo_key'),
  /** Our own test workspaces: see 'internal' release switches. */
  isInternal: boolean('is_internal').notNull().default(false),
  /** Platform admins' notes about this customer. Never shown to the workspace. */
  adminNotes: text('admin_notes'),
  lastActiveAt: timestamp('last_active_at', { withTimezone: true }),
  updatedAt: updatedAt()
})

export const members = pgTable(
  'members',
  {
    id: id(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** owner | admin | manager | sales | packer | bookkeeper (packages/entitlements). */
    role: text('role').notNull().default('packer'),
    createdAt: createdAt()
  },
  (t) => [
    uniqueIndex('members_org_user_uq').on(t.organizationId, t.userId),
    index('members_user_id_idx').on(t.userId)
  ]
)

export const invitations = pgTable(
  'invitations',
  {
    id: id(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    role: text('role'),
    status: text('status').notNull().default('pending'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    inviterId: uuid('inviter_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' })
  },
  (t) => [index('invitations_org_idx').on(t.organizationId), index('invitations_email_idx').on(t.email)]
)

// ---------------------------------------------------------------- the roles editor

/**
 * The roles editor (Team and up): this workspace's changes to what a role can
 * do, stored as differences from the default lists in @cfo/entitlements. One
 * row per role and permission: granted = the role has it here although the
 * default does not; not granted = the default has it and this workspace took
 * it away. The Owner role never has rows. On a plan without the roles editor
 * the rows are kept and ignored. Read and written only by the workspace
 * middleware (orgRoute) and the roles routes, always naming the workspace.
 */
export const rolePermissionChanges = pgTable(
  'role_permission_changes',
  {
    id: id(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** A role key (packages/entitlements ROLE_KEYS), never 'owner'. */
    role: text('role').notNull(),
    /** A permission key (packages/entitlements PERMISSIONS). */
    permission: text('permission').notNull(),
    granted: boolean('granted').notNull(),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    updatedAt: updatedAt()
  },
  (t) => [uniqueIndex('role_permission_changes_org_role_perm_uq').on(t.orgId, t.role, t.permission)]
)

/**
 * Extra permissions given to one person on top of their role (Team and up).
 * Additive only: a row can give, never take away. Goes with the membership.
 */
export const memberPermissions = pgTable(
  'member_permissions',
  {
    id: id(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    memberId: uuid('member_id')
      .notNull()
      .references(() => members.id, { onDelete: 'cascade' }),
    permission: text('permission').notNull(),
    grantedBy: uuid('granted_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt()
  },
  (t) => [
    uniqueIndex('member_permissions_org_member_perm_uq').on(t.orgId, t.memberId, t.permission),
    index('member_permissions_member_idx').on(t.memberId)
  ]
)

// ---------------------------------------------------------------- billing & entitlements

/**
 * What each workspace pays for. Stripe is the record (phase 5); this is the copy
 * its webhooks keep up to date, and what packages/entitlements reads.
 */
export const subscriptions = pgTable('subscriptions', {
  orgId: uuid('org_id')
    .primaryKey()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  plan: text('plan').notNull().default('break_desk'),
  /** { website?: boolean, pricing?: boolean, extra_users?: number } */
  addOns: jsonb('add_ons').notNull().default(sql`'{}'::jsonb`),
  /** trialing | active | past_due | read_only | locked | canceled */
  status: text('status').notNull().default('active'),
  currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }),
  stripeCustomerId: text('stripe_customer_id'),
  stripeSubscriptionId: text('stripe_subscription_id'),
  updatedAt: updatedAt()
})

/** A platform admin's switch for one workspace, with a reason and an optional end date. */
export const entitlementOverrides = pgTable(
  'entitlement_overrides',
  {
    id: id(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** plan | feature | limit */
    kind: text('kind').notNull(),
    /** Feature or limit key; null for plan overrides. */
    key: text('key'),
    enabled: boolean('enabled'),
    /** null = unlimited (for limit overrides). */
    limitValue: integer('limit_value'),
    plan: text('plan'),
    reason: text('reason').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedBy: uuid('revoked_by').references(() => users.id, { onDelete: 'set null' })
  },
  (t) => [index('entitlement_overrides_org_idx').on(t.orgId)]
)

/** Release switches for unfinished features. No row = the plan decides. */
export const releaseFlags = pgTable('release_flags', {
  feature: text('feature').primaryKey(),
  /** off | internal | allowlist | everyone */
  mode: text('mode').notNull().default('off'),
  /** Workspace ids on the early-access list. */
  allowlist: uuid('allowlist').array().notNull().default(sql`'{}'::uuid[]`),
  note: text('note'),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: updatedAt()
})

// ---------------------------------------------------------------- support & audit

/** One support-access visit: who, into which workspace, as whom, why, and until when. */
export const supportSessions = pgTable(
  'support_sessions',
  {
    id: id(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    adminUserId: uuid('admin_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    targetUserId: uuid('target_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    reason: text('reason').notNull(),
    /** The Better Auth session that carries the visit. */
    authSessionId: uuid('auth_session_id'),
    startedAt: createdAt(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    endReason: text('end_reason')
  },
  (t) => [index('support_sessions_org_idx').on(t.orgId), index('support_sessions_auth_session_idx').on(t.authSessionId)]
)

/**
 * Every write, by whom, as whom. org_id is null for platform-level actions
 * (creating a workspace, changing a release switch).
 */
export const auditLog = pgTable(
  'audit_log',
  {
    id: id(),
    orgId: uuid('org_id').references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id'),
    /** The platform admin behind a support-access session. */
    impersonatorId: uuid('impersonator_id'),
    action: text('action').notNull(),
    entity: text('entity').notNull(),
    entityId: text('entity_id'),
    before: jsonb('before'),
    after: jsonb('after'),
    ip: text('ip'),
    createdAt: createdAt()
  },
  (t) => [index('audit_log_org_created_idx').on(t.orgId, t.createdAt), index('audit_log_created_idx').on(t.createdAt)]
)

// ---------------------------------------------------------------- the console's CRM

/**
 * Card Front Office's own notes about each client: the relationship, who looks
 * after it, what they pay, and how to reach them. PLATFORM data: only the admin
 * console reads or writes it, and no route a client can call ever returns it.
 */
export const clientProfiles = pgTable('client_profiles', {
  orgId: uuid('org_id')
    .primaryKey()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  /** onboarding | active | at_risk | paused | churned (@cfo/domain CLIENT_STAGES). */
  stage: text('stage').notNull().default('onboarding'),
  /** The platform admin who looks after this client. */
  ownerUserId: uuid('owner_user_id').references(() => users.id, { onDelete: 'set null' }),
  /** What this client pays per month, in cents, as agreed. Recorded by hand until Stripe. */
  monthlyPriceCents: bigint('monthly_price_cents', { mode: 'number' }),
  tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
  updatedAt: updatedAt()
})

export const clientContacts = pgTable(
  'client_contacts',
  {
    id: id(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    title: text('title'),
    email: text('email'),
    phone: text('phone'),
    isPrimary: boolean('is_primary').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt()
  },
  (t) => [index('client_contacts_org_idx').on(t.orgId)]
)

/** The client's timeline: notes, calls, emails and meetings, written by staff. */
export const clientActivities = pgTable(
  'client_activities',
  {
    id: id(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    authorId: uuid('author_id').references(() => users.id, { onDelete: 'set null' }),
    /** note | call | email | meeting */
    kind: text('kind').notNull().default('note'),
    body: text('body').notNull(),
    createdAt: createdAt()
  },
  (t) => [index('client_activities_org_created_idx').on(t.orgId, t.createdAt)]
)

/** Follow-ups: things staff mean to do, usually about one client. */
export const clientTasks = pgTable(
  'client_tasks',
  {
    id: id(),
    /** Null for a follow-up that is not about one client. */
    orgId: uuid('org_id').references(() => organizations.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    /** A calendar day in the platform's time zone (PLATFORM_TIME_ZONE), not an instant. */
    dueDate: date('due_date', { mode: 'string' }),
    assigneeId: uuid('assignee_id').references(() => users.id, { onDelete: 'set null' }),
    doneAt: timestamp('done_at', { withTimezone: true }),
    doneBy: uuid('done_by').references(() => users.id, { onDelete: 'set null' }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt()
  },
  (t) => [index('client_tasks_org_idx').on(t.orgId), index('client_tasks_open_due_idx').on(t.doneAt, t.dueDate)]
)

// ---------------------------------------------------------------- the console's dashboard

/**
 * One row per day (in the platform's time zone) of the numbers the CEO view
 * charts over time: monthly revenue, paying clients, people using the app.
 * Written by the worker every hour and whenever the dashboard is opened, so
 * the day's row ends up holding that day's last figures. Totals across all
 * clients only, never a client's own data. Our internal workspaces are left out.
 */
export const platformDailyStats = pgTable('platform_daily_stats', {
  day: date('day', { mode: 'string' }).primaryKey(),
  monthlyRevenueCents: bigint('monthly_revenue_cents', { mode: 'number' }).notNull().default(0),
  payingClients: integer('paying_clients').notNull().default(0),
  trialClients: integer('trial_clients').notNull().default(0),
  clients: integer('clients').notNull().default(0),
  people: integer('people').notNull().default(0),
  activePeople7d: integer('active_people_7d').notNull().default(0),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow()
})

/**
 * Server errors (HTTP 5xx) the API answered, so the console can show what broke
 * without opening Render's logs. No request bodies, no cookies, no query
 * strings; the message is shortened and anything shaped like an email address
 * or a database key value is blanked before it is stored. Kept 30 days.
 */
export const platformErrors = pgTable(
  'platform_errors',
  {
    id: id(),
    method: text('method').notNull(),
    /** The route pattern (/api/o/:orgSlug/notes/:id), not the address with its ids. */
    route: text('route').notNull(),
    status: integer('status').notNull(),
    code: text('code'),
    message: text('message').notNull(),
    createdAt: createdAt()
  },
  (t) => [index('platform_errors_created_idx').on(t.createdAt)]
)

/** Tables that are allowed to live outside row-level security. Everything else must be a business table. */
export const PLATFORM_TABLES = [
  'users',
  'sessions',
  'accounts',
  'verifications',
  'two_factors',
  'organizations',
  'members',
  'invitations',
  'subscriptions',
  'entitlement_overrides',
  'release_flags',
  'support_sessions',
  'audit_log',
  'client_profiles',
  'client_contacts',
  'client_activities',
  'client_tasks',
  'platform_daily_stats',
  'platform_errors',
  'role_permission_changes',
  'member_permissions'
] as const
