import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { Button, Field, Input, Notice } from '@cfo/ui'
import { errorMessage } from '../../lib/api'
import { auth } from '../../lib/auth'
import { AuthLayout, safeNext } from './AuthLayout'

export function SignIn() {
  const search = useSearch({ strict: false }) as { next?: string; link?: string; email?: string }
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [email, setEmail] = useState(search.email ?? '')
  const [password, setPassword] = useState('')
  const [mode, setMode] = useState<'password' | 'link'>('password')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(search.link === 'expired' ? 'That sign-in link has expired or was already used. Ask for a new one.' : null)
  const [sent, setSent] = useState(false)
  const next = safeNext(search.next)

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      if (mode === 'link') {
        await auth.magicLink(email.trim(), next)
        setSent(true)
        return
      }
      const r = await auth.signIn({ email: email.trim(), password })
      if (r?.twoFactorRedirect) {
        // No authenticator app on the account: the code comes by email.
        const emailOnly = !r.twoFactorMethods?.includes('totp')
        await navigate({ to: '/two-factor', search: { next, ...(emailOnly ? { method: 'email' } : {}) } })
        return
      }
      await qc.invalidateQueries()
      window.location.assign(next)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthLayout
      title="Sign in"
      sub="Welcome back."
      footer={
        <span>
          New here? <Link to="/sign-up" search={{ next: search.next }}>Create an account</Link>
        </span>
      }
    >
      {sent ? (
        <Notice tone="success">
          If there is an account for {email}, a sign-in link is on its way. It works once and lasts five minutes. Accounts with two-step verification are sent a note to sign in with their password instead.
        </Notice>
      ) : (
        <form className="stack" onSubmit={submit}>
          {error ? <Notice tone="error">{error}</Notice> : null}
          <Field label="Email" htmlFor="email">
            <Input id="email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          {mode === 'password' ? (
            <Field label="Password" htmlFor="password" hint={<Link to="/forgot-password">Forgot your password?</Link>}>
              <Input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
          ) : null}
          <Button variant="primary" type="submit" loading={busy} block>
            {mode === 'password' ? 'Sign in' : 'Email me a sign-in link'}
          </Button>
          <Button variant="ghost" onClick={() => setMode(mode === 'password' ? 'link' : 'password')} block>
            {mode === 'password' ? 'Sign in with an email link instead' : 'Use my password instead'}
          </Button>
        </form>
      )}
    </AuthLayout>
  )
}
