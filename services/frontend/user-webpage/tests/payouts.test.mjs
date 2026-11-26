import assert from "node:assert/strict";
import test from "node:test";
import { createApiClient } from "../src/api/client.ts";
import { createDatasetScope } from "../src/dataset-query-cache.ts";
import {
  SETTINGS,
  COMPANY_ID,
  OTHER_COMPANY_ID,
  responseJson,
  pageRequest,
  datasetFilters,
} from "./api-fixtures.mjs";

test("payout list and count share company and monthly filters", async () => {
  const calls = [];
  const client = createApiClient(SETTINGS, async (url, init) => {
    const params = new URL(url).searchParams;
    assert.equal(params.get("company_id"), `in.(${COMPANY_ID})`);
    assert.deepEqual(params.getAll("month"), ["gte.2026-06-01", "lte.2026-06-01"]);
    if (init.method !== "HEAD")
      assert.equal(
        params.get("order"),
        "month.desc.nullslast,company_id.asc,marketplace_name.asc.nullslast,currency.asc,id.asc",
      );
    calls.push(init.method ?? "GET");
    return new Response("id\n", { headers: { "Content-Range": "*/0" } });
  });
  const options = pageRequest("payouts", {
    filters: datasetFilters({
      companyIds: [COMPANY_ID],
      dateFrom: "2026-06-01",
      dateTo: "2026-06-01",
    }),
  });
  assert.equal((await client.fetchDatasetPage(options)).rows.length, 0);
  assert.equal(await client.fetchDatasetCount(options), 0);
  assert.deepEqual(calls, ["GET", "HEAD"]);
});

test("payout pages and counts list only the latest version of each report", async () => {
  const calls = [];
  const client = createApiClient(SETTINGS, async (url, init) => {
    calls.push([new URL(url).pathname, init.method ?? "GET"]);
    return new Response("id\n", { headers: { "Content-Range": "*/0" } });
  });
  const options = pageRequest("payouts", { filters: datasetFilters() });
  await client.fetchDatasetPage(options);
  await client.fetchDatasetCount(options);
  assert.deepEqual(calls, [
    ["/rest/v1/latest_company_payout_reports", "GET"],
    ["/rest/v1/latest_company_payout_reports", "HEAD"],
  ]);
});

test("payout cache does not reuse another marketplace or amount unit", () => {
  const identity = {
    session: { user: { id: "member" } },
    account: { access_role: "member", company_id: COMPANY_ID },
    skuOptions: [],
  };
  const options = {
    dataset: "payouts",
    search: "",
    currency: "EUR",
    filters: datasetFilters({ marketplaces: ["Amazon.de"] }),
  };
  const base = createDatasetScope(identity, options);
  for (const patch of [
    { currency: "USD" },
    { filters: datasetFilters({ marketplaces: ["Amazon.fr"] }) },
  ]) {
    const other = createDatasetScope(identity, { ...options, ...patch });
    assert.notDeepEqual(other.key, base.key);
    assert.notDeepEqual(other.countKey, base.countKey);
  }
});

function payoutRecord(overrides = {}) {
  return {
    source: "FINANCES",
    source_row_id: OTHER_COMPANY_ID,
    source_version_id: OTHER_COMPANY_ID,
    unit_id: OTHER_COMPANY_ID,
    key_id: OTHER_COMPANY_ID,
    assignment_version_id: OTHER_COMPANY_ID,
    fee_period_id: null,
    sku: "Exact SKU",
    marketplace_name: "Amazon.com",
    posted_date: "2026-06-01",
    amount_type: "PRODUCT_SALES",
    currency: "USD",
    source_amount: "9007199254740993.123456789",
    base_amount: "9007199254740993.123456789",
    tax_amount: "0",
    quantity: null,
    fee_base: null,
    fee_rate_percent: null,
    fee_amount: null,
    company_amount: null,
    fee_status: "resolved",
    ...overrides,
  };
}

test("Payout records page by saved report and preserve exact values and source identity", async () => {
  const client = createApiClient(SETTINGS, async (url, init) => {
    assert.equal(new URL(url).pathname, "/rest/v1/rpc/payout_report_records");
    assert.equal(init.method, "POST");
    assert.deepEqual(JSON.parse(init.body), {
      p_report_id: COMPANY_ID,
      p_limit: 50,
      p_offset: 50,
      p_amount_types: null,
    });
    return responseJson({ rows: [payoutRecord()], total_count: "51" });
  });
  const result = await client.fetchPayoutRecords("token", COMPANY_ID, 1);
  assert.equal(result.totalCount, 51);
  assert.equal(result.rows[0].source_amount, "9007199254740993.123456789");
  assert.equal(result.rows[0].fee_amount, null);
  assert.equal(result.rows[0].source_row_id, OTHER_COMPANY_ID);
  assert.equal(Object.hasOwn(result.rows[0], "id"), false);
});

test("record responses reject foreign sources, numeric rounding, duplicate identities and truncated pages", async () => {
  for (const patch of [
    { source: "OTHER" },
    { source_row_id: "" },
    { source_version_id: null },
    { source_amount: Number.MAX_SAFE_INTEGER + 1 },
    { fee_base: "NaN" },
    { posted_date: "2026-02-30" },
    { currency: "bad" },
    { quantity: undefined },
  ]) {
    const client = createApiClient(SETTINGS, async () =>
      responseJson({ rows: [payoutRecord(patch)], total_count: "1" }),
    );
    await assert.rejects(client.fetchPayoutRecords("token", COMPANY_ID, 0));
  }
  for (const value of [
    { rows: [payoutRecord()], total_count: "2" },
    { rows: [payoutRecord()], total_count: 1 },
    { rows: [payoutRecord(), payoutRecord()], total_count: "2" },
  ]) {
    const client = createApiClient(SETTINGS, async () => responseJson(value));
    await assert.rejects(client.fetchPayoutRecords("token", COMPANY_ID, 0));
  }
  const distinctSources = createApiClient(SETTINGS, async () =>
    responseJson({
      rows: [payoutRecord(), payoutRecord({ source: "STORAGE" })],
      total_count: "2",
    }),
  );
  assert.equal((await distinctSources.fetchPayoutRecords("token", COMPANY_ID, 0)).rows.length, 2);
});

test("an accessible zero report is empty while inaccessible records remain an error", async () => {
  const empty = createApiClient(SETTINGS, async () => responseJson({ rows: [], total_count: "0" }));
  assert.deepEqual(await empty.fetchPayoutRecords("token", COMPANY_ID, 0), {
    rows: [],
    totalCount: 0,
  });
  const denied = createApiClient(SETTINGS, async () =>
    responseJson({ code: "42501", message: "Report access required" }, 403),
  );
  await assert.rejects(denied.fetchPayoutRecords("token", COMPANY_ID, 0), /HTTP 403/);
});

test("payout type totals page exact groups across namespaces and detail filters remain literal", async () => {
  const calls = [];
  const client = createApiClient(SETTINGS, async (url, init) => {
    const parsed = new URL(url);
    calls.push(parsed.pathname);
    if (parsed.pathname.endsWith("/payout_report_totals")) {
      const args = JSON.parse(init.body);
      assert.deepEqual(Object.keys(args).sort(), ["p_limit", "p_offset", "p_report_id"]);
      assert.equal(args.p_report_id, COMPANY_ID);
      assert.equal(args.p_limit, 1000);
      const size = args.p_offset === 0 ? 1000 : 1;
      return responseJson({
        rows: Array.from({ length: size }, (_, index) => ({
          currency: "USD",
          amount_type: `TYPE-${String(args.p_offset + index).padStart(4, "0")}`,
          source_amount: "9007199254740993.123456789",
          fee_amount: "0",
          company_amount: "9007199254740993.123456789",
          row_count: "2",
          known_company_count: "2",
        })),
        has_next: args.p_offset === 0,
      });
    }
    assert.equal(parsed.pathname, "/rest/v1/rpc/payout_report_records");
    assert.deepEqual(JSON.parse(init.body).p_amount_types, ['a"b', "x,y"]);
    return responseJson({ rows: [], total_count: "0" });
  });
  const totals = await client.fetchPayoutTypeTotals("token", COMPANY_ID, "USD");
  assert.equal(totals.length, 1001);
  assert.equal(totals[0].companyAmount, "9007199254740993.123456789");
  await client.fetchPayoutRecords("token", COMPANY_ID, 0, undefined, ['a"b', "x,y"]);
  assert.equal(calls.length, 3);
});
