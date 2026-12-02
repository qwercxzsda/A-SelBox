# Overview

A-SelBox works out what each company earns from SelBox's Amazon seller accounts. Amazon Finances lists every charge and credit. Other Amazon sources name the product, campaign, promotion or inbound shipment behind each one. The database gives every Finances amount one outcome, applies SelBox's service fee and publishes monthly payout reports.

```mermaid
flowchart LR
    A[Amazon APIs] --> B[Private archive]
    B --> C[Preprocessing in Python]
    C --> D[Immutable source versions]
    D --> E[Outcome of every amount]
    F[Assignments and fee periods] --> E
    E --> G[Payout reports]
    E --> H[Workspace tabs]
```

## Flow

1. **Download.** The sync service requests each Amazon source per seller account and stores Amazon's exact answer in the private `source-archives` Storage bucket with a local manifest. See [Amazon sources](amazon_sources.md).
1. **Preprocess.** Python reads an archived answer, enforces the rules observed in Amazon's data and fails the whole answer on anything outside them. It never calls Amazon. A rejected answer stays archived and can be replayed after a rule changes.
1. **Publish.** A successful answer is written in one transaction as immutable versions of the units it describes. Each unit points at its current version. See [Database](database.md).
1. **Allocate.** PostgreSQL resolves every Finances amount at read time from the current versions, the current assignments and the fee periods. Each amount becomes a company amount, a SelBox type or a difference. See [Allocation](allocation.md).
1. **Pay out.** A scheduled worker publishes a report per company, marketplace, currency and month once the month is old enough and fully reconciled. A report pins the versions it used. See [Payouts](payouts.md).
1. **Read.** The web client reads through public views and functions that check the caller. See [Access control](access_control.md).

Daily inventory is a separate pipeline that feeds the Inventory tab only. See [Inventory](inventory.md).

## Workspace tabs

| Tab                    | Content                                                     | Who                                   |
| ---------------------- | ----------------------------------------------------------- | ------------------------------------- |
| Transactions           | Company amounts, service fees and totals                    | Members (own company), administrators |
| Inventory              | Latest daily stock and Amazon's recommendations             | Members (own SKUs), administrators    |
| Payout reports         | Saved reports, earlier versions, readiness                  | Members (own company), administrators |
| Current fees           | SKU owners and fee periods                                  | Members read, administrators edit     |
| Assignments            | Campaign, promotion and inbound shipment owners             | Members read own, administrators edit |
| User access, Companies | Invitations, membership and companies                       | Administrators                        |
| Raw data               | Finances amounts and current invoices and warehouse reports | Administrators                        |
| Financial review       | Every Finances amount by outcome, per month                 | Administrators                        |

## Glossary

| Term            | Meaning                                                                                                                                                                                 |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Seller account  | One regional Amazon login, identified by a seller namespace and an Amazon scope (`NA`, `EU`, `JAPAN`, `AUSTRALIA`, `SINGAPORE`).                                                        |
| Marketplace     | An Amazon store such as `Amazon.de`, or a non-Amazon channel such as `Non-Amazon US`; each has one currency.                                                                            |
| Acquisition     | One download: the request, the archived documents and their hashes.                                                                                                                     |
| Batch           | One successful preprocessing of an acquisition under a named preprocessing version.                                                                                                     |
| Source unit     | The thing a later answer replaces: a Finances transaction, an Ads invoice, a removal order, or one month of a storage, aged storage or ledger report.                                   |
| Version         | The immutable content of a unit as one answer gave it; identical content reuses the same version.                                                                                       |
| Current version | The version a unit currently points at; live reads use it.                                                                                                                              |
| Activity        | Finances transactions that count as business events; transfers and deferred-release copies are not activity.                                                                            |
| Route           | How a Finances amount finds its company: by SKU, FNSKU, ASIN, promotion, inbound shipment, customer order, Ads invoice, storage, aged storage, removal order, or not at all (`SELBOX`). |
| Outcome         | Where an amount ends: company amount, SelBox type or difference.                                                                                                                        |
| Company amount  | An amount that belongs to one company and enters its payout.                                                                                                                            |
| SelBox type     | A real account-level amount that belongs to SelBox, such as a subscription fee or a reserve movement.                                                                                   |
| Difference      | An amount that could not reach a company, shown in Financial review with its reason.                                                                                                    |
| Assignment      | A versioned link from a SKU, campaign, promotion or inbound shipment to a company, or to no company.                                                                                    |
| Fee period      | The service fee rate of a SKU in one marketplace over a date range.                                                                                                                     |
| Service fee     | SelBox's fee: a percentage of the signed product price of a sale or refund.                                                                                                             |
| Payout report   | The saved monthly result for one company, marketplace and currency, with the versions it used.                                                                                          |
| Revision token  | A random value per data area that changes when the area changes; the client polls it to know when to reload.                                                                            |
