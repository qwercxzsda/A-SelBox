import assert from "node:assert/strict";
import test from "node:test";
import { createApiClient } from "../src/api/client.ts";
import {
  assignmentDestination,
  reportDestination,
  transactionDestinations,
  transactionReference,
} from "../src/record-navigation.ts";
import { decodeFinancialSourceSelection, sourceSelection } from "../src/api/financial-source.ts";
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

test("Amazon transaction ID lookup is exact, bounded, and distinguishes retained observations", async () => {
  const client = createApiClient(SETTINGS, async (url, init) => {
    assert.equal(new URL(url).pathname, "/rest/v1/rpc/financial_source_transaction_lookup");
    assert.deepEqual(JSON.parse(init.body), {
      p_amazon_id: "NATIVE-EXACT",
      p_limit: 26,
      p_offset: 25,
    });
    return responseJson({
      rows: Array.from({ length: 26 }, () => ({ ...record, is_current: "false" })),
    });
  });
  const result = await client.fetchFinancialSourceTransactions("access", "NATIVE-EXACT", 1);
  assert.equal(result.rows.length, 25);
  assert.equal(result.hasNext, true);
  const { source, rowId, versionId } = result.rows[0];
  assert.deepEqual({ source, rowId, versionId }, selection);
  assert.equal(result.rows[0].is_current, "false");
  assert.equal(result.rows[0].amount, record.amount);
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
  assert.equal(decodeFinancialSourceSelection({ ...selection, rowId: "not-id" }), null);
});

test("lookup rejects malformed requests, bare arrays and mismatched transaction IDs", async () => {
  for (const invalid of [{ id: "malformed" }, { version_id: null }, { version_id: "malformed" }]) {
    const client = createApiClient(SETTINGS, async () =>
      responseJson({ rows: [{ ...record, ...invalid, is_current: "true" }] }),
    );
    await assert.rejects(
      client.fetchFinancialSourceTransactions("access", "NATIVE-EXACT"),
      /invalid source record/,
    );
  }
  const noRequest = createApiClient(SETTINGS, () => assert.fail("Unexpected request"));
  for (const id of ["", " ", "a".repeat(513)])
    await assert.rejects(noRequest.fetchFinancialSourceTransactions("access", id));
  await assert.rejects(noRequest.fetchFinancialSourceTransactions("access", "native", -1));
  const client = createApiClient(SETTINGS, async () =>
    responseJson({ rows: [{ ...record, transaction_id: "wrong", is_current: "true" }] }),
  );
  await assert.rejects(client.fetchFinancialSourceTransactions("access", "NATIVE-EXACT"));
  const bare = createApiClient(SETTINGS, async () =>
    responseJson([{ ...record, is_current: "true" }]),
  );
  await assert.rejects(bare.fetchFinancialSourceTransactions("access", "NATIVE-EXACT"));
});

test("record links use the assignment ID before the SKU and require the matching reason or route", () => {
  const row = { reason: "NO_ASSIGNMENT", reference_id: "ABC", sku: "SKU-1" };
  assert.deepEqual(assignmentDestination(row), { dataset: "assignments", search: "ABC" });
  assert.deepEqual(assignmentDestination({ ...row, reference_id: null }), {
    dataset: "fees",
    search: "SKU-1",
  });
  assert.equal(assignmentDestination({ ...row, reason: "TOTALS_DIFFER" }), null);
  assert.equal(assignmentDestination({ ...row, reference_id: null, sku: null }), null);
  for (const [route, dataset, label] of [
    ["AD_INVOICE", "ad_invoices", "Open invoice"],
    ["REMOVAL_ORDER", "removal_orders", "Open removal order"],
  ]) {
    assert.deepEqual(reportDestination({ ...row, route }), { dataset, label, search: "ABC" });
    assert.equal(reportDestination({ ...row, route, reference_id: null }), null);
  }
  assert.equal(reportDestination({ ...row, route: "SKU" }), null);
  const transaction = {
    source: "FINANCES",
    source_row_id: COMPANY_ID,
    source_version_id: OTHER_COMPANY_ID,
  };
  assert.deepEqual(sourceSelection(transaction), selection);
  assert.equal(sourceSelection({ ...transaction, source: "AD_INVOICE" }), null);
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
    assert.deepEqual(transactionDestinations({ ...row, sku: null }, row.reference_id), [
      { dataset: "assignments", search: "REF-1", label: "Assignment" },
    ]);
  }
});

test("transaction fee action requires an applicable rate and SKU", () => {
  const row = { sku: "SKU-1", fee_rate_percent: "0" };
  assert.deepEqual(transactionDestinations(row), [
    { dataset: "fees", search: row.sku, label: "Fee periods" },
  ]);
  assert.deepEqual(transactionDestinations({ ...row, fee_rate_percent: null }), []);
  assert.deepEqual(transactionDestinations({ ...row, fee_status: "NOT_APPLICABLE" }), []);
  assert.deepEqual(transactionDestinations({ ...row, sku: null }), []);
});

test("order lookup accepts amounts from distinct transactions of the exact order", async () => {
  const order = "249-5281644-1142262";
  const rows = ["TX-1", "TX-2"].map((transaction_id) => ({
    ...record,
    transaction_id,
    customer_order_id: order,
    is_current: "true",
  }));
  const client = createApiClient(SETTINGS, async () => responseJson({ rows }));
  const result = await client.fetchFinancialSourceTransactions("access", order);
  assert.deepEqual(
    result.rows.map((row) => row.transaction_id),
    ["TX-1", "TX-2"],
  );
  await assert.rejects(client.fetchFinancialSourceTransactions("access", order.slice(0, -1)));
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
