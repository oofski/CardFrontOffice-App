import { describe, expect, it } from 'vitest'
import { newId } from '@cfo/domain'
import { orgKey, S3Storage } from '../../src/storage'

/**
 * The real S3 adapter against an S3-compatible server: Versity Gateway in CI
 * and docker-compose (the Cloudflare R2 stand-in), or any endpoint in
 * S3_ENDPOINT. Skipped when none is configured, because the in-memory store
 * covers the rest.
 */
const endpoint = process.env.S3_ENDPOINT
const opts = {
  endpoint,
  region: process.env.S3_REGION ?? 'us-east-1',
  bucket: process.env.S3_BUCKET ?? 'cfo-test',
  accessKeyId: process.env.S3_ACCESS_KEY_ID ?? 'cfo-local-key',
  secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? 'cfo-local-secret',
  forcePathStyle: true
}

describe.skipIf(!endpoint)('S3 storage (local S3 server / R2)', () => {
  it('stores under org/{orgId}/, serves a short-lived signed link, and deletes', async () => {
    const s = new S3Storage(opts)
    await s.ensureBucket()
    await s.ensureBucket() // a second call finds it and does nothing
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
