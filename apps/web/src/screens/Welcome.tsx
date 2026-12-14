import { useEffect, useState, type FormEvent } from 'react'
import { Link, Navigate } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { isValidTimeZone, slugProblem, suggestSlug } from '@cfo/domain'
import { Button, Card, CenterLoader, Field, Input, Notice } from '@cfo/ui'
import { api, errorMessage } from '../lib/api'
import { signOutAndLeave } from '../lib/auth'
import { browserTimeZone } from '../lib/format'
import { useMe } from '../lib/session'
import { TimeZoneSelect } from './TimeZoneSelect'
import { AuthLayout } from './auth/AuthLayout'

/** After sign-up: make a workspace, or open an invitation that is waiting. Also "Create a workspace" from the switcher. */
export function Welcome() {
  const me = useMe()
  const qc = useQueryClient()
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [slugTouched, setSlugTouched] = useState(false)
  const [timeZone, setTimeZone] = useState(() => (isValidTimeZone(browserTimeZone()) ? browserTimeZone() : 'America/Chicago'))
  const [available, setAvailable] = useState<{ ok: boolean; reason?: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!slugTouched) setSlug(suggestSlug(name))
  }, [name, slugTouched])

  useEffect(() => {
    setAvailable(null)
    if (!slug) return
    const local = slugProblem(slug)
    if (local) {
      setAvailable({ ok: false, reason: local })
      return
    }
    const t = setTimeout(() => {
      api.get<{ available: boolean; reason?: string }>(`/api/workspaces/slug-available?slug=${encodeURIComponent(slug)}`).then(
        (r) => setAvailable({ ok: r.available, ...(r.reason ? { reason: r.reason } : {}) }),
        () => setAvailable(null)
      )
    }, 300)
    return () => clearTimeout(t)
  }, [slug])

  if (me.isLoading) return <CenterLoader />
  if (!me.data?.user) return <Navigate to="/sign-in" search={{ next: '/welcome' }} />
  if (me.data.support) return <Navigate to="/" />

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const r = await api.post<{ slug: string }>('/api/workspaces', { name: name.trim(), slug, timeZone })
      await qc.invalidateQueries({ queryKey: ['me'] })
      window.location.assign(`/${r.slug}`)
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  const pending = me.data.pendingInvitations ?? []
  const has = (me.data.workspaces ?? []).length > 0
  return (
    <AuthLayout
      title={has ? 'Create another workspace' : `Welcome, ${me.data.user.name.split(' ')[0]}`}
      sub="A workspace is one business: its people, its plan and its records."
      footer={
        <>
          {has ? <Link to="/">Back to my workspace</Link> : null}
          {me.data.user.isPlatformAdmin ? <Link to="/admin">Admin console</Link> : null}
          <Link to="/account">My account</Link>
          <button type="button" className="link-button" onClick={() => void signOutAndLeave(() => qc.clear())}>
            Sign out
          </button>
        </>
      }
    >
      {pending.length ? (
        <Card title="Invitations waiting for you">
          <div className="stack tight">
            {pending.map((p) => (
              <div key={p.id} className="row between">
                <span>
                  <strong>{p.orgName}</strong> <span className="muted">as {p.role}</span>
                </span>
                <Link className="btn btn-sm btn-primary" to="/accept-invite/$id" params={{ id: p.id }}>
                  Open
                </Link>
              </div>
            ))}
          </div>
        </Card>
      ) : null}
      <form className="stack" onSubmit={submit}>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <Field label="Business name" htmlFor="ws-name">
          <Input id="ws-name" required minLength={2} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="Example: Northside Breaks" />
        </Field>
        <Field
          label="Short name"
          htmlFor="ws-slug"
          error={available && !available.ok ? (available.reason ?? 'Not available') : null}
          hint={slug ? `Your address: app.cardfrontoffice.com/${slug}` : 'Lowercase letters, numbers and dashes.'}
        >
          <Input
            id="ws-slug"
            required
            value={slug}
            invalid={!!available && !available.ok}
            onChange={(e) => {
              setSlugTouched(true)
              setSlug(e.target.value.toLowerCase())
            }}
          />
        </Field>
        <Field label="Time zone" htmlFor="ws-tz" hint="Business dates (today's shows, month end) follow this zone.">
          <TimeZoneSelect id="ws-tz" value={timeZone} onChange={setTimeZone} />
        </Field>
        <Button variant="primary" type="submit" loading={busy} disabled={!!available && !available.ok} block>
          Create workspace
        </Button>
      </form>
    </AuthLayout>
  )
}
