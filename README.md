# Card Front Office

The back office for trading-card businesses: one web app, many businesses,
each in its own workspace. This repo is **Phase 1, the platform**: sign-in,
workspaces, invitations, roles, plans and add-ons, the admin console, support
access, the audit log and the isolation tests. Business modules (orders,
inventory, breaks and so on) come in later phases; a small **Notes** module is
here to prove the pattern every module will follow.

Read [CLAUDE.md](CLAUDE.md) before changing anything. It holds the tenancy
rules.

## What is in the box

| Path | What it is |
| --- | --- |
| `apps/web` | React 18 + Vite + TanStack Router/Query. An installable PWA. |
| `apps/api` | Fastify. Better Auth, workspaces, settings, admin console, support access, audit. Serves the built web app in staging and production. |
| `apps/worker` | Background jobs on pg-boss (same Postgres). Every job carries its `orgId`. |
| `packages/db` | Drizzle schema and migrations, `withOrg`, the counter table, the `app_user` role. |
| `packages/entitlements` | Plans, add-ons, features, limits, roles and permissions: one place that answers "can this workspace / person do X". |
| `packages/domain` | Shared rules: time zones and business dates, money in cents, numbering, slugs, UUIDv7, color schemes. |
| `packages/ui` | Buttons, fields, cards, tables, the colors. |
| `packages/pdf`, `packages/imports` | Empty for now; later phases. |

## Run it locally

You need Node 22, pnpm 10 (`corepack enable`), and Postgres 16.

```bash
cp .env.example .env
pnpm install
```

**Postgres and a local S3 server with Docker:**

```bash
pnpm db:up
```

**Or without Docker:** any local Postgres 16 with a role that owns the
database and can create roles:

```bash
sudo -u postgres psql -c "create role cfo_owner login superuser password 'cfo_owner'" -c "create database cfo owner cfo_owner"
```

The S3 server (Versity Gateway) stands in for Cloudflare R2; the API creates
its bucket on first start. Without it, add `STORAGE_ADAPTER=memory` to `.env`
(logos are then kept in memory and lost on restart; nothing else changes).

Then:

```bash
pnpm db:reset
```

```bash
pnpm dev
```

`db:reset` wipes the local database, runs every migration and seeds two demo
workspaces. `pnpm dev` starts the API (port 3000), the worker and the web app
at http://localhost:5173.

### Demo accounts (local only)

Password for all of them: `demo-password-123`.

| Email | Who |
| --- | --- |
| admin@example.test | Platform admin (opens `/admin`), two-step on |
| avery.owner@example.test | Owner of **Demo Breaks** (Break Desk plan), manager in Sample Wholesale, two-step on |
| jordan.packer@example.test | Packer in Demo Breaks (cannot open Settings) |
| morgan.owner@example.test | Owner of **Sample Wholesale** (Team plan), two-step on |
| casey.sales@example.test | Sales in Sample Wholesale |
| robin.books@example.test | Bookkeeper in Sample Wholesale |

For the six-digit two-step codes of the seeded accounts:

```bash
pnpm otp
```

Every one of these people and businesses is invented. The seed refuses to run
anywhere but `APP_ENV=local`.

### Email in development

Nothing is sent. Sign-in links, invitations and password resets are kept in
memory and listed in **Admin → Outbox**; invitation links are also shown on
the Members screen with a **Copy** button.

## Checks

```bash
pnpm typecheck
```

```bash
pnpm lint
```

```bash
pnpm test
```

```bash
pnpm test:integration
```

```bash
pnpm test:e2e
```

`test:integration` needs `DATABASE_URL` (the owner connection, from `.env` or
the shell) and creates its own throwaway database. Set `S3_ENDPOINT` to also
test the real storage adapter against the local S3 server. `test:e2e` builds everything,
creates a separate `cfo_e2e` database, seeds it and drives Chromium through
sign-up, workspaces, invitations, roles, the admin console and support access.

CI (`.github/workflows/ci.yml`) runs all five on every pull request against
Postgres 16 and the same S3 server.

## Color schemes

The app uses the blue, neutrals, type (Inter) and proportions of the original
web app. Each person picks a color scheme under **Account → Appearance**:
Website blue (the default), Indigo, Teal, Green, Violet or Graphite. It is
saved to their account and follows them to any device. A scheme changes the
accent color only; orange stays reserved for the support-access bar and red
for anything destructive.

## Admin console

`/admin` is for platform staff. It requires two-step sign-in. To make someone
an admin (they sign out everywhere and must sign in again):

```bash
pnpm grant-admin someone@example.test
```

On Render, run `node apps/api/dist/cli.mjs grant-admin <email>` from the web
service's shell.

From the console (a white sidebar, in the website's green, like the app):

- **Dashboard** (the console's home): a CEO summary. Monthly recurring
  revenue (paying clients: active or past due, at the price recorded on each
  client) with annual run rate, average per client and change against 30 days
  ago; a revenue chart by month or by day; projected revenue including
  trials; payment problems; clients, people active today / 7 / 30 days,
  clients by stage, new clients per month, revenue by plan, top clients,
  recent activity, follow-ups due, a "Needs a look" list, and system health
  (app version, database, background jobs, email, errors). Dates are days in
  `PLATFORM_TIME_ZONE` (default `America/Chicago`). Internal workspaces are
  left out of every figure and of the activity feed.
- **Revenue history** comes from `platform_daily_stats`: one row per day,
  written by the worker every hour and whenever the dashboard opens. Months
  before the first recorded day have no bar.
- **Clients**: every client with stage, plan, monthly price, people, last
  activity, who looks after them and the next follow-up.
- **Add a client**: a workspace whose owner gets an invitation, or one **you**
  own (a demo, or a place to use the app as a client would), which opens at
  once. Tick *Internal* to keep a demo out of the figures.
- **A client's page**: *Overview* holds the relationship (stage, owner,
  price, tags), follow-ups, contacts and a timeline of staff notes and account
  events. *Account* holds members, invitations, plan and add-ons, feature
  overrides with a reason, support access (reason required, one hour at most,
  orange banner with **End**, every step in the audit log) and admin notes.
- **Follow-ups**: every follow-up across clients (Open, Mine, Done), or an
  internal to-do with no client.
- **Errors**: every server error (HTTP 500 and up) with its route and a
  cleaned message, no personal details; kept 30 days (`platform_errors`).
- **Audit log**, **Release switches** and, while mail is not set up, the
  **Outbox**.
- The foot of the sidebar is the way out: **Open the app** (your workspaces,
  or make a demo one), **My account** and **Sign out**. A platform admin's
  home (`/`) is the console; a workspace's menu has **Admin console** to come
  back.

Clients never see any of the relationship records (`client_*` tables).

## Deploying

Everything runs on Render: the app (screens and server together), the
background worker and the Postgres 16 database.

- **`render.yaml` is staging only.** Applying it creates the staging web
  service, worker and database, and nothing else. Staging deploys on every
  push to the branch the Blueprint is connected to. Migrations run before
  each release (`preDeployCommand`); if they fail, the old version keeps
  running.
- **`deploy/render.production.yaml` is production**, kept apart so it is not
  created by accident. It never deploys on a push
  (`autoDeployTrigger: "off"`). Create it later as its own Blueprint, with
  that file as the Blueprint path.

**Applying a Blueprint creates paid Render resources.** Staging starts with no
paid mail or file service: email goes to the admin Outbox and files are kept
in memory, until Postmark and Cloudflare R2 are approved.

To try staging: in Render choose **New → Blueprint**, connect this
repository and its branch, and apply. Nothing needs typing in: secrets are
generated, and the app uses the address Render gives the web service until
`BETTER_AUTH_URL` is set to a custom domain.

After the first staging deploy, make yourself the first admin:

1. Open the address, choose **Create an account** and sign up. Skip creating
   a workspace.
2. In Render, open the web service, then **Shell**, and run
   `node apps/api/dist/cli.mjs grant-admin <your email>`. This signs you out.
3. Sign in again and go to `/admin`.

Two-step verification is **optional on staging** (the owner's call for the
MVP; the console shows a "two-step optional" badge) and **always required in
production**: `REQUIRE_TWO_FACTOR` is unset by default, which means required
only when `APP_ENV=production`, and production refuses `false`. Set
`REQUIRE_TWO_FACTOR=true` on staging to require it there too.

Email on staging: with no key set, every email (sign-in codes included) is
written to the web service's **Logs** in Render instead of being sent. To send
real email, create a free account at resend.com **with the address you sign in
with**, make an API key, and add it in Render → the web service →
**Environment** as `RESEND_API_KEY`. Until a domain is verified in Resend,
mail comes from onboarding@resend.dev and Resend only delivers it to the
address that owns the Resend account. Production refuses to start without
real email.

Locked out of two-step (old code in the app, lost phone)? From the same Shell:
`node apps/api/dist/cli.mjs reset-two-factor <email>`. The person signs in
with their password and sets two-step up again.

`GET /health` answers `{"ok":true}` once the database is reachable.
