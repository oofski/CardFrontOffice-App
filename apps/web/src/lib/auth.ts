import { api } from './api'

/**
 * Sign-in, sign-up and two-step, against Better Auth's endpoints under
 * /api/auth (only the ones the server's allowlist lets through).
 */
export const auth = {
  signUp: (b: { name: string; email: string; password: string }) => api.post<{ user: { id: string } }>('/api/auth/sign-up/email', b),
  /** Resolves to { twoFactorRedirect: true } when a second step is needed. */
  signIn: (b: { email: string; password: string }) => api.post<{ twoFactorRedirect?: boolean }>('/api/auth/sign-in/email', { ...b, rememberMe: true }),
  magicLink: (email: string, callbackURL = '/') => api.post('/api/auth/sign-in/magic-link', { email, callbackURL, errorCallbackURL: '/sign-in?link=expired' }),
  verifyTotp: (code: string) => api.post('/api/auth/two-factor/verify-totp', { code, trustDevice: false }),
  verifyBackupCode: (code: string) => api.post('/api/auth/two-factor/verify-backup-code', { code }),
  enableTwoFactor: (password: string) => api.post<{ totpURI: string; backupCodes: string[] }>('/api/auth/two-factor/enable', { password }),
  disableTwoFactor: (password: string) => api.post('/api/auth/two-factor/disable', { password }),
  requestReset: (email: string) => api.post('/api/auth/request-password-reset', { email, redirectTo: '/reset-password' }),
  resetPassword: (token: string, newPassword: string) => api.post('/api/auth/reset-password', { token, newPassword }),
  changePassword: (currentPassword: string, newPassword: string) => api.post('/api/auth/change-password', { currentPassword, newPassword, revokeOtherSessions: true }),
  signOut: () => api.post('/api/auth/sign-out')
}

/** Read the base32 secret out of an otpauth:// URI, for people typing it into their app by hand. */
export function secretFromUri(uri: string): string {
  try {
    return new URL(uri).searchParams.get('secret') ?? ''
  } catch {
    return ''
  }
}
