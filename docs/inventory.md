# Inventory

The Inventory tab shows the latest stock and Amazon's replenishment recommendations per SKU and marketplace. Each capture is a full observation that replaces the previous one; stock is never calculated from sales or arrivals. Inventory takes no part in allocation, fees or payouts.

## Source

The source is the report `GET_FBA_INVENTORY_PLANNING_DATA` (Amazon's FBA Manage Inventory Health report). It needs Amazon Fulfillment access and is unavailable in NL, PL, SE and BE. Amazon refreshes fields at different times, so a daily request does not guarantee current stock. The 90-day sales figures are history, not a forecast.

```sh
conda run -n A-SelBox python -m services.sync.src.cli.download_inventory \
  --scope NA --seller-namespace seller-na --marketplace-id ATVPDKIKX0DER
conda run -n A-SelBox python -m services.sync.src.cli.preprocess_inventory \
  --acquisition-id ACQUISITION_UUID
```

The download requests one marketplace, polls until the report is done (`--max-poll-attempts`, `--poll-interval-seconds`), archives the document in private Storage and records the acquisition. `--report-id` resumes an accepted report without requesting a new one; its original creation time still applies. A pending, cancelled, failed or timed-out report produces no acquisition and never means zero stock. Downloading alone does not change what the tab shows.

## Tables

| Table                              | Content                                                                                                                                                |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `private.inventory_acquisitions`   | Immutable report metadata and verified archive manifest, unique by `(seller_namespace, amazon_scope, report_id)`.                                      |
| `private.inventory_daily_captures` | The one successful result per `(seller_namespace, marketplace_name, capture_date)`, with acquisition, `preprocess_version`, row count and diagnostics. |
| `private.inventory_items`          | One row per SKU of a capture, keyed by `(capture_id, sku)`, with its source line number. Every metric may be null.                                     |

A capture's foreign key must match its acquisition's seller, marketplace and capture date. There are no running or failed capture rows.

## Preprocessing and publication

Preprocessing reads only the archive. It trims cells, reads `-`, `n/a` and similar tokens as missing, keeps a reported zero, and records invalid optional numbers as null with a diagnostic. Health status and recommended action must be one of the values the database `CHECK` constraints accept; any other value fails. Identical duplicate SKU rows collapse; blank SKUs and conflicting duplicates are left out. A non-empty document with no usable SKU rows, unreadable bytes, a wrong marketplace or a malformed row fails. A valid empty report publishes a capture with no items.

Publication takes a lock on the day key, checks the capture it expects to replace, and replaces the header and items in one transaction. Within a day, observations are ordered by `(report_created_at, acquisition_id)`, so an older observation cannot displace a newer one. Replaying the same acquisition under the same `preprocess_version` (`inventory-v2`) changes nothing. A successful publication rotates the `inventory` revision token at commit.

## Report fields

Unit counts are non-negative `bigint`; sales and coverage are exact `numeric`. Overlapping quantities are not summed.

| Column                                                  | Report field                                                                          |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `snapshot_date`                                         | `snapshot-date`                                                                       |
| `available_quantity`                                    | `available`                                                                           |
| `fba_supply_quantity`                                   | `Inventory Supply at FBA`                                                             |
| `inbound_quantity`                                      | `inbound-quantity`                                                                    |
| `inbound_working_quantity`                              | `inbound-working`                                                                     |
| `inbound_shipped_quantity`                              | `inbound-shipped`                                                                     |
| `inbound_received_quantity`                             | `inbound-received`                                                                    |
| `reserved_quantity`                                     | `Total Reserved Quantity`                                                             |
| `reserved_transfer_quantity`                            | `Reserved FC Transfer`, also `fc-transfer`                                            |
| `reserved_processing_quantity`                          | `Reserved FC Processing`                                                              |
| `reserved_customer_order_quantity`                      | `Reserved Customer Order`                                                             |
| `unfulfillable_quantity`                                | `unfulfillable-quantity`                                                              |
| `sales_amount_90d`, `currency`                          | `sales-shipped-last-90-days`, `currency`                                              |
| `units_shipped_90d`                                     | `units-shipped-t90`                                                                   |
| `health_status`                                         | `fba-inventory-level-health-status`: `Out of stock`, `Low stock`, `Excess`, `Healthy` |
| `minimum_inventory_units`                               | `fba-minimum-inventory-level`                                                         |
| `days_of_supply`                                        | `days-of-supply`                                                                      |
| `total_days_of_supply`                                  | `Total Days of Supply (including units from open shipments)`                          |
| `recommended_ship_in_units`, `recommended_ship_in_date` | `Recommended ship-in quantity`, `Recommended ship-in date`                            |
| `recommended_action`                                    | `recommended-action`                                                                  |

Accepted recommended actions are `GoToRestock`, `SendToFBA`, `CreateShippingPlan`, `GoToStranded`, `Edit listing`, `Create Outlet deal`, `Lower price`, `Advertise listing`, `NoExcessInventory` and `NoRestockExcessActionRequired`. Some marketplaces omit fields; Japan omits health status and minimum inventory, which then stay null.

## Dates and latest reads

`capture_date` is the report's creation date in the marketplace's time zone. A download after midnight or a later replay keeps that day. Each item's `snapshot_date` is kept separately and may lag or be missing. A missed day stays missing.

`public.latest_inventory_captures` lists the latest capture per seller and marketplace, including empty ones. `public.latest_inventory_items` joins that capture's items and the current SKU owner. A SKU absent from the latest capture never falls back to an older one. Quantities from different marketplaces or seller accounts are not a physical total.

## Access

No API role reads `private.inventory_acquisitions` or `private.inventory_daily_captures`, so diagnostics are not shown; the two latest-capture views are the only read path. Administrators read every item. Members read the items of the latest captures for SKUs their company currently owns; seller namespaces are hidden from them. No API role writes inventory. Items need no assignment to be imported.

The web client loads all authorized latest items, then filters, sorts and pages them itself, and reloads when the `inventory` or `fees` revision token changes. The [web client guide](../services/frontend/user-webpage/README.md) describes the tab.
