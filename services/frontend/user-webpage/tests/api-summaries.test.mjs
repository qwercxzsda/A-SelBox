import assert from "node:assert/strict";
import test from "node:test";
import { createApiClient } from "../src/api/client.ts";
import { transactionFilter } from "../src/api/transaction-page.ts";
import {
  SETTINGS,
  aggregateRow,
  datasetRecord,
  assertRpcRequest,
  responseJson,
  transactionTotalsResult,
  latestDateRequest,
  periodTotalsRequest,
} from "./api-fixtures.mjs";

test("one shared UTC anchor uses the latest accessible transaction without any UI filter", async () => {
  const client = createApiClient(SETTINGS, async (url, init) => {
    const args = assertRpcRequest(assert, url, init, "transaction_page");
    assert.deepEqual(args, {
      p_filter: {},
      p_limit: 1,
      p_offset: 0,
      p_direction: "desc",
      p_order_by: "date",
    });
    return responseJson({
      rows: [
        datasetRecord("live", {
          source: "FINANCES",
          posted_date: "2026-11-06",
          posted_at: "2026-11-07T07:59:59.999999Z",
        }),
      ],
    });
  });
  assert.equal(
    await client.fetchLatestTransactionDate(
      latestDateRequest({
        companyIds: ["not-a-company"],
        skus: ["anything"],
        marketplaces: ["Amazon.co.jp"],
        dateFrom: "2020-01-01",
        dateTo: "2020-01-31",
        sources: ["STORAGE"],
        amountTypes: ["PRODUCT_SALES"],
        search: "ignored",
        feeStatuses: ["applied"],
      }),
    ),
    "2026-11-07",
  );
});

test("UTC anchor converts timestamp offsets instead of trusting the source calendar date", async () => {
  const client = createApiClient(SETTINGS, async () =>
    responseJson({
      rows: [
        datasetRecord("live", {
          source: "FINANCES",
          posted_date: "2026-11-07",
          posted_at: "2026-11-07T00:15:00+09:00",
        }),
      ],
    }),
  );
  assert.equal(await client.fetchLatestTransactionDate(latestDateRequest()), "2026-11-06");
});

test("latest date distinguishes no accessible transactions from invalid page results", async () => {
  const empty = createApiClient(SETTINGS, async () => responseJson({ rows: [] }));
  assert.equal(await empty.fetchLatestTransactionDate(latestDateRequest()), null);
  for (const rows of [
    [null],
    ...[null, "", "not-a-timestamp", "2026-11-07T00:00:00", undefined].map((posted_at) => [
      datasetRecord("live", { posted_at }),
    ]),
    [datasetRecord("live"), datasetRecord("live")],
  ]) {
    const client = createApiClient(SETTINGS, async () => responseJson({ rows }));
    await assert.rejects(client.fetchLatestTransactionDate(latestDateRequest()));
  }
});

test("latest-date cancellation preserves the original abort reason", async () => {
  const controller = new AbortController();
  const client = createApiClient(SETTINGS, async (url, { signal }) => {
    assert.equal(new URL(url).pathname, "/rest/v1/rpc/transaction_page");
    return new Promise((_resolve, reject) =>
      signal.addEventListener("abort", () => reject(signal.reason), { once: true }),
    );
  });
  const pending = client.fetchLatestTransactionDate(
    latestDateRequest({ signal: controller.signal }),
  );
  const rejected = assert.rejects(pending, (error) => error === controller.signal.reason);
  controller.abort();
  await rejected;
});

test("one complete totals response preserves exact nullable amounts", async () => {
  const requests = [];
  const rows = [
    aggregateRow({
      currency: "EUR",
      source_amount: "50",
      fee_amount: null,
      company_amount: null,
      known_company_count: "0",
    }),
    aggregateRow({
      source_amount: "200.123456789012345678",
      fee_amount: "-10",
      company_amount: "190.123456789012345678",
      row_count: "4",
      known_company_count: "4",
    }),
  ];
  const signal = new AbortController().signal;
  const client = createApiClient(SETTINGS, async (url, init) => {
    const args = assertRpcRequest(assert, url, init, "transaction_totals");
    requests.push(args);
    assert.deepEqual(args, {
      p_filter: {
        date_from: "2024-02-01",
        date_to: "2024-02-29",
      },
      p_group_by_type: false,
    });
    assert.ok(init.signal instanceof AbortSignal);
    return responseJson(transactionTotalsResult(rows));
  });
  assert.deepEqual(
    await client.fetchTransactionPeriodTotals(
      periodTotalsRequest({
        signal,
      }),
    ),
    [
      {
        marketplace: "Amazon.com",
        currency: "EUR",
        sourceAmount: "50",
        feeAmount: null,
        companyAmount: null,
        rowCount: 1,
        missingFeeCount: 1,
      },
      {
        marketplace: "Amazon.com",
        currency: "USD",
        sourceAmount: "200.123456789012345678",
        feeAmount: "-10",
        companyAmount: "190.123456789012345678",
        rowCount: 4,
        missingFeeCount: 0,
      },
    ],
  );
  assert.equal(requests.length, 1);
});

test("period totals validate date bounds before HTTP and support open-ended ranges", async () => {
  const requests = [];
  const client = createApiClient(SETTINGS, async (url, init) => {
    requests.push(assertRpcRequest(assert, url, init, "transaction_totals"));
    return responseJson(transactionTotalsResult());
  });
  for (const overrides of [
    { accessToken: " " },
    { dateFrom: "", dateTo: "" },
    { dateFrom: "2024-02-30" },
    { dateTo: "2025-02-29" },
    { dateFrom: "0000-01-01" },
    { dateFrom: "2024-03-01" },
    { dateTo: "2024-02-29T00:00:00Z" },
  ])
    await assert.rejects(client.fetchTransactionPeriodTotals(periodTotalsRequest(overrides)));
  assert.equal(requests.length, 0);
  assert.deepEqual(
    await client.fetchTransactionPeriodTotals(periodTotalsRequest({ dateTo: "" })),
    [],
  );
  assert.deepEqual(
    await client.fetchTransactionPeriodTotals(periodTotalsRequest({ dateFrom: "" })),
    [],
  );
  assert.equal(requests[0].p_filter.date_from, "2024-02-01");
  assert.equal(requests[0].p_filter.date_to, undefined);
  assert.equal(requests[1].p_filter.date_from, undefined);
  assert.equal(requests[1].p_filter.date_to, "2024-02-29");
});

test("period and type totals use exactly the record filters, including resolved empty searches", async () => {
  const requests = [];
  const client = createApiClient(SETTINGS, async (url, init) => {
    requests.push(assertRpcRequest(assert, url, init, "transaction_totals"));
    return responseJson(transactionTotalsResult());
  });
  for (const searchValues of [
    { skus: ['Exact, "SKU"'], amountTypes: ["PRODUCT_SALES"], marketplaces: [], sources: [] },
    { skus: [], amountTypes: [], marketplaces: [], sources: [] },
  ]) {
    const options = periodTotalsRequest({
      companyIds: ["11111111-1111-4111-8111-111111111111"],
      skus: ['Exact, "SKU"'],
      marketplaces: ["Amazon.com"],
      sources: ["FINANCES"],
      amountTypes: ["PRODUCT_SALES", "PRODUCT_REFUNDS"],
      feeStatuses: ["applied"],
      search: "Exact",
      searchValues,
    });
    const filter = transactionFilter({ ...options, dataset: "live", filters: options });
    await client.fetchTransactionPeriodTotals(options);
    await client.fetchTransactionTypeTotals({ ...options, currency: "USD" });
    for (const [request, currency] of [
      [requests.at(-2), null],
      [requests.at(-1), "USD"],
    ]) {
      assert.deepEqual(request, {
        p_filter: currency === null ? filter : { ...filter, currency },
        p_group_by_type: currency !== null,
      });
    }
  }
  const count = requests.length;
  for (const overrides of [
    { search: "unresolved" },
    { feeStatuses: ["invalid"] },
    { sources: [""] },
    { amountTypes: ["\0"] },
  ]) {
    await assert.rejects(client.fetchTransactionPeriodTotals(periodTotalsRequest(overrides)));
    await assert.rejects(
      client.fetchTransactionTypeTotals({ ...periodTotalsRequest(overrides), currency: "USD" }),
    );
  }
  assert.equal(requests.length, count);
});

test("period totals preserve separate marketplaces sharing a currency in one result", async () => {
  const rows = [
    aggregateRow({ marketplace_name: "Amazon.ca", source_amount: "12.75" }),
    aggregateRow({ marketplace_name: "Amazon.com", source_amount: "85.25" }),
  ];
  let requests = 0;
  const client = createApiClient(SETTINGS, async () => {
    requests += 1;
    return responseJson(transactionTotalsResult(rows));
  });
  const totals = await client.fetchTransactionPeriodTotals(periodTotalsRequest());
  assert.equal(requests, 1);
  assert.deepEqual(
    totals.map(({ marketplace, currency, sourceAmount }) => ({
      marketplace,
      currency,
      sourceAmount,
    })),
    [
      { marketplace: "Amazon.ca", currency: "USD", sourceAmount: "12.75" },
      { marketplace: "Amazon.com", currency: "USD", sourceAmount: "85.25" },
    ],
  );
});

test("complete totals reject malformed envelopes and repeated groups", async () => {
  const row = aggregateRow();
  for (const payload of [
    null,
    [],
    {},
    { rows: null },
    { rows: {} },
    transactionTotalsResult([row, aggregateRow({ company_amount: "123" })]),
  ]) {
    let requests = 0;
    const client = createApiClient(SETTINGS, async () => {
      requests += 1;
      return responseJson(payload);
    });
    await assert.rejects(client.fetchTransactionPeriodTotals(periodTotalsRequest()));
    assert.equal(requests, 1);
  }
});

test("totals reject invalid financial fields and preserve missing-fee information", async () => {
  for (const overrides of [
    { source_amount: "NaN" },
    { source_amount: 1 },
    { source_amount: undefined },
    { fee_amount: 0 },
    { company_amount: "Infinity" },
    { currency: "usd" },
    { currency: null },
    { marketplace_name: null },
    { marketplace_name: undefined },
    { marketplace_name: "" },
    { marketplace_name: " " },
    { marketplace_name: "Amazon\0com" },
    { marketplace_name: 1 },
    { known_company_count: "2" },
    { known_company_count: 1 },
    { row_count: "0" },
    { row_count: "-1" },
    { row_count: "1.1" },
    { row_count: "9007199254740992" },
    { amount_type: "PRODUCT_SALES" },
  ]) {
    const client = createApiClient(SETTINGS, async () =>
      responseJson(transactionTotalsResult([aggregateRow(overrides)])),
    );
    await assert.rejects(client.fetchTransactionPeriodTotals(periodTotalsRequest()));
  }
  const client = createApiClient(SETTINGS, async () => responseJson(transactionTotalsResult()));
  assert.deepEqual(await client.fetchTransactionPeriodTotals(periodTotalsRequest()), []);
});

test("complete aggregates and SKU catalogs preserve cancellation even if transport ignores abort", async () => {
  for (const action of [
    (client, signal) => client.fetchTransactionPeriodTotals(periodTotalsRequest({ signal })),
    (client, signal) => client.fetchSkuOptions("test-access", signal),
  ]) {
    const alreadyAborted = new AbortController();
    const reason = new Error("cancelled request");
    alreadyAborted.abort(reason);
    const unused = createApiClient(SETTINGS, () => assert.fail("Aborted work must not reach HTTP"));
    await assert.rejects(action(unused, alreadyAborted.signal), (error) => error === reason);
    const controller = new AbortController();
    let calls = 0;
    const client = createApiClient(SETTINGS, async () => {
      calls += 1;
      controller.abort(reason);
      return responseJson({ ...transactionTotalsResult(), values: [] });
    });
    await assert.rejects(action(client, controller.signal), (error) => error === reason);
    assert.equal(calls, 1);
  }
});
