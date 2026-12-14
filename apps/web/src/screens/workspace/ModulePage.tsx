import { useParams } from '@tanstack/react-router'
import { MODULES } from '@cfo/entitlements'
import { moduleByPath, moduleState, useWorkspace } from '../../lib/session'
import { ModuleSoon } from '../../modules/kit'
import { MODULE_SCREENS } from '../../modules/registry'
import { NotFound } from '../../shell/Root'
import { NoAccess, UpgradePanel } from './Gates'

/**
 * /:orgSlug/:module and /:orgSlug/:module/* for every module. The gate is the
 * real one (plan, then role); past it, the module's own root screen takes
 * over and reads the rest of the address with useSubPath().
 */
export function ModulePage() {
  const { module: path } = useParams({ strict: false }) as { module: string }
  const ws = useWorkspace()
  const key = moduleByPath(path)
  if (!key) return <NotFound />
  const state = moduleState(ws, key)
  if (state === 'locked') return <UpgradePanel module={key} />
  if (state === 'no_access') return <NoAccess what={MODULES[key].label} />
  const entry = MODULE_SCREENS[key]
  if (!entry) return <ModuleSoon module={key} />
  const Screen = entry.Screen
  return <Screen key={key} />
}
