# Card Front Office: working notes

Card Front Office is a multi-tenant web app for trading-card businesses. One
deployment serves many businesses ("workspaces", stored as `orgs`). Every
change in this repo is judged first by one question: **can one workspace ever
see, change or count another workspace's data?** The rules below exist so the
answer stays no.

## Tenancy rules (non-negotiable)

1. **Every business table has `org_id uuid NOT NULL`**, indexed, and `org_id`
   is part of every unique constraint on that table (a per-workspace number is
   unique per workspace, never globally).
2. **Row-level security is ENABLED and FORCED on every business table**, with
   one policy: `org_id = nullif(current_setting('app.org_id', true), '')::uuid`.
   The app connects as `app_user`, which is not a superuser and does not have
   BYPASSRLS. Migrations run as the owner (`cfo_owner`). A query with no
   workspace set sees nothing, not everything.
3. **All workspace data access goes through `withOrg(orgId, userId, fn)`**
   (`packages/db/src/withOrg.ts`). The `/api/o/:orgSlug/...` middleware
   (`apps/api/src/platform/orgRoute.ts`) resolves the slug, checks the person
   is a member (or in an active support visit), checks the feature and the
   permission, and hands the handler `ctx.tx`, already scoped. Worker jobs
   carry `orgId` in their payload and open `withOrg` themselves. ESLint
   forbids module and workspace-route code from importing `@cfo/db/platform`,
   `pg`, `drizzle-orm/node-postgres`, `pg-boss` or the app wiring
   (`WITH_ORG_RULE` in `eslint.config.js`), and `tests/unit/lint.test.ts`
   proves the rule fires.
4. **Platform tables live outside RLS**: users, sessions, accounts,
   verifications, two-factor, orgs, memberships, invitations, roles, plans,
   overrides, release flags, support sessions, audit log, the console's
   client records (`client_profiles`, `client_contacts`, `client_activities`,
   `client_tasks`) and its platform-wide figures (`platform_daily_stats`,
   totals only, and `platform_errors`, no personal details), and the roles
   editor's `role_permission_changes` and `member_permissions`. Only platform
   code (`apps/api/src/routes/*.ts`, `routes/admin`, `platform/`) touches
   them. The client records are staff
   notes ABOUT a client and are never shown to that client; console writes
   are audited as `admin.*` with the client's `org_id`, so **any audit view a
   client can open must leave out `admin.*` actions**.
5. **Files go to object storage under `org/{orgId}/...`** through
   `apps/api/src/storage.ts` (`orgKey`). They are served only by short-lived
   signed URLs, issued after the membership check. Cloudflare R2 in
   production, a local S3 server (Versity Gateway, in docker-compose) in
   development and CI, an in-memory store in tests.
6. **Money is integer cents in `bigint` columns. Quantities are integers.**
   No floats anywhere money is stored or summed (`packages/domain/src/money.ts`).
7. **Each workspace has an IANA `time_zone`.** Instants are `timestamptz`.
   A business date ("which day did this sale happen") is computed in the
   workspace's zone and handled at UTC noon, never local midnight
   (`packages/domain/src/time.ts`: `businessDateOf`, `dateAtUtcNoon`,
   `addDays`). A date at local midnight shifted across a daylight-saving
   change lands on the previous day.
8. **Ids are UUIDv7** (`newId()` in `@cfo/domain`). Human-facing numbers
   (N-1001) come from the per-workspace counter table (`nextNumber` in
   `packages/db/src/numbers.ts`), never from `max()+1` and never from a
   global sequence.
9. **No customer, staff or supplier PII in code, tests, fixtures or docs.**
   Invented examples only: people at `@example.test`, businesses like
   "Demo Breaks" and "Sample Wholesale". The reference app (RM) is read-only
   and its data, backups, screenshots and history are never copied here.

## The isolation suite is the proof

`apps/api/test/integration/isolation.test.ts` walks every registered
workspace route as a member of workspace B against workspace A's ids and
expects nothing back, checks every business table in the live schema has
`org_id`, forced RLS and the right policy, and checks a query with no
workspace set sees no rows. **A new route or table cannot slip past it:** the
route list is read from the running app, and a route with an id the suite has
no fixture for fails until one is added; a table that is not in
`BUSINESS_TABLES` or `PLATFORM_TABLES`, or that misses any rule, turns the
schema check red.

It was demonstrated failing: changing the notes policy to `USING (true)` made
6 of its 13 tests fail (`docs/isolation-broken-policy-proof.txt`). If you
change the suite, break a policy on purpose again and watch it fail before
trusting it.

## Adding a module (Phase 2 onwards)

Every module already has its slot; fill your own files and nothing else
unless you must. RM is the template for logic and screens; port it into these
rules (cents not floats, org_id everywhere, invented examples only).

- **Tables**: `packages/db/src/schema/modules/<module>.ts`. Use `idColumn()`,
  `orgIdColumn()`, `timestampColumns()` and `orgIsolation('<table>')` from
  `../business`; an `<table>_org_id_idx` index; org_id in every unique key; list
  each table in that file's `<MODULE>_TABLES`. Then `pnpm db:generate` and read
  the SQL. `finalize` forces RLS on every table that has it enabled.
- **Routes**: `apps/api/src/modules/<module>/routes.ts`, shape of
  `modules/notes/routes.ts`: `r.route({ method, url, feature, permission,
  handler })`. Every write calls `ctx.audit(...)` with before and after;
  outside production a write that forgets returns 500 on purpose. A write that
  truly has nothing to audit says why in `noAuditBecause`.
- **Isolation fixture**: `apps/api/test/integration/fixtures/<module>.ts`
  creates one of each record in workspace A and sets `ids.<param>` for every
  route param, plus `bodies['PATCH /url']` for writes that validate.
- **Pure logic** (totals, FIFO, statuses, words): `packages/domain/src/<module>/`,
  with names prefixed so modules never collide.
- **Screens**: `apps/web/src/modules/<module>/index.tsx` is the module's root;
  set `export const ready = true` when it has real screens. Sub-pages come
  from `useSubPath()`, links from `<SubLink to="products/123">`, tabs from
  `<ModuleTabs>` (`apps/web/src/modules/kit.tsx`).
- Feature keys and permissions in `packages/entitlements` (`FEATURES`, `PLANS`,
  `PERMISSIONS`, `MODULE_PERMISSIONS`). The sidebar shows a module only when the
  plan has it and the person's role can open it; otherwise the Upgrade panel.
- Never write `where org_id = ...` as the safety net. Postgres adds it.

## Web app rules

- **Every React hook goes above every early `return`.** A hook below
  `if (loading) return <CenterLoader/>` runs on one render and not the
  previous, and React unmounts the whole page. ESLint's
  `react-hooks/rules-of-hooks` is an error for this reason.
- Colors come from CSS variables in `packages/ui/src/styles.css`. The brand
  ramp (`--brand-*`) is what a color scheme swaps; never hard-code a brand
  colour in a component (the logo, `BrandMark`, is the one exception). Schemes are listed in `packages/domain/src/themes.ts`
  and `tests/unit/themes.test.ts` checks each for contrast. Orange is
  reserved for the support-access bar and red for danger, so neither is a
  scheme.
- Writes from the browser send `x-cfo-request: 1` (`apps/web/src/lib/api.ts`
  does this); the API refuses non-auth writes without it.
- **Never render TanStack's `<Navigate>` in a screen that reads the location**
  (`useLocation`). Each address change re-renders the screen, `<Navigate>`
  gets new props and navigates again, and the tab freezes: it froze `/admin`
  and every workspace address for anyone signed out. Use `GoToSignIn`
  (`shell/Root.tsx`), which navigates once.
- The palette is the marketing website's: green `--brand-*` ramp, ink text,
  grey-green panels, pill buttons. The logo is `BrandMark` in `@cfo/ui`.

## Support access

A platform admin can open a workspace as one of its members, with a written
reason, for at most one hour, only if the workspace allows it. The whole time
an orange bar with **End** is on screen; every write is audited with the
admin as `impersonator`; account-changing actions (password, two-step,
sessions, preferences, creating workspaces, accepting invitations, the admin
console) are refused. Do not add a way around any of
that.

## Verify before committing

```
pnpm typecheck && pnpm lint && pnpm test && pnpm test:integration && pnpm test:e2e
```

Integration and e2e need Postgres 16 (`docker compose up -d postgres`, or a
local Postgres with an owner role; see README). CI runs all five on every PR
and they must all pass.

**Render's database owner is not a superuser; yours and CI's are.** A
migration statement only a superuser may run passes every local run and
fails on Render. It happened: `alter role app_user nosuperuser ...` broke
every deploy after the first. `packages/db/test/integration/finalize.test.ts`
runs the migrations twice as a non-superuser owner; keep migrations and
`finalize` passing it.

## Seeds, secrets, deploys

- `pnpm db:seed` and `pnpm db:reset` refuse to run unless `APP_ENV=local`.
  They never touch staging or production.
- Never commit secrets. `.env` is gitignored; `.env.example` holds only local
  defaults. Staging and production secrets live in Render (generated or
  entered at apply time, `sync: false`). Grep the diff before each commit.
- `render.yaml` creates staging only; it deploys on every push. Production
  lives in `deploy/render.production.yaml`, a separate Blueprint, and **never
  deploys on a push** (`autoDeployTrigger: "off"`).
- Ask the owner before adding any paid service (Render plans, Postmark, R2,
  anything else).
