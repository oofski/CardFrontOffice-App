import { useEffect, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { peopleCleanInitials, peopleLongDay, peoplePeriodWords, type PeoplePayrollLock } from '@cfo/domain'
import { Button, Card, Input, Notice } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { usePeopleApi } from './data'

/**
 * The payroll day lock. On a run day the person chosen to sign off sees this
 * in place of People until they tick that payroll is done and sign with their
 * initials (or the owner lifts it). A different lock starts the form afresh.
 */
export function PayrollLock({ lock }: { lock: PeoplePayrollLock }) {
  const { url, refresh } = usePeopleApi()
  const [ticked, setTicked] = useState(false)
  const [initials, setInitials] = useState('')
  useEffect(() => {
    setTicked(false)
    setInitials('')
  }, [lock.key])
  const sign = useMutation({
    mutationFn: () => api.post(url('/signoff/sign'), { key: lock.key, initials, confirmed: ticked }),
    onSettled: () => void refresh()
  })
  const period = peoplePeriodWords(lock.periodStart, lock.periodEnd)
  const due = lock.daysLate === 0 ? `is due today (${peopleLongDay(lock.runOn)})` : `was due ${peopleLongDay(lock.runOn)}`
  const ready = ticked && peopleCleanInitials(initials) !== null

  return (
    <div className="pp-lock" role="dialog" aria-modal="false" aria-labelledby="pp-lock-title" data-testid="payroll-lock">
      <Card>
        <div className="stack">
          <h2 id="pp-lock-title" className="pp-lock-title">
            Payroll sign-off
          </h2>
          {lock.kind === 'test' ? <Notice tone="warning">A test, sent by the owner from People → Payroll sign-off.</Notice> : null}
          <p>
            Payroll for <b>{period}</b> {due}. People stays locked until you confirm it is done and sign with your initials.
          </p>
          <label className="pp-lock-tick">
            <input type="checkbox" checked={ticked} disabled={sign.isPending} onChange={(e) => setTicked(e.target.checked)} />
            <span>I have run payroll for {period}.</span>
          </label>
          <label className="field pp-lock-initials">
            <span className="pp-label">Your initials</span>
            <Input
              value={initials}
              maxLength={8}
              autoComplete="off"
              placeholder="e.g. AB"
              disabled={sign.isPending}
              onChange={(e) => setInitials(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && ready && !sign.isPending) sign.mutate()
              }}
            />
          </label>
          {sign.isError ? <Notice tone="error">{errorMessage(sign.error)}</Notice> : null}
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <Button variant="primary" loading={sign.isPending} disabled={!ready} onClick={() => sign.mutate()}>
              Sign and continue
            </Button>
          </div>
        </div>
      </Card>
    </div>
  )
}
