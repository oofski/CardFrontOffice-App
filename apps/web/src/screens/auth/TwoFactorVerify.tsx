import { useState, type FormEvent } from 'react'
import { Link, useSearch } from '@tanstack/react-router'
import { Button, Field, Input, Notice } from '@cfo/ui'
import { errorMessage } from '../../lib/api'
import { auth } from '../../lib/auth'
import { AuthLayout, safeNext } from './AuthLayout'

type Mode = 'app' | 'email' | 'backup'

const SUB: Record<Mode, string> = {
  app: 'Enter the six-digit code from your authenticator app.',
  email: 'We email a six-digit code to the address you sign in with.',
  backup: 'Enter one of the backup codes you saved.'
}

/**
 * The second step of signing in: a code from the authenticator app, a code
 * sent by email, or a backup code. `?method=email` means the account has no
 * authenticator app, so email is the only way and the app options are hidden.
 */
export function TwoFactorVerify() {
  const search = useSearch({ strict: false }) as { next?: string; method?: string }
  const emailOnly = search.method === 'email'
  const [mode, setMode] = useState<Mode>(emailOnly ? 'email' : 'app')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const [sending, setSending] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const switchTo = (m: Mode): void => {
    setMode(m)
    setCode('')
    setError(null)
  }

  const sendCode = async (): Promise<void> => {
    setSending(true)
    setError(null)
    try {
      await auth.sendEmailCode()
      setSent(true)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSending(false)
    }
  }

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      if (mode === 'backup') await auth.verifyBackupCode(code.trim())
      else if (mode === 'email') await auth.verifyEmailCode(code.replace(/\s/g, ''))
      else await auth.verifyTotp(code.replace(/\s/g, ''))
      window.location.assign(safeNext(search.next))
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  const showCodeField = mode !== 'email' || sent

  return (
    <AuthLayout title="Two-step verification" sub={SUB[mode]} footer={<Link to="/sign-in">Start again</Link>}>
      <form className="stack" onSubmit={submit}>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {mode === 'email' && sent ? <Notice tone="success">Code sent. Check your email; it works for 10 minutes.</Notice> : null}
        {mode === 'email' && !sent ? (
          <Button variant="primary" block loading={sending} onClick={() => void sendCode()}>
            Email me a code
          </Button>
        ) : null}
        {showCodeField ? (
          <>
            <Field label={mode === 'backup' ? 'Backup code' : mode === 'email' ? 'Code from the email' : 'Code'} htmlFor="code">
              <Input
                id="code"
                autoComplete="one-time-code"
                inputMode={mode === 'backup' ? 'text' : 'numeric'}
                required
                autoFocus
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </Field>
            <Button variant="primary" type="submit" loading={busy} block>
              Verify
            </Button>
          </>
        ) : null}
        {mode === 'email' && sent ? (
          <Button variant="ghost" block loading={sending} onClick={() => void sendCode()}>
            Send another code
          </Button>
        ) : null}
        {mode !== 'email' ? (
          <Button variant="ghost" block onClick={() => switchTo('email')}>
            Email me a code instead
          </Button>
        ) : null}
        {!emailOnly && mode !== 'app' ? (
          <Button variant="ghost" block onClick={() => switchTo('app')}>
            Use my authenticator app
          </Button>
        ) : null}
        {!emailOnly && mode !== 'backup' ? (
          <Button variant="ghost" block onClick={() => switchTo('backup')}>
            Use a backup code instead
          </Button>
        ) : null}
      </form>
    </AuthLayout>
  )
}
