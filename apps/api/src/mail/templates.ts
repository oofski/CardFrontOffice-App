import type { MailMessage } from './index'

/** Plain, short emails. Every link is the whole point of the message, so it goes on its own line. */

export function inviteEmail(p: { to: string; orgName: string; inviterName: string; roleLabel: string; url: string }): MailMessage {
  return {
    to: p.to,
    tag: 'invite',
    subject: `${p.inviterName} invited you to ${p.orgName} on Card Front Office`,
    text: `${p.inviterName} invited you to join ${p.orgName} as ${p.roleLabel}.\n\nAccept the invitation and set your password here:\n${p.url}\n\nThe link works for 7 days. If you were not expecting this, you can ignore it.`
  }
}

export function ownerInviteEmail(p: { to: string; orgName: string; url: string }): MailMessage {
  return {
    to: p.to,
    tag: 'invite',
    subject: `Your Card Front Office workspace, ${p.orgName}, is ready`,
    text: `We have set up ${p.orgName} for you on Card Front Office. You are its owner.\n\nSet your password and open it here:\n${p.url}\n\nThe link works for 7 days.`
  }
}

export function magicLinkEmail(p: { to: string; url: string }): MailMessage {
  return {
    to: p.to,
    tag: 'magic-link',
    subject: 'Your Card Front Office sign-in link',
    text: `Use this link to sign in. It works once, for the next 5 minutes:\n${p.url}\n\nIf you did not ask for it, you can ignore this email.`
  }
}

export function magicLinkRefusedEmail(p: { to: string }): MailMessage {
  return {
    to: p.to,
    tag: 'magic-link',
    subject: 'Sign in to Card Front Office with your password',
    text: 'Someone asked for a sign-in link for this address. Your account uses two-step verification, so sign-in links are switched off for it: sign in with your password and your two-step code instead.\n\nIf you did not ask for this, you can ignore it.'
  }
}

export function resetPasswordEmail(p: { to: string; url: string }): MailMessage {
  return {
    to: p.to,
    tag: 'reset-password',
    subject: 'Reset your Card Front Office password',
    text: `Choose a new password here:\n${p.url}\n\nThe link works for one hour. If you did not ask for it, you can ignore this email.`
  }
}

export function twoFactorCodeEmail(p: { to: string; code: string; minutes: number }): MailMessage {
  return {
    to: p.to,
    tag: 'two-step-code',
    subject: `Your Card Front Office code: ${p.code}`,
    text: `Your two-step code is:\n\n${p.code}\n\nIt works once, for the next ${p.minutes} minutes.\n\nIf you did not just try to sign in, someone may know your password: change it.`
  }
}
