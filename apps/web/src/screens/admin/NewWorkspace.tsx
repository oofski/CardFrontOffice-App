import { useEffect, useState, type FormEvent } from 'react'
import { Link, useSearch } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { normalizeWorkspaceCode, suggestSlug, workspaceCodeFromName, workspaceCodeProblem, workspaceTitle } from '@cfo/domain'
import { Button, Card, Checkbox, CopyButton, Field, Input, Notice, PageHead, Select } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { TimeZoneSelect } from '../TimeZoneSelect'
import { useAdminOverview } from './AdminShell'

/**
 * Add a client: make a workspace for a customer, whose owner gets an
 * invitation. Or make one you own yourself (a demo for prospects, or a place
 * to try the app as a client would), which opens straight away.
 */
export function AdminNewWorkspace() {
  const overview = useAdminOverview()
  const qc = useQueryClient()
  const search = useSearch({ strict: false }) as { owner?: string }
  const [owner, setOwner] = useState<'invite' | 'me'>(search.owner === 'me' ? 'me' : 'invite')
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [slugTouched, setSlugTouched] = useState(false)
  const [code, setCode] = useState('')
  const [codeTouched, setCodeTouched] = useState(false)
  const [timeZone, setTimeZone] = useState('America/Chicago')
  const [plan, setPlan] = useState('break_desk')
  const [ownerEmail, setOwnerEmail] = useState('')
  const [freeDays, setFreeDays] = useState('')
  const [isInternal, setIsInternal] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<{ id: string; slug: string; inviteUrl: string | null } | null>(null)
  useEffect(() => {
    if (!slugTouched) setSlug(suggestSlug(name))
  }, [name, slugTouched])
  useEffect(() => {
    if (!codeTouched) setCode(name.trim() ? workspaceCodeFromName(name) : '')
  }, [name, codeTouched])
  const codeError = code ? workspaceCodeProblem(code) : null

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const r = await api.post<{ id: string; slug: string; inviteUrl: string | null }>('/api/admin/workspaces', {
        name: name.trim(),
        shortCode: code || undefined,
        slug,
        timeZone,
        plan,
        owner,
        ...(owner === 'invite' ? { ownerEmail: ownerEmail.trim() } : {}),
        ...(freeDays ? { freeDays: Number(freeDays) } : {}),
        isInternal
      })
      setDone(r)
      await qc.invalidateQueries({ queryKey: ['admin'] })
      await qc.invalidateQueries({ queryKey: ['me'] })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  if (done) {
    const reset = () => {
      setDone(null)
      setName('')
      setSlugTouched(false)
      setOwnerEmail('')
      setFreeDays('')
    }
    return (
      <div className="page narrow">
        <PageHead title={done.inviteUrl ? 'Client added' : 'Workspace ready'} />
        <Card>
          <div className="stack">
            {done.inviteUrl ? (
              <>
                <Notice tone="success">
                  {name} is ready. The owner invitation went to {ownerEmail}. You can also send the link yourself:
                </Notice>
                <div className="row">
                  <code className="invite-link grow" data-testid="owner-invite-link">
                    {done.inviteUrl}
                  </code>
                  <CopyButton text={done.inviteUrl} label="Copy link" />
                </div>
              </>
            ) : (
              <Notice tone="success">
                {name} is ready and you are its owner. Open it to use the app as a client would; come back here from <strong>Admin console</strong> at the
                foot of its menu.
              </Notice>
            )}
            <div className="row wrap">
              {done.inviteUrl ? null : (
                <a className="btn btn-primary" href={`/${done.slug}`} data-testid="open-demo-workspace">
                  Open {name} →
                </a>
              )}
              <Link className={done.inviteUrl ? 'btn btn-primary' : 'btn'} to="/admin/workspaces/$orgId" params={{ orgId: done.id }}>
                Client page
              </Link>
              <Button onClick={reset}>Add another</Button>
            </div>
          </div>
        </Card>
      </div>
    )
  }

  return (
    <div className="page narrow">
      <PageHead title="Add a client" sub="Set up a workspace for a business. Its owner gets an invitation by email; or make one you own, to demo or to try the app yourself." />
      <Card>
        <form className="stack" onSubmit={submit}>
          {error ? <Notice tone="error">{error}</Notice> : null}
          <Field label="Business name" htmlFor="nw-name">
            <Input id="nw-name" required minLength={2} value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Workspace code" htmlFor="nw-code" error={codeError} hint={code && !codeError ? `Their app reads "${workspaceTitle(code)}".` : '2 to 6 letters.'}>
            <Input
              id="nw-code"
              required
              maxLength={6}
              value={code}
              invalid={!!codeError}
              onChange={(e) => {
                setCodeTouched(true)
                setCode(normalizeWorkspaceCode(e.target.value))
              }}
            />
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
          <fieldset className="choice-group">
            <legend>Who owns it?</legend>
            <label className={`choice ${owner === 'invite' ? 'is-on' : ''}`}>
              <input type="radio" name="nw-owner-kind" checked={owner === 'invite'} onChange={() => setOwner('invite')} />
              <span>
                <strong>A client</strong>
                <span className="muted small">Email the business owner an invitation to sign up and take over.</span>
              </span>
            </label>
            <label className={`choice ${owner === 'me' ? 'is-on' : ''}`}>
              <input type="radio" name="nw-owner-kind" checked={owner === 'me'} onChange={() => setOwner('me')} data-testid="owner-me" />
              <span>
                <strong>Me</strong>
                <span className="muted small">A demo or test workspace you own and can open straight away.</span>
              </span>
            </label>
          </fieldset>
          {owner === 'invite' ? (
            <Field label="Owner's email" htmlFor="nw-owner" hint="They get an invitation to become the workspace owner.">
              <Input id="nw-owner" type="email" required value={ownerEmail} onChange={(e) => setOwnerEmail(e.target.value)} />
            </Field>
          ) : null}
          <Field label="Free period (days, optional)" htmlFor="nw-free" hint="e.g. 60 for a design partner. Leave empty for none.">
            <Input id="nw-free" type="number" min={1} max={365} value={freeDays} onChange={(e) => setFreeDays(e.target.value)} style={{ maxWidth: 140 }} />
          </Field>
          <Checkbox
            checked={isInternal}
            onChange={(e) => setIsInternal(e.target.checked)}
            label="Internal workspace"
            hint="Ours, not a customer's: left out of the dashboard's revenue and client counts, and gets features switched to “internal” first. Leave it off to see a demo counted like a real client."
          />
          <div>
            <Button variant="primary" type="submit" loading={busy}>
              {owner === 'me' ? 'Create my workspace' : 'Create workspace and invite owner'}
            </Button>
          </div>
        </form>
      </Card>
    </div>
  )
}
