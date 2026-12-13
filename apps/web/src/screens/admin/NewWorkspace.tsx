import { useEffect, useState, type FormEvent } from 'react'
import { Link } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { suggestSlug } from '@cfo/domain'
import { Button, Card, Checkbox, CopyButton, Field, Input, Notice, PageHead, Select } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { TimeZoneSelect } from '../TimeZoneSelect'
import { useAdminOverview } from './AdminShell'

/** White-glove: make a workspace for a customer; its owner gets an invitation. */
export function AdminNewWorkspace() {
  const overview = useAdminOverview()
  const qc = useQueryClient()
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [slugTouched, setSlugTouched] = useState(false)
  const [timeZone, setTimeZone] = useState('America/Chicago')
  const [plan, setPlan] = useState('break_desk')
  const [ownerEmail, setOwnerEmail] = useState('')
  const [freeDays, setFreeDays] = useState('')
  const [isInternal, setIsInternal] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<{ id: string; slug: string; inviteUrl: string } | null>(null)
  useEffect(() => {
    if (!slugTouched) setSlug(suggestSlug(name))
  }, [name, slugTouched])

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const r = await api.post<{ id: string; slug: string; inviteUrl: string }>('/api/admin/workspaces', {
        name: name.trim(),
        slug,
        timeZone,
        plan,
        ownerEmail: ownerEmail.trim(),
        ...(freeDays ? { freeDays: Number(freeDays) } : {}),
        isInternal
      })
      setDone(r)
      await qc.invalidateQueries({ queryKey: ['admin'] })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  if (done) {
    return (
      <div className="page narrow">
        <PageHead title="Workspace created" />
        <Card>
          <div className="stack">
            <Notice tone="success">
              {name} is ready. The owner invitation went to {ownerEmail}. You can also send the link yourself:
            </Notice>
            <div className="row">
              <code className="invite-link grow" data-testid="owner-invite-link">
                {done.inviteUrl}
              </code>
              <CopyButton text={done.inviteUrl} label="Copy link" />
            </div>
            <div className="row">
              <Link className="btn btn-primary" to="/admin/workspaces/$orgId" params={{ orgId: done.id }}>
                Open workspace detail
              </Link>
              <Button
                onClick={() => {
                  setDone(null)
                  setName('')
                  setSlugTouched(false)
                  setOwnerEmail('')
                  setFreeDays('')
                }}
              >
                Create another
              </Button>
            </div>
          </div>
        </Card>
      </div>
    )
  }

  return (
    <div className="page narrow">
      <PageHead title="New workspace" sub="For a customer you are setting up by hand. The owner signs up from the invitation and must turn on two-step." />
      <Card>
        <form className="stack" onSubmit={submit}>
          {error ? <Notice tone="error">{error}</Notice> : null}
          <Field label="Business name" htmlFor="nw-name">
            <Input id="nw-name" required minLength={2} value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Short name" htmlFor="nw-slug">
            <Input
              id="nw-slug"
              required
              value={slug}
              onChange={(e) => {
                setSlugTouched(true)
                setSlug(e.target.value.toLowerCase())
              }}
            />
          </Field>
          <div className="grid-2">
            <Field label="Time zone" htmlFor="nw-tz">
              <TimeZoneSelect id="nw-tz" value={timeZone} onChange={setTimeZone} />
            </Field>
            <Field label="Plan" htmlFor="nw-plan">
              <Select id="nw-plan" value={plan} onChange={(e) => setPlan(e.target.value)}>
                {(overview.data?.plans ?? []).map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label="Owner's email" htmlFor="nw-owner" hint="They get an invitation to become the workspace owner.">
            <Input id="nw-owner" type="email" required value={ownerEmail} onChange={(e) => setOwnerEmail(e.target.value)} />
          </Field>
          <Field label="Free period (days, optional)" htmlFor="nw-free" hint="e.g. 60 for a design partner. Leave empty for none.">
            <Input id="nw-free" type="number" min={1} max={365} value={freeDays} onChange={(e) => setFreeDays(e.target.value)} style={{ maxWidth: 140 }} />
          </Field>
          <Checkbox checked={isInternal} onChange={(e) => setIsInternal(e.target.checked)} label="Internal workspace" hint="Ours, not a customer's. Gets features switched to “internal” before anyone else." />
          <div>
            <Button variant="primary" type="submit" loading={busy}>
              Create workspace and invite owner
            </Button>
          </div>
        </form>
      </Card>
    </div>
  )
}
