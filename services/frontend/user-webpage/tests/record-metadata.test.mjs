import assert from "node:assert/strict";
import test from "node:test";
import { recordMetadata } from "../src/record-metadata.ts";

test("metadata labels carry UTC for timestamps and present booleans without altering exact identifiers or source codes", () => {
  assert.deepEqual(
    recordMetadata({
      source_row_id: " row-001 / Mixed ",
      key_id: "KEY-ID",
      seller_namespace: "N1",
      created_at: "2026-11-12T09:30:00+09:00",
      posted_date: "2026-11-12",
      transaction_status: "DEFERRED_RELEASED",
      is_current: "true",
      currency: "USD",
      company_id: null,
    }),
    [
      { field: "Source row ID", value: " row-001 / Mixed " },
      { field: "Assignment key ID", value: "KEY-ID" },
      { field: "Seller account", value: "N1" },
      { field: "Created at (UTC)", kind: "instant", value: "2026-11-12T09:30:00+09:00" },
      { field: "Posting date", kind: "day", value: "2026-11-12" },
      { field: "Amazon transaction status", kind: "status", value: "DEFERRED_RELEASED" },
      { field: "Version", value: "Current" },
      { field: "Currency", value: "USD" },
      { field: "Company ID", value: null },
    ],
  );
});

test("the SelBox group is named in SelBox's casing and shows its label, never an unknown code", () => {
  assert.deepEqual(recordMetadata({ selbox_group: "ACCOUNT_FEE" }), [
    { field: "SelBox group", value: "Account fees" },
  ]);
  assert.deepEqual(recordMetadata({ selbox_group: null }), [
    { field: "SelBox group", value: null },
  ]);
  assert.throws(() => recordMetadata({ selbox_group: "OTHER" }), /Unknown SelBox group: OTHER/);
});

test("fee and amount part labels preserve Amazon's transaction and account codes", () => {
  assert.deepEqual(
    recordMetadata({
      fee_status: "APPLIED",
      amount_part: "BASE",
      transaction_type: "Shipment",
      account_type: "Standard Orders",
    }).map(({ value }) => value),
    ["Fee applied", "Base", "Shipment", "Standard Orders"],
  );
});
