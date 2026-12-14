import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { normalizeWorkspaceCode, workspaceCodeProblem, workspaceTitle } from '@cfo/domain'
import { Button, Card, CenterLoader, Field, Input, Notice } from '@cfo/ui'
import { api, errorMessage, orgApi } from '../../lib/api'
import { usePermission, useWorkspace } from '../../lib/session'
import { TimeZoneSelect } from '../TimeZoneSelect'

interface Profile {
  name: string
  shortCode: string
  slug: string
  timeZone: string
  allowSupportAccess: boolean
  hasLogo: boolean
}

/** Workspace profile: name, logo (stored in R2 under org/{orgId}/logo/), time zone. */
export function ProfileSettings() {
  const ws = useWorkspace()
  const canView = usePermission('settings.view')
  const canManage = usePermission('settings.manage')
  const qc = useQueryClient()
  const profile = useQuery({ queryKey: ['ws', ws.org.slug, 'profile'], queryFn: () => api.get<Profile>(orgApi(ws.org.slug, '/settings/profile')), enabled: canView })
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [timeZone, setTimeZone] = useState('')
  const [saved, setSaved] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (profile.data) {
      setName(profile.data.name)
      setCode(profile.data.shortCode)
      setTimeZone(profile.data.timeZone)
    }
  }, [profile.data])

  const refresh = async (): Promise<void> => {
    await qc.invalidateQueries({ queryKey: ['ws', ws.org.slug] })
    await qc.invalidateQueries({ queryKey: ['me'] })
  }
  const save = useMutation({
    mutationFn: () => api.patch(orgApi(ws.org.slug, '/settings/profile'), { name: name.trim(), shortCode: code, timeZone }),
    onSuccess: async () => {
      setSaved(true)
      await refresh()
    }
  })
  const upload = useMutation({
    mutationFn: (file: File) => {
      const fd = new FormData()
      fd.append('file', file)
      return api.post(orgApi(ws.org.slug, '/settings/logo'), fd)
    },
    onSuccess: refresh
  })
  const removeLogo = useMutation({ mutationFn: () => api.del(orgApi(ws.org.slug, '/settings/logo')), onSuccess: refresh })

  // Here only to adjust roles: the workspace details are not theirs to see.
  if (!canView) {
    return (
      <Notice tone="neutral">
        You can adjust roles here. Open the <Link to="/$orgSlug/settings/roles" params={{ orgSlug: ws.org.slug }}>Roles</Link> tab.
      </Notice>
    )
  }
  if (profile.isLoading || !profile.data) return <CenterLoader />

  const submit = (e: FormEvent): void => {
    e.preventDefault()
    setSaved(false)
    save.mutate()
  }

  return (
    <div className="stack">
      <Card title="Workspace">
        <form className="stack" onSubmit={submit} style={{ maxWidth: 480 }}>
          {save.isError ? <Notice tone="error">{errorMessage(save.error)}</Notice> : null}
          {saved && !save.isPending ? <Notice tone="success">Saved.</Notice> : null}
          <Field label="Business name" htmlFor="p-name">
            <Input id="p-name" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={80} disabled={!canManage} />
          </Field>
          <Field
            label="Workspace code"
            htmlFor="p-code"
            error={code ? workspaceCodeProblem(code) : 'Enter 2 to 6 letters.'}
            hint={`The app reads "${workspaceTitle(code || '…')}" for everyone here.`}
          >
            <Input id="p-code" value={code} onChange={(e) => setCode(normalizeWorkspaceCode(e.target.value))} required maxLength={6} disabled={!canManage} />
          </Field>
          <Field label="Short name" hint="Part of every address in the workspace. Ask support to change it.">
            <Input value={profile.data.slug} readOnly disabled />
          </Field>
          <Field label="Time zone" htmlFor="p-tz" hint="Business dates (today's shows, the month a sale belongs to) are worked out in this zone.">
            <TimeZoneSelect id="p-tz" value={timeZone} onChange={setTimeZone} disabled={!canManage} />
          </Field>
          {canManage ? (
            <div>
              <Button variant="primary" type="submit" loading={save.isPending}>
                Save
              </Button>
            </div>
          ) : null}
        </form>
      </Card>
      <Card title="Logo">
        <div className="row" style={{ gap: 16, alignItems: 'center' }}>
          <div className="logo-preview">
            {ws.org.hasLogo ? <img src={`${orgApi(ws.org.slug, '/files/logo')}?v=${ws.org.logoVersion ?? ''}`} alt={`${ws.org.name} logo`} /> : <span className="muted small">No logo</span>}
          </div>
          {canManage ? (
            <div className="stack tight">
              {upload.isError ? <Notice tone="error">{errorMessage(upload.error)}</Notice> : null}
              {removeLogo.isError ? <Notice tone="error">{errorMessage(removeLogo.error)}</Notice> : null}
              <span className="muted small">PNG, JPEG or WebP, up to 1 MB. Square works best.</span>
              <div className="row">
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="sr-only"
                  aria-label="Logo file"
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f) upload.mutate(f)
                    e.target.value = ''
                  }}
                />
                <Button onClick={() => fileRef.current?.click()} loading={upload.isPending}>
                  {ws.org.hasLogo ? 'Replace logo' : 'Upload logo'}
                </Button>
                {ws.org.hasLogo ? (
                  <Button variant="ghost" onClick={() => removeLogo.mutate()} loading={removeLogo.isPending}>
                    Remove
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      </Card>
    </div>
  )
}
