import { useState, type FormEvent } from 'react'
import { Link, useSearch } from '@tanstack/react-router'
import { Button, Field, Input, Notice } from '@cfo/ui'
import { errorMessage } from '../../lib/api'
import { auth } from '../../lib/auth'
import { AuthLayout, safeNext } from './AuthLayout'

export function SignUp() {
  const search = useSearch({ strict: false }) as { next?: string }
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await auth.signUp({ name: name.trim(), email: email.trim(), password })
      window.location.assign(safeNext(search.next) === '/' ? '/welcome' : safeNext(search.next))
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  return (
    <AuthLayout
      title="Create your account"
      sub="Then make a workspace for your business, or accept an invitation."
      footer={
        <span>
          Already have an account? <Link to="/sign-in" search={{ next: search.next }}>Sign in</Link>
        </span>
      }
    >
      <form className="stack" onSubmit={submit}>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <Field label="Your name" htmlFor="name">
          <Input id="name" autoComplete="name" required minLength={2} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Email" htmlFor="email">
          <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Password" htmlFor="password" hint="At least 10 characters.">
          <Input id="password" type="password" autoComplete="new-password" required minLength={10} value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Button variant="primary" type="submit" loading={busy} block>
          Create account
        </Button>
      </form>
    </AuthLayout>
  )
}
