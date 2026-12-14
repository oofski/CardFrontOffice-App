import { useEffect, useState, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { CLIENT_STAGE_LABELS, CLIENT_STAGES, formatCents } from '@cfo/domain'
import { Badge, BrandMark, CenterLoader, Empty, Notice } from '@cfo/ui'
import { api, errorMessage } from '../../lib/api'
import { formatDate, formatDay, relativeDays } from '../../lib/format'
import { BarChart, compactMoney, type BarDatum } from './Charts'
import { eventWords } from './events'
import { planLabel } from './Workspaces'

interface Ref {
  id: string
  name: string
  detail?: string
}

export interface Dashboard {
  today: string
  timeZone: string
  generatedAt: string
  clients: {
    total: number
    byStage: Record<string, number>
    byStatus: Record<string, number>
    newLast7Days: number
    newLast30Days: number
    activeLast7Days: number
    newByMonth: Array<{ month: string; count: number }>
    newest: Array<Ref & { createdAt: string; plan: string | null }>
  }
  revenue: {
    monthlyCents: number
    annualRunRateCents: number
    avgPerPayingCents: number
    payingClients: number
    trialClients: number
    trialMonthlyCents: number
    projectedMonthlyCents: number
    changeLast30DaysCents: number | null
    unpriced: Ref[]
    byPlan: Array<{ plan: string; label: string; clients: number; paying: number; monthlyCents: number }>
    top: Array<Ref & { plan: string | null; monthlyCents: number; people: number }>
    trackingSince: string | null
    byMonth: Array<{ month: string; monthlyCents: number | null; payingClients: number | null }>
    byDay: Array<{ day: string; monthlyCents: number | null; payingClients: number | null }>
  }
  people: { total: number; activeToday: number; activeLast7Days: number; activeLast30Days: number; perClient: number }
  attention: {
    followUpsDue: Array<{ id: string; title: string; dueDate: string; orgId: string | null; orgName: string | null; assigneeName: string | null; overdue: boolean }>
    openFollowUps: number
    trialsEnding: Array<Ref & { endsAt: string }>
    paymentProblems: Ref[]
    atRisk: Ref[]
    quiet: Array<Ref & { lastActiveAt: string | null }>
  }
  support: { visitsLast7Days: number; activeNow: number }
  activity: Array<{ id: string; action: string; orgId: string | null; orgName: string | null; userName: string | null; createdAt: string }>
  system: {
    version: string
    environment: string
    mail: string
    database: 'ok'
    workerLastRunAt: string | null
    workerOk: boolean
    errorsLast24h: number
    errorsLast7d: number
    lastErrorAt: string | null
  }
}

/** Whole dollars when the amount is round, cents when it is not: $1,250 / $149.50. */
const money = (cents: number) => formatCents(cents).replace(/\.00$/, '')
const longDate = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const monthShort = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' })
const monthLong = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const n = (v: number) => v.toLocaleString('en-US')
const plural = (count: number, one: string, many = `${one}s`) => `${n(count)} ${count === 1 ? one : many}`

/**
 * /admin: the CEO view. A bento of the numbers that run the business: revenue
 * and where it is heading, clients, how much the app is used, what needs a look
 * today, and whether the system is healthy. Internal (test and demo)
 * workspaces are left out of every figure. Refreshes every minute.
 */
export function AdminDashboard() {
  const q = useQuery({ queryKey: ['admin', 'dashboard'], queryFn: () => api.get<Dashboard>('/api/admin/dashboard'), refetchInterval: 60_000 })
  const [range, setRange] = useState<'months' | 'days'>('months')
  const clock = useClock(q.data?.timeZone)
  if (q.isLoading) return <CenterLoader />
  if (q.isError || !q.data) return <div className="page"><Notice tone="error">{errorMessage(q.error)}</Notice></div>
  const d = q.data
  const r = d.revenue
  const a = d.attention
  const due = a.followUpsDue
  const overdue = due.filter((t) => t.overdue).length
  const needsLook = due.length + a.trialsEnding.length + a.paymentProblems.length + a.atRisk.length + a.quiet.length + r.unpriced.length
  const payingShare = d.clients.total ? r.payingClients / d.clients.total : 0

  const revenueBars: BarDatum[] =
    range === 'months'
      ? r.byMonth.map((m) => ({ key: m.month, label: monthShort(m.month), title: monthLong(m.month), value: m.monthlyCents }))
      : r.byDay.map((x) => ({ key: x.day, label: String(Number(x.day.slice(8))), title: formatDay(x.day), value: x.monthlyCents }))
  const noRevenueYet = r.byMonth.every((m) => !m.monthlyCents) && r.monthlyCents === 0
  const newBars: BarDatum[] = d.clients.newByMonth.map((m) => ({ key: m.month, label: monthShort(m.month).slice(0, 1), title: monthLong(m.month), value: m.count }))
  const planTotal = r.byPlan.reduce((s, p) => ({ clients: s.clients + p.clients, cents: s.cents + p.monthlyCents }), { clients: 0, cents: 0 })

  return (
    <div className="page wide dash">
      <div className="page-head">
        <div>
          <p className="eyebrow">CEO dashboard</p>
          <h1>{longDate(d.today)}</h1>
          <p>Figures leave out internal and demo workspaces · {d.timeZone.replace(/_/g, ' ')}</p>
        </div>
        <div className="row wrap">
          <Link className="btn" to="/admin/clients">
            All clients
          </Link>
          <Link className="btn btn-primary" to="/admin/new">
            Add a client →
          </Link>
        </div>
      </div>

      <div className="bento">
        {/* ------------------------------------------------ money */}
        <section className="tile span-3 hero-tile" data-testid="mrr">
          <span className="tile-label">Monthly recurring revenue</span>
          <Figure value={money(r.monthlyCents)} size="xl" />
          <Change cents={r.changeLast30DaysCents} />
          <div className="share">
            <div className="share-track" role="img" aria-label={`${r.payingClients} of ${d.clients.total} clients pay`}>
              <div className="share-fill" style={{ width: `${Math.min(100, payingShare * 100)}%` }} />
            </div>
            <div className="share-legend">
              <span>{plural(r.payingClients, 'paying client')}</span>
              <span>of {n(d.clients.total)}</span>
            </div>
          </div>
          <dl className="mini-kv">
            <div>
              <dt>Annual run rate</dt>
              <dd>{money(r.annualRunRateCents)}</dd>
            </div>
            <div>
              <dt>Avg per paying client</dt>
              <dd>{money(r.avgPerPayingCents)}</dd>
            </div>
          </dl>
        </section>

        <section className="tile span-6">
          <div className="tile-head">
            <span className="tile-label">Monthly revenue</span>
            <div className="seg" role="tablist" aria-label="Range">
              <button role="tab" aria-selected={range === 'months'} onClick={() => setRange('months')}>
                12 months
              </button>
              <button role="tab" aria-selected={range === 'days'} onClick={() => setRange('days')}>
                30 days
              </button>
            </div>
          </div>
          <BarChart
            data={revenueBars}
            format={money}
            axisFormat={compactMoney}
            name={range === 'months' ? 'Monthly revenue, last 12 months' : 'Monthly revenue, last 30 days'}
            labelEvery={range === 'months' ? 1 : 5}
            highlightLast
          />
          <p className="tile-foot">
            {noRevenueYet
              ? 'No revenue yet. Set a client’s monthly price on their page and it shows here.'
              : r.trackingSince
                ? `Recorded daily since ${formatDay(r.trackingSince)}. Earlier months have no bar.`
                : 'Recorded daily from today.'}
          </p>
        </section>

        <section className="tile span-3">
          <span className="tile-label">Projected monthly revenue</span>
          <Figure value={money(r.projectedMonthlyCents)} size="lg" />
          <span className="tile-sub">
            incl. {plural(r.trialClients, 'trial')}
            {r.trialClients ? ` worth ${money(r.trialMonthlyCents)}` : ''}
          </span>
          {a.paymentProblems.length ? (
            <div className="inset alert">
              <span className="inset-title">Payments</span>
              <Figure value={String(a.paymentProblems.length)} size="md" />
              <span>{a.paymentProblems.length === 1 ? 'client has a payment problem' : 'clients have payment problems'}</span>
              <span className="inset-icon bad" aria-hidden>
                !
              </span>
            </div>
          ) : (
            <div className="inset good">
              <span className="inset-title">Payments</span>
              <span>Every paying client is current</span>
              <span className="inset-icon ok" aria-hidden>
                ✓
              </span>
            </div>
          )}
          {r.unpriced.length ? <span className="tile-sub warn">{plural(r.unpriced.length, 'paying client')} with no price recorded</span> : null}
        </section>

        {/* ------------------------------------------------ clients and use */}
        <section className="tile span-3">
          <span className="tile-label">Clients</span>
          <div className="figure-list">
            <FigureRow value={n(d.clients.total)} label="Clients in all" />
            <FigureRow value={n(d.clients.newLast30Days)} label={`New in 30 days · ${n(d.clients.newLast7Days)} this week`} />
            <FigureRow value={n(d.clients.activeLast7Days)} label="Signed in this week" />
            <FigureRow value={n(d.clients.byStage.at_risk ?? 0)} label="At risk" tone={(d.clients.byStage.at_risk ?? 0) > 0 ? 'bad' : undefined} />
          </div>
        </section>

        <section className="tile span-3">
          <span className="tile-label">People using it</span>
          <div className="figure-list">
            <FigureRow value={n(d.people.total)} label="People with an account" />
            <FigureRow value={n(d.people.activeToday)} label="Active today" />
            <FigureRow value={n(d.people.activeLast7Days)} label="Active in 7 days" />
            <FigureRow value={n(d.people.activeLast30Days)} label="Active in 30 days" />
          </div>
        </section>

        <section className="tile span-2">
          <span className="tile-label">Clients by stage</span>
          <div className="meter-list compact">
            {CLIENT_STAGES.map((s) => {
              const count = d.clients.byStage[s] ?? 0
              const share = d.clients.total ? count / d.clients.total : 0
              return (
                <div className="meter-row" key={s}>
                  <span className="name">{CLIENT_STAGE_LABELS[s]}</span>
                  <span className="figure">{count}</span>
                  <div className="meter-track" role="img" aria-label={`${CLIENT_STAGE_LABELS[s]}: ${count} of ${d.clients.total} clients`}>
                    {count ? <div className="meter-fill" style={{ width: `${Math.max(share * 100, 4)}%` }} /> : null}
                  </div>
                </div>
              )
            })}
          </div>
        </section>

        <section className="tile span-2 stack-tiles">
          <div className={`inset ${overdue ? 'alert' : ''}`} data-testid="followups-due">
            <span className="inset-title">Follow-ups due</span>
            <Figure value={n(due.length)} size="md" />
            <span>
              {overdue ? `${n(overdue)} overdue · ` : ''}
              {n(a.openFollowUps)} open in all
            </span>
            {overdue ? (
              <span className="inset-icon bad" aria-hidden>
                !
              </span>
            ) : null}
          </div>
          <div className="inset">
            <span className="inset-title">Avg people per client</span>
            <Figure value={String(d.people.perClient)} size="md" />
            <span>{plural(d.support.visitsLast7Days, 'support visit')} this week</span>
          </div>
        </section>

        <section className="tile span-2">
          <span className="tile-label">New clients</span>
          <Figure value={n(d.clients.newByMonth.at(-1)?.count ?? 0)} size="md" />
          <span className="tile-sub">this month</span>
          <BarChart
            data={newBars}
            format={(v) => plural(v, 'new client')}
            axisFormat={(v) => (Number.isInteger(v) ? String(v) : '')}
            height={80}
            name="New clients by month, last 12 months"
            highlightLast
          />
        </section>

        {/* ------------------------------------------------ work */}
        <section className="tile span-6 flush">
          <div className="tile-head pad">
            <span className="tile-label">Needs a look</span>
            {needsLook ? <Badge tone="warning">{needsLook}</Badge> : <Badge tone="success">All clear</Badge>}
          </div>
          {needsLook === 0 ? (
            <Empty title="Nothing needs a look today">Payments are current, no follow-ups are due and nobody has gone quiet.</Empty>
          ) : (
            <div data-testid="needs-a-look">
              {due.length ? (
                <Group title="Follow-ups due">
                  {due.map((t) => (
                    <li key={t.id}>
                      <span>
                        {t.orgId ? (
                          <Link to="/admin/workspaces/$orgId" params={{ orgId: t.orgId }}>
                            {t.orgName}
                          </Link>
                        ) : (
                          <span className="muted">Internal</span>
                        )}
                        {' · '}
                        {t.title}
                      </span>
                      <span className="row nowrap">
                        {t.overdue ? <Badge tone="danger">Overdue</Badge> : <Badge tone="warning">Today</Badge>}
                        <span className="muted small">{t.assigneeName ?? 'Unassigned'}</span>
                      </span>
                    </li>
                  ))}
                </Group>
              ) : null}
              <ClientGroup title="Payment problems" list={a.paymentProblems} right={(c) => <Badge tone="danger">{c.detail?.replace('_', ' ')}</Badge>} />
              <ClientGroup title="Trials ending in 14 days" list={a.trialsEnding} right={(c) => <span className="muted small">ends {formatDate(c.endsAt)}</span>} />
              <ClientGroup title="At risk" list={a.atRisk} right={() => <Badge tone="warning">At risk</Badge>} />
              <ClientGroup title="Quiet for 14 days or more" list={a.quiet} right={(c) => <span className="muted small">last active {relativeDays(c.lastActiveAt)}</span>} />
              <ClientGroup title="Paying, but no price recorded" list={r.unpriced} right={() => <span className="muted small">add it on their page</span>} />
            </div>
          )}
        </section>

        <section className="tile span-3 flush">
          <div className="tile-head pad">
            <span className="tile-label">Revenue by plan</span>
          </div>
          <table className="table compact">
            <thead>
              <tr>
                <th>Plan</th>
                <th className="num">Clients</th>
                <th className="num">Monthly</th>
              </tr>
            </thead>
            <tbody>
              {r.byPlan.map((p) => (
                <tr key={p.plan} className={p.clients ? '' : 'dim'}>
                  <td>{p.label}</td>
                  <td className="num">{n(p.clients)}</td>
                  <td className="num">{money(p.monthlyCents)}</td>
                </tr>
              ))}
              <tr className="total-row">
                <td>Total</td>
                <td className="num">{n(planTotal.clients)}</td>
                <td className="num">{money(planTotal.cents)}</td>
              </tr>
            </tbody>
          </table>
        </section>

        <section className="tile span-3 flush">
          <div className="tile-head pad">
            <span className="tile-label">Newest clients</span>
          </div>
          {d.clients.newest.length ? (
            <ul className="attention-list stacked-list">
              {d.clients.newest.map((c) => (
                <li key={c.id}>
                  <Link to="/admin/workspaces/$orgId" params={{ orgId: c.id }}>
                    {c.name}
                  </Link>
                  <span className="muted small nowrap">
                    {planLabel(c.plan)} · {formatDate(c.createdAt)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <Empty title="No clients yet">
              <Link to="/admin/new">Add your first client</Link>
            </Empty>
          )}
        </section>

        {/* ------------------------------------------------ who, what, health */}
        <section className="tile span-4 flush">
          <div className="tile-head pad">
            <span className="tile-label">Top clients by revenue</span>
          </div>
          {r.top.length ? (
            <table className="table compact">
              <tbody>
                {r.top.map((c, i) => (
                  <tr key={c.id}>
                    <td className="rank">{i + 1}</td>
                    <td>
                      <Link to="/admin/workspaces/$orgId" params={{ orgId: c.id }}>
                        {c.name}
                      </Link>
                      <div className="muted small">
                        {planLabel(c.plan)} · {plural(c.people, 'person', 'people')}
                      </div>
                    </td>
                    <td className="num strong">{money(c.monthlyCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty title="No paying clients yet" />
          )}
        </section>

        <section className="tile span-5 flush">
          <div className="tile-head pad">
            <span className="tile-label">Recent activity</span>
            <Link className="small" to="/admin/audit">
              Audit log →
            </Link>
          </div>
          {d.activity.length ? (
            <ul className="feed">
              {d.activity.map((e) => (
                <li key={e.id}>
                  <span className="feed-dot" aria-hidden />
                  <span className="grow">
                    <span className="feed-what">{eventWords(e.action)}</span>
                    <span className="muted small">
                      {e.orgId && e.orgName ? (
                        <Link to="/admin/workspaces/$orgId" params={{ orgId: e.orgId }}>
                          {e.orgName}
                        </Link>
                      ) : (
                        'Platform'
                      )}
                      {e.userName ? ` · ${e.userName}` : ''}
                    </span>
                  </span>
                  <span className="muted small nowrap">{ago(e.createdAt)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <Empty title="Nothing has happened yet" />
          )}
        </section>

        <section className="tile span-3">
          <span className="tile-label">System health</span>
          <ul className="health">
            <Health ok label="App and API" detail={`Running · version ${d.system.version}`} />
            <Health ok label="Database" detail="Connected" />
            <Health ok={d.system.workerOk} label="Background jobs" detail={d.system.workerLastRunAt ? `Last ran ${ago(d.system.workerLastRunAt)}` : 'Not seen yet'} />
            <Health
              ok={d.system.mail !== 'dev'}
              warn={d.system.mail === 'dev'}
              label="Email"
              detail={d.system.mail === 'dev' ? 'Not sending: messages go to the logs' : `Sending with ${d.system.mail === 'resend' ? 'Resend' : 'Postmark'}`}
            />
            <Health
              ok={d.system.errorsLast24h === 0}
              label="Errors, last 24 hours"
              detail={
                <Link to="/admin/errors">
                  {n(d.system.errorsLast24h)} today · {n(d.system.errorsLast7d)} this week
                </Link>
              }
            />
          </ul>
        </section>
      </div>

      <footer className="dash-foot">
        <span className="row">
          <BrandMark size={22} />
          <strong>CEO executive summary</strong>
          <span className="muted small">· {d.system.environment}</span>
        </span>
        <span className="dash-clock">{clock}</span>
      </footer>
    </div>
  )
}

/** The time now in the platform's zone, ticking every 30 seconds, for the footer. */
function useClock(timeZone: string | undefined): string {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(now)
  } catch {
    return ''
  }
}

function ago(iso: string): string {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.round(hours / 24)
  return days === 1 ? 'yesterday' : `${days} days ago`
}

/** A big number with its currency sign set smaller, as on the website: $1,250. */
function Figure({ value, size }: { value: string; size: 'md' | 'lg' | 'xl' }) {
  const m = /^(-?)(\$)(.*)$/.exec(value)
  return (
    <span className={`figure figure-${size}`}>
      {m ? (
        <>
          {m[1]}
          <span className="unit">{m[2]}</span>
          {m[3]}
        </>
      ) : (
        value
      )}
    </span>
  )
}

function FigureRow({ value, label, tone }: { value: string; label: string; tone?: 'bad' }) {
  return (
    <div className={`figure-row ${tone === 'bad' ? 'bad' : ''}`}>
      <Figure value={value} size="md" />
      <span>{label}</span>
    </div>
  )
}

/** Up or down against 30 days ago, with an arrow and words, never colour alone. */
function Change({ cents }: { cents: number | null }) {
  if (cents === null) return <span className="tile-sub">Change shows once there are 30 days of records</span>
  if (cents === 0) return <span className="tile-sub">No change in 30 days</span>
  const up = cents > 0
  return (
    <span className={`change ${up ? 'up' : 'down'}`}>
      {up ? '▲' : '▼'} {money(Math.abs(cents))} <span className="muted">vs 30 days ago</span>
    </span>
  )
}

function Health({ ok, warn, label, detail }: { ok: boolean; warn?: boolean; label: string; detail: ReactNode }) {
  const state = ok ? 'ok' : warn ? 'warn' : 'bad'
  return (
    <li className={`health-row ${state}`}>
      <span className="health-dot" aria-hidden>
        {ok ? '✓' : '!'}
      </span>
      <span className="grow">
        <span className="health-label">
          {label}
          <span className="sr-only">: {ok ? 'fine' : warn ? 'needs attention' : 'problem'}</span>
        </span>
        <span className="muted small">{detail}</span>
      </span>
    </li>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <div className="attention-group">{title}</div>
      <ul className="attention-list">{children}</ul>
    </>
  )
}

function ClientGroup<T extends Ref>({ title, list, right }: { title: string; list: T[]; right: (c: T) => ReactNode }) {
  if (!list.length) return null
  return (
    <Group title={title}>
      {list.map((c) => (
        <li key={c.id}>
          <Link to="/admin/workspaces/$orgId" params={{ orgId: c.id }}>
            {c.name}
          </Link>
          <span className="row nowrap">{right(c)}</span>
        </li>
      ))}
    </Group>
  )
}
