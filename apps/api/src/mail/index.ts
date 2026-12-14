/**
 * Outgoing email behind one interface, so the code that invites someone does
 * not know or care whether the message goes to a console, a test's inbox or
 * Postmark.
 *
 *   dev       prints to the console and keeps the last 200 messages in memory,
 *             viewable by platform admins at Admin -> Outbox. Used locally and
 *             on staging, so nothing is ever sent to a real person from there.
 *   resend    Resend (resend.com). Chosen whenever RESEND_API_KEY is set, so
 *             staging gets real email by adding that one key in Render. Until a
 *             domain is verified in Resend it sends from onboarding@resend.dev
 *             and Resend delivers only to the address that owns the account.
 *   postmark  Needs POSTMARK_SERVER_TOKEN. Adding either service is the
 *             owner's decision, so neither key is in render.yaml.
 */
export interface MailMessage {
  to: string
  subject: string
  text: string
  html?: string
  /** A tag for filtering, e.g. 'invite', 'magic-link'. */
  tag?: string
}

export interface StoredMessage extends MailMessage {
  id: number
  sentAt: string
}

export interface Mailer {
  readonly kind: 'dev' | 'postmark' | 'resend'
  send(msg: MailMessage): Promise<void>
  /** Only the dev mailbox keeps copies. */
  outbox?(): StoredMessage[]
}

export class DevMailbox implements Mailer {
  readonly kind = 'dev' as const
  private messages: StoredMessage[] = []
  private seq = 0
  constructor(private readonly opts: { log?: boolean } = {}) {}

  async send(msg: MailMessage): Promise<void> {
    const stored: StoredMessage = { ...msg, id: ++this.seq, sentAt: new Date().toISOString() }
    this.messages.unshift(stored)
    if (this.messages.length > 200) this.messages.length = 200
    if (this.opts.log !== false) {
      console.log(`\n[mail:dev] to=${msg.to} subject=${JSON.stringify(msg.subject)}\n${msg.text}\n`)
    }
  }

  outbox(): StoredMessage[] {
    return [...this.messages]
  }

  /** Tests: the newest message to an address. */
  latestTo(address: string): StoredMessage | undefined {
    return this.messages.find((m) => m.to.toLowerCase() === address.toLowerCase())
  }
}

export class PostmarkMailer implements Mailer {
  readonly kind = 'postmark' as const
  constructor(private readonly token: string, private readonly from: string) {}

  async send(msg: MailMessage): Promise<void> {
    const res = await fetch('https://api.postmarkapp.com/email', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Postmark-Server-Token': this.token },
      body: JSON.stringify({ From: this.from, To: msg.to, Subject: msg.subject, TextBody: msg.text, HtmlBody: msg.html, Tag: msg.tag, MessageStream: 'outbound' })
    })
    if (!res.ok) throw new Error(`Postmark refused the message: ${res.status} ${await res.text()}`)
  }
}

export class ResendMailer implements Mailer {
  readonly kind = 'resend' as const
  constructor(private readonly key: string, private readonly from: string) {}

  async send(msg: MailMessage): Promise<void> {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: this.from,
        to: [msg.to],
        subject: msg.subject,
        text: msg.text,
        ...(msg.html ? { html: msg.html } : {}),
        ...(msg.tag && /^[A-Za-z0-9_-]+$/.test(msg.tag) ? { tags: [{ name: 'category', value: msg.tag }] } : {})
      })
    })
    if (!res.ok) {
      const why = `Resend refused the message to ${msg.to}: ${res.status} ${await res.text()}`
      console.error(`[mail:resend] ${why}`)
      throw new Error(why)
    }
  }
}

export interface MailConfig {
  MAIL_ADAPTER: 'dev' | 'postmark' | 'resend'
  POSTMARK_SERVER_TOKEN?: string | undefined
  RESEND_API_KEY?: string | undefined
  RESEND_FROM: string
  MAIL_FROM: string
}

export function createMailer(cfg: MailConfig): Mailer {
  if (cfg.MAIL_ADAPTER === 'resend' || (cfg.MAIL_ADAPTER === 'dev' && cfg.RESEND_API_KEY)) {
    if (!cfg.RESEND_API_KEY) throw new Error('MAIL_ADAPTER=resend needs RESEND_API_KEY.')
    return new ResendMailer(cfg.RESEND_API_KEY, cfg.RESEND_FROM)
  }
  if (cfg.MAIL_ADAPTER === 'postmark') {
    if (!cfg.POSTMARK_SERVER_TOKEN) throw new Error('MAIL_ADAPTER=postmark needs POSTMARK_SERVER_TOKEN.')
    return new PostmarkMailer(cfg.POSTMARK_SERVER_TOKEN, cfg.MAIL_FROM)
  }
  return new DevMailbox({ log: process.env.NODE_ENV !== 'test' })
}
