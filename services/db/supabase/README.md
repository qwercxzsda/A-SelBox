# Local database

`migrations/` is one fresh-install schema for PostgreSQL with Supabase Auth and Storage. Nothing is deployed, so a schema change edits the migration that defines the object. There are no incremental migrations, and each object has exactly one definition.

The design is described in [Database](../../../docs/database.md) and [Access control](../../../docs/access_control.md).

## Run

Start the local stack from the repository root.

```sh
supabase start --workdir services/db
```

Apply edited migrations by rebuilding the database.

```sh
supabase db reset --workdir services/db --no-seed
```

A reset recreates the database. It removes the Auth users, companies, assignments, fee periods and payout reports, and the Storage index of the archived Amazon downloads. Back these up before a reset and replay the archived downloads afterwards with the [sync service](../../sync/README.md).

Two pg_cron jobs run in the local database every five minutes: `company-payout-reports` at minutes 0, 5, 10, … and `default-reference-assignments` at minutes 3, 8, 13, …. `docs/payouts.md` describes both.

## Migrations

The files apply in name order, one file per domain. A table, type or view comes before the files that name it in their definitions; PL/pgSQL function bodies are checked only when they run, so they may also call functions defined in later files.

| File                                        | Contents                                                                                                                                                                                                                                            |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `20260928120000_schema_primitives.sql`      | The `private` schema, database settings, value and vocabulary domains, constants, shared helpers and argument validators, the generic integrity triggers and the payout input lock.                                                                 |
| `20260928120100_identity.sql`               | Companies and application accounts: the two functions that resolve the caller, the guards, the account directory, membership, and company creation and deletion.                                                                                    |
| `20260928120200_sources.sql`                | Acquisitions, preprocessing batches, units with their immutable versions, the rows of each source and Amazon's reference records; their integrity triggers, the archive bucket, the administrator policies and the views over the current versions. |
| `20260928120300_assignments.sql`            | Assignment keys, versions and fee periods; their guards and policies, the member's ownership projection, the candidates from Amazon's records, the one writer, and the assignment and fee configuration API.                                        |
| `20260928120400_outcomes.sql`               | The outcome of every amount, for live reads and payout replay: version selection, direct and indirect amounts, and `calculate_amounts`.                                                                                                             |
| `20260928120500_transactions_api.sql`       | The Transactions tab: the filter, the page, the count and the totals.                                                                                                                                                                               |
| `20260928120600_raw_data_api.sql`           | The Raw data tab: the current invoices and warehouse reports, the raw Finances page and count, and one source row or Amazon transaction.                                                                                                            |
| `20260928120700_financial_review_api.sql`   | Financial review: the measures of one marketplace-year and the records behind one of them.                                                                                                                                                          |
| `20260928120800_payouts.sql`                | Payout reports: their tables and checks, Finances coverage, publication, the refresh queue and worker, readiness, the records and totals of a report, and the pg_cron schedule.                                                                     |
| `20260928120900_inventory.sql`              | The daily inventory captures, their policy and the latest-capture views.                                                                                                                                                                            |
| `20260928121000_workspace_revisions.sql`    | The change tokens the client polls and the triggers that rotate them.                                                                                                                                                                               |
| `20260928121100_application_grants.sql`     | Row-level security on every table; everything is revoked from the API roles, and only what the file names is granted.                                                                                                                               |
| `20260928121200_rest_api_configuration.sql` | The REST settings. This file and the grants file stay last.                                                                                                                                                                                         |

## Checks

Run from the repository root in the `A-SelBox` conda environment. The suite creates a disposable database on local PostgreSQL (port 54322) for each case and installs the migrations into it. It does not touch the development database.

```sh
conda run --no-capture-output -n A-SelBox python -m unittest discover -s services/db/supabase/tests
conda run --no-capture-output -n A-SelBox python -m services.db.supabase.tests.run_schema_contract
conda run --no-capture-output -n A-SelBox python -m unittest services.db.supabase.tests.e2e.test_frontend_client
conda run --no-capture-output -n A-SelBox sqlfluff lint services/db/supabase/migrations
```

The third command starts its own Supabase stack in Docker and runs the frontend's API client against it.

To measure reads on the populated development database, see the [read benchmark](benchmarks/README.md).
