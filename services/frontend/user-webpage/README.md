# A-SelBox web client

The browser workspace for A-SelBox: React 19 and TypeScript, built with Vite, using Mantine 9,
TanStack Router, Query and Table. The browser calls Supabase Auth and the PostgREST API with the
signed-in user's token; the database enforces access. UI text is English.

This README owns the screen-level behaviour. The data and access rules behind it are in
[overview](../../../docs/overview.md), [access control](../../../docs/access_control.md),
[allocation](../../../docs/allocation.md), [payouts](../../../docs/payouts.md) and
[inventory](../../../docs/inventory.md).

## Develop

Run every Node and package-manager command in Docker from this directory; the image matches
`@playwright/test`.

Install the exact lockfile:

```sh
docker run --rm -u "$(id -u):$(id -g)" \
  -e COREPACK_HOME=/tmp/corepack -v "$PWD":/app -w /app \
  mcr.microsoft.com/playwright:v1.63.0-noble \
  corepack pnpm install --frozen-lockfile --store-dir /app/.pnpm-store
```

Configure the API in the ignored `.env.local` (apply migrations and invite the first administrator
with the [database guide](../../db/supabase/README.md) first):

```dotenv
VITE_SUPABASE_URL=http://127.0.0.1:54321
VITE_SUPABASE_PUBLISHABLE_KEY=<publishable key of that instance>
```

- The URL must be HTTPS, or HTTP on a local host. The key must start with `sb_publishable_`; secret
  and `service_role` keys never go into `VITE_` settings. Nothing has a default.
- `VITE_SUPABASE_URL=same-origin` uses the page's own origin, for a reverse proxy that routes
  `/auth/v1/`, `/rest/v1/` and `/functions/v1/` to Supabase. Those paths must never return the app's
  HTML.
- Invitations and password resets link to Auth's Site URL, whichever page asked for them; locally
  that is `http://127.0.0.1:5173` ([config.toml](../../db/supabase/config.toml)).

Start the development server and open `http://127.0.0.1:5173`:

```sh
docker run --rm -u "$(id -u):$(id -g)" \
  -e COREPACK_HOME=/tmp/corepack -p 127.0.0.1:5173:5173 \
  -v "$PWD":/app -w /app \
  mcr.microsoft.com/playwright:v1.63.0-noble corepack pnpm run dev --host 0.0.0.0
```

Run all checks (Prettier, ESLint, unit tests, a type-checked production build with dummy public
settings, and the browser tests):

```sh
docker run --rm --init --ipc=host -u "$(id -u):$(id -g)" \
  -e COREPACK_HOME=/tmp/corepack -v "$PWD":/app -w /app \
  mcr.microsoft.com/playwright:v1.63.0-noble corepack pnpm run check
```

Replace `check` with `format`, `format:write`, `lint`, `test`, `build`, `build:check`, `test:e2e` or
`test:a11y` to run one step. `build:check` output has dummy API settings and is not for serving.

| Tests                  | What they cover                                                                                                                                                      |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests/*.test.mjs`     | `node --test` unit tests of the API client, codecs and view logic                                                                                                    |
| `tests/e2e/*.spec.mjs` | Playwright (Chromium) against a Vite server, with Supabase mocked in `tests/e2e/mocks/`; includes axe scans. Failures keep traces and screenshots in `test-results/` |
| `tests/live/`          | The real client against a real database, run by `services/db/supabase/tests/e2e/test_frontend_client.py` and the inventory verifier                                  |

## Source layout

Components live in `src/` in PascalCase files. Shared renderers and styles live together in
`column-kinds.tsx` and `column-kinds.css`. Plain logic uses kebab-case filenames.

- `main.tsx`, `router.ts`, `App.tsx`, `use-auth*.ts`, `auth-*.ts`, `email-link.ts`,
  `link-session.ts`, `session*.ts`, `use-returned-page.ts`: start-up, sign-in, account links,
  password reset and the stored session.
- `AuthenticatedWorkspace.tsx`, `FinanceWorkspace.tsx`, `WorkspaceTabList.tsx`, `workspace-*.ts`,
  `router-search.ts`, `use-workspace-*.ts`: the tabs, their saved view state, the URL and the
  revision polling.
- `api/`: the HTTP client. `client.ts` builds it from one module per area; `transport.ts` owns
  requests, deadlines and errors; `config.ts` describes each list's endpoint, columns and order;
  `rpc-errors.ts` maps the database's structured errors; `validation.ts` and the `*-codec.ts` files
  check every response before the UI sees it.
- One group of files per tab: `FinanceDataset`/`DatasetTable`/`Summary*`/`Transaction*`
  (Transactions), `Inventory*`, `PayoutReport*`/`Payout*`, `CurrentFees*`/`SkuConfiguration*`/
  `SkuFee*`, `Assignment*`, `UserAccess`/`CompanyMembership*`/`MembershipEditor`/`Invit*`/
  `account-*.ts` (User access), `Compan*`, `RawData`/`Raw*`, `FinancialReview*`.
- `generated/*.json`: marketplaces, their time zones and transaction types, written by the sync
  service; never edit by hand.
- `design-system.ts`, `design-system.css`, `interaction-states.css`: the Mantine theme, tokens and
  shared hover/focus states.

Shared list primitives; every list and drawer is built from these:

| Primitive                                                                                            | Role                                                                               |
| ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `WorkspaceHeader`, `LoadingStatus`, `HelpPopover`                                                    | Page title, "Loading…"/"Updating…" beside it, and the "?" help                     |
| `ListToolbar` (`SearchInput`, `RowsSelect`, `PaginationBar`), `ListPageNavigation`                   | Search, Rows, paging and the range summary; paging below long lists                |
| `TableFrame`, `FloatingTableHeader`, `TableScrollControls`, `scroll-reserve.ts`                      | Table card, sticky headings, Left/Right column scrolling, stable page height       |
| `ColumnMenu`, `ColumnFilters`, `DateFilter`, `MonthFilter`, `TransactionTypeFilter`                  | Column-heading menus for ordering and filters                                      |
| `AppliedFilterChips`, `EmptyState`, `ErrorAlert`                                                     | Filter chips with Clear filters, empty results with Reset, failed reads with Retry |
| `ListTable`, `ValueCell`, `column-kinds.tsx`                                                         | Automatic or aligned table layout, typed value cells and shared rendering by kind  |
| `RecordTable`, `TableDisclosure`, `Cell`, `StackedValue`                                             | Row rendering, Show/Hide groups, cell values                                       |
| `DetailDrawer`, `DrawerHeading`, `DetailSection`, `DetailFields`, `DetailTable`, `AdditionalDetails` | Record drawers: heading, sections, field lists, tables, collapsed metadata         |
| `StatusBadge`, `CompanyField`, `NeedsSetupAlert`                                                     | Status badges, company pickers, "N need setup" alerts                              |

## API

All reads go through `/rest/v1/` with the user's token; names below are views or RPC functions
unless they start with a slash. Every request has a 30-second deadline covering headers and body;
reads retry once on a transient failure, sign-in and writes never.

Pages of the Transactions, Raw data, Payout reports and User access tables never carry a count:
`rpc/transaction_page` and `rpc/source_transaction_page` return `{ rows }`, and view pages send no
`Prefer: count=exact`. The exact total is a separate request: `rpc/transaction_count`,
`rpc/source_transaction_count`, or a `HEAD` with `Prefer: count=exact`.

These four functions and `rpc/transaction_totals` take their filter as one `p_filter` object with
only the restrictions that are set (`date_from`, `skus`, `reference_ids`, `amount_types`,
`search_skus`, …); an active search sends all its lists, even empty ones. The other paged JSON
functions take `p_limit` then `p_offset` and return `{ rows }` with `has_next`
(`rpc/payout_report_totals`, `rpc/sku_configuration_history`) or `total_count`
(`rpc/payout_report_records`).

| Area                | Endpoints                                                                                                                                                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Sign-in and session | `/auth/v1/token`, `/auth/v1/verify`, `/auth/v1/recover`, `/auth/v1/user`, `/auth/v1/logout`                                                                                                                                    |
| Workspace           | `rpc/workspace_revisions`, `companies`, `company_skus`, `rpc/sku_filter_options`                                                                                                                                               |
| Transactions        | `rpc/transaction_page`, `rpc/transaction_count`, `rpc/transaction_totals`, `rpc/reference_assignments`, `rpc/financial_source_record`                                                                                          |
| Inventory           | `latest_inventory_captures`, `latest_inventory_items`                                                                                                                                                                          |
| Payout reports      | `latest_company_payout_reports`, `rpc/payout_search_months`, `company_payout_reports`, `rpc/payout_report_totals`, `rpc/payout_report_records`                                                                                 |
| Current fees        | `rpc/sku_configuration`, `rpc/publish_sku_configuration`, `rpc/sku_configuration_history`                                                                                                                                      |
| Assignments         | `rpc/reference_assignments`, `assignment_versions`, `rpc/set_reference_assignment`                                                                                                                                             |
| User access         | `rpc/account_directory`, `rpc/set_company_membership`, `/functions/v1/invitations`                                                                                                                                             |
| Companies           | `companies`, `rpc/create_company`, `rpc/delete_company`                                                                                                                                                                        |
| Raw data            | `rpc/source_import_times`, `rpc/source_transaction_page`, `rpc/source_transaction_count`, `current_ad_invoices`, `current_ad_invoice_lines`, `current_storage_rows`, `current_aged_storage_rows`, `current_removal_order_rows` |
| Source record       | `rpc/financial_source_record`, `current_ad_invoices`, `current_ad_invoice_lines`, `current_storage_rows`, `current_aged_storage_rows`, `current_removal_order_rows`                                                            |
| Financial review    | `rpc/financial_review_months`, `rpc/financial_outcome_page`, `rpc/financial_source_record`, `rpc/financial_document_charges`, `rpc/payout_readiness`, `rpc/payout_setup_blockers`                                              |

## Sign in

An account exists only by invitation. Sign in has no way to create one.

- An account email links to `<Site URL>/#token_hash=…&type=invite` or `type=recovery`. The link is
  taken out of the address bar and its history entry before the router reads the URL and before
  React renders, and kept in this tab, so a reload stays on its screen. Opening it sends nothing. It
  ends the session of this tab only, with its view state.
- Both kinds open Choose a password. Its button uses the link, which works once, and then saves the
  password. After the link is used, its session is kept instead, so a refused password, a failed
  request or a reload tries again without the link. That session opens no workspace. A save without
  an answer may have worked, so until a reload, sending the same password again counts as saved.
- An accepted invitation ends the user's other sessions and opens the workspace. A password reset
  ends every session, then returns to Sign in.
- A link that was used, expired or canceled leads to Reset your password. Its link also works for
  someone who never accepted their invitation. Any other failure keeps the link and what was typed.
- A fragment with any other link or Auth answer is removed, ends the session like a link, and shows
  "This link could not be used."
- Forgot password says "If the account exists, we sent a link." for known and unknown addresses
  alike. Auth emails nothing to an unknown address, so only a refusal to send (a repeat too soon,
  too many emails, a failed mail server) or a slower answer shows that an address has an account.
- Passwords have at least 8 characters and at most 72 bytes. They are never stored. Known refusals
  are explained without an HTTP status.
- A session survives reloads of the same browser tab; reload verifies the user and access before
  showing the workspace. Changed access discards the workspace; sign-out clears the session, view
  state and cache. A page that Back brings back from memory reloads when it sees that another page
  of its tab changed the session or opened a link.

## Workspace

| Tab              | Members              | Administrators        |
| ---------------- | -------------------- | --------------------- |
| Transactions     | Own company          | All companies, SelBox |
| Inventory        | Own SKUs             | All items             |
| Payout reports   | Own company          | All companies         |
| Current fees     | Read own SKUs        | Edit                  |
| Assignments      | Read own assignments | Edit                  |
| User access      | —                    | Invite, membership    |
| Companies        | —                    | Create, delete        |
| Raw data         | —                    | Read                  |
| Financial review | —                    | Read                  |

The tabs appear in this order in three groups. An account without a company is Unassigned and sees
only an access-pending screen until an administrator assigns one.

### Rules for every tab

- One page title per tab, matching the tab label, with "?" help beside it and "Loading…" for the
  first read or "Updating…" for a background one.
- Filters, search text, ordering, Rows (25, 50, 100), page, open record, expanded groups and drafts
  survive tab changes and reloads in this browser tab, scoped to the account. A storage failure
  shows a warning and editing continues in memory.
- The URL holds the read-only state: `tab`, filters, `search`, `sort`/`order`, `page`/`size`, the
  open record `row`, and per tab `raw`, `year`, Financial review's open `marketplace` (or `in`), its
  `reason` and `group` values, and `report*`. Values the account may not see are dropped; a value
  the data lacks (a page past the end, a removed row) is corrected by replacing the history entry,
  so Back still leaves the page. Drafts, tokens and amounts never enter the URL. Sign-out clears
  these parameters.
- Values within one filter are alternatives; different filters intersect. Searches are literal and
  case-insensitive. Changing search or filters returns to page one.
- Each filter value is a chip in the table's status row (one line, its height kept with no chips),
  removable one by one, ending with Clear filters. Removing a chip by keyboard returns focus to the
  search field.
- An empty result says "No <items> yet", or "No matching <items>" with Reset search and filters.
- The range summary names one row's unit: "1–25 of 159 inventory items". A list counted separately
  shows `—` as its total until the count arrives; a failed count shows "Count unavailable" with
  Retry while the rows stay usable.
- Lists longer than 10 rows, or past page one, repeat paging below the rows with Back to filters. A
  typed page number applies on Enter. Escape or leaving the field cancels an unsubmitted edit.
- Filtering, ordering or paging never moves the list on screen: the previous rows stay, dimmed and
  inactive, until the next page arrives, and the page keeps its height until scrolled.
- Clicking a row or pressing Enter/Space opens its drawer; selecting text does not. Closing returns
  focus to the row or button that opened it. Escape closes the innermost drawer. The page behind a
  drawer stays where it was.
- Every drawer has a title naming the record kind, an "identity · scope" line, record actions (Edit,
  View members) beside the close button, and one of three widths (720px, 1000px, min(1440px,
  100vw)). Saved identifiers sit in a collapsed Additional details section.
- A failed read is a red alert titled "Could not load <thing>" with the cause (HTTP status, no
  response, timeout) and Retry, above the list controls. A failed save is "Could not save the
  <thing>" without Retry. A successful save closes the drawer and shows one green notice naming the
  record ("Fees saved", "Assignment saved: <name or reference ID> · <company>", "Membership saved",
  "Invitation sent", "Company added").
- Money keeps exact decimal strings. Every tab shows two decimals, rounded once on screen (ties away
  from zero); sums, differences and ordering use the exact values. An amount that rounds to zero but
  is not zero reads "<0.01" or "-<0.01". In one record's details (Transaction, Finances, report row,
  inventory sales, the difference a Financial review record opens), an amount stored with more
  decimals shows its exact value beneath ("Exact: -0.0002 USD"). CSV and the Summary (PDF) carry the
  stored amounts, padded to the currency's minor units and never rounded; the statement pads each
  amount column to its longest scale. A printed drawer or page prints the stored amount wherever two
  decimals hide part of it. A missing value is a muted dash; a known zero stays zero.
- Dataset tables and their scroll regions use the dataset label. Lists fill their frame. The browser
  sizes columns to their contents and wraps at spaces, so a word or an identifier is never broken.
  In Raw data, dates, marketplaces, statuses, types, quantities and money keep one registry width in
  every view, so shared columns line up from one view to the next; a narrow window takes width from
  every column. Identifiers stay on one line in lists, with the full value in the tooltip. Raw data
  shortens an identifier longer than 20 characters with an ellipsis. The frame’s Left and Right
  controls scroll columns when content cannot fit. Drawer tables size to content and scroll inside
  their own containers. Text is set in Inter, which ships with the site; the first paint waits for
  it for at most one second. Values use 13px text, with medium-weight names and SKUs, right-aligned
  tabular numbers and bold result amounts. Secondary lines use muted 12px text. UTC timestamps show
  the day above the time, with "(UTC)" in the heading. Calendar days use YYYY-MM-DD and months use
  "June 2026". Posting date is the day Amazon posted an amount, in the marketplace's time zone.
- SKU links (in Transactions, Finances, inventory and company details and in the fee editor) open
  Transactions filtered to exactly that SKU, clearing other filters and search.
- The workspace checks `workspace_revisions` every 60 seconds while visible and online, and on focus
  or reconnection. Only reads depending on a changed revision reload. A failed check shows "Could
  not check for updates" with Retry.
- Offline, an orange notice says data updates after reconnecting. Cached rows stay visible and
  paused reads resume on reconnection.

### Transactions

- In transaction details, the campaign, promotion or inbound shipment links to Transactions with
  only its Amazon reference ID selected. A matching entry in Assignments adds Amazon's name when
  available and an Assignment action that opens its Assignment details. For applied and missing
  rates, Fee periods searches Current fees for the SKU and opens its Fee details when configured.
- Administrators open a transaction's source record from its header: the Finances record, or the
  report row as Raw data shows it; an advertising invoice line opens its invoice with the line
  marked.
- Columns: Date (UTC), Company (administrators only; “SelBox” for a SelBox type), SKU, Marketplace,
  Source, Type (readable type with its group beneath, code on hover), Reported amount, Service fee,
  and Company amount (bold, pinned at 1100px and wider). Known quantities appear beneath Reported
  amount. Company amount is Reported amount plus Service fee in every row, a SelBox type included
  (no fee applies to it). Applied fees show their rate beneath the amount. A warning question mark
  identifies a missing rate (the drawer adds the words) and a muted dash marks an inapplicable fee.
- Ordering by date or Reported amount runs on the server; amount ordering is limited to 10,000
  matching rows, and the column menu names the count when it is exceeded.
- Filters: Company (including SelBox alone or alongside companies), date range, SKU, Marketplace,
  Source, Type (seven browsing groups, readable types), service fee status and Amazon reference ID.
  The reference chip shows the kind and Amazon’s name when available, or the ID. Search matches SKU,
  type, source and marketplace.
- Above the list, the summary switches between Current totals, Daily trends and Weekly trends.
- Current totals: three cards, Last day (the UTC day before the latest accessible transaction), Last
  month (the calendar month before it) and Selected dates (the list's date filter). The cards show
  the selected marketplaces, or all marketplaces when the filter is empty. They sort by activity in
  Selected dates, then Last month, then Last day, with alphabetical ties. Marketplaces without
  activity in any period share a disclosure across cards. Before dates are selected, the Selected
  dates card prompts for a range. The chooser offers UTC presets when a latest transaction day
  exists. Last month matches the card, and Last 30 days matches the default daily trend.
- The summary and list share removable filter chips. Search and filters apply to totals, with dates
  filtering only Selected dates. Each card lists one row per marketplace and currency: the currency
  beneath the marketplace, the record count beneath Reported amount. Rows line up across the three
  desktop cards; on a phone the marketplace takes a line of its own above the amounts. A row with
  transactions opens Transaction totals for that period, marketplace and currency, with Amounts by
  type followed by the matching records. Each record opens Transaction details above the totals. The
  total appears once above the types.
- Transaction totals has Export (see Payout reports): the summary states the period in UTC, the
  currency and every applied filter; the CSV holds the scope's transactions, newest first, with
  Company for administrators.
- Missing fee rates: company amounts are partial sums, marked "N missing fee rates" in the warning
  tone.
- Trends: one chart per marketplace and currency. Daily covers the 30 days through Last day, weekly
  (Monday weeks) the twelve months through Last month, unless dates are chosen. Bars stack by type
  group, fees hatched; a line marks each period's company amount. Left/Right/Home/End move between
  periods; a bar or group opens Transaction totals for that period.
- More than 100,000 total groups asks for fewer dates or filters; totals are never truncated.

### Inventory

- One row per latest item: the newest successful daily capture per seller account and marketplace.
  Read-only; recommendations are informational.
- The whole authorized snapshot loads once in pages; search, filters, ordering and paging run in the
  browser, so they make no request. Default order: SKU ascending.
- Filters: SKU, Company (administrators only, including Unassigned), Marketplace, Inventory health
  status, Recommendation, each multi-select. Search matches SKU, marketplace, health and
  recommendation.
- Ordering: SKU, sales (exact decimals, no currency conversion), health and recommendation by
  urgency (replenishment first), missing values last.
- Dates: under each SKU, the stock date (the report date, marked "Report", when Amazon gives none)
  in the marketplace's time zone, with its age ("Today", "3 days old"). More than two days old adds
  "Out of date" in the warning tone; a future date says "Future date". Ages update every minute
  without reloading. Additional details shows capture and snapshot dates and exact UTC timestamps.
- Empty results distinguish no snapshot for the selected marketplaces, no items for the account, and
  no match for the filters.
- Refresh: an inventory, ownership or access revision reloads the snapshot; the load is rejected if
  a revision changes during it. A failed read retries automatically; on this tab a failed update
  check says it retries automatically instead of offering Retry.
- An open item keeps only its identity; a changed or removed capture closes the drawer.

### Payout reports

- Two cards above the list give the payout cycle. One holds the newest eligible month with its
  readiness; the other the next month and the UTC date it becomes eligible.
- A member's readiness is their company's status and any additional detail. An administrator's is a
  headline (what is blocked, else what is in progress, else that all reports are complete) with the
  counts of the other statuses. By company opens a drawer (`readiness` in the URL) listing every
  company, most urgent first, for a month; Previous month and Next month step through each calendar
  month from the earliest accessible report through the newest eligible month. Selecting a company
  shows its reports for that month. A company blocked by missing fee rates lists them, each with Fee
  periods, which opens Current fees at the SKU.
- One row per latest report, grouped by month. Show versions appears when the scope has an earlier
  report. Shared cells span their reports. A month that may continue on another page shows its count
  on this page. Search matches month, marketplace or currency.
- A report's drawer shows its saved total, the total of its amounts by type, and records by posting
  date. Each record opens Transaction details with the saved line’s values. Show versions in the
  list reveals earlier reports. An earlier report’s drawer offers Open latest version. The URL
  identifies the open report (`report`, `reportCompany`, `reportMonth`, `reportCurrency`,
  `reportMarketplace`).
- Export, in the header of a report's drawer and of Transaction totals, offers Summary (PDF) and
  Details (CSV). The summary is a print-only statement (scope, the three totals, every group and
  type of Amounts by type) that the browser prints, so Save as PDF keeps every script; the document
  title names the file. Cmd/Ctrl+P still prints the open drawer, with exact amounts. The CSV reads
  the scope in pages of 1,000 in the drawer's order: one row per record, ISO dates (instants in
  UTC), exact amounts without digit grouping and with the currency in its own column, RFC 4180
  quoting, CRLF, UTF-8 with a byte order mark, and an apostrophe before text starting with `=`, `+`,
  `-` or `@`. Progress replaces the button with Cancel; a failed page keeps what was read and offers
  Retry; closing the drawer cancels. An empty scope disables Export, and a scope over 100,000
  records refuses the CSV.

### Current fees

- Each SKU group shows the rate in effect today ("N rates", "No current rate"), with Show/Hide for
  each period. Counts and paging are per SKU. Administrators also see company and status.
- Members filter by SKU and marketplace. Administrators can also filter by company and status.
  Search matches SKU for everyone and company name for administrators.
- Every fee period table shows "Effective from (inclusive)" and "Effective until (exclusive)", with
  "No end date" for an open end.
- Select a row to open Fee details. Transactions in its header opens the list filtered to that SKU.
- Fee details show the schedule, setup issues and, for administrators, saved versions (ten per page,
  newest first). Edit switches the same drawer to the editor; Back to details keeps unfinished
  input.
- Change rate opens Change fee rate: in Fee details' header for one SKU (only when the SKU has no
  setup issue, no draft errors, no unfinished edit and at least one complete period), or in the list
  toolbar for the checked SKUs. Both open the same form in the same drawer: the date, the rate and,
  when the SKUs have periods in more than one marketplace, the marketplaces (all ticked). The date
  picks the period in each ticked marketplace. The table lists, from the start, one row per SKU and
  ticked marketplace the SKU has periods in: the rate on the date ("10% → 12.5%" when it changes)
  and the result ("Changes", "Changes until <end>" or why not: "Same rate", "No fee period on this
  date"). A SKU skipped as a whole ("Draft has errors", "Needs setup", "Unfinished edit", or no
  period in any ticked marketplace) has one row without a marketplace. With no marketplace ticked
  there is no table. SKU shows for several SKUs (with Draft after a staged one) and Company only
  when they span companies; on a phone Marketplace and Company sit under the SKU. Review and save
  shows the first problem and focuses it, or stages one draft per changed SKU (on top of a staged
  draft) and opens Review changes; from the toolbar it also clears the checks. Cancel returns to Fee
  details or to the toolbar and drops the typed date and rate.
- The editor's Review and save stages the SKU and opens Review changes; Keep draft stages it and
  returns to the list. Administrators stage several SKUs, open Review changes and save one atomic
  batch. Assigned SKUs need full fee coverage. Errors show after a field was left or on submit;
  Review blocks Save while any remain. A failed save keeps Review changes open with the error.
- Review changes lists each SKU's changes in a line each ("Amazon.com: 10% → 12% from 2027-01-01",
  company changes too), with the fee period tables behind Show fee periods. The reason field takes
  focus; the list scrolls above the fixed footer.
- Administrators check SKUs in the list (the header box checks the page). Checked SKUs survive
  paging, ordering, filtering and reloads. The toolbar then shows "N SKUs selected", Change rate and
  Clear.
- Closing the editor keeps unfinished input. Drafts, checked SKUs, the open Change fee rate, the
  review and its reason survive reloads. A reload never repeats a save; an uncertain save asks to
  Refresh saved settings.

### Assignments

- Campaigns, promotions and inbound shipments, loaded in one read and ordered by name
  (case-insensitive), kind and reference ID. Search by name or ID. Administrators can also search by
  company. The columns are Name, Kind, Company, Marketplace, Status and Reference ID. Members see
  their company's assignments without Company or Status.
- Transactions in the header of an assignment with a company opens the list with only that reference
  ID selected.
- Administrators get "N assignments need setup" with Assign next. Edit opens the company editor with
  an optional reason and the product ownership table. Closing asks before discarding a changed
  company. Saving expects the version the editor started from. If another save came first,
  "Assignment changed elsewhere" blocks Save until Load latest.

### User access and Companies

Company pickers in the fee, assignment and membership editors support typing to search.

Grant access in Company details opens User access. Select an account to review and save its
membership with that company preselected.

- User access lists each email, status (Active, or Invited until the invitation is accepted), role,
  company and creation time. Saving a membership checks the expected role and company; revoking
  needs confirmation. Administrator accounts are read-only here.
- Invite user asks for an email and, optionally, a company, which the membership function assigns
  once the invitation was sent. A company that could not be assigned is reported on the page. What
  is typed is never stored.
- The details of an account that has not accepted offer Resend invitation, whose link replaces the
  earlier one, and Cancel invitation, which needs confirmation and deletes the account.
  Administrators and accepted accounts have neither.
- The dialog and each account's details send one request at a time, and the list reloads after every
  answer. An invitation's answer that arrives after the dialog or drawer closed, or on another tab,
  is reported on the User access page, naming the account. A membership save that fails after its
  details closed is reported only while User access is open, and one that succeeds only in the list.
  A failed change of an account, its invitation or its membership, is shown in its details while
  they are open and on the page otherwise, until it is dismissed, its details are closed, or the
  account's next change.
- Companies lists name, assigned-SKU count and creation time, searchable by name or ID. Add company
  opens a dialog that stays open for several additions and offers a return to the tab that sent the
  administrator there. Delete company needs confirmation and lists linked records that block it.

### Raw data

Last import opens the latest download and coverage of each source and region. A report row's header
links to the lists that hold its records, each action shown only when its list has any: a removal
order to Transactions and to Charges (Finances with that reference ID), an advertising invoice to
Charges, a storage row to Transactions for its month, source and marketplace. On an invoice line,
the ID of a campaign that belongs to a company opens its transactions. A Finances charge of an
invoice, removal order or storage report has the same actions, plus Open invoice (the exact invoice
in its searched list) or Report rows, wherever its record opens: Raw data, a transaction's source
record and Financial review. A report row opens the same way as the source record of a transaction
or a review record, stacked over it; an invoice line's record opens the invoice with that line
marked and in view. The chip of a reference filter names what the ID is (campaign, promotion,
inbound shipment, invoice, removal order or storage month) from the loaded rows.

- Sub-tabs: Finances (default), Advertising invoice, Monthly storage report, Aged storage report,
  Removal order report; the open one is `raw=` and each keeps its own list state.
- Search matches SKU, type and marketplace. When none matches, the list finds exact transaction or
  customer order IDs across current and earlier versions.
- Finances shows one Amazon amount per row. Date (UTC) marks earlier versions. Transaction ID shows
  Amazon's transaction type and status beneath it, followed by Order ID, Marketplace, SKU, Amazon's
  Breakdown, SelBox's Type and the Amount with currency and any quantity beneath.
- The drawer lists Amazon's transaction fields first. Classification shows how SelBox treats the
  amount, including activity, route, type and any reference ID. Additional details holds processing
  metadata, including Version (Current or Earlier). From the list or Financial review, the SKU opens
  Transactions filtered to that SKU. The header links to the matching invoice or removal order when
  applicable.
- The four reports show the current version of each report; one row is an invoice, an FNSKU at a
  fulfillment center, an FNSKU in a monthly snapshot, or an order × FNSKU × disposition.
- A report row's drawer lists Amazon's fields in report order, then "Calculated by SelBox"
  (marketplace, base and tax, inventory ledger months, invoice tax rate). An invoice also lists its
  lines.
- The help names what each view's dates are: Finances posting dates, aged storage snapshots and
  removal order dates are moments Amazon reports with an offset, shown in UTC; invoice dates,
  billing periods and the month of charge are Amazon's calendar dates, with no time zone.
- An unknown code or an inconsistent amount fails the page with an error instead of showing it.

### Financial review

- One year (2024 to the current UTC year), read once for every marketplace. Each marketplace has one
  currency. A row in another currency, or a marketplace month that does not balance, fails the
  check. A failed refresh shows the error beside the last loaded year and keeps the open panels.
- The page has the Year select, two cards (marketplaces with differences, difference records) and
  one row per marketplace with activity, most difference records first, then by name: Marketplace,
  Currency, the year's Difference records, the months, Differences and Finances in the marketplace's
  currency. A month cell shows its difference records: a dash without activity, a muted 0, or a
  count that opens the month's drawer over the list. Amounts are never added across marketplaces.
- Reason, the column filter on Difference records, chooses one or more of the year's reasons. It
  narrows every count, Differences, both cards and the row order (Finances stays); a marketplace
  with activity stays listed with zeros. Each reason is a chip, ending with Clear filters. The
  filter stays while panels open and close.
- A row opens the marketplace's year in a panel titled with the marketplace, currency and year: four
  cards (Finances, Company amounts, SelBox types, Differences, each with its tax beneath),
  Differences by month and the Months table. Previous/Next marketplace step through the list's rows.
  Closing returns to the row; the row stays selected while its panel or a month is open.
- Differences by month: bars stack by reason in fixed colors, with a running-difference line from
  January; the legend lists each reason's year total, largest first. Months without activity are
  gaps. Under the Reason filter the chart counts the chosen reasons only and shows their chips under
  its title; the panel's cards and Months table stay whole.
- A month (bar, Enter, arrow keys, or a Months table row) opens its drawer over the panel, and
  closing it returns there; a reason segment sets the Reason filter to that reason. Previous/Next
  month step through months with activity.
- The drawer shows the month's totals, Differences by reason and SelBox types by group. A reason row
  toggles its reason in the Reason filter, and a group row its group (the month's own selection,
  cleared when the month closes); several can be chosen. The records (50 per page) are the chosen
  ones', with a chip for each. A month with none of the chosen reasons says so, with Clear reasons.
  Payout readiness, collapsed, lists each company's report state, most urgent first; blocked
  companies list their missing fee rates.
- Every Differences and SelBox types record opens its source record over the month: the Finances
  record, or the report row as Raw data shows it (an invoice line's record opens the invoice with
  the line marked).
- Differences records show the assignment name above its reference ID when known. Differences help
  explains each reason. Assign opens the reference's assignment in Assignments, or the SKU's fees in
  Current fees when the record has no reference ID. Returning restores the month.
- Opening a Totals differ record shows Amazon charged, the rounded subtotal of the named report
  (such as Advertising invoice) and the difference above the Finances fields. Base and tax are shown
  separately in the marketplace's currency. When several charges match, the Amazon charged row
  includes their count. The comparison uses the matching difference on the loaded records page. If
  the row leaves that page, the Finances fields stay open without the comparison.
- The URL holds the year, each chosen `reason`, the open panel's `marketplace`, and the open month
  (`row`) with each chosen `group`; a month opened from a count names its marketplace in `in`
  instead. A reason the year lacks, or a group the month lacks, leaves the URL. An opened source
  record survives a reload and closes with its month, reasons or groups.
