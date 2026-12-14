import { useEffect, useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import QRCode from 'qrcode'
import { Button, Card, CopyButton, Field, Input, Notice } from '@cfo/ui'
import { errorMessage } from '../lib/api'
import { auth, secretFromUri } from '../lib/auth'

/**
 * Turn on two-step verification: confirm the password, scan the QR code (or
 * type the key), enter a code to prove it works, save the backup codes.
 * Required for workspace owners and platform admins; optional for everyone else.
 */
export function TwoFactorSetup({ onDone, intro }: { onDone?: () => void; intro?: string }) {
  const qc = useQueryClient()
  const [password, setPassword] = useState('')
  const [uri, setUri] = useState<string | null>(null)
  const [backupCodes, setBackupCodes] = useState<string[]>([])
  const [qr, setQr] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [verified, setVerified] = useState(false)

  useEffect(() => {
    if (!uri) return
    let alive = true
    QRCode.toDataURL(uri, { margin: 1, width: 176 }).then(
      (d) => alive && setQr(d),
      () => alive && setQr(null)
    )
    return () => {
      alive = false
    }
  }, [uri])

  const start = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const r = await auth.enableTwoFactor(password)
      setUri(r.totpURI)
      setBackupCodes(r.backupCodes ?? [])
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const verify = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await auth.verifyTotp(code.replace(/\s/g, ''))
      // Do NOT refetch yet: the screens that show this component swap it out
      // the moment two-step reads as on, and the backup codes would vanish
      // before anyone could save them. "Done" refetches.
      setVerified(true)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  if (verified) {
    return (
      <div className="stack">
        <Notice tone="success">Two-step verification is on. From now on you will enter a code from your app after your password.</Notice>
        {backupCodes.length ? (
          <Card title="Save your backup codes" actions={<CopyButton text={backupCodes.join('\n')} label="Copy all" />}>
            <p className="muted">Each one works once, if you ever lose your phone. Keep them somewhere safe, not on the phone.</p>
            <div className="backup-codes mono">
              {backupCodes.map((c) => (
                <span key={c}>{c}</span>
              ))}
            </div>
          </Card>
        ) : null}
        <div>
          <Button
            variant="primary"
            onClick={async () => {
              await qc.invalidateQueries()
              onDone?.()
            }}
          >
            {onDone ? 'Continue' : 'Done'}
          </Button>
        </div>
      </div>
    )
  }

  if (!uri) {
    return (
      <form className="stack" onSubmit={start} style={{ maxWidth: 420 }}>
        {intro ? <p className="muted">{intro}</p> : null}
        {error ? <Notice tone="error">{error}</Notice> : null}
        <Field label="Confirm your password" htmlFor="tf-password">
          <Input id="tf-password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <div>
          <Button variant="primary" type="submit" loading={busy}>
            Set up two-step verification
          </Button>
        </div>
      </form>
    )
  }

  const secret = secretFromUri(uri)
  return (
    <form className="stack" onSubmit={verify} style={{ maxWidth: 520 }}>
      <p>Scan this with an authenticator app (Google Authenticator, 1Password, Authy and the like), then type the six-digit code it shows.</p>
      <div className="row" style={{ alignItems: 'flex-start', gap: 16 }}>
        {qr ? <img src={qr} width={176} height={176} alt="QR code for your authenticator app" className="qr" /> : null}
        <div className="stack tight grow">
          <span className="muted small">Can't scan? Type this key into the app:</span>
          <code className="totp-secret" data-testid="totp-secret">
            {secret}
          </code>
          <div>
            <CopyButton text={secret} label="Copy key" />
          </div>
        </div>
      </div>
      {error ? <Notice tone="error">{error}</Notice> : null}
      <Field
        label="Code from the app"
        htmlFor="tf-code"
        hint="The code changes every 30 seconds. If it is refused: set your phone’s date and time to automatic, and if you started this setup more than once, delete the older Card Front Office entry in the app and scan the code above again."
      >
        <Input id="tf-code" inputMode="numeric" autoComplete="one-time-code" required value={code} onChange={(e) => setCode(e.target.value)} style={{ maxWidth: 200 }} />
      </Field>
      <div>
        <Button variant="primary" type="submit" loading={busy}>
          Turn on two-step verification
        </Button>
      </div>
    </form>
  )
}
