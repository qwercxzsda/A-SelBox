# Amazon sources

The sync service downloads each source per seller account, archives Amazon's exact answer, then preprocesses the archive offline. Commands and configuration are in the [sync guide](../services/sync/README.md). Anonymized examples of each answer are in [Amazon source examples](amazon_source_examples/README.md).

## Sources

| Source                | Amazon API                                                     | What it supplies                                                        | Requested                                                                                                         |
| --------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Finances transactions | Finances `2024-06-19` `listTransactions`                       | Every charge and credit, its posting date, marketplace and identifiers  | Per seller account, from UTC midnight three calendar months ago, or an explicit window of up to 180 days          |
| Finances Summary      | Finances `2024-06-19` summary                                  | Amazon's independent net proceeds per account, marketplace and currency | For the complete days of each Finances download                                                                   |
| Ads invoices          | Amazon Ads billing                                             | Invoice lines per campaign, account adjustments, invoice tax            | By the invoice IDs on accepted Finances advertising charges                                                       |
| Campaigns             | Amazon Ads API v1 query                                        | The products (SKU and ASIN) a campaign advertises                       | By the billed campaign ID and the profile on the invoice line; Sponsored TV uses its alternate ID (`campaignAID`) |
| Promotions            | Promotions `2025-12-01`                                        | The products a coupon or deal covers, often by ASIN only                | By the promotion or deal ID on Finances charges                                                                   |
| Inbound shipments     | Fulfillment Inbound v0                                         | The SKUs and FNSKUs of an inbound shipment                              | By the shipment ID on Finances charges                                                                            |
| Monthly storage       | Report `GET_FBA_STORAGE_FEE_CHARGES_DATA`                      | Storage fee per FNSKU and fulfillment center                            | The last three finished months                                                                                    |
| Aged storage          | Report `GET_FBA_FULFILLMENT_LONGTERM_STORAGE_FEE_CHARGES_DATA` | Aged inventory surcharge per FNSKU                                      | The last three finished months                                                                                    |
| Removal orders        | Report `GET_FBA_FULFILLMENT_REMOVAL_ORDER_DETAIL_DATA`         | Removal and disposal fees per removal order and FNSKU                   | The preceding twelve months through today                                                                         |
| Inventory ledger      | Report `GET_LEDGER_SUMMARY_VIEW_DATA`, monthly                 | Which SKU each FNSKU and ASIN had in a month                            | Nineteen finished months on the first request, then the last three finished months                                |
| Inventory Planning    | Report `GET_FBA_INVENTORY_PLANNING_DATA`                       | Daily stock and recommendations                                         | One marketplace per request; see [Inventory](inventory.md)                                                        |

A removal order is a request to send stock back to the seller, dispose of it or liquidate it. An inbound shipment is stock the seller sends to Amazon's fulfillment centers. A campaign is an advertising campaign billed on an Ads invoice.

Each new Finances observation also requests the invoices, campaigns, promotions and inbound shipments it names. IDs that were not found are retried on the next run. One failed answer leaves the earlier accepted data in place; the other answers continue.

## Archive and replay

Every answer is stored as an XZ archive in the private `source-archives` bucket before any row is read. The local manifest records the request scope, capture time, page numbers and SHA-256 digests. Preprocessing reads only the archive, so an answer can be replayed after a rule changes. Credentials never enter manifests.

A successful preprocessing publishes the whole answer in one transaction. Repeated report rows keep their multiplicity. A finished month with no rows is stored as a loaded, empty unit. An older answer cannot replace a newer one.

## Finances

Requests are regional and unfiltered by marketplace, because a marketplace filter can omit US merchant-fulfilled activity. Every page keeps the same `postedAfter` and optional `postedBefore`. Without `postedBefore`, Amazon stops about two minutes before the request. `postedAfter` filters posting dates, not modification dates, so older corrections need an explicit historical request.

A download declares a reconciliation interval: the whole marketplace-local days that lie entirely inside the request window. Summary is compared only for those days. Partial days at the edges are still published as observations, but never count as reconciled coverage.

`Non-Amazon US`, `Non-Amazon DE` and `Non-Amazon IT` stay separate marketplaces. For the Summary comparison only, they are grouped with Amazon.com, Amazon.de and Amazon.it.

**Activity.** A transaction is activity unless it is a `Transfer`, carries a `DEFERRED_TRANSACTION_ID`, or is named as a release by another transaction's `RELEASE_TRANSACTION_ID`.

**Amounts.** Python takes the item breakdown leaves, or the transaction-level breakdown when there are no items. Each subtotal must equal its children, each item must equal its breakdown, and all amounts must equal the transaction total in the same currency. The registry in [`transaction_types/finances.py`](../services/sync/src/transaction_types/finances.py) maps each transaction type and breakdown path to one amount type, route and, for account-level amounts, a SelBox group. An unknown nonzero path fails. The frontend catalog is generated from the same registry:

```sh
conda run -n A-SelBox python -m services.sync.src.transaction_types.generate --check
```

**Summary.** For each seller account, Summary marketplace, account type, currency and reconciliation interval, the sum of activity transaction totals, the sum of their amounts and Summary `netProceeds` must be equal. A missing or mismatched Summary rejects the whole download.

## Validation rules

Preprocessing fails the whole answer when any rule below is broken.

| Source          | Rule                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Finances        | Archive hashes, pagination, scope and native IDs are consistent; duplicates agree.                                                                                                                                                                                                                                                                                                                      |
| Finances        | A previously accepted transaction ID inside the same UTC interval must still be present.                                                                                                                                                                                                                                                                                                                |
| Finances        | Release links are consistent; self-links and unsupported statuses fail.                                                                                                                                                                                                                                                                                                                                 |
| Finances        | Liquidation items carry an FNSKU in the SKU field. A returns processing fee names an ASIN and a time range. A lightning deal fee carries one consistent `DEAL_ID`.                                                                                                                                                                                                                                      |
| Finances        | A storage fee posts on day 1–10 (it covers the previous month); an aged storage fee posts on day 11 or later (it covers the posting month).                                                                                                                                                                                                                                                             |
| Finances        | Charge tax matches the rate for that fee and marketplace in [`reference/taxes.py`](../services/sync/src/reference/taxes.py), within one minor unit or 0.2% of the base. Storage and aged storage allow two minor units around the expectation rounded half up. A zero base with tax, or tax of the opposite sign, fails. French inbound transportation and transportation program fees use a zero rate. |
| Ads invoices    | Status is `PAID_IN_FULL`. An adjustment or promotion has one of the texts observed on earlier invoices; any other text is rejected. A promotion is a credit. A named adjustment matches exactly one campaign line.                                                                                                                                                                                      |
| Monthly storage | A report states either one `storage_rate` (Australia, Singapore) or a `base_rate` with a `utilization_surcharge_rate` (Europe, Japan, North America). A two-rate row also states `storage_utilization_ratio` (a decimal or `>52`), `est_vol_for_sus`, `est_base_msf` and `est_sus`, and `est_base_msf + est_sus` equals the fee within 0.0001. Volume units are cubic feet or cubic meters.             |
| Aged storage    | Singapore rows combine the two fee tiers before 9% tax in SGD.                                                                                                                                                                                                                                                                                                                                          |
| Removal orders  | A Disposal fills `disposed-quantity`; a Return or Liquidations order fills `shipped-quantity`; the other stays blank. A report that omits a previously seen order inside its period fails.                                                                                                                                                                                                              |
| All reports     | Unknown countries, currencies or seller account pairs fail.                                                                                                                                                                                                                                                                                                                                             |

Ownership of warehouse charges comes from the FNSKU and the dated inventory ledger. The SKU that aged storage and removal order reports print is kept as `sku_printed` and is not used for ownership.

## Known source limits

- The ledger can list several SKUs for one FNSKU or ASIN. Every SKU in the period is used, so one blank or disputed owner makes the whole row a difference.
- A warehouse report can arrive after its Finances charge; until then the charge is a difference.
- A removal order can be billed in more than one marketplace or month.
- Rounding tax per report row can leave small differences even with complete data.
- The Singapore storage rate and the Canadian warehouse rate rest on little direct evidence.
