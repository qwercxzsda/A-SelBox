# Payouts

A payout report is the saved monthly result for one company, marketplace and currency. It holds exact totals and pins the source and assignment versions that produced them, so its records can be recalculated at any time. Reports are immutable.

## Scope and eligibility

- **Month.** A report covers one marketplace-local posting month. The month becomes eligible once its last day is before the UTC date two calendar months ago. `private.latest_mature_month()` names the newest eligible month, and every other rule about mature months uses it.
- **Company.** A company is eligible when it has a current SKU or reference assignment, or already has a report for that month.
- **Scopes.** The worker publishes one report per marketplace and currency in which the company has amounts that month, and one for every scope it reported before. A company month without any amounts gets an empty report with no marketplace or currency.
- **Coverage.** Every marketplace-local day of the month must be reconciled by a current Finances batch for every seller account and marketplace expected in that month. Otherwise the report fails with `SOURCE_REQUIRED`.
- **Fees.** A company amount with a fee base and no fee period fails the report with `SETUP_REQUIRED`.

## Publication

`private.generate_company_payout_reports(p_company_id, p_month)` writes the reports of one company month: one per marketplace and currency, or one empty report when the month has no amounts. It calculates the month once (`private.payout_report_inputs`): the company amounts from current versions and every version they depend on: the Finances transactions of the month, the invoices and reports their charges name, the ledger months and customer orders used for lookups, and the assignments. A document's rows are included when any of its charges is in the month.

If the latest report for the same marketplace and currency pinned exactly the same source and assignment versions, it is reused and nothing is written. Otherwise a new report is inserted with its `month`, the counts and the totals `source_amount`, `fee_amount` and `company_amount = source_amount + fee_amount`. A deferred trigger recalculates the records from the pins and rejects the report if any total differs.

`public.payout_report_records(p_report_id, p_limit, p_offset, p_amount_types)` returns a page of a report's records, newest first, recalculated from its pins, as `{rows, total_count}`. A record has the keys `source`, `source_row_id`, `source_version_id`, `unit_id`, `key_id`, `assignment_version_id`, `fee_period_id`, `sku`, `marketplace_name`, `posted_date`, `amount_type`, `currency`, `base_amount`, `tax_amount`, `source_amount`, `quantity`, `fee_base`, `fee_rate_percent`, `fee_amount`, `company_amount` and `fee_status`. Each value is text or null. `public.payout_report_totals(p_report_id, p_limit, p_offset)` returns `{rows, has_next}` with `currency`, `amount_type`, `source_amount`, `fee_amount`, `company_amount`, `row_count` and `known_company_count` per amount type.

Members read their company's reports even after an assignment moves elsewhere, because a report belongs to the company on its header. `public.latest_company_payout_reports` shows the newest report per company, month, marketplace and currency. Its `has_earlier_version` column checks the next older ID in scope-index order, so the list offers Show versions only for scopes with history.

## Refresh worker

Two pg_cron jobs run in the configured cron database. The last statement of `20260928120800_payouts.sql` schedules them.

| Job                             | Schedule                                   | Work                                                                            |
| ------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------- |
| `company-payout-reports`        | Every five minutes, at minutes 0, 5, 10, … | `call private.run_company_payout_refresh(10)`: up to ten pending company months |
| `default-reference-assignments` | Every five minutes, at minutes 3, 8, 13, … | `select private.default_reference_assignments()`: fills blank assignments       |

The payout job's procedure runs the worker `private.refresh_company_payout_reports(1)` once per company month and commits after each. A fee change, an assignment or a source publication therefore waits for one company month at most. The run ends when nothing is ready or when another session holds a lock the worker tries; what is left stays queued for the next run. The jobs start at different minutes because the assignment job takes the inputs lock, which would end a payout run that starts in the same second.

`private.payout_report_refresh_state` holds one row per company and month with a `pending` flag. Source publication, assignment changes and fee changes set it for the affected companies and months (`private.request_payout_report_refresh`, `private.request_all_payout_report_refreshes`, and `private.request_payout_refresh_for_skus(p_key_ids)` for a SKU change); the worker clears it once it has published the month.

Advisory locks (`private.payout_lock_key`) keep inputs from changing underneath a company month. Publishers of sources, fees and assignments take the inputs lock shared (`private.lock_payout_inputs_shared()`); report generation and the default-assignment job take it exclusively (`private.lock_payout_inputs_exclusive()`). The worker only tries the inputs lock and its own refresh lock, so only one run works at a time and a run never waits for a publisher.

A failed attempt records its SQLSTATE and one failure reason, then retries after five minutes, doubling up to six hours:

| Reason              | Meaning                                                  |
| ------------------- | -------------------------------------------------------- |
| `SOURCE_REQUIRED`   | Reconciled Finances coverage of the month is incomplete. |
| `SETUP_REQUIRED`    | A company sale or refund has no fee rate.                |
| `PROCESSING_FAILED` | Any other error.                                         |

## Readiness

`public.payout_readiness(p_month, p_company_ids, p_limit, p_offset)` returns, per company, whether it is eligible, whether the month is mature, whether a refresh is pending, the failure count and reason, whether a report exists and has activity, and the last success and next attempt times. Members see only their company. The Payout reports tab shows readiness for the newest mature month. Administrators can open the company list by month and follow Fee periods from a setup requirement to the affected SKU in Current fees.

`public.payout_setup_blockers(p_company_id, p_month, p_limit, p_offset)` lists the SKUs and marketplaces whose amounts lack a fee rate, with the columns `sku`, `fee_status`, `marketplace_name`, `first_date`, `last_date` and `amount_count`. It is administrator-only.

## Default assignments

The assignment job gives a blank campaign, promotion or inbound shipment its first version when every listed product belongs to the same company. A product listed only by ASIN is resolved through the account's current ledger rows. The job only writes the first version of a key, so it never overrides an administrator's choice. A run requests one payout refresh for all the versions it wrote. If a product's SKU later moves to another company, the assignment shows the warning `PRODUCTS_DISAGREE` until an administrator reviews it.
