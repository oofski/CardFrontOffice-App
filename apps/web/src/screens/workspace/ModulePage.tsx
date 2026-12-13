import { useParams } from '@tanstack/react-router'
import { MODULES } from '@cfo/entitlements'
import { Card, PageHead } from '@cfo/ui'
import { moduleByPath, moduleState, useWorkspace } from '../../lib/session'
import { NotFound } from '../../shell/Root'
import { NoAccess, UpgradePanel } from './Gates'

/**
 * /:orgSlug/:module for every module that has no screens yet. The gate is the
 * real one (plan, then role) so the shell behaves now exactly as it will when
 * each module lands.
 */
export function ModulePage() {
  const { module: path } = useParams({ strict: false }) as { module: string }
  const ws = useWorkspace()
  const key = moduleByPath(path)
  if (!key) return <NotFound />
  const state = moduleState(ws, key)
  if (state === 'locked') return <UpgradePanel module={key} />
  if (state === 'no_access') return <NoAccess what={MODULES[key].label} />
  const info = MODULES[key]
  return (
    <div className="page">
      <PageHead title={info.label} sub={info.description} />
      <Card>
        <div className="empty">
          <h3>Arriving soon</h3>
          <p>Your plan includes {info.label}. Its screens are being built and will appear here.</p>
        </div>
      </Card>
    </div>
  )
}
