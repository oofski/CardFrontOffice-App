import { useCallback, useMemo, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { parseMoneyToCents, peopleRangePresets, peopleRateOn, type PeoplePayRate, type PeoplePayType } from '@cfo/domain'
import { Button, Card, CenterLoader, Empty, Field, Input, Modal, Notice } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { centsInput, Flash, hoursText, money, RangePicker, startRange, Tile, useFlash, type Range } from './bits'
import { roleLabel, usePeopleApi, usePeopleMe, type PayCost, type PayOverview, type PayPerson } from './data'

/**
 * PAY: what each person is paid from a day on, a month's bonus that replaces
 * the usual one, and what the team cost over a range. Amounts are typed as
 * dollars and kept as whole cents. Owner only unless granted (pay.manage).
 */

function payAmount(r: PeoplePayRate): string {
  return r.payType === 'salary' ? `${money(r.annualSalaryCents)}/yr` : `${money(r.hourlyRateCents)}/hr`
}

export function Pay() {
  const me = usePeopleMe()
  const { url, key, refresh } = usePeopleApi()
  const pay = useQuery({ queryKey: key('pay'), queryFn: () => api.get<PayOverview>(url('/pay')) })
  const [editing, setEditing] = useState<PayPerson | null>(null)
  const [bonusFor, setBonusFor] = useState<PayPerson | null>(null)
  const [flash, showFlash] = useFlash()
  const close = useCallback(() => {
    setEditing(null)
    setBonusFor(null)
  }, [])
  const removeRate = useMutation({ mutationFn: (id: string) => api.del(url(`/pay/rates/${id}`)), onSuccess: () => void refresh() })

  if (pay.isLoading || !me.data) return <CenterLoader />
  if (pay.isError || !pay.data) return <Notice tone="error">{errorMessage(pay.error)}</Notice>
  const today = pay.data.today
  const people = [...pay.data.people.filter((p) => p.staff.active), ...pay.data.people.filter((p) => !p.staff.active)]

  return (
    <div className="stack">
      <Notice tone="info">
        <b>Setting new pay does not change the past.</b> A rate starts on a day and runs until the next one starts, so a raise in June leaves May priced at May’s rate. Anybody with hours
        and no rate is left out of the cost and named, rather than counted as free. A salary counts a twelfth of the year each month, spread over that month’s days, whatever hours were
        clocked.
      </Notice>
      <Flash text={flash} />
      {removeRate.isError ? <Notice tone="error">{errorMessage(removeRate.error)}</Notice> : null}
      <Card flush title="Pay rates">
        {people.length === 0 ? (
          <Empty title="Nobody on the team yet." />
        ) : (
          <div className="table-scroll">
            <table className="table pp-cards">
              <thead>
                <tr>
                  <th>Person</th>
                  <th className="num">Pay</th>
                  <th className="num">Monthly bonus</th>
                  <th>Since</th>
                  <th>Pay history</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {people.map((p) => {
                  const current = p.current
                  const history = p.history.filter((r) => r.id !== current?.id)
                  return (
                    <tr key={p.staff.id} data-testid="pay-row">
                      <td className="pp-card-head">
                        <b>{p.staff.name}</b>
                        <span className="muted small">
                          {' '}
                          {p.staff.title || roleLabel(p.staff.role)}
                          {!p.staff.active ? (p.staff.leftOn ? ` · left ${p.staff.leftOn}` : ' · not active') : ''}
                        </span>
                      </td>
                      <td className="num mono" data-label="Pay">
                        {current ? payAmount(current) : <span className="muted">not set</span>}
                      </td>
                      <td className="num mono" data-label="Monthly bonus">
                        {current ? money(current.monthlyBonusCents) : <span className="muted">not set</span>}
                      </td>
                      <td data-label="Since">{current ? current.effectiveFrom : '—'}</td>
                      <td data-label="Pay history">
                        {history.length === 0 && !p.next ? (
                          <span className="muted">{current ? 'no changes yet' : '—'}</span>
                        ) : (
                          <ul className="pp-history">
                            {history.map((r) => (
                              <li key={r.id}>
                                <span>
                                  {r.effectiveFrom > today ? 'From' : 'Was'} {payAmount(r)} · {r.effectiveFrom}
                                </span>
                                <button
                                  type="button"
                                  className="link-button pp-danger-text small"
                                  title="Remove this rate"
                                  onClick={() => {
                                    if (window.confirm('Remove this pay rate?')) removeRate.mutate(r.id)
                                  }}
                                >
                                  Remove
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                        {p.bonusMonths.length > 0 ? (
                          <div className="muted small">Bonus months: {p.bonusMonths.map((b) => `${b.month} ${money(b.amountCents)}`).join(', ')}</div>
                        ) : null}
                      </td>
                      <td className="pp-cell-action">
                        <span className="row" style={{ justifyContent: 'flex-end' }}>
                          <Button size="sm" onClick={() => setEditing(p)}>
                            {current ? 'Change' : 'Set pay'}
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setBonusFor(p)} disabled={!current}>
                            A month’s bonus
                          </Button>
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Cost />
      {editing ? (
        <RateModal
          person={editing}
          today={today}
          onClose={close}
          onSaved={() => {
            setEditing(null)
            showFlash('Pay saved.')
            void refresh()
          }}
        />
      ) : null}
      {bonusFor ? (
        <BonusModal
          person={bonusFor}
          today={today}
          onClose={close}
          onSaved={(text) => {
            setBonusFor(null)
            showFlash(text)
            void refresh()
          }}
        />
      ) : null}
    </div>
  )
}

function RateModal({ person, today, onClose, onSaved }: { person: PayPerson; today: string; onClose: () => void; onSaved: () => void }) {
  const { url } = usePeopleApi()
  const start = person.current
  const [payType, setPayType] = useState<PeoplePayType>(start?.payType ?? 'hourly')
  const [hourly, setHourly] = useState(centsInput(start?.hourlyRateCents ?? null))
  const [salary, setSalary] = useState(centsInput(start?.annualSalaryCents ?? null))
  const [bonus, setBonus] = useState(centsInput(start?.monthlyBonusCents ?? 0))
  const [from, setFrom] = useState(today)
  const hourlyCents = parseMoneyToCents(hourly || '0')
  const salaryCents = parseMoneyToCents(salary || '0')
  const bonusCents = parseMoneyToCents(bonus || '0')
  const problem =
    (payType === 'hourly' ? hourlyCents === null || hourlyCents < 0 : salaryCents === null || salaryCents < 0) || bonusCents === null || bonusCents < 0 ? 'Type amounts like 18.50.' : null
  const save = useMutation({
    mutationFn: () =>
      api.post(url('/pay/rates'), {
        staffId: person.staff.id,
        payType,
        hourlyRateCents: payType === 'hourly' ? hourlyCents : 0,
        annualSalaryCents: payType === 'salary' ? salaryCents : 0,
        monthlyBonusCents: bonusCents,
        effectiveFrom: from
      }),
    onSuccess: onSaved
  })
  return (
    <Modal
      title={`Pay for ${person.staff.name}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={save.isPending} disabled={!!problem || !from} onClick={() => save.mutate()}>
            Save pay
          </Button>
        </>
      }
    >
      <div className="stack">
        {save.isError ? <Notice tone="error">{errorMessage(save.error)}</Notice> : null}
        <div className="field">
          <span className="pp-label">How they are paid</span>
          <span className="seg" role="tablist" aria-label="How they are paid">
            <button type="button" role="tab" aria-selected={payType === 'hourly'} onClick={() => setPayType('hourly')}>
              Hourly
            </button>
            <button type="button" role="tab" aria-selected={payType === 'salary'} onClick={() => setPayType('salary')}>
              Salary
            </button>
          </span>
        </div>
        {payType === 'hourly' ? (
          <Field label="Hourly rate" htmlFor="pp-rate" hint="What an hour on the clock costs.">
            <Input id="pp-rate" inputMode="decimal" placeholder="0.00" value={hourly} onChange={(e) => setHourly(e.target.value)} />
          </Field>
        ) : (
          <Field label="Salary (per year)" htmlFor="pp-salary" hint={salaryCents ? `About ${money(Math.round(salaryCents / 12))} a month.` : undefined}>
            <Input id="pp-salary" inputMode="decimal" placeholder="0.00" value={salary} onChange={(e) => setSalary(e.target.value)} />
          </Field>
        )}
        <Field label="Monthly bonus" htmlFor="pp-bonus" hint="The usual one. A month that was different is set separately.">
          <Input id="pp-bonus" inputMode="decimal" placeholder="0.00" value={bonus} onChange={(e) => setBonus(e.target.value)} />
        </Field>
        <Field label="Starts on" htmlFor="pp-from" hint={start ? 'Everything before this day stays priced at the old rate.' : 'The first day this pay applies.'}>
          <Input id="pp-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        {problem ? <p className="muted small">{problem}</p> : null}
      </div>
    </Modal>
  )
}

function BonusModal({ person, today, onClose, onSaved }: { person: PayPerson; today: string; onClose: () => void; onSaved: (text: string) => void }) {
  const { url } = usePeopleApi()
  const [month, setMonth] = useState(today.slice(0, 7))
  const existing = person.bonusMonths.find((b) => b.month === month)
  const [amount, setAmount] = useState(centsInput(existing?.amountCents ?? null))
  const standing = peopleRateOn(person.history, `${month}-01`)?.monthlyBonusCents ?? person.current?.monthlyBonusCents ?? 0
  const cents = parseMoneyToCents(amount)
  const set = useMutation({
    mutationFn: (amountCents: number | null) => api.put(url('/pay/bonus-month'), { staffId: person.staff.id, month, amountCents }),
    onSuccess: (_r, amountCents) => onSaved(amountCents === null ? 'Back to the usual bonus.' : 'Bonus saved.')
  })
  return (
    <Modal
      title={`A month’s bonus for ${person.staff.name}`}
      onClose={onClose}
      footer={
        <>
          {existing ? (
            <Button loading={set.isPending && set.variables === null} onClick={() => set.mutate(null)}>
              Back to the usual
            </Button>
          ) : null}
          <Button variant="primary" loading={set.isPending && set.variables !== null} disabled={cents === null || cents < 0} onClick={() => set.mutate(cents)}>
            Save bonus
          </Button>
        </>
      }
    >
      <div className="stack">
        {set.isError ? <Notice tone="error">{errorMessage(set.error)}</Notice> : null}
        <Field label="Month" htmlFor="pp-bonus-month">
          <Input
            id="pp-bonus-month"
            type="month"
            value={month}
            onChange={(e) => {
              setMonth(e.target.value)
              const b = person.bonusMonths.find((x) => x.month === e.target.value)
              setAmount(centsInput(b?.amountCents ?? null))
            }}
          />
        </Field>
        <Field label="Bonus that month" htmlFor="pp-bonus-amount" hint="Zero is a real answer: it means no bonus that month.">
          <Input id="pp-bonus-amount" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <p className="muted small">{standing ? `Usually ${money(standing)} a month. This replaces that, for one month only.` : 'No standing bonus is set for them yet.'}</p>
      </div>
    </Modal>
  )
}

/** What the team cost for a range: wages from closed hours, salaries and bonuses spread by day. */
function Cost() {
  const me = usePeopleMe()
  const { url, key } = usePeopleApi()
  const presets = useMemo(() => (me.data ? peopleRangePresets(me.data.payroll, me.data.today) : []), [me.data])
  const [range, setRange] = useState<Range | null>(null)
  const r = range ?? (presets.length ? startRange(presets, 'this-month') : null)
  const cost = useQuery({
    queryKey: key('pay', 'cost', r?.from, r?.to),
    queryFn: () => api.get<PayCost>(url(`/pay/cost?from=${r!.from}&to=${r!.to}`)),
    enabled: !!r
  })
  if (!r) return null
  const c = cost.data
  return (
    <Card flush title="What the team cost" actions={<RangePicker presets={presets} value={r} onChange={setRange} />}>
      {cost.isLoading ? (
        <CenterLoader />
      ) : cost.isError || !c ? (
        <div className="card-body">
          <Notice tone="error">{errorMessage(cost.error)}</Notice>
        </div>
      ) : (
        <div className="stack">
          <div className="grid-3 pp-tiles pp-pad">
            <Tile label="Wages and salaries" value={money(c.wagesCents)} />
            <Tile label="Bonuses" value={money(c.bonusesCents)} />
            <Tile label="Total" value={money(c.totalCents)} sub={c.to < r.to ? `Up to today (${c.to}).` : undefined} />
          </div>
          {c.gaps.length > 0 || c.openEntries > 0 ? (
            <div className="pp-pad-x stack tight">
              {c.gaps.map((g) => (
                <Notice key={g} tone="warning">
                  {g}
                </Notice>
              ))}
              {c.openEntries > 0 ? (
                <Notice tone="neutral">
                  {c.openEntries} {c.openEntries === 1 ? 'person is' : 'people are'} still on the clock; those hours count once they clock out.
                </Notice>
              ) : null}
            </div>
          ) : null}
          {c.people.length === 0 ? (
            <Empty title="Nothing to cost in this range" />
          ) : (
            <div className="table-scroll">
              <table className="table pp-cards">
                <thead>
                  <tr>
                    <th>Person</th>
                    <th className="num">Hours</th>
                    <th className="num">Wages</th>
                    <th className="num">Salary</th>
                    <th className="num">Bonus</th>
                    <th className="num">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {c.people.map((p) => (
                    <tr key={p.staffId}>
                      <td className="pp-card-head">
                        <b>{p.name}</b>
                      </td>
                      <td className="num" data-label="Hours">
                        {p.minutes ? hoursText(p.minutes) : '—'}
                      </td>
                      <td className="num mono" data-label="Wages">
                        {money(p.wagesCents - p.salaryCents)}
                      </td>
                      <td className="num mono" data-label="Salary">
                        {money(p.salaryCents)}
                      </td>
                      <td className="num mono" data-label="Bonus">
                        {money(p.bonusCents)}
                      </td>
                      <td className="num mono" data-label="Total">
                        <b>{money(p.totalCents)}</b>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </Card>
  )
}
