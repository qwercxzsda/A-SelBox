import assert from "node:assert/strict";
import test from "node:test";
import { createApiClient } from "../src/api/client.ts";
import { assignmentKey } from "../src/api/assignment-types.ts";
import { documentLinks } from "../src/document-links.ts";
import {
  assignmentDestination,
  transactionDestinations,
  transactionReference,
} from "../src/record-navigation.ts";
import {
  RECORD_SOURCES,
  REPORT_DATASETS,
  decodeFinancialSourceSelection,
  sourceSelection,
} from "../src/api/financial-source.ts";
import {
  SETTINGS,
  COMPANY_ID,
  OTHER_COMPANY_ID,
  datasetRecord,
  responseJson,
} from "./api-fixtures.mjs";

const selection = { source: "FINANCES", rowId: COMPANY_ID, versionId: OTHER_COMPANY_ID };
const record = datasetRecord("finances", {
  id: selection.rowId,
  version_id: selection.versionId,
  amount: "9007199254740993.000000001",
  transaction_id: "NATIVE-EXACT",
});

test("source record uses exact row and version and keeps monetary text", async () => {
  const client = createApiClient(SETTINGS, async (url, init) => {
    assert.equal(new URL(url).pathname, "/rest/v1/rpc/financial_source_record");
    assert.deepEqual(JSON.parse(init.body), {
      p_source: "FINANCES",
      p_row_id: selection.rowId,
      p_version_id: selection.versionId,
    });
    return responseJson(record);
  });
  const result = await client.fetchFinancialSourceRecord("access", selection);
  assert.equal(result.amount, record.amount);
  assert.equal(result.breakdown_path, "AmazonFees › Commission › Base");
  assert.equal(result.id, record.id);
});

test("source detail fails closed on substituted version or numeric JSON amounts", async () => {
  for (const response of [
    { ...record, version_id: COMPANY_ID },
    { ...record, amount: 0 },
    ...[null, "bad", "{}", '["Base",2]'].map((breakdown_path) => ({ ...record, breakdown_path })),
  ]) {
    const client = createApiClient(SETTINGS, async () => responseJson(response));
    await assert.rejects(client.fetchFinancialSourceRecord("access", selection));
  }
  const client = createApiClient(SETTINGS, async () => responseJson(null));
  assert.equal(await client.fetchFinancialSourceRecord("access", selection), null);
  await assert.rejects(
    client.fetchFinancialSourceRecord("access", { ...selection, source: "STORAGE" }),
    /Choose a valid Finances record/,
  );
});

test("every record source opens its source record, and saved selections keep the five sources", () => {
  for (const source of RECORD_SOURCES) {
    const row = { source, source_row_id: COMPANY_ID, source_version_id: OTHER_COMPANY_ID };
    const expected = { ...selection, source };
    assert.deepEqual(sourceSelection(row), expected);
    assert.deepEqual(decodeFinancialSourceSelection(expected), expected);
    assert.throws(
      () => sourceSelection({ ...row, source_version_id: null }),
      /does not name its source/,
    );
    assert.throws(() => sourceSelection({ ...row, source_row_id: "" }), /does not name/);
  }
  assert.deepEqual(RECORD_SOURCES, [
    "FINANCES",
    "AD_INVOICE",
    "STORAGE",
    "AGED_STORAGE",
    "REMOVAL_ORDER",
  ]);
  assert.deepEqual(Object.keys(REPORT_DATASETS), RECORD_SOURCES.slice(1));
  assert.throws(
    () => sourceSelection({ ...selection, source: "SELBOX" }),
    /Unknown record source: SELBOX/,
  );
  for (const invalid of [
    null,
    "FINANCES",
    { ...selection, source: "SELBOX" },
    { ...selection, source: undefined },
    { ...selection, rowId: "not-id" },
    { ...selection, versionId: 1 },
  ])
    assert.equal(decodeFinancialSourceSelection(invalid), null);
});

test("record links use the assignment ID before the SKU and require the matching reason or route", () => {
  const row = { reason: "NO_ASSIGNMENT", reference_id: "ABC", sku: "SKU-1" };
  // The exact record opens: the reference's assignment once its kind is known, or the SKU.
  assert.deepEqual(assignmentDestination(row), {
    dataset: "assignments",
    search: "ABC",
    exact: undefined,
  });
  const scoped = { ...row, seller_namespace: "seller", amazon_scope: "NA" };
  const key = (kind) =>
    assignmentKey({ kind, sellerNamespace: "seller", amazonScope: "NA", nativeId: "ABC" });
  assert.deepEqual(assignmentDestination({ ...scoped, source: "AD_INVOICE" }).exact, {
    key: key("CAMPAIGN"),
  });
  assert.deepEqual(assignmentDestination({ ...scoped, source: "FINANCES" }, "PROMOTION").exact, {
    key: key("PROMOTION"),
  });
  assert.equal(assignmentDestination({ ...scoped, source: "FINANCES" }).exact, undefined);
  assert.deepEqual(assignmentDestination({ ...row, reference_id: null }), {
    dataset: "fees",
    search: "SKU-1",
    exact: { key: "SKU-1" },
  });
  assert.equal(assignmentDestination({ ...row, reason: "TOTALS_DIFFER" }), null);
  assert.equal(assignmentDestination({ ...row, reference_id: null, sku: null }), null);
  const filters = { referenceIds: ["ABC"] };
  const charges = { dataset: "finances", label: "Charges", filters };
  for (const [route, links] of [
    [
      "AD_INVOICE",
      [charges, { dataset: "ad_invoices", label: "Open invoice", search: "ABC", invoiceId: "ABC" }],
    ],
    [
      "REMOVAL_ORDER",
      [
        { dataset: "live", label: "Transactions", filters },
        charges,
        { dataset: "removal_orders", label: "Report rows", search: "ABC" },
      ],
    ],
  ]) {
    assert.deepEqual(documentLinks("finances", { ...row, route }), links);
    assert.deepEqual(documentLinks("finances", { ...row, route, reference_id: null }), []);
  }
  assert.deepEqual(documentLinks("finances", { ...row, route: "SKU" }), []);
});

test("transaction reference uses the outcome source, route and scoped Amazon ID", () => {
  for (const [source, route] of [
    ["AD_INVOICE", "CAMPAIGN"],
    ["FINANCES", "PROMOTION"],
    ["FINANCES", "SHIPMENT"],
  ]) {
    const row = datasetRecord("live", {
      source,
      route,
      reference_id: "REF-1",
      key_id: null,
      assignment_version_id: null,
      seller_namespace: "seller",
    });
    assert.deepEqual(transactionReference(row), {
      kind: route,
      nativeId: "REF-1",
      sellerNamespace: "seller",
      amazonScope: "NA",
    });
    assert.equal(transactionReference({ ...row, reference_id: null }), null);
    assert.equal(transactionReference({ ...row, route: "SKU" }), null);
    assert.equal(transactionReference({ ...row, route: "AD_INVOICE" }), null);
    assert.equal(
      transactionReference({ ...row, source: source === "FINANCES" ? "AD_INVOICE" : "FINANCES" }),
      null,
    );
    assert.deepEqual(transactionDestinations({ ...row, sku: null }, true), [
      {
        dataset: "assignments",
        search: "REF-1",
        label: "Assignment",
        exact: { key: JSON.stringify([route, "seller", "NA", "REF-1"]) },
      },
    ]);
  }
});

test("transaction fee action requires an applicable rate and SKU", () => {
  const row = { sku: "SKU-1", fee_status: "APPLIED", fee_rate_percent: "0" };
  assert.deepEqual(transactionDestinations(row), [
    { dataset: "fees", search: row.sku, label: "Fee periods", exact: { key: row.sku } },
  ]);
  assert.deepEqual(
    transactionDestinations({ ...row, fee_status: "MISSING_FEE", fee_rate_percent: null }),
    transactionDestinations(row),
  );
  assert.deepEqual(transactionDestinations({ ...row, fee_status: "NOT_APPLICABLE" }), []);
  assert.deepEqual(transactionDestinations({ ...row, sku: null }), []);
});

test("document charges use both source IDs and preserve exact amounts and counts", async () => {
  const aggregate = {
    currency: "USD",
    base_amount: record.amount,
    tax_amount: "-0.0002",
    charge_count: "3",
  };
  let payload = aggregate;
  const client = createApiClient(SETTINGS, async (url, init) => {
    assert.equal(new URL(url).pathname, "/rest/v1/rpc/financial_document_charges");
    assert.deepEqual(JSON.parse(init.body), {
      p_source_row_id: selection.rowId,
      p_source_version_id: selection.versionId,
    });
    return responseJson(payload);
  });
  const read = () => client.fetchFinancialDocumentCharges("access", selection);
  assert.deepEqual(await read(), {
    currency: "USD",
    base_amount: record.amount,
    tax_amount: "-0.0002",
    chargeCount: "3",
  });
  payload = null;
  assert.equal(await read(), null);
  for (const invalid of [{ base_amount: 1 }, { charge_count: "0" }, { currency: "" }]) {
    payload = { ...aggregate, ...invalid };
    await assert.rejects(read());
  }
});
