import { useState, type FormEvent } from 'react'
import { Link, Navigate } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { Badge, Button, Card, CenterLoader, Field, Input, Notice, PageHead } from '@cfo/ui'
import { errorMessage } from '../lib/api'
import { auth } from '../lib/auth'
import { useMe } from '../lib/session'
import { Appearance } from './Appearance'
import { TwoFactorSetup } from './TwoFactorSetup'

/** My account: two-step verification, password, sign out. Not part of any workspace. */
export function Account() {
  const me = useMe()
  const qc = useQueryClient()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [pwMsg, setPwMsg] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)
  const [disablePw, setDisablePw] = useState('')
  const [tfMsg, setTfMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  if (me.isLoading) return <CenterLoader />
  const user = me.data?.user
  if (!user) return <Navigate to="/sign-in" search={{ next: '/account' }} />
  const inSupport = !!me.data?.support

  const changePassword = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    setBusy(true)
    setPwMsg(null)
    try {
      await auth.changePassword(current, next)
      setCurrent('')
      setNext('')
      setPwMsg({ tone: 'success', text: 'Password changed. Your other devices were signed out.' })
    } catch (err) {
      setPwMsg({ tone: 'error', text: errorMessage(err) })
    } finally {
      setBusy(false)
    }
  }

  const disable = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    setBusy(true)
    setTfMsg(null)
    try {
      await auth.disableTwoFactor(disablePw)
      setDisablePw('')
      await qc.invalidateQueries()
    } catch (err) {
      setTfMsg(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="page narrow">
      <PageHead
        title="My account"
        sub={`${user.name} · ${user.email}`}
        actions={
          <>
            <Link className="btn" to="/">
              Back
            </Link>
            <Button
              onClick={async () => {
                await auth.signOut().catch(() => undefined)
                qc.clear()
                window.location.assign('/sign-in')
              }}
            >
              Sign out
            </Button>
          </>
        }
      />
      {inSupport ? <Notice tone="warning">Support access cannot change this person's password or two-step settings.</Notice> : null}
      <div className="stack">
        <Card title="Appearance">
          <Appearance disabled={inSupport} />
        </Card>
        <Card title={<div className="row"><h2>Two-step verification</h2>{user.twoFactorEnabled ? <Badge tone="success">On</Badge> : <Badge tone="warning">Off</Badge>}</div>}>
          {user.twoFactorEnabled ? (
            <form className="stack" onSubmit={disable} style={{ maxWidth: 420 }}>
              <p className="muted">You enter a six-digit code after your password, by email or from your authenticator app. Workspace owners and platform admins must keep this on.</p>
              {tfMsg ? <Notice tone="error">{tfMsg}</Notice> : null}
              <Field label="Password, to turn it off" htmlFor="tf-off">
                <Input id="tf-off" type="password" required value={disablePw} onChange={(e) => setDisablePw(e.target.value)} disabled={inSupport} />
              </Field>
              <div>
                <Button variant="danger" type="submit" loading={busy} disabled={inSupport}>
                  Turn off two-step verification
                </Button>
              </div>
            </form>
          ) : inSupport ? (
            <p className="muted">Off.</p>
          ) : (
            <TwoFactorSetup intro="Adds a six-digit code after your password, by email or from an authenticator app. Required for workspace owners and platform admins." />
          )}
        </Card>
        <Card title="Password">
          <form className="stack" onSubmit={changePassword} style={{ maxWidth: 420 }}>
            {pwMsg ? <Notice tone={pwMsg.tone}>{pwMsg.text}</Notice> : null}
            <Field label="Current password" htmlFor="pw-current">
              <Input id="pw-current" type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} disabled={inSupport} />
            </Field>
            <Field label="New password" htmlFor="pw-new" hint="At least 10 characters.">
              <Input id="pw-new" type="password" autoComplete="new-password" minLength={10} required value={next} onChange={(e) => setNext(e.target.value)} disabled={inSupport} />
            </Field>
            <div>
              <Button type="submit" loading={busy} disabled={inSupport}>
                Change password
              </Button>
            </div>
          </form>
        </Card>
      </div>
    </div>
  )
}
