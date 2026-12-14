import type { ReactNode } from 'react'
import { peoplePeriodWords } from '@cfo/domain'
import { CenterLoader, Notice, PageHead } from '@cfo/ui'
import { errorMessage } from '../../lib/api'
import { useEntitlements, useWorkspace } from '../../lib/session'
import { ModuleTabs, useSubPath, type ModuleTab } from '../kit'
import { usePeopleMe, type PeopleMe } from './data'
import { Hours } from './Hours'
import { Messages } from './Messages'
import { MySchedule } from './MySchedule'
import { Pay } from './Pay'
import { PayrollLock } from './PayrollLock'
import { Rota } from './Rota'
import { Signoff } from './Signoff'
import { Team } from './Team'
import { Timesheets } from './Timesheets'
import './people.css'

/** True once the module has real screens; the sidebar stops saying "soon". */
export const ready = true

interface Screen extends ModuleTab {
  render: (me: PeopleMe, rest: string[]) => ReactNode
}

/**
 * PEOPLE: the schedule, the time clock and hours, pay, payroll sign-off,
 * team messages and the team list. Each tab shows only to the people whose
 * role and plan open it; the server checks the same again on every request.
 */
export default function PeopleModule() {
  const ws = useWorkspace()
  const plan = useEntitlements()
  const sub = useSubPath()
  const me = usePeopleMe()
  const has = (p: string) => ws.permissions.includes(p)

  if (me.isLoading) return <CenterLoader />
  if (me.isError || !me.data) {
    return (
      <div className="page">
        <PageHead title="People" />
        <Notice tone="error">{errorMessage(me.error)}</Notice>
      </div>
    )
  }
  const data = me.data
  if (data.lock) {
    return (
      <div className="page">
        <PageHead title="People" />
        <PayrollLock lock={data.lock} />
      </div>
    )
  }

  const lead = data.teamLead
  const screens: Screen[] = [
    { to: '', label: 'My schedule', hidden: !plan.can('people.schedule'), render: () => <MySchedule /> },
    { to: 'rota', label: 'Rota', hidden: !plan.can('people.schedule') || !has('schedule.manage'), render: () => <Rota /> },
    { to: 'hours', label: 'My hours', hidden: !plan.can('people.timeClock'), render: (m) => <Hours me={m} /> },
    { to: 'timesheets', label: 'Timesheets', hidden: !plan.can('people.timeClock') || !lead, render: (m, rest) => <Timesheets me={m} staffId={rest[0] ?? null} /> },
    { to: 'pay', label: 'Pay', hidden: !plan.can('people.payrollExport') || !has('pay.manage'), render: () => <Pay /> },
    { to: 'signoff', label: 'Payroll sign-off', hidden: !plan.can('people.payrollExport') || !has('payroll.export') || !data.isOwner, render: () => <Signoff /> },
    {
      to: 'messages',
      label: 'Messages',
      hidden: !plan.can('people.messages') || !has('messages.use'),
      badge: data.unread > 0 ? data.unread : undefined,
      render: (m, rest) => <Messages me={m} threadId={rest[0] ?? null} />
    },
    { to: 'team', label: 'Team', render: (m) => <Team me={m} /> }
  ]
  const shown = screens.filter((s) => !s.hidden)
  const here = sub[0] ?? ''
  const screen = shown.find((s) => s.to === here) ?? shown[0]!

  return (
    <div className="page pp">
      <PageHead title="People" sub={`${data.me.name} · this pay period ${peoplePeriodWords(data.payroll.current.start, data.payroll.current.end)}`} />
      <ModuleTabs tabs={shown} />
      {screen.render(data, sub.slice(1))}
    </div>
  )
}
