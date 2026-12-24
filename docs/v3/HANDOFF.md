# Harbor CRM 3.0: handoff (2026-12-09)

Written for whoever picks up CRM 3.0 next. Read this first, then `docs/v3/PLAN.md` (the approved plan, including Phase 3c: PostgreSQL tables) and the approved designs in `design/v3/`.

## 1. Where things stand

| # | Part | State |
|---|------|-------|
| 0–2b | Platform core, front door, test data | Merged into `v3`, live on Render |
| 3.1–3.11 | Shell, Leads, Contacts, Accounts, Deals, Activity, Tickets, Products and Quotes, Campaigns, Dashboard, Search | Merged (PRs #139–#149) |
| 3.12 | Setup, Customise page layout, Rules | Merged (PR #150) |
| 3.13 | Data Studio, chart types | Merged (PRs #151, #152) |
| 4 | **Card Builder** (Setup › Cards; cards on record pages and the Dashboard) | Branch `v3-card-builder`, PR into `v3`. Design `design/v3/card-builder.html` approved 2026-12-14. Replaces the planned Customer 360 page. |
| 4 | **Saved views** (views dropdown and ⋯ menu on every module list, Views page, New / Edit view form) | Branch `v3-saved-views`, PR into `v3`. Design `design/v3/saved-views.html` approved 2026-12-14. |
| 4 | **Documents** (Documents card on 8 record pages, preview, Setup › Documents, file space per bank in the platform console) | Branch `v3-documents`, PR into `v3`. Design `design/v3/documents.html` approved 2026-12-17 with all 8 recommended decisions. |
| 4 | **Own modules** (Setup › Modules: rename, move, hide or build a module; its list, form and record pages under `/m/<module>`) | Branch `v3-own-modules`, PR into `v3`. Design `design/v3/modules.html` approved 2026-12-23. Settings live in `src/ownModule.ts`, records in `server/src/ownRecords.ts`, pages in `src/pages/own/`. |
| 3c | **PostgreSQL tables** (replacing the single `records` JSON table) | Plan #153, design #154, tables + migrations #155, storage switch + Neon move #156, lists in SQL + Setup side menu #157 — all merged. Step 5 (resets, tests, sizes per table) merged in #158. |

**Last step of 3c:** migration `003_drop_records.sql` (PR `v3-drop-records`) drops the old `records` table and the `data_in_tables` switch, with the move code. It refuses, changing nothing, if any bank still has rows in `records` that were never moved. **Merge it only after the owner has checked the Neon data in pgAdmin.**

## 2. Repository and branches

- Repo: `deven037/crm-practice` (private, GitHub). Local clone: `D:\AI Agents Office\workspaces\claude\crm-practice`.
- `v3` is the long-lived 3.0 branch. `release` and `main` are the old 2.x app: **do not touch them** until the final switch.
- One branch and one PR per step into `v3`. The **owner merges**, unless he asks for the merge to be done for him.
- Render auto-deploys `v3`: `harbor-crm-v3` (front end) and `harbor-crm-v3-api` (API) on Neon Postgres (free, 512 MB). The free API sleeps after 15 idle minutes; the owner said to leave that.

## 3. Owner rules (follow all of them)

## 3. Owner rules (follow all of them)

Design and process:
- **Design first, then build.** Every module's design is shown to the owner and approved before building.
- **Every module looks different**, with its own layout and main idea, while sharing the shell, colours and components. **Setup must look like a workshop, not a module**: blueprint grid, IBM Plex Mono for keys and counts, Setup's own options in the side menu (since PR #157), and an amber-striped draft bar.
- Designs need depth and motion (Motion library), not flat static screens.
- **Record create/edit forms are full pages, never slide-over panels.** The right-side sheet is only for layout selection ("Choose a layout" on New).
- **Nothing opens by itself.** Side panels and quick-looks stay closed until clicked.
- **No "custom" or "your bank" tag** on anything a bank creates (fields, stages, picklist values, cards, modules), in Setup too. Bank-made items look exactly like built-in ones.
- **No count badges** beside modules in the side menu.
- **No shared "New"/create button in the shell.** Each module has its own create button. (The `>` actions in Search were approved as part of the Search design.)
- The profile menu sits at the top right of the top bar.
- Bank-configurable lists (status codes, picklists) can grow: use searchable pickers or overflow, never fixed button rows.
- Never hard-code module names, stages, field lists or menu order. Read them from the bank's settings.
- **Everything must be free** (Render free tier, Neon free Postgres, PGlite locally). The database is small (about 512 MB), so add no heavy logs. Demo-bank reset must clear anything new.
- **Finish each phase fully** (built, tested, merged) before starting the next. No leftovers.
- The owner tests carefully. **Test every control in the browser before saying something works**, including phone width and dark mode.

Page layouts (decided 2026-11-19, see PLAN.md, section "Customise page layout"):
- Page layouts are **not in Setup**. They live only in each module's **ToolBox → Customise page layout**, built once and working the same in every module.
- **The person creating a record chooses its layout** in "Choose a layout" on New. Nothing picks a layout automatically. The record keeps that layout for good. Admins set the sheet order, who can choose each layout (roles, branches), and the default (pre-selected; also used for import and API).
- A layout has **pages** (New/Edit, Detail, History, and any page the admin adds). Each page is designed separately with its own tabs. New and Edit are always the same page. New/Edit and Detail cannot be deleted.
- **Categories:** every layout is in one category. "Choose a layout" shows category headings. The **"+ New category"** button beside "+ New layout" opens a Categories page, the **only** place a category is made, renamed, ordered or deleted. The New layout form has a required Category field. The Layouts screen is **one grid of cards** (no grouping), each card showing its category.
- Every layout has **Edit details** (card menu, and a button in the editor). It opens the New layout form filled in (Category included), with no "start from".
- Fields are created only in Setup → Modules & fields. Layouts only place them.
- **Small UI tweaks keep the existing look**: change only what was asked (2026-12-08: "just replace the menu options and keep the same"). New modules still get their own design, shown first.
- The owner types every database password himself. Never read `server/.env.neon` or other credential files, and never print anything read from them.

## 4. How data is stored (Phase 3c)

- **One table per module** (`server/migrations/001_tables.sql`, `002_fit_real_records.sql`; `003_drop_records.sql` removes the old `records` table), every row keyed by `(bank_id, id)` with foreign keys to `banks` and between rows of the same bank, `ON DELETE CASCADE`. Child tables (contact notes, quote line items, deal stage history, meeting attendees, record files, ...) hang off their parent. Setup documents (roles' extras, picklists, layouts, rules, ...) sit in `bank_settings` by `kind`.
- `server/src/tables.ts`: `TABLE_MAPS` maps each collection's fields to columns; `SETTINGS_COLLECTIONS` go to `bank_settings`.
- `server/src/tenancy.ts`: each request works on the bank's `BankStore` in memory; `flush()` diffs it and writes the changed rows before the response. The bank comes from AsyncLocalStorage (`currentBankId`).
- `server/src/lists.ts`: list routes filter, search, sort (ICU collation `und-x-icu`), scope and page in SQL; settings collections and JSON-field filters fall back to memory.
- **Resets:** deleting a bank (and the console's Reset data) relies on the cascade from `banks`; the demo reset (`POST /api/reset`) reseeds the store and flushes, which deletes every row that is not in the sample data. `server/test/tenancy.isolation.ts` counts every table with a `bank_id` to prove nothing is left behind.
- **New table checklist:** a migration (never edit a merged one), a `TABLE_MAPS` entry or a `SETTINGS_COLLECTIONS` kind, the collection in `server/src/db.ts` (`COLLECTION_NAMES`, `Store`, `reset()`) and `seed.ts`, and the parity tests in `server/test/lists.db.ts`.
- **Cards** (Card Builder) are the settings kind `cardDefs` in `bank_settings`: each holds a `draft`, the `published` body (or null) and the last 20 `versions`. New banks get four ready-made cards from `starterCards()` (`server/src/cardSchema.ts`); `007_starter_cards.sql` gave them once to banks that already existed.
- **Saved views** are the settings kinds `savedViews` and `viewPrefs` in `bank_settings` (no new table). `viewPrefs` holds one doc per person (`user-<id>`: defaults and last used) and one for the bank (`bank`: standard views hidden from roles). Limits: 30 personal views per person per module, 50 shared views per module (`VIEW_LIMITS` in `server/src/viewModel.ts`).
- **Documents** (migration `008_documents.sql`): `documents` holds each file's details, `document_contents` its bytes (`bytea`). The bytes are never kept in the in-memory bank store: `server/src/documents.ts` reads and writes them straight to the database. `record_files` (names only) was moved into `documents` as `name_only` rows and dropped. Categories and limits are the settings kind `docSettings`; the bank's file space is `banks.file_allowance_mb` (empty = 50 MB for a kept bank, 10 MB for a test bank), set by the platform owner. Files are checked by their first bytes, not their name. Deleted files stay 30 days (`purgeDocuments`). Sample files (`server/src/docSamples.ts`) are made in code, so the seed's `rand()` order is unchanged.
- The platform console's **Storage** chip opens *Space per table* (`GET /api/platform/database` returns `tables: [{ name, bytes, rows }]`).

## 5. How the code is organised (patterns to keep)

- **Server** (`server/`): Express + zod. Routes in `server/src/routes/`, registered in `routes/index.ts`; list routes use `asyncRoute` + `listRecords`. OpenAPI for 3.0 routes in `server/src/openapi.v3.yaml`. **Each new test file must be added to both test scripts in `server/package.json`.**
- **Seed** (`server/src/seed.ts`): keep the existing `rand()` call order. External Playwright suites depend on the seeded data.
- **Front end** (`src/`): React + Vite. Styles per module in `src/styles/<module>.css`; v3 tokens in `src/styles/v3.css`. Module logic in `src/pages/<module>/`. On Setup pages the side menu shows Setup's own menu (`src/components/shell/SetupMenu.tsx`); the bank logo goes to the Dashboard.
- **Front-end tests** (vitest) often call page components as plain functions with mocked `useState`/`useEffect`, relying on hook order. Add new `useState` calls at the end, avoid lazy initialisers and functional `setState` in forms.
- **Card Builder**: the server (`server/src/routes/cards.ts`, checks in `cardModel.ts`) only stores cards and sends the published ones in `/bootstrap` as `cardDefs`. Cards are worked out in the browser (`src/pages/cards/cardLogic.ts`) from the records the person already has, so they never show more than the role may see. A card sits on a layout as kind `card:<id>` and on a Dashboard as id `card:<id>`. Keep the source and field rules in `cardLogic.ts` and `cardModel.ts` in step.
- **Saved views**: the server (`server/src/routes/views.ts`, checks in `viewModel.ts`) stores views and decides who may see and change them. Views are applied in the browser (`src/pages/views/viewLogic.ts`) to the records the person already has, so a view never shows more than the role allows. Each module page calls `useSavedView(mod, records)` **after its own useState and useEffect calls** (page tests run the first effect as the page load) and renders `sv.bar` and `sv.body`. Standard view ids (`std-<module>-...`) must match in `viewModel.ts` and `viewLogic.ts`. Unsaved changes live in `viewStore.ts` `session` until the person leaves the module (`ViewSessionKeeper` in `App.tsx`).
- Money is shown in the bank's currency via `money`/`moneyShort` in `src/pages/quotes/quoteLogic.ts`.
- Gotchas found so far:
  - Never name a class `.ghost` (it clashes with `.btn.ghost`).
  - The page-enter animation leaves a transform on `.page`, so use `sticky`, not `fixed`, inside pages.
  - A dragged item that re-renders into another parent loses its handlers, so use window `pointermove`/`pointerup` listeners.
  - `getAll()` returns the store's cached array, so copy it before `setState`.

## 6. Running and checking locally

- Install: `npm install` in the repo root and in `server/`.
- API: `cd server && npx tsx --env-file=.env.local src/index.ts`. It uses PGlite in `.data/pglite` unless `PGLITE_DIR` is set, or PostgreSQL when `DATABASE_URL` is set. Set `CORS_ORIGIN` to the front end's address. Never run two API processes on one PGlite folder.
- Local PostgreSQL 19 and pgAdmin are installed; the owner manages their passwords.
- Front end: `npx vite` with `VITE_API_BASE_URL` pointing at the API.
- Tests:
  - front end: `npx vitest run` (486 tests);
  - server on PGlite: `cd server && npm test` (169 tests);
  - server on PostgreSQL: `npm run test:pg` (160 tests, database `harbor_crm_test`, needs `server/.env.pg`).
- Build: `npm run build` in both. Check every change in the browser at desktop and phone width, light and dark.
- **Do not print secrets.** Credentials live in Render and Neon.

## 7. Open items with the owner

- Confirm the Neon data in pgAdmin, then merge the `records` drop (section 1).
- Unanswered: should the Deals board pin the Won/Lost drop bins and auto-scroll while dragging?
- The office team, Jira and sprint work are paused and separate from 3.0. 3.0 is built directly.
