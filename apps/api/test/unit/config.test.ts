import { describe, expect, it } from 'vitest'
import { loadConfig } from '../../src/config'

describe('loadConfig: the public address', () => {
  it('uses BETTER_AUTH_URL when it is set', () => {
    const c = loadConfig({ BETTER_AUTH_URL: 'https://staging.example.test', RENDER_EXTERNAL_URL: 'https://cfo-staging-web.onrender.com' })
    expect(c.BETTER_AUTH_URL).toBe('https://staging.example.test')
  })

  it("falls back to the address Render gives the web service", () => {
    expect(loadConfig({ RENDER_EXTERNAL_URL: 'https://cfo-staging-web.onrender.com' }).BETTER_AUTH_URL).toBe('https://cfo-staging-web.onrender.com')
    expect(loadConfig({ BETTER_AUTH_URL: '', RENDER_EXTERNAL_URL: 'https://cfo-staging-web.onrender.com' }).BETTER_AUTH_URL).toBe('https://cfo-staging-web.onrender.com')
  })

  it('defaults to the local dev address when neither is set', () => {
    expect(loadConfig({}).BETTER_AUTH_URL).toBe('http://localhost:5173')
  })

  it('still refuses to start in production without a real secret', () => {
    expect(() => loadConfig({ NODE_ENV: 'production', STORAGE_ADAPTER: 'memory', RENDER_EXTERNAL_URL: 'https://cfo-staging-web.onrender.com' })).toThrow(/BETTER_AUTH_SECRET/)
  })

  it('refuses production with no real email, because the dev mailer writes sign-in codes to the log', () => {
    const prod = { NODE_ENV: 'production', APP_ENV: 'production', STORAGE_ADAPTER: 'memory', BETTER_AUTH_SECRET: 'x'.repeat(40) }
    expect(() => loadConfig(prod)).toThrow(/Production needs real email/)
    expect(() => loadConfig({ ...prod, RESEND_API_KEY: 're_test' })).not.toThrow()
    // Staging may keep mail in the log.
    expect(() => loadConfig({ ...prod, APP_ENV: 'staging' })).not.toThrow()
  })
})

describe('loadConfig: is two-step required?', () => {
  const prod = { NODE_ENV: 'production', APP_ENV: 'production', STORAGE_ADAPTER: 'memory', BETTER_AUTH_SECRET: 'x'.repeat(40), RESEND_API_KEY: 're_test' }

  it('is required in production and cannot be turned off there', () => {
    expect(loadConfig(prod).requireTwoFactor).toBe(true)
    expect(() => loadConfig({ ...prod, REQUIRE_TWO_FACTOR: 'false' })).toThrow(/refused in production/)
  })

  it('is optional on staging and locally unless switched on', () => {
    expect(loadConfig({ ...prod, APP_ENV: 'staging' }).requireTwoFactor).toBe(false)
    expect(loadConfig({}).requireTwoFactor).toBe(false)
    expect(loadConfig({ APP_ENV: 'staging', REQUIRE_TWO_FACTOR: 'true' }).requireTwoFactor).toBe(true)
  })
})
