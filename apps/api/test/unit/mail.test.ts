import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMailer, ResendMailer } from '../../src/mail'

const base = { MAIL_FROM: 'Card Front Office <no-reply@cardfrontoffice.test>', RESEND_FROM: 'Card Front Office <onboarding@resend.dev>' }

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('choosing how mail is sent', () => {
  it('keeps mail in the log until a key is added, then sends through Resend', () => {
    expect(createMailer({ ...base, MAIL_ADAPTER: 'dev' }).kind).toBe('dev')
    expect(createMailer({ ...base, MAIL_ADAPTER: 'dev', RESEND_API_KEY: 're_test' }).kind).toBe('resend')
    expect(createMailer({ ...base, MAIL_ADAPTER: 'postmark', POSTMARK_SERVER_TOKEN: 'pm', RESEND_API_KEY: 're_test' }).kind).toBe('postmark')
    expect(() => createMailer({ ...base, MAIL_ADAPTER: 'resend' })).toThrow(/RESEND_API_KEY/)
  })

  it('sends one message to Resend with the key, the sender and the text', async () => {
    const fetch = vi.fn(async () => new Response('{"id":"x"}', { status: 200 }))
    vi.stubGlobal('fetch', fetch)
    await new ResendMailer('re_test', base.RESEND_FROM).send({ to: 'pat@example.test', subject: 'Your Card Front Office code: 123456', text: 'Your code', tag: 'two-step-code' })
    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.resend.com/emails')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer re_test')
    expect(JSON.parse(String(init.body))).toEqual({
      from: base.RESEND_FROM,
      to: ['pat@example.test'],
      subject: 'Your Card Front Office code: 123456',
      text: 'Your code',
      tags: [{ name: 'category', value: 'two-step-code' }]
    })
  })

  it('fails loudly when Resend refuses', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"message":"only to the account owner"}', { status: 403 })))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await expect(new ResendMailer('re_test', base.RESEND_FROM).send({ to: 'pat@example.test', subject: 's', text: 't' })).rejects.toThrow(/Resend refused the message to pat@example.test: 403/)
  })
})
