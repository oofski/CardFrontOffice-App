import { z } from 'zod'
import { isValidTimeZone } from '@cfo/domain'

/**
 * Everything the API reads from the environment, checked once at boot. A
 * missing secret in production stops the process with a message naming it,
 * rather than running with a default nobody chose.
 */
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  /** staging | production | local: shown in the admin console and used to pick safe defaults. */
  APP_ENV: z.enum(['local', 'staging', 'production']).default('local'),
  PORT: z.coerce.number().int().default(3000),
  HOST: z.string().default('0.0.0.0'),
  /** The public origin people use: http://localhost:5173 in dev, https://app.cardfrontoffice.com in prod. */
  BETTER_AUTH_URL: z.string().url().default('http://localhost:5173'),
  BETTER_AUTH_SECRET: z.string().min(32).default('dev-only-secret-change-me-dev-only-secret'),
  /** dev prints mail to the log; resend and postmark send it. A RESEND_API_KEY on its own switches dev to resend. */
  MAIL_ADAPTER: z.enum(['dev', 'postmark', 'resend']).default('dev'),
  MAIL_FROM: z.string().default('Card Front Office <no-reply@cardfrontoffice.test>'),
  POSTMARK_SERVER_TOKEN: z.string().optional(),
  /** Resend (resend.com). With no domain verified, Resend only delivers to the address that owns the Resend account. */
  RESEND_API_KEY: z.string().optional(),
  RESEND_FROM: z.string().default('Card Front Office <onboarding@resend.dev>'),
  /** "s3" for R2 or the local S3 server; "memory" keeps files in the process (tests, or dev without one). */
  STORAGE_ADAPTER: z.enum(['s3', 'memory']).default('s3'),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default('auto'),
  S3_BUCKET: z.string().default('cfo-dev'),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_FORCE_PATH_STYLE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  /** Where the built web app lives, served by the API in staging and production. */
  WEB_DIST: z.string().optional(),
  /** The admin console's "today" (follow-ups, the dashboard). Card Front Office's own time zone. */
  PLATFORM_TIME_ZONE: z.string().refine(isValidTimeZone, 'must be an IANA time zone, e.g. America/Chicago').default('America/Chicago'),
  /**
   * Whether platform admins and workspace owners MUST have two-step on.
   * Unset: required in production, optional everywhere else (staging, local).
   * Production refuses "false".
   */
  REQUIRE_TWO_FACTOR: z.enum(['true', 'false']).optional(),
  /** Render's deploy hook for production, pressed by the Release button (later phase). */
  RENDER_DEPLOY_HOOK_URL: z.string().optional()
})

export type Config = z.infer<typeof schema> & { requireTwoFactor: boolean }

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // On Render, a web service is told its own public address (for example
  // https://cfo-staging-web.onrender.com). Use it until a custom domain is set
  // in BETTER_AUTH_URL, so a new staging needs nothing typed in to sign people in.
  const withDefaults = { ...env, BETTER_AUTH_URL: env.BETTER_AUTH_URL || env.RENDER_EXTERNAL_URL || undefined }
  const parsed = schema.safeParse(withDefaults)
  if (!parsed.success) {
    throw new Error('Bad configuration: ' + parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
  }
  const c = parsed.data
  const requireTwoFactor = c.REQUIRE_TWO_FACTOR ? c.REQUIRE_TWO_FACTOR === 'true' : c.APP_ENV === 'production'
  if (c.APP_ENV === 'production' && !requireTwoFactor) {
    throw new Error('REQUIRE_TWO_FACTOR=false is refused in production: the admin console opens every workspace.')
  }
  if (c.NODE_ENV === 'production') {
    if (c.BETTER_AUTH_SECRET.startsWith('dev-only')) throw new Error('BETTER_AUTH_SECRET must be set in production.')
    if (c.APP_ENV === 'production' && c.MAIL_ADAPTER === 'dev' && !c.RESEND_API_KEY) {
      // The dev mailer writes every message, sign-in codes included, to the log.
      throw new Error('Production needs real email: set RESEND_API_KEY, or MAIL_ADAPTER=postmark with POSTMARK_SERVER_TOKEN.')
    }
    if (c.STORAGE_ADAPTER === 's3' && (!c.S3_ACCESS_KEY_ID || !c.S3_SECRET_ACCESS_KEY || !c.S3_ENDPOINT)) {
      throw new Error('S3_ENDPOINT, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY must be set (Cloudflare R2), or STORAGE_ADAPTER=memory.')
    }
  }
  return { ...c, requireTwoFactor }
}
