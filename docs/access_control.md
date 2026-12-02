# Access control

Every user signs in with email and password through Supabase Auth and uses their own access token. The application role comes from the database on every request, never from token metadata.

| Role          | Value           | Meaning                                                                        |
| ------------- | --------------- | ------------------------------------------------------------------------------ |
| Administrator | `administrator` | Sees and edits everything in the application.                                  |
| Member        | `member`        | Belongs to exactly one company and reads only that company's data.             |
| Unassigned    | `unassigned`    | Invited, waiting for a company; reads nothing but their own account.           |
| DB manager    | none            | Connects directly to PostgreSQL with trusted credentials; not an Auth account. |

## Accounts

An account exists only because its email address was invited. Nobody can sign up, and Auth refuses one-time codes and magic links for addresses without an account.

`public.app_accounts` has at most one row per Auth user (`user_id` references `auth.users`). A member has a company; administrators and unassigned users have none. A trigger on `auth.users` creates an unassigned account whatever the user's metadata says. Deleting the Auth user deletes the account.

An invitation goes through these states:

- **Sent.** Auth creates the account and emails a link to the app. The link works once, for 24 hours. Opening it changes nothing; the button on the app's page uses it.
- **Accepted.** Using the link confirms the email address and signs the person in, and they choose a password. Until then the account cannot sign in, but an administrator can already assign its company. A person who leaves before choosing a password asks for a password reset.
- **Sent again.** A new link replaces the earlier one. A person whose link has expired can also ask for a password reset, which confirms the address in the same way.
- **Canceled.** Canceling deletes the account. Accepted accounts and administrators cannot be canceled.

A password has at least eight characters. A user cannot change their email address.

Administrators assign a company, move a member to another company, or revoke membership back to unassigned. A change applies to the next request, including requests with an existing token.

The first administrator is invited by the DB manager from the Supabase Dashboard, or from Studio in a local stack (Authentication, Users, Add user, Send invitation), and granted administrator access. Later administrators are invited in the app and granted access the same way. An invitation never makes anyone an administrator.

Only the DB manager grants or revokes administrator access, through `private.set_administrator_access(p_user_id, p_enabled)`, which no API role can execute:

```sh
conda run --no-capture-output -n A-SelBox python -m services.sync.src.cli.administrator_access grant AUTH_USER_UUID --database-url-env DATABASE_URL
conda run --no-capture-output -n A-SelBox python -m services.sync.src.cli.administrator_access revoke AUTH_USER_UUID --database-url-env DATABASE_URL
```

The command loads `services/sync/.env` unless `--no-load-dotenv` is given. Granting clears the company; revoking makes an administrator unassigned and leaves anyone else unchanged. An unknown user ID fails without creating anything.

## Permissions

| Data or operation                                                      | Administrator                    | Member                          | Unassigned  |
| ---------------------------------------------------------------------- | -------------------------------- | ------------------------------- | ----------- |
| Companies and accounts                                                 | All                              | Own company and account         | Own account |
| Create and delete companies, change membership                         | Yes                              | No                              | No          |
| Send and cancel invitations                                            | Yes                              | No                              | No          |
| SKU, campaign, promotion and inbound shipment assignments, fee periods | Current and earlier versions     | Current versions of own company | No          |
| Edit assignments and fee periods                                       | Yes                              | No                              | No          |
| Transactions and totals                                                | All companies                    | Own company                     | No          |
| Payout reports and their records                                       | All companies                    | Own company                     | No          |
| Latest daily inventory                                                 | All SKUs                         | Currently owned SKUs            | No          |
| Raw data, Financial review, assignment products and warnings           | Yes                              | No                              | No          |
| Download, preprocess, publish sources, run the payout worker           | DB manager and sync service only | No                              | No          |

## How the database enforces it

- **Schemas.** REST exposes only the `public` schema. The `private` schema holds the source tables and internal functions.
- **The caller.** Two functions are the only places that resolve the caller, from database state: `private.is_administrator()` is true for a registered administrator and for a trusted session (a role that owns the application tables, as the sync service and the DB manager use), and `private.caller_company_id()` returns a member's company and null for everyone else. Policies and functions call these two.
- **Guards.** `private.require_administrator()` and `private.require_account()` refuse other callers with SQLSTATE 42501. A trusted session passes `private.require_administrator()`.
- **Source tables.** Thirteen private source tables have row-level security with one `administrator_read` policy: `source_units`, `source_unit_versions`, `source_preprocess_batches`, `source_batch_units`, `finances_transactions`, `finances_amounts`, `ad_invoices`, `ad_invoice_lines`, `storage_rows`, `aged_storage_rows`, `removal_order_rows`, `inventory_ledger_rows` and `reference_products`. Acquisitions, reference records and the inventory acquisitions and capture headers have no policy and no grant; only definer functions read them. Members never read source rows, not even for their own SKUs.
- **Member reads.** Transactions, totals and payout records come from security-definer functions that limit rows to the caller's company (`private.transaction_filter`, `private.payout_report_records`). Policies let members read their company, their current assignments and fee periods (through `private.current_owned_assignments`), their payout reports, and latest inventory items.
- **Grants.** The second-to-last migration enables row-level security on every table, revokes everything from the API roles, and grants execute to `authenticated` on every public function, on every private function that has a public function of the same name (its definer implementation), and on a short list of helpers that policies, invoker views and invoker functions evaluate as the caller (such as `is_administrator`, `caller_company_id`, `transaction_filter` and `matches_transaction`). It grants `select` only on the tables and views whose policies filter rows. Anonymous callers get nothing. The last migration only configures REST.
- **Writes.** No API role writes source, payout or inventory tables. Membership, assignment and fee edits go through functions that check the state the editor started from and refuse a stale one (SQLSTATE `PT409`, HTTP 409): `set_company_membership(p_user_id, p_company_id, p_expected_access_role, p_expected_company_id)`, `set_reference_assignment` and `publish_sku_configuration`. `create_company(p_name)` returns an existing company of the same name, and `delete_company(p_company_id)` refuses a company that still has members, assigned SKUs, assignment versions, payout reports or pending payout work.
- **Invitations.** The `invitations` Edge Function asks Auth who the caller is with the caller's own token, which refuses forged, expired and signed-out tokens, and reads the caller's account row with the same token. Only then does it use the project's secret key, to send an invitation or to delete an account that has not accepted one. It never writes membership or a role. See the [database README](../services/db/supabase/README.md#accounts-and-email).

`public.reference_assignments()` returns the whole assignment list as one JSON value. Each item includes Amazon's name, or null when no name or reference record is available. An administrator gets every known ID with its origin, warning, suggested company and products. A member gets only their company's current campaign, promotion and inbound shipment assignments, without products or warnings, because those reveal other companies' SKUs. A campaign or promotion takes the marketplace on Amazon's record; an inbound shipment takes the marketplaces of the Finances charges that name it.

Browsers use the public publishable key. The Storage service key is not a PostgreSQL login and cannot change roles.
