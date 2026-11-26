import assert from "node:assert/strict";
import test from "node:test";
import { createApiClient } from "../src/api/client.ts";
import { ApiError } from "../src/api/transport.ts";
import { DATASET_CONFIG } from "../src/api/config.ts";
import { datasetRecord } from "./api-fixtures.mjs";

const SETTINGS = {
  supabaseUrl: "https://api.example.invalid",
  publishableKey: "sb_publishable_transaction_page_test",
};
const COMPANY_ID = "0198b50b-701a-7000-8000-000000000001";
const DECIMAL_COLUMNS = [
  "source_amount",
  "quantity",
  "fee_base",
  "fee_rate_percent",
  "fee_amount",
  "company_amount",
];
const EXACT_AMOUNT = "12345678901234567890.12345678901234567890";
const row = (overrides = {}) => ({
  ...Object.fromEntries(DATASET_CONFIG.live.selectColumns.map((column) => [column, column])),
  ...Object.fromEntries(DECIMAL_COLUMNS.map((column) => [column, EXACT_AMOUNT])),
  source: "FINANCES",
  posted_at: "2026-11-06T07:59:59.999999Z",
  source_row_id: "row-1",
  ...overrides,
});
const request = (overrides = {}) => ({
  accessToken: "test-access",
  dataset: "live",
  pageIndex: 0,
  pageSize: 25,
  search: "",
  sort: { column: "posted_at", direction: "desc" },
  ...overrides,
});
const filters = (overrides = {}) => ({
  companyIds: [],
  dateFrom: "",
  dateTo: "",
  skus: [],
  marketplaces: [],
  sources: [],
  amountTypes: [],
  feeApplicability: [],
  ...overrides,
});
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

test("transaction pages use the authenticated REST function for both date directions", async () => {
  for (const direction of ["asc", "desc"]) {
    let sent;
    const signal = new AbortController().signal;
    const client = createApiClient(SETTINGS, async (url, init) => {
      sent = { url, init, args: JSON.parse(init.body) };
      return json({ rows: [row()] });
    });
    const result = await client.fetchDatasetPage(
      request({
        search: " \n\t ",
        sort: { column: "posted_at", direction },
        pageIndex: 2,
        signal,
      }),
    );
    assert.equal(sent.url, `${SETTINGS.supabaseUrl}/rest/v1/rpc/transaction_page`);
    assert.equal(sent.init.method, "POST");
    assert.equal(sent.init.redirect, "error");
    assert.ok(sent.init.signal instanceof AbortSignal);
    assert.equal(sent.init.headers.Authorization, "Bearer test-access");
    assert.equal(sent.init.headers.apikey, SETTINGS.publishableKey);
    assert.equal(sent.init.headers.Accept, "application/json");
    assert.equal(sent.init.headers["Content-Type"], "application/json");
    assert.equal(new Headers(sent.init.headers).has("Prefer"), false);
    assert.deepEqual(sent.args, {
      p_limit: 25,
      p_offset: 50,
      p_direction: direction,
      p_order_by: "date",
      p_filter: {},
    });
    assert.equal(result.totalCount, null);
    for (const field of DECIMAL_COLUMNS) assert.equal(result.rows[0][field], EXACT_AMOUNT);
  }
});

test("amount record pages and counts filter currency on the server and reject invalid currencies", async () => {
  const calls = [];
  const client = createApiClient(SETTINGS, async (url, init) => {
    calls.push(JSON.parse(init.body));
    return json(url.endsWith("transaction_count") ? "0" : { rows: [] });
  });
  await client.fetchDatasetPage(request({ currency: "USD" }));
  await client.fetchDatasetCount(request({ currency: "USD" }));
  assert.deepEqual(
    calls.map((call) => call.p_filter.currency),
    ["USD", "USD"],
  );
  for (const currency of ["usd", "", "US", "USD,EUR"]) {
    await assert.rejects(
      client.fetchDatasetPage(request({ currency })),
      /valid transaction currency/,
    );
    await assert.rejects(
      client.fetchDatasetCount(request({ currency })),
      /valid transaction currency/,
    );
  }
  assert.equal(calls.length, 2);
});

test("transaction page arrays preserve exact text and inclusive dates without filter syntax interpolation", async () => {
  let args;
  const selections = filters({
    companyIds: [COMPANY_ID, COMPANY_ID],
    dateFrom: "2024-02-29",
    dateTo: "2024-03-01",
    skus: ["SKU_100%", 'quoted"SKU', "path\\sku", "  spaced  ", "ＳＫＵ－１", "SKU_100%"],
    marketplaces: ["Amazon.com", "Amazon.co.jp"],
    sources: ["FINANCES", "STORAGE"],
    amountTypes: ["PRODUCT_SALES", "FbaStorageFee"],
  });
  const client = createApiClient(SETTINGS, async (_url, init) => {
    args = JSON.parse(init.body);
    return json({ rows: [] });
  });
  assert.deepEqual(await client.fetchDatasetPage(request({ filters: selections })), {
    rows: [],
    totalCount: null,
  });
  assert.equal(args.p_filter.date_from, selections.dateFrom);
  assert.equal(args.p_filter.date_to, selections.dateTo);
  for (const [key, values] of Object.entries({
    company_ids: selections.companyIds,
    skus: selections.skus,
    marketplaces: selections.marketplaces,
    sources: selections.sources,
    amount_types: selections.amountTypes,
  }))
    assert.deepEqual(args.p_filter[key], [...new Set(values)]);
});

test("all three transaction tabs send raw amount ordering in both directions and preserve exact decimals", async () => {
  for (const dataset of ["live", "finances"]) {
    for (const direction of ["asc", "desc"]) {
      const amountColumn = dataset === "live" ? "source_amount" : "amount";
      const record =
        dataset === "live"
          ? row()
          : datasetRecord(dataset, {
              amount: EXACT_AMOUNT,
              quantity: "9007199254740993.123456789",
            });
      const client = createApiClient(SETTINGS, async (url, init) => {
        assert.equal(
          new URL(url).pathname,
          `/rest/v1/rpc/${dataset === "live" ? "transaction_page" : "source_transaction_page"}`,
        );
        assert.equal(init.method, "POST");
        assert.equal(init.headers.Accept, "application/json");
        const args = JSON.parse(init.body);
        assert.equal(args.p_order_by, "amount");
        assert.equal(args.p_direction, direction);
        assert.equal(args.p_offset, 25);
        assert.equal(args.p_filter.date_from, "2026-09-01");
        assert.equal(args.p_filter.date_to, "2026-09-20");
        assert.deepEqual(args.p_filter.skus, ['SKU,\\"raw', "negative"]);
        assert.deepEqual(args.p_filter.marketplaces, ["Amazon.com"]);
        assert.deepEqual(args.p_filter.amount_types, ["PRODUCT_SALES"]);
        if (dataset !== "live") {
          for (const key of ["company_ids", "sources", "fee_applicable", "search_sources"])
            assert.equal(Object.hasOwn(args.p_filter, key), false);
        }
        return json({ rows: [record] });
      });
      const result = await client.fetchDatasetPage(
        request({
          dataset,
          pageIndex: 1,
          sort: { column: amountColumn, direction },
          filters: filters({
            dateFrom: "2026-09-01",
            dateTo: "2026-09-20",
            skus: ['SKU,\\"raw', "negative", "negative"],
            marketplaces: ["Amazon.com", "Amazon.com"],
            amountTypes: ["PRODUCT_SALES"],
          }),
        }),
      );
      assert.equal(result.rows[0][amountColumn], EXACT_AMOUNT);
      assert.equal(result.rows[0].quantity, record.quantity);
      assert.equal(result.totalCount, null);
    }
  }
});

test("source tabs use their date columns for date RPCs and reject lossy source amounts", async () => {
  for (const dataset of ["finances"]) {
    for (const direction of ["asc", "desc"]) {
      const client = createApiClient(SETTINGS, async (_url, init) => {
        assert.equal(JSON.parse(init.body).p_order_by, "date");
        return json({ rows: [] });
      });
      assert.deepEqual(
        await client.fetchDatasetPage(
          request({
            dataset,
            sort: { column: DATASET_CONFIG[dataset].dateFilter.column, direction },
          }),
        ),
        { rows: [], totalCount: null },
      );
    }
    for (const field of ["amount", "quantity"]) {
      const client = createApiClient(SETTINGS, async () =>
        json({ rows: [datasetRecord(dataset, { [field]: 1.25 })] }),
      );
      await assert.rejects(
        client.fetchDatasetPage(request({ dataset, sort: DATASET_CONFIG[dataset].defaultSort })),
      );
    }
  }
});

test("derived amount ordering is rejected before HTTP on all transaction tabs", async () => {
  const client = createApiClient(SETTINGS, () =>
    assert.fail("Unsupported ordering must not request data"),
  );
  for (const dataset of ["live", "finances"]) {
    for (const column of ["company_amount", "fee_amount", "fee_rate_percent"]) {
      await assert.rejects(
        client.fetchDatasetPage(request({ dataset, sort: { column, direction: "desc" } })),
        /Sort column is not allowed/,
      );
    }
  }
});

test("transaction pages preserve SQL null, empty text and zero decimals without a count", async () => {
  const record = row({
    sku: "",
    fee_base: null,
    fee_rate_percent: "0",
    fee_amount: "0",
    company_amount: null,
  });
  const client = createApiClient(SETTINGS, async (_url, init) => {
    for (const removed of ["p_include_count", "p_dataset"])
      assert.equal(Object.hasOwn(JSON.parse(init.body), removed), false);
    return json({ rows: [record] });
  });
  const result = await client.fetchDatasetPage(request());
  assert.equal(result.totalCount, null);
  assert.deepEqual({ ...result.rows[0] }, record);
});

test("transaction page responses reject lossy numbers and malformed rows", async () => {
  const missing = row();
  delete missing.sku;
  for (const body of [
    {},
    { rows: {} },
    { rows: [null] },
    { rows: [missing] },
    { rows: [row({ source_row_id: null })] },
    ...DECIMAL_COLUMNS.map((column) => ({ rows: [row({ [column]: 1.25 })] })),
    { rows: [row({ fee_base: false })] },
  ]) {
    const client = createApiClient(SETTINGS, async () => json(body));
    await assert.rejects(client.fetchDatasetPage(request()));
  }
});

test("non-transaction datasets read uncounted CSV pages", async () => {
  for (const dataset of ["payouts", "accounts"]) {
    const client = createApiClient(SETTINGS, async (url, init) => {
      if (new URL(url).pathname.endsWith("/payout_search_months")) return Response.json([]);
      assert.equal(new URL(url).pathname, `/rest/v1/${DATASET_CONFIG[dataset].endpoint}`);
      assert.equal(init.headers.Accept, "text/csv");
      assert.equal(new Headers(init.headers).has("Prefer"), false);
      assert.equal(init.body, undefined);
      return new Response("", { headers: { "Content-Range": "*/*" } });
    });
    assert.deepEqual(
      await client.fetchDatasetPage(
        request({ dataset, search: "USD", sort: DATASET_CONFIG[dataset].defaultSort }),
      ),
      { rows: [], totalCount: null },
    );
  }
});

test("failed transaction RPCs remain private errors without a second fallback request", async () => {
  for (const status of [400, 401, 403, 404, 503]) {
    let calls = 0;
    const client = createApiClient(SETTINGS, async () => {
      calls += 1;
      return json({ message: "private database detail" }, status);
    });
    await assert.rejects(client.fetchDatasetPage(request()), (error) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, status);
      assert.equal(error.message.includes("private database detail"), false);
      return true;
    });
    assert.equal(calls, 1);
  }
});
