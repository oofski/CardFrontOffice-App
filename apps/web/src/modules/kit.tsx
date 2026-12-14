import type { ReactNode } from 'react'
import { Link, useParams } from '@tanstack/react-router'
import { MODULES, type ModuleKey } from '@cfo/entitlements'
import { Card, PageHead } from '@cfo/ui'
import { useWorkspace } from '../lib/session'

/**
 * THE MODULE KIT: what every module screen uses to find its own sub-pages.
 *
 * A module lives at /:orgSlug/:module and everything under it
 * (/:orgSlug/inventory/products/123) is the module's own business: the router
 * hands the rest of the address over as a splat, and the module reads it with
 * useSubPath(). Links inside a module go through <SubLink to="products/123">,
 * so no module ever spells out the workspace slug or its own path.
 */

/** The address under the module, split on '/': '' -> [], 'products/123' -> ['products', '123']. */
export function useSubPath(): string[] {
  const params = useParams({ strict: false }) as { _splat?: string }
  return (params._splat ?? '').split('/').filter(Boolean)
}

/** This module's key, from the address. */
export function useModuleKey(): ModuleKey | null {
  const params = useParams({ strict: false }) as { module?: string }
  const m = Object.values(MODULES).find((x) => x.path === params.module)
  return m ? m.key : null
}

/** A link to a page inside the current module (or another one, with `module`). */
export function SubLink({
  to,
  module,
  children,
  className,
  exact,
  ...rest
}: {
  to: string
  module?: ModuleKey
  children: ReactNode
  className?: string
  exact?: boolean
  title?: string
  'data-testid'?: string
}) {
  const ws = useWorkspace()
  const current = useModuleKey()
  const key = module ?? current
  const path = key ? MODULES[key].path : ''
  return (
    <Link
      to="/$orgSlug/$module/$"
      params={{ orgSlug: ws.org.slug, module: path, _splat: to.replace(/^\/+/, '') }}
      className={className}
      activeOptions={{ exact: exact ?? false }}
      {...rest}
    >
      {children}
    </Link>
  )
}

export interface ModuleTab {
  /** Sub-path the tab opens; '' is the module's front page. */
  to: string
  label: string
  /** Hide the tab (a permission the person lacks, a feature the plan lacks). */
  hidden?: boolean
  badge?: ReactNode
}

/** A tab strip of sub-pages. The first tab ('' usually) is active only on an exact match. */
export function ModuleTabs({ tabs }: { tabs: ModuleTab[] }) {
  const sub = useSubPath()
  const here = sub[0] ?? ''
  const shown = tabs.filter((t) => !t.hidden)
  return (
    <div className="tabs" role="tablist">
      {shown.map((t) => {
        const active = (t.to.split('/')[0] ?? '') === here
        return (
          <SubLink key={t.to} to={t.to} className={`tab${active ? ' active' : ''}`} exact={t.to === ''}>
            {t.label}
            {t.badge !== undefined && t.badge !== null ? <span className="tab-badge">{t.badge}</span> : null}
          </SubLink>
        )
      })}
    </div>
  )
}

/** The placeholder a module shows until its screens land. */
export function ModuleSoon({ module }: { module: ModuleKey }) {
  const info = MODULES[module]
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
