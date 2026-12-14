import { createRootRoute, createRoute, createRouter } from '@tanstack/react-router'
import { HomeRedirect, NotFound, Root } from './shell/Root'
import { WorkspaceShell } from './shell/WorkspaceShell'
import { SignIn } from './screens/auth/SignIn'
import { SignUp } from './screens/auth/SignUp'
import { TwoFactorVerify } from './screens/auth/TwoFactorVerify'
import { ForgotPassword, ResetPassword } from './screens/auth/Password'
import { AcceptInvite } from './screens/auth/AcceptInvite'
import { Welcome } from './screens/Welcome'
import { Account } from './screens/Account'
import { Home } from './screens/workspace/Home'
import { Notes } from './screens/workspace/Notes'
import { ModulePage } from './screens/workspace/ModulePage'
import { Upgrades } from './screens/workspace/Upgrades'
import { SettingsLayout } from './screens/settings/Settings'
import { ProfileSettings } from './screens/settings/Profile'
import { MembersSettings } from './screens/settings/Members'
import { RolesSettings } from './screens/settings/Roles'
import { SupportSettings } from './screens/settings/SupportAccess'
import { AdminShell } from './screens/admin/AdminShell'
import { AdminWorkspaces } from './screens/admin/Workspaces'
import { AdminNewWorkspace } from './screens/admin/NewWorkspace'
import { AdminWorkspaceDetail } from './screens/admin/WorkspaceDetail'
import { AdminAudit } from './screens/admin/Audit'
import { AdminFlags } from './screens/admin/Flags'
import { AdminOutbox } from './screens/admin/Outbox'
import { AdminDashboard } from './screens/admin/Dashboard'
import { AdminFollowUps } from './screens/admin/FollowUps'
import { AdminErrors } from './screens/admin/Errors'

/**
 * Every address in the app. Static paths (/sign-in, /admin ...) win over the
 * workspace slug, and the server refuses those words as slugs (RESERVED_SLUGS
 * in @cfo/domain), so a workspace can never shadow a page.
 */
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)
/** Build a search validator whose keys are all optional, so links may leave any of them out. */
function optional<K extends string>(...keys: K[]) {
  return (s: Record<string, unknown>): Partial<Record<K, string>> => {
    const out: Partial<Record<K, string>> = {}
    for (const k of keys) {
      const v = str(s[k])
      if (v !== undefined) out[k] = v
    }
    return out
  }
}

const root = createRootRoute({ component: Root, notFoundComponent: () => <NotFound /> })

const index = createRoute({ getParentRoute: () => root, path: '/', component: HomeRedirect })
const signIn = createRoute({ getParentRoute: () => root, path: '/sign-in', component: SignIn, validateSearch: optional('next', 'email', 'link') })
const signUp = createRoute({ getParentRoute: () => root, path: '/sign-up', component: SignUp, validateSearch: optional('next') })
const twoFactor = createRoute({ getParentRoute: () => root, path: '/two-factor', component: TwoFactorVerify, validateSearch: optional('next', 'method') })
const forgot = createRoute({ getParentRoute: () => root, path: '/forgot-password', component: ForgotPassword })
const reset = createRoute({ getParentRoute: () => root, path: '/reset-password', component: ResetPassword, validateSearch: optional('token', 'error') })
const acceptInvite = createRoute({ getParentRoute: () => root, path: '/accept-invite/$id', component: AcceptInvite })
const welcome = createRoute({ getParentRoute: () => root, path: '/welcome', component: Welcome })
const account = createRoute({ getParentRoute: () => root, path: '/account', component: Account })

const admin = createRoute({ getParentRoute: () => root, path: '/admin', component: AdminShell })
const adminIndex = createRoute({ getParentRoute: () => admin, path: '/', component: AdminDashboard })
const adminClients = createRoute({ getParentRoute: () => admin, path: '/clients', component: AdminWorkspaces })
const adminFollowUps = createRoute({ getParentRoute: () => admin, path: '/follow-ups', component: AdminFollowUps })
const adminNew = createRoute({ getParentRoute: () => admin, path: '/new', component: AdminNewWorkspace, validateSearch: optional('owner') })
const adminDetail = createRoute({ getParentRoute: () => admin, path: '/workspaces/$orgId', component: AdminWorkspaceDetail })
const adminAudit = createRoute({ getParentRoute: () => admin, path: '/audit', component: AdminAudit, validateSearch: optional('orgId') })
const adminFlags = createRoute({ getParentRoute: () => admin, path: '/flags', component: AdminFlags })
const adminOutbox = createRoute({ getParentRoute: () => admin, path: '/outbox', component: AdminOutbox })
const adminErrors = createRoute({ getParentRoute: () => admin, path: '/errors', component: AdminErrors })

const org = createRoute({ getParentRoute: () => root, path: '/$orgSlug', component: WorkspaceShell })
const orgHome = createRoute({ getParentRoute: () => org, path: '/', component: Home })
const notes = createRoute({ getParentRoute: () => org, path: '/notes', component: Notes })
const upgrade = createRoute({ getParentRoute: () => org, path: '/upgrade', component: Upgrades })
const settings = createRoute({ getParentRoute: () => org, path: '/settings', component: SettingsLayout })
const settingsProfile = createRoute({ getParentRoute: () => settings, path: '/', component: ProfileSettings })
const settingsMembers = createRoute({ getParentRoute: () => settings, path: '/members', component: MembersSettings })
const settingsRoles = createRoute({ getParentRoute: () => settings, path: '/roles', component: RolesSettings })
const settingsSupport = createRoute({ getParentRoute: () => settings, path: '/support', component: SupportSettings })
const moduleRoute = createRoute({ getParentRoute: () => org, path: '/$module', component: ModulePage })
const moduleSubRoute = createRoute({ getParentRoute: () => org, path: '/$module/$', component: ModulePage })

const routeTree = root.addChildren([
  index,
  signIn,
  signUp,
  twoFactor,
  forgot,
  reset,
  acceptInvite,
  welcome,
  account,
  admin.addChildren([adminIndex, adminClients, adminFollowUps, adminNew, adminDetail, adminAudit, adminFlags, adminOutbox, adminErrors]),
  org.addChildren([orgHome, notes, upgrade, settings.addChildren([settingsProfile, settingsMembers, settingsRoles, settingsSupport]), moduleRoute, moduleSubRoute])
])

export const router = createRouter({ routeTree, defaultPreload: false, scrollRestoration: true })

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
