import { useState, type FormEvent } from 'react'
import { Link, useSearch } from '@tanstack/react-router'
import { Button, Field, Input, Notice } from '@cfo/ui'
import { errorMessage } from '../../lib/api'
import { auth } from '../../lib/auth'
import { AuthLayout, safeNext } from './AuthLayout'

/** The second step of signing in: a code from the authenticator app, or a backup code. */
export function TwoFactorVerify() {
  const search = useSearch({ strict: false }) as { next?: string }
  const [code, setCode] = useState('')
  const [backup, setBackup] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      if (backup) await auth.verifyBackupCode(code.trim())
      else await auth.verifyTotp(code.replace(/\s/g, ''))
      window.location.assign(safeNext(search.next))
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  return (
    <AuthLayout title="Two-step verification" sub={backup ? 'Enter one of the backup codes you saved.' : 'Enter the six-digit code from your authenticator app.'} footer={<Link to="/sign-in">Start again</Link>}>
      <form className="stack" onSubmit={submit}>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <Field label={backup ? 'Backup code' : 'Code'} htmlFor="code">
          <Input id="code" autoComplete="one-time-code" inputMode={backup ? 'text' : 'numeric'} required autoFocus value={code} onChange={(e) => setCode(e.target.value)} />
        </Field>
        <Button variant="primary" type="submit" loading={busy} block>
          Verify
        </Button>
        <Button variant="ghost" block onClick={() => setBackup(!backup)}>
          {backup ? 'Use my authenticator app' : 'Use a backup code instead'}
        </Button>
      </form>
    </AuthLayout>
  )
}
