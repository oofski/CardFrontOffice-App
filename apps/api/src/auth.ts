import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { admin, magicLink, organization, twoFactor } from 'better-auth/plugins'
import { eq } from 'drizzle-orm'
import { newId } from '@cfo/domain'
import { accounts, invitations, members, organizations, sessions, twoFactors, users, verifications, type Db } from '@cfo/db/platform'
import type { Mailer } from './mail'
import { magicLinkEmail, magicLinkRefusedEmail, resetPasswordEmail, twoFactorCodeEmail } from './mail/templates'

/** How long an emailed two-step code works. Email can take a minute to arrive. */
const EMAIL_CODE_MINUTES = 10

/**
 * SIGN-IN, SESSIONS, TWO-STEP AND SUPPORT ACCESS: Better Auth.
 *
 * Users live in our own Postgres (the platform tables). Plugins:
 *   organization  the workspace, member and invitation tables and their shape.
 *                 Writes to them go through OUR routes (routes/org/members.ts,
 *                 routes/workspaces.ts), so the seat limit, our six roles and
 *                 the audit log apply to every one. Better Auth's own
 *                 organization endpoints are not reachable over HTTP (see
 *                 AUTH_PATHS in routes/auth.ts).
 *   twoFactor     TOTP with backup codes, or a code emailed each time. Required for platform admins and
 *                 workspace owners, optional for everyone else.
 *   admin         platform admins (user.role = 'admin') and impersonation,
 *                 which is what support access is built on. Only reachable
 *                 through routes/admin/support.ts, which demands a reason and
 *                 the workspace's permission first.
 *   magicLink     sign-in by email link, refused for anyone with two-step on
 *                 (a link would otherwise walk straight past the second step).
 */
export function createAuth(deps: { db: Db; mailer: Mailer; baseURL: string; secret: string; production: boolean }) {
  const { db, mailer } = deps
  return betterAuth({
    appName: 'Card Front Office',
    baseURL: deps.baseURL,
    basePath: '/api/auth',
    secret: deps.secret,
    trustedOrigins: [new URL(deps.baseURL).origin],
    telemetry: { enabled: false },
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: {
        user: users,
        session: sessions,
        account: accounts,
        verification: verifications,
        twoFactor: twoFactors,
        organization: organizations,
        member: members,
        invitation: invitations
      }
    }),
    advanced: {
      cookiePrefix: 'cfo',
      useSecureCookies: deps.production,
      database: { generateId: () => newId() }
    },
    session: {
      expiresIn: 60 * 60 * 24 * 14,
      updateAge: 60 * 60 * 24
    },
    rateLimit: { enabled: deps.production, window: 60, max: 100 },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 10,
      maxPasswordLength: 128,
      // Phase 1 has no real outgoing mail on staging, so addresses are not
      // verified at sign-up. Accepting an emailed invitation marks the address
      // verified, because following that link proves the mailbox.
      requireEmailVerification: false,
      resetPasswordTokenExpiresIn: 60 * 60,
      sendResetPassword: async ({ user, url }) => {
        await mailer.send(resetPasswordEmail({ to: user.email, url }))
      }
    },
    plugins: [
      organization({
        // Workspaces are created by routes/workspaces.ts and the admin console.
        allowUserToCreateOrganization: false,
        invitationExpiresIn: 60 * 60 * 24 * 7,
        // Invitation ids are UUIDv7: 74 random bits, unguessable, and only ever
        // sent to the invited mailbox. Better Auth would otherwise demand a
        // verified address before accepting, which phase 1 cannot provide.
        requireEmailVerificationOnInvitation: false
      }),
      twoFactor({
        issuer: 'Card Front Office',
        // Two ways to get the second-step code: an authenticator app (TOTP),
        // or a six-digit code emailed to the account's address. Codes are
        // stored hashed, work once, and allow 5 tries.
        otpOptions: {
          period: EMAIL_CODE_MINUTES,
          storeOTP: 'hashed',
          sendOTP: async ({ user, otp }) => {
            await mailer.send(twoFactorCodeEmail({ to: user.email, code: otp, minutes: EMAIL_CODE_MINUTES }))
          }
        }
      }),
      admin({ adminRoles: ['admin'], defaultRole: 'user', impersonationSessionDuration: 60 * 60 }),
      magicLink({
        expiresIn: 60 * 5,
        disableSignUp: true,
        sendMagicLink: async ({ email, url }) => {
          const u = await db.query.users.findFirst({ where: eq(users.email, email.toLowerCase()), columns: { twoFactorEnabled: true } })
          if (u?.twoFactorEnabled) {
            await mailer.send(magicLinkRefusedEmail({ to: email }))
            return
          }
          await mailer.send(magicLinkEmail({ to: email, url }))
        }
      })
    ]
  })
}

export type Auth = ReturnType<typeof createAuth>
