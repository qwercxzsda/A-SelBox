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

## Accounts and email

The rules are in [Access control](../../../docs/access_control.md). To create the first administrator of a local stack, send an invitation in Studio (<http://127.0.0.1:54323>, Authentication, Users, Add user), accept it from Mailpit (<http://127.0.0.1:54324>) and grant administrator access.

### Invitations function

`functions/invitations/` sends and cancels invitations: `POST /functions/v1/invitations` with the publishable key in `apikey` and the user's access token in `Authorization`. The body is one of two JSON objects, at most 4 KB.

| Body                                      | Success                   | Effect                                                                                           |
| ----------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------ |
| `{"action": "send", "email": "…"}`        | 200 `{"user_id": "uuid"}` | Emails an invitation; for an account that has not accepted, a new link replaces the earlier one. |
| `{"action": "cancel", "user_id": "uuid"}` | 200 `{}`                  | Deletes an account that has not accepted.                                                        |

Every other answer is `{"code": "…"}`.

| Status | Code                    | Meaning                                                                              |
| ------ | ----------------------- | ------------------------------------------------------------------------------------ |
| 400    | `invalid_request`       | The body is not one of the two objects.                                              |
| 400    | `invalid_email`         | The text is not an email address.                                                    |
| 401    | `not_signed_in`         | The token is missing, forged, expired or signed out, or its user is gone.            |
| 403    | `not_administrator`     | The caller is not an administrator.                                                  |
| 403    | `administrator_account` | The account to cancel is an administrator.                                           |
| 404    | `not_found`             | The account to cancel does not exist.                                                |
| 405    | `method_not_allowed`    | The method is not POST.                                                              |
| 409    | `already_accepted`      | The account has accepted, or the address has an account.                             |
| 429    | `rate_limited`          | Auth has sent too many emails.                                                       |
| 502    | `invitation_failed`     | Auth or the database failed or did not answer in ten seconds; the result is unknown. |

The function verifies the caller itself, so `verify_jwt` is off. It reads `SUPABASE_URL` and the key named `default` from `SUPABASE_PUBLISHABLE_KEYS` and `SUPABASE_SECRET_KEYS`, which local and hosted Edge Functions both provide. Its log names a failed step and its status, and never holds a key, a token, an email address or an answer.

### Emails

Every email link opens the app at Auth's Site URL, as `<Site URL>/#token_hash=…&type=invite` or `type=recovery`. A browser does not send the part after `#`, so a mail scanner that opens the link uses nothing; the app posts it to `/auth/v1/verify` when the person presses the button.

| Email                                 | Template                      | Link                                     |
| ------------------------------------- | ----------------------------- | ---------------------------------------- |
| Invite, confirmation                  | `templates/invite.html`       | `type=invite`                            |
| Recovery (password reset), magic link | `templates/recovery.html`     | `type=recovery`                          |
| Email change                          | `templates/email_change.html` | None: a user cannot change their address |

The app uses only invitations and password resets. The other three have templates because anyone can make Auth send a confirmation or a magic link, and a signed-in user an email change, and Auth's own templates link to `/auth/v1/verify`. Auth's reauthentication email, which a signed-in user can send to themselves, has no link. No template uses the redirect a request asks for: Auth would accept any scheme, port and path of the Site URL's host from a stranger.

A local stack sends Auth's own emails for about ten seconds after it starts, until Auth has loaded the templates. Restarting the stack (`supabase stop`, then `supabase start`, with the same `--workdir`) applies a changed template, setting or function.

### Hosted project

A hosted project needs these Auth settings besides the migrations and the function (`supabase functions deploy invitations --workdir services/db`):

- Sign-up off, email sign-in on, email confirmation on.
- The app's address as Site URL, without a trailing slash, and no redirect URLs.
- Links that expire after 86400 seconds, and email codes of 10 digits.
- Passwords of at least 8 characters, with leaked-password protection.
- Multi-factor authentication off, authenticator apps included, before anyone signs in: an account with a factor cannot reset its password.
- The subjects in `config.toml` and the templates above, for all five emails.
- A publishable and a secret API key named `default`.
- An SMTP provider with a key that can only send, and with click tracking off, which would replace the links.
- An email rate limit well above the default of 30 an hour, within the provider's quota: every email of the project shares it, and one address can ask for 60 an hour.

## Checks

Run from the repository root in the `A-SelBox` conda environment. The suite creates a disposable database on local PostgreSQL (port 54322) for each case and installs the migrations into it. It does not touch the development database.

```sh
conda run --no-capture-output -n A-SelBox python -m unittest discover -s services/db/supabase/tests
conda run --no-capture-output -n A-SelBox python -m services.db.supabase.tests.run_schema_contract
conda run --no-capture-output -n A-SelBox python -m unittest services.db.supabase.tests.e2e.test_frontend_client
conda run --no-capture-output -n A-SelBox python -m unittest services.db.supabase.tests.e2e.test_invitations
conda run --no-capture-output -n A-SelBox sqlfluff lint services/db/supabase/migrations
```

The third and fourth commands start their own Supabase stacks in Docker. The third runs the frontend's API client. The fourth runs the invitations function, the emails and the Auth settings.

The function's unit tests and static checks run in Docker without a network, in the Deno version that the Edge Function runtime is compatible with.

```sh
docker run --rm --network none -v "$PWD/services/db/supabase/functions/invitations":/invitations -w /invitations \
  denoland/deno:2.1.4 sh -c 'deno fmt --check && deno lint && deno check *.ts && deno test'
```

To measure reads on the populated development database, see the [read benchmark](benchmarks/README.md).
