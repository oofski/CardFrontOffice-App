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
})
