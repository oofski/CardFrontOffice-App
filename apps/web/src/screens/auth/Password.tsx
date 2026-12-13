import { useState, type FormEvent } from 'react'
import { Link, useSearch } from '@tanstack/react-router'
import { Button, Field, Input, Notice } from '@cfo/ui'
import { errorMessage } from '../../lib/api'
import { auth } from '../../lib/auth'
import { AuthLayout } from './AuthLayout'

export function ForgotPassword() {
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await auth.requestReset(email.trim())
      setSent(true)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <AuthLayout title="Reset your password" footer={<Link to="/sign-in">Back to sign in</Link>}>
      {sent ? (
        <Notice tone="success">If there is an account for {email}, a reset link is on its way. It lasts one hour.</Notice>
      ) : (
        <form className="stack" onSubmit={submit}>
          {error ? <Notice tone="error">{error}</Notice> : null}
          <Field label="Email" htmlFor="email">
            <Input id="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Button variant="primary" type="submit" loading={busy} block>
            Send reset link
          </Button>
        </form>
      )}
    </AuthLayout>
  )
}

export function ResetPassword() {
  const search = useSearch({ strict: false }) as { token?: string; error?: string }
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(search.error ? 'That reset link has expired or was already used. Ask for a new one.' : null)
  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    if (!search.token) return
    setBusy(true)
    setError(null)
    try {
      await auth.resetPassword(search.token, password)
      setDone(true)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <AuthLayout title="Choose a new password" footer={<Link to="/sign-in">Back to sign in</Link>}>
      {done ? (
        <Notice tone="success">
          Your password has been changed. <Link to="/sign-in">Sign in</Link>
        </Notice>
      ) : (
        <form className="stack" onSubmit={submit}>
          {error ? <Notice tone="error">{error}</Notice> : null}
          {!search.token ? <Notice tone="warning">Open this page from the link in your reset email.</Notice> : null}
          <Field label="New password" htmlFor="password" hint="At least 10 characters.">
            <Input id="password" type="password" autoComplete="new-password" minLength={10} required value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <Button variant="primary" type="submit" loading={busy} disabled={!search.token} block>
            Save new password
          </Button>
        </form>
      )}
    </AuthLayout>
  )
}
