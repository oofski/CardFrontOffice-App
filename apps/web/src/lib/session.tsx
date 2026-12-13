import { createContext, useContext, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { MODULES, isModuleKey, roleOpensModule, type ModuleKey } from '@cfo/entitlements'
import { api, orgApi } from './api'
import type { Me, WorkspaceContext } from './types'

/** Who is signed in, their workspaces, and any support visit. Refetched on focus. */
export function useMe() {
  return useQuery({ queryKey: ['me'], queryFn: () => api.get<Me>('/api/me'), staleTime: 30_000 })
}

export function useWorkspaceQuery(slug: string) {
  return useQuery({ queryKey: ['ws', slug], queryFn: () => api.get<WorkspaceContext>(orgApi(slug)), retry: false, staleTime: 30_000 })
}

const Ctx = createContext<WorkspaceContext | null>(null)

export function WorkspaceProvider({ value, children }: { value: WorkspaceContext; children: ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

/** The workspace the page is in. Only usable below the workspace shell. */
export function useWorkspace(): WorkspaceContext {
  const v = useContext(Ctx)
  if (!v) throw new Error('useWorkspace() outside a workspace')
  return v
}

/**
 * usePermission('settings.view'): may the person do this, here? The same list
 * the API checks on every route, so hiding a button and refusing the request
 * never disagree.
 */
export function usePermission(permission: string): boolean {
  return useWorkspace().permissions.includes(permission)
}

/** What the workspace's plan includes: can(feature), hasModule(module), limit(key). */
export function useEntitlements() {
  const { entitlements } = useWorkspace()
  return {
    plan: entitlements.plan,
    paidPlan: entitlements.paidPlan,
    can: (feature: string) => entitlements.features[feature] === true,
    hasModule: (module: string) => entitlements.modules.includes(module),
    limit: (key: string): number | null => (key in entitlements.limits ? (entitlements.limits[key] ?? null) : 0)
  }
}

export type ModuleState = 'open' | 'locked' | 'no_access'

/** Can this person open this module here? Plan first (locked → Upgrade panel), then role. */
export function moduleState(ws: WorkspaceContext, module: ModuleKey): ModuleState {
  if (!ws.entitlements.modules.includes(module)) return 'locked'
  return roleOpensModule(module, ws.permissions) ? 'open' : 'no_access'
}

export function moduleByPath(path: string): ModuleKey | null {
  const m = Object.values(MODULES).find((x) => x.path === path)
  return m && isModuleKey(m.key) ? m.key : null
}
