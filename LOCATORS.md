# Locator Guide & Practice Checklist

This app deliberately uses a **mixed locator strategy**: some elements have stable `data-testid`
attributes, others must be located by role, text, CSS, or XPath — like a real-world app.

## ⚠️ Difficulty traps (by design)

- **Decoy `id` attributes.** Every input/button/textarea gets an auto-generated `id` like
  `el-x8k2f-3a`. They look usable in devtools, but the salt changes on **every page load** and the
  counter depends on render order — id-based locators WILL break on the next run. Never use them.
- **No test IDs on "+ New …" buttons, search boxes, or Create/save buttons on form pages** —
  locate them by role + accessible name, visible text, or placeholder.
- **Randomized latency (300–1200 ms)** on every read/write. Fixed sleeps will be flaky; use
  explicit/conditional waits (element visible, spinner gone, button enabled, text changed).
- **Cascading/dependent select.** The Quote form's "Linked deal" dropdown is scoped to the
  currently-selected Account and silently **resets** whenever the Account changes — pick a Deal,
  then change the Account, and your Deal selection clears without warning. Always re-select the
  deal after the account.
- **Live client-computed totals.** Quote line-item subtotals/discounts/totals recompute on every
  keystroke, client-side, rounded **per-line** to the nearest cent — assert against the documented
  per-row formula (`quantity × unitPrice × (1 − discountPct/100)`, rounded to the cent), not a
  naive full-precision sum of all rows.
- **Admin-configurable forms.** Custom fields and their on-page layout are defined at runtime in
  Admin → Object Configuration. A hardcoded assumption about a form/detail page's field set will
  break the moment an admin adds, reorders, or hides a custom field — query the live layout/labels
  rather than assuming them. Dropdown-type custom field **options** are admin-defined too, not a
  fixed source-level enum.

## Where test IDs exist

| Area | Test IDs |
|---|---|
| Pages | `login-page`, `dashboard-page`, `leads-page`, `lead-form-page`, `lead-detail-page`, `contacts-page`, `contact-form-page`, `contact-detail-page`, `accounts-page`, `account-form-page`, `account-detail-page`, `products-page`, `product-form-page`, `product-detail-page`, `deals-page`, `deal-form-page`, `deal-detail-page`, `tasks-page`, `tickets-page`, `ticket-form-page`, `ticket-detail-page`, `admin-page`, `settings-page`, `forbidden-page` |
| Login | `login-email`, `login-password`, `login-submit`, `login-error` |
| Waiting for the server | `session-waking`, `session-failed`, `session-retry` |
| Chrome | `sidebar`, `topbar`, `sidebar-toggle`, `global-search`, `theme-toggle`, `avatar-menu`, `logout-btn` |
| Toasts / modals | `toast-container`, `toast`, `modal` |
| Leads | `filters-toggle`, `filter-panel`, `bulk-bar`, `pagination`, `export-csv-btn`, `lead-name`, `lead-company`, `lead-email`, `lead-phone`, `lead-status`, `lead-product`, `lead-value`, `edit-lead-btn`, `save-lead-btn`, `lead-detail-status`, `delete-lead-btn`, `wizard-finish` |
| Accounts | `accounts-load-error`, `accounts-empty` |
| Products | `product-name`, `product-sku`, `product-category`, `product-price`, `product-description`, `product-status`, `edit-product-btn`, `save-product-btn`, `new-lead-for-product-btn` |
| Dashboard | `dashboard-range`, `stat-leads`, `stat-pipeline`, `stat-tasks`, `stat-tickets`, `activity-feed` |
| Deals | `kanban-board`, `deal-name`, `deal-account`, `deal-amount`, `deal-stage`, `deal-close-date`, `deal-save-btn`, `edit-deal-btn`, `deal-detail-stage` |
| Tasks | `task-quick-add`, `task-title-input`, `task-due-date`, `task-add-btn` |
| Contacts | `view-grid`, `view-list`, `contact-tabs`, `contact-name`, `contact-email`, `contact-phone`, `contact-title`, `contact-account`, `contact-tags`, `upload-avatar-btn`, `avatar-input`, `edit-contact-btn`, `save-contact-btn`, `note-input`, `add-note-btn`, `attach-file-btn`, `file-input`, `duplicate-warning`, `contact-form-layout-tabs` |
| Accounts | `account-name`, `account-industry`, `account-employees`, `account-revenue`, `account-website`, `account-phone`, `edit-account-btn`, `save-account-btn` |
| Notes (every record with a Notes card) | `record-card-notes`, `note-input`, `add-note-btn`, `mention-will`, `note-more`, `note-edit`, `note-delete`, `save-note-btn`, `confirm-delete-note-btn` |
| Notifications | `notifications-bell`, `notifications-panel`, `notif-tab-all`, `notif-tab-mentions`, `notif-tab-unread`, `notif-item` (with `data-kind`), `my-notifications-link`, `my-notifications`, `notif-pref-{kind}` (e.g. `notif-pref-note`), `notif-pref-desktop` |
| Tickets | `ticket-subject`, `ticket-requester`, `ticket-priority-select`, `ticket-description`, `ticket-status`, `ticket-priority`, `sla-countdown`, `canned-response`, `comment-input`, `add-comment-btn`, `ticket-attach-btn`, `ticket-file-input` |
| Admin | `admin-tabs`, `add-user-btn`, `user-name`, `user-email`, `user-role`, `user-save-btn`, `audit-user-filter`, `admin-readonly-banner` |
| Settings | `profile-name`, `profile-email`, `profile-phone`, `profile-save-btn`, `help-iframe`, `reset-data-btn`, `reset-confirm-btn` |
| Deletes | `delete-product-btn`, `delete-account-btn`, `delete-contact-btn`, `delete-lead-btn`, `delete-deal-btn`, `delete-ticket-btn`, `delete-campaign-btn`, `delete-quote-btn`, `confirm-delete-btn`, `delete-confirm-input`, `delete-blocked-banner`, `closed-won-warning`, `converted-warning`, `reassign-banner`, `reassign-select`, `reassign-delete-btn` |
| Campaigns | `campaigns-page`, `campaign-form-page`, `campaign-detail-page`, `campaign-name`, `campaign-channel`, `campaign-budget`, `campaign-status`, `campaign-start-date`, `campaign-end-date`, `edit-campaign-btn`, `save-campaign-btn`, `campaign-roi`, `new-lead-for-campaign-btn` |
| Quotes | `quotes-page`, `quote-form-page`, `quote-detail-page`, `quote-account`, `quote-deal`, `quote-number`, `quote-valid-until`, `quote-status`, `edit-quote-btn`, `save-quote-btn`, `add-line-item`, `remove-line-item`, `quote-total` |
| Object Configuration | `object-config-tabs`, `object-config-{module}` (grid cards, e.g. `object-config-leads`), `object-config-page`, `object-config-readonly-banner`, `field-label`, `field-type`, `field-options`, `field-save-btn`, `confirm-delete-field-btn`, `layout-available`, `layout-included`, `save-layout-btn` |

## Where test IDs deliberately do NOT exist

Locate these by role, text content, CSS, or position:

- **"+ New Lead / Product / Contact / Account / Deal / Ticket / Campaign / Quote / user" buttons** — by role + name or text
- **Search inputs on list pages** — by placeholder or `input[type=search]` in context
- **Create/save buttons on form pages** — by text ("Create lead", "Create product", …)
- **Table rows and cells** — use text (`tr:has-text(...)`) or nth
- **Kanban columns and cards** — use column heading + card title text
- **Custom dropdown options** — `role=option` + text
- **Context menu items** — text (right-click a lead row first)
- **Date-picker days** — button text inside the calendar popup
- **Charts** — SVG structure (`rect`, `circle`, `polyline`), `<title>` tooltips
- **Shadow DOM** — feedback widget internals (`#fab`, `.star`, `#submit`, `#thanks`)
- **iframe** — everything inside Settings → Help center (`#help-search`, `.faq`)
- **Pagination page-number buttons, chip filters, tabs, accordions** — text
- **Toggle switches** — `input[type=checkbox]` inside `.switch`, by row context

## Practice checklist

- [ ] Login: valid, invalid, deactivated user (`priya@crm.com`), empty-field validation, show/hide password
- [ ] Forgot-password 3-step flow (code is `123456`)
- [ ] Route guard: open `/leads` while logged out → redirected to `/login`
- [ ] Role check: log in as `viewer@crm.com` → Admin hidden, `/admin` → 403 page
- [ ] Read-only check: log in as `rep@crm.com` → Admin visible but controls disabled
- [ ] Leads: sort each column, debounced search, multi-select status filter, pagination + page size
- [ ] Leads: select all on page, bulk delete (handle `window.confirm`), bulk assign owner
- [ ] Leads: click a row → detail page opens; edit and delete performed from there (checkbox clicks must NOT navigate)
- [ ] Leads: right-click row → context menu → Convert lead → complete 3-step wizard
- [ ] Leads: export CSV and verify the downloaded file
- [ ] Dashboard: wait out skeleton loaders, assert stat tiles, change date range, infinite-scroll the activity feed
- [ ] Deals: drag a card between kanban stages, assert column totals update
- [ ] Deals: create a deal — searchable account select, custom date picker, probability slider, currency formatting on blur
- [ ] Tasks: add task, drag to reorder, complete an overdue task (handle `window.alert`), delete (handle `window.confirm`)
- [ ] Contacts: grid/list toggle, hover-revealed actions, tooltip on truncated email
- [ ] Contact detail: tabs, avatar file upload, tags multi-select, add/delete notes, attach files
- [ ] Accounts: sort/search, open website link in new tab (window handling), nested accordions on detail
- [ ] Tickets: status transitions (only allowed moves are shown), live SLA countdown, canned response fills the comment box
- [ ] Tickets: add/edit/delete comment, file attachment
- [ ] Admin: add user, toggle active switch, audit-log filter
- [ ] Settings: profile validation errors, notification toggles, iframe help center (switch frames, use its search + FAQ accordions)
- [ ] Shadow DOM: open feedback widget, pick a star rating, submit, assert the thanks message
- [ ] Global: theme toggle persists across reload, global search async suggestions, notifications bell badge
- [ ] Reset data via Settings and via `?reset=true`, assert seed state returned
- [ ] Delete checks — product with leads: type-name gate, leads unlinked afterwards
- [ ] Delete checks — account with open deals: blocked with links; without: unlink vs cascade radio
- [ ] Delete checks — Closed Won deal: type DELETE gate; kanban modal refuses with error toast
- [ ] Delete checks — active ticket blocked; Closed ticket deletable with comment/attachment counts
- [ ] Delete checks — converted lead shows "records not deleted" warning
- [ ] Delete checks — user owning records forces reassignment (select gated); self-delete blocked
- [ ] Campaigns: create with cross-field date validation (end after start), reverse-lookup of generated leads, ROI panel (Closed Won deals only), delete gate (unlinks leads + deals)
- [ ] Campaigns → Leads → Deals: convert a campaign-tagged lead with "also create a deal", move it to Closed Won, verify the campaign's ROI panel updates
- [ ] Quotes: cascading Account → Deal select (deal selection clears when the account changes)
- [ ] Quotes: live line-item totals recompute per keystroke, rounded per line; add/remove rows
- [ ] Quotes: status transitions match the workflow map; accepting a quote with a linked open deal auto-closes it as Won (distinct toast); accepting one with an already-closed deal leaves it untouched (different toast + inline note)
- [ ] Quotes: delete a product referenced by a quote's line item — quote keeps showing it as "(deleted product)" with no crash
- [ ] Object Configuration (Admin): create a custom field, drag it into the Form and Detail layouts, fill it in on a new record, confirm it round-trips on reload
- [ ] Object Configuration: remove a field from a layout (data survives, hidden ≠ deleted) and re-add it; delete a field with existing data (type-to-confirm gate, data nulled everywhere)
- [ ] Object Configuration: rep sees every module's config read-only; viewer has no `/admin/objects/*` access

## Leads Harbor controls (AIO-411)

- Open row actions with the button named `Actions for <lead name>`, or right-click a row. Choose `View details` or `Convert lead…` by menuitem name. Conversion is disabled for Converted leads with title `This lead is already converted.`.
- At phone widths use the visible `ul.lead-cards`; at desktop use the visible table. Both layouts retain `lead-status`, so scope locators to the visible layout.
- `toolbox-panel` is restored above the Leads list for all roles, with Recently Accessed and six ToolBox links: Assignment Rules (`/setup/assignment-rules`), Dedupe Rule (`/setup/dedupe-rules`), Status Codes (`/setup/status-codes`), Import Data (`/setup/import`), Custom Fields (`/admin/objects/leads`), and Customise Page Layout (`/setup/layouts/leads`). The temporary two-link navigation is removed.
- In `filter-panel`, Status uses labelled checkboxes (New, Contacted, Qualified, Unqualified, Converted, or configured names). Source and Owner retain labelled dropdowns; `Clear filters` resets all filters.
- Retained hooks also include `view-table`, `view-triage`, `mass-update-btn`, `lead-triage-mode`, `triage-qualify`, `triage-disqualify`, `triage-skip`, `lead-campaign`, `duplicate-warning`, `lead-form-layout-tabs`, `autoflow-next-btn`, `autoflow-wizard-subtitle`, `autoflow-blocked-banner`, `leads-load-error`, `clear-created-filter` and `lead-save-error`.

## Reports (CRM 3.0)

- `/reports`: `reports-page`, `reports-new`, `reports-pin` (cards already on the Dashboard), `reports-table` with `reports-row`, `reports-delete-confirm`. Row buttons by name: `Pin to Dashboard: <report>`, `Take off Dashboard: <report>`, `Edit <report>`, `Copy <report>`, `Delete <report>`.
- `/reports/:id`: `report-page`, `report-period`, `report-compare`, `report-reset` (only after a change), `report-figure`, `report-table` (every number is a button), `report-pin`, `report-export` (menu items by name), `report-edit` or `report-copy`, `report-error`. The drawer behind a number is `report-records`; `report-open-list` shows only when the module's list can show the same records.
- `/reports/new` and `/reports/:id/edit`: `report-builder`, `rb-mod-<module>`, `rb-link`, `rb-period`, `rb-add-filter`, `rb-cond`, `rb-row`, `rb-col`, `rb-figure`, `rb-add-figure`, `rb-show-<bar|column|line|donut|table>`, `rb-name`, `rb-share-some`, `rb-problems`, `rb-count`, `rb-save`.
- Dashboard: `dash-report-<id>` for a pinned report, `dash-add-report` in the Customise tray.
- `/setup/modules`: `setup-modules`, `modules-new`, `module-row-<key>`, `module-edit-<key>`, `module-hide-<key>`, `module-delete-<key>`, `module-rename-save`, `module-delete-confirm`. A bank’s own modules have keys like `x_lockers`.
- Module builder (`/setup/modules/new`, `/setup/modules/<key>`): `module-builder`, `module-start-<name>`, `module-step-<n>`, `module-field-<n>`, `module-link-<module>`, `module-stage-<n>`, `module-access-<role>-<action>`, `module-group-<name>`, `module-sw-<name>` (switches), `module-pick-<name>` (choices), `module-problems`, `module-save`.
- `/m/<module>`: `own-list-page`, `own-new`, `own-figures`, `own-search`, `own-owner-filter`, `own-stage-filter`, `own-as-list`, `own-empty`, `own-bulk`, `own-bulk-owner`, `own-bulk-stage`, `own-bulk-delete`, `own-reason` and `own-reason-save` (closing with a reason).
- `/m/<module>/new` and `/m/<module>/:id/edit`: `own-form-page` (or `own-form-panel` when the module opens a side panel), `own-name`, `own-stage`, `own-owner`, `own-next`, `own-files`, `own-save`.
- `/m/<module>/:id`: `own-record-page`, `own-path`, `own-stage-<stage>`, `own-reopen`, `own-take`, `own-edit`, `own-delete`, `own-delete-yes`, `own-waiting`, `own-stuck`, `own-next-edit`, `own-history`, `own-details`, `own-tasks`, `own-task`, `own-log`, `own-gone`.
