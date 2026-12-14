import { createHmac, timingSafeEqual } from 'node:crypto'
import { CreateBucketCommand, DeleteObjectCommand, GetObjectCommand, HeadBucketCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { isUuid } from '@cfo/domain'

/**
 * FILES (tenancy rule 5): every object lives under org/{orgId}/..., and is
 * served only through a short-lived signed link handed out AFTER the API has
 * checked the person is a member of that workspace. The bucket is private;
 * there is no public URL to any file.
 *
 * Cloudflare R2 in staging and production (S3-compatible), a local S3 server
 * (Versity Gateway, see docker-compose.yml) in development and CI, and an
 * in-memory store for tests and for running without either.
 */
export interface Storage {
  readonly kind: 's3' | 'memory'
  put(key: string, body: Buffer, contentType: string): Promise<void>
  delete(key: string): Promise<void>
  /** A link that works for `ttlSeconds` and then stops. */
  signedUrl(key: string, ttlSeconds?: number): Promise<string>
}

export const SIGNED_URL_TTL_SECONDS = 300

const SEGMENT = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}$/

/** The only way to build a storage key. Refuses anything that could escape the workspace's folder. */
export function orgKey(orgId: string, ...parts: string[]): string {
  if (!isUuid(orgId)) throw new Error('orgKey: orgId must be a uuid')
  for (const p of parts) if (!SEGMENT.test(p) || p.includes('..')) throw new Error(`orgKey: bad segment ${JSON.stringify(p)}`)
  return ['org', orgId, ...parts].join('/')
}

/** Which workspace a key belongs to, or null if it is not a workspace key. */
export function orgOfKey(key: string): string | null {
  const m = /^org\/([0-9a-f-]{36})\//.exec(key)
  return m && isUuid(m[1]) ? m[1]! : null
}

export class S3Storage implements Storage {
  readonly kind = 's3' as const
  private client: S3Client
  constructor(private readonly opts: { endpoint?: string | undefined; region: string; bucket: string; accessKeyId?: string | undefined; secretAccessKey?: string | undefined; forcePathStyle?: boolean }) {
    this.client = new S3Client({
      region: opts.region,
      ...(opts.endpoint ? { endpoint: opts.endpoint } : {}),
      forcePathStyle: opts.forcePathStyle ?? false,
      ...(opts.accessKeyId && opts.secretAccessKey ? { credentials: { accessKeyId: opts.accessKeyId, secretAccessKey: opts.secretAccessKey } } : {})
    })
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.client.send(new PutObjectCommand({ Bucket: this.opts.bucket, Key: key, Body: body, ContentType: contentType }))
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.opts.bucket, Key: key }))
  }

  async signedUrl(key: string, ttlSeconds = SIGNED_URL_TTL_SECONDS): Promise<string> {
    return getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.opts.bucket, Key: key }), { expiresIn: ttlSeconds })
  }

  /**
   * Creates the bucket if it is missing. For a LOCAL S3 server only (the API
   * calls it at boot when APP_ENV=local, and the S3 test calls it): in staging
   * and production the R2 bucket is made once, by hand, with its own access rules.
   */
  async ensureBucket(): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.opts.bucket }))
    } catch {
      await this.client.send(new CreateBucketCommand({ Bucket: this.opts.bucket }))
    }
  }
}

/**
 * Keeps files in the process. Its signed links point at /api/storage/memory,
 * which checks an HMAC and an expiry exactly as a real signed URL would, so the
 * flow is the same shape as production.
 */
export class MemoryStorage implements Storage {
  readonly kind = 'memory' as const
  private files = new Map<string, { body: Buffer; contentType: string }>()
  constructor(private readonly secret: string, private readonly now: () => number = Date.now) {}

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    this.files.set(key, { body, contentType })
  }

  async delete(key: string): Promise<void> {
    this.files.delete(key)
  }

  async signedUrl(key: string, ttlSeconds = SIGNED_URL_TTL_SECONDS): Promise<string> {
    const exp = Math.floor(this.now() / 1000) + ttlSeconds
    const sig = this.sign(key, exp)
    return `/api/storage/memory?key=${encodeURIComponent(key)}&exp=${exp}&sig=${sig}`
  }

  /** Serve a signed link: the file, or null if the link is forged, expired or points nowhere. */
  read(key: string, exp: number, sig: string): { body: Buffer; contentType: string } | null {
    if (!Number.isInteger(exp) || exp < Math.floor(this.now() / 1000)) return null
    const expected = Buffer.from(this.sign(key, exp))
    const given = Buffer.from(String(sig))
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null
    return this.files.get(key) ?? null
  }

  has(key: string): boolean {
    return this.files.has(key)
  }

  private sign(key: string, exp: number): string {
    return createHmac('sha256', this.secret).update(`${key}\n${exp}`).digest('hex')
  }
}

export function createStorage(cfg: {
  STORAGE_ADAPTER: 's3' | 'memory'
  S3_ENDPOINT?: string | undefined
  S3_REGION: string
  S3_BUCKET: string
  S3_ACCESS_KEY_ID?: string | undefined
  S3_SECRET_ACCESS_KEY?: string | undefined
  S3_FORCE_PATH_STYLE?: boolean
  BETTER_AUTH_SECRET: string
}): Storage {
  if (cfg.STORAGE_ADAPTER === 'memory') return new MemoryStorage(cfg.BETTER_AUTH_SECRET)
  return new S3Storage({
    endpoint: cfg.S3_ENDPOINT,
    region: cfg.S3_REGION,
    bucket: cfg.S3_BUCKET,
    accessKeyId: cfg.S3_ACCESS_KEY_ID,
    secretAccessKey: cfg.S3_SECRET_ACCESS_KEY,
    forcePathStyle: cfg.S3_FORCE_PATH_STYLE ?? false
  })
}

/** Image types accepted for a logo, checked by their first bytes, not by the name the browser sent. */
export function sniffImage(buf: Buffer): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp'
  return null
}
