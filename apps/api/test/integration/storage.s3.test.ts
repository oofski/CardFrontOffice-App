import { CreateBucketCommand, HeadBucketCommand, S3Client } from '@aws-sdk/client-s3'
import { describe, expect, it } from 'vitest'
import { newId } from '@cfo/domain'
import { orgKey, S3Storage } from '../../src/storage'

/**
 * The real S3 adapter against an S3-compatible server: MinIO in CI (the
 * Cloudflare R2 stand-in), or any endpoint in S3_ENDPOINT locally. Skipped
 * when none is configured, because the in-memory store covers the rest.
 */
const endpoint = process.env.S3_ENDPOINT
const opts = {
  endpoint,
  region: process.env.S3_REGION ?? 'auto',
  bucket: process.env.S3_BUCKET ?? 'cfo-test',
  accessKeyId: process.env.S3_ACCESS_KEY_ID ?? 'minioadmin',
  secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? 'minioadmin',
  forcePathStyle: true
}

describe.skipIf(!endpoint)('S3 storage (MinIO / R2)', () => {
  it('stores under org/{orgId}/, serves a short-lived signed link, and deletes', async () => {
    const raw = new S3Client({ region: opts.region, endpoint, forcePathStyle: true, credentials: { accessKeyId: opts.accessKeyId, secretAccessKey: opts.secretAccessKey } })
    try {
      await raw.send(new HeadBucketCommand({ Bucket: opts.bucket }))
    } catch {
      await raw.send(new CreateBucketCommand({ Bucket: opts.bucket }))
    }
    const s = new S3Storage(opts)
    const key = orgKey(newId(), 'logo', `${newId()}.png`)
    expect(key).toMatch(/^org\/[0-9a-f-]{36}\/logo\//)
    const body = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])
    await s.put(key, body, 'image/png')

    const url = await s.signedUrl(key, 60)
    expect(url).toMatch(/X-Amz-Expires=60/)
    const got = await fetch(url)
    expect(got.status).toBe(200)
    expect(Buffer.from(await got.arrayBuffer()).equals(body)).toBe(true)

    await s.delete(key)
    expect((await fetch(await s.signedUrl(key, 60))).status).toBe(404)
  })
})
