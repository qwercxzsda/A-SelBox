# Allocation

Every Finances activity amount gets exactly one outcome: a company amount, a SelBox type or a difference. Base and tax are kept apart throughout. The rules run in PostgreSQL at read time, over current versions for live screens and over pinned versions for saved payout reports.

## Lookup per route

Preprocessing gives each amount a route. The route names the lookup that finds its company.

| Finances amount                                             | Route            | Lookup                                                                                                                              |
| ----------------------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Sale, refund, fulfillment fee, reimbursement and their tax  | `SKU`            | Current owner of the exact SKU                                                                                                      |
| Liquidation proceeds, fees and tax                          | `FNSKU`          | SKUs of that FNSKU in the account's ledger over the posting month and the six months before                                         |
| Returns processing fee                                      | `ASIN`           | SKUs of that ASIN in the ledger over the period Amazon states                                                                       |
| Inbound placement, transportation, labeling and defect fees | `SHIPMENT`       | Assignment of the inbound shipment                                                                                                  |
| Coupon or deal fee                                          | `PROMOTION`      | Assignment of the promotion or deal                                                                                                 |
| Customer-return disposal                                    | `CUSTOMER_ORDER` | SKUs of the same account's sales and refunds for that customer order                                                                |
| Advertising                                                 | `AD_INVOICE`     | Invoice lines and named adjustments go to their campaign's assignment; unnamed account adjustments and promotions are a SelBox type |
| Monthly storage                                             | `STORAGE`        | Storage report rows of the same account, marketplace and covered month, each through its FNSKU in the ledger                        |
| Aged storage                                                | `AGED_STORAGE`   | Aged storage report rows of the same account, marketplace and month, each through its FNSKU in the ledger                           |
| Removal or disposal fee                                     | `REMOVAL_ORDER`  | Removal order report rows with that order ID, each through its FNSKU in the ledger                                                  |
| Account-level fees and balance movements                    | `SELBOX`         | None: a SelBox type                                                                                                                 |

## Ownership rules

- A SKU has one owner across all seller accounts. Campaign, promotion, inbound shipment and Amazon document IDs are scoped to their seller account.
- A ledger or order lookup gathers every SKU it finds. One owner for all of them gives a company amount. Different owners give `SPLIT_OWNERSHIP`. Any SKU without an owner gives `NO_ASSIGNMENT`.
- An assignment applies to all dates. Changing one changes every live calculation and queues payout refreshes; saved reports keep their pinned versions.
- Report rows count only after a matching Finances charge arrives. Each row keeps Amazon's precision and counts once, including identical repeated rows.
- All rows of one invoice, removal order or storage month take the date and marketplace of their earliest charge.

## SelBox types

A SelBox type is a real account-level amount that belongs to SelBox. Its group comes from the amount type.

| Group                  | Amount types                                                                                                            |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `ACCOUNT_FEE`          | Subscription, EPR and Vine fees, MCF credits, other adjustments, unnamed advertising account adjustments and promotions |
| `BALANCE_MOVEMENT`     | Debt recovery, cross-account adjustments, reserve movements, bank transfers                                             |
| `TAX_RECLASSIFICATION` | Tax reclassification                                                                                                    |

## Differences

A difference is an amount that could not reach a company. Financial review shows it with one reason.

| Reason                     | Meaning                                                                                                                                            |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NO_ASSIGNMENT`            | The SKU, campaign, promotion or inbound shipment has no company, or a SKU found through the ledger or order has none.                              |
| `REFERENCE_NOT_FOUND`      | The invoice, removal order, storage month or customer order sales named by the charge are not loaded.                                              |
| `NO_ID_ON_CHARGE`          | The charge names no promotion, inbound shipment, invoice or removal order.                                                                         |
| `SPLIT_OWNERSHIP`          | The SKUs found for one charge belong to more than one company.                                                                                     |
| `LEDGER_MONTH_NOT_LOADED`  | No SKU was found and a ledger month in the period is missing.                                                                                      |
| `NOT_IN_LEDGER`            | Every ledger month is loaded, but none lists the FNSKU or ASIN.                                                                                    |
| `ROUNDING`                 | The currency-rounded subtotal of the report rows minus their exact subtotal.                                                                       |
| `TOTALS_DIFFER`            | Amazon's charged amount minus the rounded subtotal of the report rows.                                                                             |
| `CHARGED_IN_ANOTHER_MONTH` | Balancing entries when a document's charges fall in another month or marketplace than its earliest charge; they appear in both periods and cancel. |

`ROUNDING` and `TOTALS_DIFFER` apply to advertising, removal, storage and aged storage, separately for base and tax; together they equal the whole gap between the charge and its rows. Rounding by Amazon at another level can therefore show as `TOTALS_DIFFER`. Report tax is calculated once per report row, including the combined fee of a two-tier aged storage row.

## Service fee

The service fee is SelBox's fee on a company's sales. Only the signed product price of a sale or refund (`PRODUCT_SALES`, `PRODUCT_REFUNDS`) is a fee base, so a refund reduces the fee. Shipping, tax, advertising and other costs have no fee base.

The rate comes from the fee period of the SKU's current assignment for the marketplace and the marketplace-local posting date. The fee is `-(fee base × rate / 100)` (`private.calculate_fee_amount`). A company amount is the Finances amount plus its fee. A sale without a rate is marked `MISSING_FEE` and blocks that company's payout report for the month (see [Payouts](payouts.md)).

## Financial review

Financial review is the administrator's check that every amount has an outcome. It covers one marketplace and one year, in that marketplace's currency.

`public.financial_review_months(p_marketplace, p_year)` returns one row per month, currency and measure, summed across seller accounts:

| Measure      | Rows                                                  |
| ------------ | ----------------------------------------------------- |
| `FINANCES`   | Every Finances activity amount, regardless of outcome |
| `COMPANY`    | Company amounts before the service fee                |
| `SELBOX`     | One row per SelBox group                              |
| `DIFFERENCE` | One row per reason                                    |

Each row has `base_amount`, `tax_amount` and `amount_count`. In every month `FINANCES = COMPANY + SELBOX + DIFFERENCE`, for base and for tax separately.

`public.financial_outcome_page(p_outcome, p_month, p_marketplace, p_reasons, p_selbox_groups, p_limit, p_offset)` lists the `DIFFERENCE` or `SELBOX` records of one marketplace-month, newest first, of the listed reasons or SelBox groups (null is all). Its rows have the type `public.financial_outcome`, with the column `amount_type`. A record that balances a charge (`ROUNDING`, `TOTALS_DIFFER`, `CHARGED_IN_ANOTHER_MONTH`) has the source `FINANCES`, because it points to a Finances charge. For `TOTALS_DIFFER`, the source IDs identify the earliest matching charge row. The comparison sums all matching charges, including charges from other months or marketplaces. An empty list, or a null reason or group or one outside its domain, is refused with SQLSTATE 22023. Filters apply before paging, so the row count equals `amount_count` summed over the same reasons or groups.

Given the charge’s source IDs, `public.financial_document_charges(p_source_row_id, p_source_version_id)` returns the current group’s currency, base, tax and charge count, or null if the IDs do not name a current activity charge of a document. For `TOTALS_DIFFER`, subtracting the record’s base and tax differences from the charged amounts gives the rounded report subtotals.

All three public reads require an administrator. Other callers get SQLSTATE 42501. `financial_review_months` reads `private.monthly_outcomes(p_from, p_until, p_marketplace)`, which gives the measures per month and currency for any range of posting dates.
