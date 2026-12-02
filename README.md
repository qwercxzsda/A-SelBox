# A-SelBox

A-SelBox calculates what each company earns from SelBox's Amazon seller accounts. Amazon Finances supplies every charge and credit. Ads invoices, warehouse reports, the inventory ledger and campaign, promotion and inbound shipment details show which company each charge belongs to.

Every Finances amount gets one outcome. A company amount enters that company's monthly payout report. A SelBox type is a real account-level amount that belongs to SelBox. A difference is an amount that could not reach a company; Financial review shows it with its reason. SelBox's service fee applies to the product price of sales and refunds.

## Repository

| Path                             | Content                                                                                                                  |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `services/sync`                  | Python service that downloads Amazon sources, archives them and preprocesses them into the database                      |
| `services/db/supabase`           | PostgreSQL schema (migrations), invitations function, email templates, Auth settings, database tests and read benchmarks |
| `services/frontend/user-webpage` | Web client for members and administrators                                                                                |
| `docs`                           | Design documents                                                                                                         |

## Setup and checks

Use the `A-SelBox` conda environment for Python. Run every Node and package-manager command for the frontend in Docker (see the web client guide). The sync service reads its credentials from `services/sync/.env`.

```sh
conda env create -f env.yml
conda run -n A-SelBox python -m unittest discover -s services/sync/tests/unit -t .
conda run -n A-SelBox python -m unittest discover -s services/db/supabase/tests
conda run -n A-SelBox ruff check .
conda run -n A-SelBox mdformat README.md docs
conda run -n A-SelBox pymarkdown scan README.md docs
```

The database tests need the local Supabase stack; see the database guide.

## Documents

| Document                                                        | Content                                                                  |
| --------------------------------------------------------------- | ------------------------------------------------------------------------ |
| [Overview](docs/overview.md)                                    | The whole system on one page, with a glossary                            |
| [Amazon sources](docs/amazon_sources.md)                        | What each source supplies, how it is requested, and the validation rules |
| [Allocation](docs/allocation.md)                                | How every amount gets its outcome, the service fee and Financial review  |
| [Payouts](docs/payouts.md)                                      | Payout reports, eligibility, the refresh worker and default assignments  |
| [Database](docs/database.md)                                    | Schema design, type conventions, read API and indexes                    |
| [Access control](docs/access_control.md)                        | Roles, permissions and how the database enforces them                    |
| [Inventory](docs/inventory.md)                                  | Daily inventory captures                                                 |
| [Amazon source examples](docs/amazon_source_examples/README.md) | Anonymized example answers of each source                                |
| [Sync guide](services/sync/README.md)                           | Sync commands and configuration                                          |
| [Database guide](services/db/supabase/README.md)                | Local database, accounts and email, hosted project settings, and tests   |
| [Web client guide](services/frontend/user-webpage/README.md)    | Workspace behavior, configuration and Docker commands                    |
