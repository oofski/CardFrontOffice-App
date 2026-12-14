import { useMutation, useQuery } from '@tanstack/react-query'
import { peopleLongDay, peoplePeriodWords } from '@cfo/domain'
import { Badge, Button, Card, CenterLoader, Notice, Select } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { formatInstant } from '../../lib/format'
import { Flash, useFlash } from './bits'
import { usePeopleApi, usePeopleMe, type SignoffPanel } from './data'

/**
 * PAYROLL SIGN-OFF, the owner's panel. Whoever is chosen here finds People
 * locked on every payroll run day until they tick that payroll is done and
 * sign with their initials. A signed payroll closes that period's hours; the
 * owner can reopen it to correct them.
 */
export function Signoff() {
  const me = usePeopleMe()
  const { url, key, refresh } = usePeopleApi()
  const panel = useQuery({ queryKey: key('signoff'), queryFn: () => api.get<SignoffPanel>(url('/signoff')) })
  const [flash, showFlash] = useFlash()
  const act = useMutation({
    mutationFn: (a: { run: () => Promise<unknown>; done: string }) => a.run(),
    onSuccess: (_r, a) => {
      showFlash(a.done)
      void refresh()
    }
  })

  if (panel.isLoading || !me.data) return <CenterLoader />
  if (panel.isError || !panel.data) return <Notice tone="error">{errorMessage(panel.error)}</Notice>
  const v = panel.data
  const chosen = v.setting.staffId ?? ''
  const who = v.chosenName ?? 'They'
  const next = v.upcoming[0] ?? null
  const busy = act.isPending

  return (
    <div className="stack">
      <Card title="Payroll sign-off">
        <div className="stack">
          <p className="muted">
            On every payroll run day the person chosen here finds People locked from midnight until they tick that payroll is done and sign with their initials. A signed payroll
            closes that period’s hours, so nobody can change them afterwards unless you reopen it.
          </p>
          <p className="muted small">{me.data.payroll.explainer}</p>
          <label className="field pp-narrow">
            <span className="pp-label">Who signs off</span>
            <Select
              value={chosen}
              disabled={busy}
              aria-label="Who signs off"
              onChange={(e) => {
                // Read the choice now: the mutation runs after React has put the select back.
                const staffId = e.target.value || null
                act.mutate({
                  run: () => api.put(url('/signoff/person'), { staffId }),
                  done: staffId ? 'Saved.' : 'Nobody is locked on payroll days now.'
                })
              }}
            >
              <option value="">Nobody</option>
              {v.candidates.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.employeeCode ? ` (${c.employeeCode})` : ''}
                </option>
              ))}
            </Select>
          </label>
          {chosen && v.setting.since ? <p className="muted small">Switched on {peopleLongDay(v.setting.since)}. Payroll days before that never lock.</p> : null}
          <Flash text={flash} />
          {act.isError ? <Notice tone="error">{errorMessage(act.error)}</Notice> : null}
          {chosen ? (
            <div className="pp-status" data-locked={v.pending ? 'true' : 'false'} data-testid="signoff-status">
              <div>
                {v.pending ? (
                  <>
                    <b>Locked now.</b>{' '}
                    {v.pending.kind === 'test'
                      ? `Waiting for ${who} to sign the test you sent.`
                      : `Waiting for ${who} to sign off payroll for ${peoplePeriodWords(v.pending.periodStart, v.pending.periodEnd)} (run ${peopleLongDay(v.pending.runOn)}).`}
                  </>
                ) : (
                  <>
                    <b>Not locked.</b>
                    {next ? ` Next lock: ${peopleLongDay(next.runOn)}, from midnight, for payroll for ${peoplePeriodWords(next.start, next.end)}.` : ''}
                  </>
                )}
              </div>
              {v.pending ? (
                <Button size="sm" disabled={busy} onClick={() => act.mutate({ run: () => api.post(url('/signoff/lift')), done: 'Lock lifted.' })}>
                  Lift the lock
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      </Card>
      {chosen ? (
        <div className="grid-2">
          <Card title="Coming up">
            <ul className="pp-list">
              {v.upcoming.map((r) => (
                <li key={r.runOn} className="pp-list-row">
                  <span className="pp-when">
                    <b>{peopleLongDay(r.runOn)}</b>
                  </span>
                  <span className="pp-what">Payroll for {peoplePeriodWords(r.start, r.end)}</span>
                </li>
              ))}
            </ul>
          </Card>
          <Card title="Test it">
            <div className="stack">
              <p className="muted small">Puts the same lock on {who} straight away, as on a payroll day. It stays until they sign, or you press Lift the lock.</p>
              <span>
                <Button
                  disabled={busy || !!v.pending}
                  onClick={() => act.mutate({ run: () => api.post(url('/signoff/test')), done: `Locked. ${who} sees it the next time People loads, within a minute.` })}
                >
                  Lock now (test)
                </Button>
              </span>
            </div>
          </Card>
        </div>
      ) : null}
      {v.history.length > 0 ? (
        <Card flush title="Signed before">
          <div className="table-scroll">
            <table className="table pp-cards">
              <tbody>
                {v.history.map((h) => (
                  <tr key={h.id} data-testid="signoff-history">
                    <td className="muted nowrap" data-label="When">
                      {formatInstant(h.reopenedAt ?? h.signedAt ?? h.liftedAt ?? h.requestedAt, me.data.timeZone)}
                    </td>
                    <td className="pp-card-head">
                      {h.kind === 'test' ? 'Test' : `Payroll for ${peoplePeriodWords(h.periodStart, h.periodEnd)} (run ${peopleLongDay(h.runOn)})`}
                      <span className="muted small"> · {h.staffName}</span>
                    </td>
                    <td data-label="Answer">
                      {h.reopenedAt ? (
                        <Badge tone="warning">Reopened{h.reopenedByName ? ` by ${h.reopenedByName}` : ''}</Badge>
                      ) : h.signedAt ? (
                        <Badge tone="success">Signed {h.initials ?? ''}</Badge>
                      ) : h.liftedAt ? (
                        <Badge>Lifted{h.liftedByName ? ` by ${h.liftedByName}` : ''}</Badge>
                      ) : (
                        <Badge tone="brand">Waiting to be signed</Badge>
                      )}
                    </td>
                    <td className="pp-cell-action">
                      {h.closesHours ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => {
                            if (window.confirm(`Reopen ${peoplePeriodWords(h.periodStart, h.periodEnd)}? Its hours can be changed again until it is signed off.`)) {
                              act.mutate({ run: () => api.post(url(`/signoff/${h.id}/reopen`)), done: 'Reopened. Its hours can be corrected now.' })
                            }
                          }}
                        >
                          Reopen
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}
    </div>
  )
}
