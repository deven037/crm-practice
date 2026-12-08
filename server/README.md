# Practice CRM API

A real REST API for the Practice CRM app, built for API-automation practice
(Postman, RestAssured, pytest, curl, etc.). It's the CRM's single source of
truth — records created here show up in the CRM UI on the next navigation or
reload of the relevant page.

## Running locally

```bash
npm install
npm run dev
```

Starts on `http://localhost:4000`. The frontend's `vite.config.ts` proxies
`/api/*` to this port in dev, so no CORS setup is needed locally.

- `GET /api/health` — liveness check.
- `GET /api/docs` — interactive Swagger UI.
- `GET /api/openapi.json` — the raw OpenAPI 3 spec (importable into Postman/Insomnia).

## Login

Seed users (password `Pass@123` for all): `admin@crm.com`, `rep@crm.com`,
`viewer@crm.com`, `sam@crm.com`, `priya@crm.com` (deactivated).

## Resetting data

`POST /api/reset` deterministically reseeds every collection back to the same
fixed seed state — no auth required, since it only restores publicly-documented
data and a test suite needs to be able to call it as its very first step,
before it has a token.

## Design decisions worth knowing

- **In-memory store, no database.** Data lives in memory and is re-seeded on
  every server boot. This is deliberate, not a shortcut: see the free-tier
  note below.
- **Plaintext passwords.** This is a training tool with no real user data —
  the seed credentials are intentionally published for testers to use. Hashing
  would add a dependency and friction (testers couldn't just read the seed and
  reuse a password) for no realistic security benefit here.
- **Simulated latency** (300-1200ms on reads, 150-400ms on writes) mirrors the
  original client-only app's behavior, so timing-dependent UI exercises keep
  working the same way now that the API is the real data layer. Set
  `DISABLE_LATENCY=true` to turn this off for fast local iteration.

## Deploying (Render, free tier)

`render.yaml` is a Blueprint — point Render at this repo with `rootDir: server`
and it builds/starts itself. Set `CORS_ORIGIN` to your deployed frontend's URL.

## Hosted GitHub Actions analysis

The hosted pipeline uses the trusted shared repository at
`https://github.com/deven037/crm-data-science-lab`. After the user consents, it
creates a named input CSV from the selected CRM rows and fields, dispatches
that repository's `analyze.yml` workflow, and returns the JSON report to the
signed-in user. A run on the current CRM selection stores `{name}-cleaned.csv`,
`analysis-report.json`, and `dataset-metadata.json` as a GitHub Actions artifact
with a 90-day retention period. The workflow keeps only the ten newest CRM
processed artifacts, deleting the oldest when a new one exceeds that limit.
Data Studio can filter the saved datasets by CRM category and submit a saved
processed CSV for another analysis run. For those reruns, the CRM dispatches
`save_processed_dataset=false`; `analyze.yml` should use the selected existing
artifact as input, return the report without uploading a new processed-dataset
artifact, and may omit `artifact_id` from its result callback. The CRM keeps the
existing dataset selected in the library.

Configure the following environment on the API service:

- `ANALYSIS_GITHUB_REPOSITORY=deven037/crm-data-science-lab`
- `ANALYSIS_GITHUB_REF=main`
- `ANALYSIS_GITHUB_TOKEN`: fine-grained GitHub token with **Actions: write** on
  the shared repository. The workflow also needs the repository's Actions
  token permission set to allow artifact read/write operations.
- `ANALYSIS_WORKFLOW_SECRET`: a random secret shared with the repository
  Actions secret of the same name.
- `PUBLIC_API_URL`: the public base URL of this API service, without a trailing
  slash.

In the shared GitHub repository, add the Actions secret
`ANALYSIS_WORKFLOW_SECRET` with the same value. Keep credentials out of
frontend variables and source control. The Render Blueprint lists the new
variables; for an already-created Render service, add the secret values in its
dashboard.

Hosted jobs accept at most 20 MB and 50,000 rows, with a 120-second script
limit, ten runs per signed-in user per hour, and two active jobs per user (eight
globally). Pending job data is held in API memory for up to ten minutes and a
service restart clears pending jobs. The report is capped at 2 MB. The saved
artifact contains the processed CSV, report, and dataset metadata; temporary
runner files and chart images are not included.

**Free-tier trade-off**: Render's free Web Service has no persistent disk and
sleeps after ~15 minutes of inactivity. The next request cold-starts the
process, which re-seeds from scratch — so any data created via the API since
the last restart resets along with it. This is *embraced*, not fought: the
whole design (in-memory store + deterministic reseed) assumes this. It's the
same idea as the app's own `?reset=true`/`POST /api/reset` philosophy, just
happening automatically on a cold start instead of on demand.

**Future upgrade path** (not built, deliberately out of scope for now): swap
the in-memory arrays inside `src/db.ts`'s `Collection<T>` for a real query
against a free hosted Postgres (e.g. Neon, Supabase). Every route file only
calls `list/get/create/update/remove` on a `Collection`, so this is a
contained change — no route or OpenAPI-spec changes needed.

## CRM 3.0: many banks

- **Storage.** Records are kept in PostgreSQL. Set `DATABASE_URL` (Neon) in production. With no
  `DATABASE_URL` the API uses PGlite, a Postgres that runs inside Node and keeps its files in
  `PGLITE_DIR` (default `.data/pglite`), so local development needs no database install.
- **Tables and migrations.** Table changes are numbered SQL files in `server/migrations`
  (`001_tables.sql`, ...). At start-up the server runs every file not yet listed in
  `schema_migrations`, each in its own transaction, on Neon, local PostgreSQL and PGlite alike.
  Never edit a file that has run; add the next number instead. The tables follow
  `design/v3/database.html`.
- **Local PostgreSQL.** `powershell -File scripts/local-postgres.ps1` creates `harbor_crm` and
  `harbor_crm_test` and writes `.env.pg` (git-ignored). `npm run dev:pg` then runs the app on
  `harbor_crm`, and `npm test` also checks the migrations on `harbor_crm_test`, emptying it each run.
  `npm run test:pg` runs every test file on `harbor_crm_test`, one file at a time.
- **Where records live.** Each module has its own table; Setup collections are documents in
  `bank_settings`. `src/tables.ts` maps record fields to columns. A bank's data is read into
  memory when the bank is first used and every change is written back before the response.
  The first time a bank loads after the move, its rows in the old `records` table are copied
  into the tables in one transaction and checked record by record (`banks.data_in_tables`);
  `records` itself is left as it was.
- **Banks.** Every bank has its own data; a token is good for one bank. A bank registers with
  `POST /api/platform/banks` and can be used once the platform owner approves it.
- **Platform owner.** Set `PLATFORM_ADMIN_EMAIL` and `PLATFORM_ADMIN_PASSWORD` to enable
  `POST /api/platform/login` and the `/api/platform/*` console routes.
- **Sign-in.** `POST /api/auth/identify` finds the bank from the email's domain. Passwords are
  stored as bcrypt hashes. New users set their own password through a one-time invite link, or
  must replace a password an admin chose for them. `POST /api/auth/logout-all` signs a person
  out everywhere.
- **Demo bank.** The practice data and the demo users above live in one bank (`bank-demo`,
  email domain `crm.com`). `POST /api/reset` and the open forgot-password route affect only it;
  `DEMO_OPEN_ROUTES=false` closes both.
- **Tests.** `npm test` runs the contract tests and `test/tenancy.isolation.ts`, which proves
  one bank cannot reach another bank's data.

The new routes are documented in `src/openapi.v3.yaml` and appear in Swagger UI at `/api/docs`.
