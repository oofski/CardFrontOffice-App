import { useState, type FormEvent } from 'react'
import { Link, useParams } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, CenterLoader, Field, Input, Notice } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { auth } from '../../lib/auth'
import { useMe } from '../../lib/session'
import type { PublicInvitation } from '../../lib/types'
import { AuthLayout } from './AuthLayout'

/**
 * /accept-invite/:id: the link in an invitation email. Works whether the
 * person has an account yet or not, and refuses (politely) if they are
 * signed in as somebody else.
 */
export function AcceptInvite() {
  const { id } = useParams({ strict: false }) as { id: string }
  const qc = useQueryClient()
  const me = useMe()
  const inv = useQuery({ queryKey: ['invitation', id], queryFn: () => api.get<PublicInvitation>(`/api/invitations/${id}`), retry: false })
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (inv.isLoading || me.isLoading) return <CenterLoader />
  if (inv.isError || !inv.data) {
    return (
      <AuthLayout title="Invitation not found" footer={<Link to="/">Go to Card Front Office</Link>}>
        <p className="muted">This link is not valid any more. Ask the person who invited you to send a new one.</p>
      </AuthLayout>
    )
  }
  const i = inv.data
  const user = me.data?.user ?? null
  const here = `/accept-invite/${id}`

  const accept = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const r = await api.post<{ orgSlug: string }>(`/api/invitations/${id}/accept`)
      await qc.invalidateQueries()
      window.location.assign(`/${r.orgSlug ?? i.orgSlug}`)
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  const signUpAndAccept = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await auth.signUp({ name: name.trim(), email: i.email, password })
      await accept()
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  const title = `Join ${i.orgName}`
  const sub = (
    <>
      {i.inviterName ? `${i.inviterName} invited` : 'You have been invited'} <strong>{i.email}</strong> to join as <strong>{i.roleLabel}</strong>.
    </>
  )

  if (i.status !== 'pending') {
    const why = i.status === 'expired' ? 'This invitation has expired.' : i.status === 'accepted' ? 'This invitation has already been accepted.' : 'This invitation was cancelled.'
    return (
      <AuthLayout title={title} footer={<Link to="/">Go to Card Front Office</Link>}>
        <Notice tone="warning">{why} Ask for a new one if you still need access.</Notice>
      </AuthLayout>
    )
  }

  if (user && user.email.toLowerCase() !== i.email.toLowerCase()) {
    return (
      <AuthLayout title={title} sub={sub}>
        <Notice tone="warning">
          You are signed in as {user.email}. This invitation is for {i.email}.
        </Notice>
        <Button
          variant="primary"
          block
          onClick={async () => {
            await auth.signOut().catch(() => undefined)
            window.location.assign(here)
          }}
        >
          Sign out and continue as {i.email}
        </Button>
      </AuthLayout>
    )
  }

  if (user) {
    return (
      <AuthLayout title={title} sub={sub}>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <Button variant="primary" block loading={busy} onClick={accept}>
          Accept and open {i.orgName}
        </Button>
      </AuthLayout>
    )
  }

  if (i.hasAccount) {
    return (
      <AuthLayout title={title} sub={sub}>
        <p className="muted">You already have an account. Sign in to accept.</p>
        <Link className="btn btn-primary btn-block" to="/sign-in" search={{ next: here, email: i.email }}>
          Sign in to accept
        </Link>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout title={title} sub={sub}>
      <form className="stack" onSubmit={signUpAndAccept}>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <Field label="Email">
          <Input value={i.email} readOnly disabled />
        </Field>
        <Field label="Your name" htmlFor="name">
          <Input id="name" autoComplete="name" required minLength={2} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Choose a password" htmlFor="password" hint="At least 10 characters.">
          <Input id="password" type="password" autoComplete="new-password" required minLength={10} value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Button variant="primary" type="submit" loading={busy} block>
          Create account and join
        </Button>
      </form>
    </AuthLayout>
  )
}
