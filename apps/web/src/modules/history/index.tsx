import { PageHead } from '@cfo/ui'
import { useWorkspace } from '../../lib/session'
import { ModuleTabs, useSubPath } from '../kit'
import { ActivityScreen } from './Activity'
import { RecordHistory, Timeline } from './Timeline'
import './history.css'

/** True once the module has real screens; the sidebar stops saying "soon". */
export const ready = true

/**
 * HISTORY: who did what, and when, and time on the app. Ported from RM's
 * Admin → History and Admin → Activity.
 *
 *   /history                          the timeline, with filters
 *   /history/record/<entity>/<id>     one record's own history
 *   /history/activity                 time on the app (the owner's alone)
 *
 * Phone sign-in approval (RM's other half of this module) is not built: see
 * the module's report for why.
 */
export default function HistoryModule() {
  const ws = useWorkspace()
  const sub = useSubPath()
  const owner = ws.member.role === 'owner' && !ws.supportAccess
  const page = sub[0] ?? ''
  return (
    <div className="page wide history">
      <PageHead title="History" sub="Who did what, and when, in this workspace." />
      <ModuleTabs
        tabs={[
          { to: '', label: 'Who did what' },
          { to: 'activity', label: 'Time on the app', hidden: !owner }
        ]}
      />
      {page === 'record' && sub[1] && sub[2] ? (
        <RecordHistory entity={sub[1]} entityId={sub.slice(2).join('/')} />
      ) : page === 'activity' && owner ? (
        <ActivityScreen />
      ) : (
        <Timeline />
      )}
    </div>
  )
}
