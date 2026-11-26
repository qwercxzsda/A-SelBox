# Database read benchmark

`read_benchmark` times the reads the frontend issues against the populated local development
database (`postgres` on loopback port 54322). It never writes to the database.

## What it measures

The benchmark signs in as one administrator and one member from `public.app_accounts` (the
member preferably from a company with a nonempty latest payout report). Each role runs in one
`repeatable read, read only` transaction as the `authenticated` role with the account's JWT
subject, so row-level security applies as in the application. The connection also sets
`default_transaction_read_only=on`.

| Group            | Cases                                                                                                                                                                                                        | Roles         |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------- |
| Workspace        | workspace revisions, payout months, companies, company SKUs, fee configuration and one SKU's fee history, assignments, inventory captures and items                                                          | both          |
| Workspace        | account directory, one assignment's history                                                                                                                                                                  | administrator |
| Payouts          | payout list, readiness, the largest latest report's records and type totals                                                                                                                                  | both          |
| Payouts          | that report's setup blockers                                                                                                                                                                                 | administrator |
| Transactions     | `transaction_page` newest, oldest, deep offset and by amount; `transaction_count`; `transaction_totals` by marketplace, by type and weekly trend; all dates and the 60 days ending at the latest visible row | both          |
| Transactions     | `source_transaction_page` and `source_transaction_count` (Finances), `sku_filter_options`                                                                                                                    | administrator |
| Financial review | months of the busiest marketplace-year, then each outcome's busiest month, whole and narrowed to its largest reason or group                                                                                 | administrator |
| Raw data         | first page of each report view, storage row count, the largest invoice's lines                                                                                                                               | administrator |

Parameters (dates, report, SKU, currency, review filters) are chosen from the data the actor
can see and stay in memory. A case without suitable data is recorded as `skipped_*`.

Each case runs once to warm up and then `--repeat` times. For each case `results.json` records
the role, case name, the timings in milliseconds, their median, the row count and a SHA-256
digest of the canonical result. A failed case records only its SQLSTATE. Result rows, filter
values, account ids and emails are never written.

The timings are complete PostgreSQL fetches; HTTP and browser rendering are not included.

## Run

From the repository root, with a new output directory:

```sh
conda run --no-capture-output -n A-SelBox python -m services.db.supabase.benchmarks.read_benchmark \
  --output-dir /private/tmp/aselbox-read-benchmark --repeat 5
```

## Compare two runs

```sh
conda run --no-capture-output -n A-SelBox python -m services.db.supabase.benchmarks.read_benchmark \
  --compare BEFORE/results.json AFTER/results.json
```

Each line shows both medians, their ratio and whether the result digests are the same. A
different digest on the same data means the read now returns a different result.
