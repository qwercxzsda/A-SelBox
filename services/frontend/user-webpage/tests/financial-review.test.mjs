import assert from "node:assert/strict";
import test from "node:test";
import { createApiClient } from "../src/api/client.ts";
import { marketplaceCurrency } from "../src/api/marketplace-currencies.ts";
import {
  legendReasons,
  projectDifferenceChart,
  stackReasons,
} from "../src/financial-review-chart.ts";
import {
  buildReviewYear,
  buildReviewYears,
  reviewYearFor,
  reviewYearsFor,
} from "../src/financial-review-model.ts";
import {
  CLOSED_REVIEW_MONTH,
  FIRST_REVIEW_YEAR,
  decodeFinancialReviewView,
  reviewMonthCount,
  reviewMonths,
  reviewYears,
  selectionFor,
} from "../src/financial-review-view.ts";
import marketplaces from "../src/generated/marketplaces.json" with { type: "json" };
import { locationPreference, workspaceLocation } from "../src/workspace-location.ts";
import { SETTINGS, csvRecord } from "./api-fixtures.mjs";

const NOW = new Date("2026-11-25T12:00:00Z");
const SCOPE = { marketplace: "Amazon.com", year: 2026 };
const ROW_ID = "0198b50b-701a-7000-8000-000000000042";

/** A months RPC row in the decoded shape. */
function measure(month, kind, base, tax = "0", code = null, count = 1, marketplace = "Amazon.com") {
  return {
    month,
    marketplace,
    measure: kind,
    reason: kind === "DIFFERENCE" ? code : null,
    selboxGroup: kind === "SELBOX" ? code : null,
    baseAmount: base,
    taxAmount: tax,
    count,
  };
}

/** Reply with each requested column in PostgREST's alphabetical CSV header order. */
function csvClient(rowsFor, requests = []) {
  return createApiClient(SETTINGS, async (url) => {
    const parsed = new URL(url);
    requests.push(parsed);
    const columns = parsed.searchParams.get("select").split(",");
    const lines = rowsFor(parsed).map(
      (row) =>
        csvRecord(Object.fromEntries(columns.map((field) => [field, row[field] ?? null]))).split(
          "\n",
        )[1],
    );
    return new Response([[...columns].sort().join(","), ...lines].join("\n"));
  });
}

const monthRow = (overrides) => ({
  month: "2026-04-01",
  marketplace_name: "Amazon.com",
  currency: "USD",
  measure: "DIFFERENCE",
  reason: "ROUNDING",
  selbox_group: null,
  base_amount: "-0.0015",
  tax_amount: "0",
  amount_count: "3",
  ...overrides,
});

test("the months RPC takes the year and decodes exact measures of every marketplace", async () => {
  const requests = [];
  const client = csvClient(
    () => [
      monthRow(),
      monthRow({ measure: "FINANCES", reason: null, base_amount: "14.9485" }),
      monthRow({ marketplace_name: "Amazon.de", currency: "EUR" }),
    ],
    requests,
  );
  const rows = await client.fetchReviewMonths("access", { year: 2026 });
  const params = requests[0].searchParams;
  assert.equal(requests[0].pathname, "/rest/v1/rpc/financial_review_months");
  assert.deepEqual(
    [...params.keys()].filter((key) => key.startsWith("p_")),
    ["p_year"],
  );
  assert.equal(params.get("p_year"), "2026");
  assert.equal(params.get("select"), params.get("select").split(",").sort().join(","));
  assert.deepEqual(rows[0], {
    month: "2026-04",
    marketplace: "Amazon.com",
    measure: "DIFFERENCE",
    reason: "ROUNDING",
    selboxGroup: null,
    baseAmount: "-0.0015",
    taxAmount: "0",
    count: 3,
  });
  assert.equal(rows[1].baseAmount, "14.9485");
  assert.deepEqual([rows[2].marketplace, rows[2].baseAmount], ["Amazon.de", "-0.0015"]);
});

test("a months row outside the marketplace currency, the known codes or the year is rejected", async () => {
  for (const [overrides, message] of [
    [{ currency: "EUR" }, /returned EUR for Amazon.com, which charges in USD/],
    [{ marketplace_name: "Amazon.de" }, /returned USD for Amazon.de, which charges in EUR/],
    [{ marketplace_name: "Amazon.zz" }, /unknown marketplace: Amazon.zz/],
    [{ marketplace_name: null }, /unknown marketplace: null/],
    [{ reason: "SUBSCRIPTION" }, /Unknown difference reason/],
    [{ measure: "SELBOX", reason: null, selbox_group: "SUBSCRIPTION" }, /Unknown SelBox group/],
    [{ measure: "FINANCES" }, /reason or group for FINANCES/],
    [{ measure: "MISSING_FEE" }, /Unknown review measure/],
    [{ month: "2025-12-01" }, /outside 2026/],
    [{ amount_count: "-1" }, /invalid record count/],
  ]) {
    const client = csvClient(() => [monthRow(overrides)]);
    await assert.rejects(client.fetchReviewMonths("access", { year: 2026 }), message);
  }
});

test("a records page names its outcome, month, reasons and exact offset", async () => {
  const requests = [];
  const record = {
    source: "FINANCES",
    seller_namespace: "test-seller",
    amazon_scope: "NA",
    source_row_id: ROW_ID,
    source_version_id: ROW_ID,
    marketplace_name: "Amazon.com",
    currency: "USD",
    posted_date: "2026-04-09",
    outcome: "DIFFERENCE",
    reason: "NO_ID_ON_CHARGE",
    skus: '["SKU-A","SKU-B"]',
    base_amount: "-0.0002",
    tax_amount: "0",
  };
  const filters = {
    outcome: "DIFFERENCE",
    marketplace: "Amazon.com",
    month: "2026-04",
    reasons: ["NO_ID_ON_CHARGE", "ROUNDING"],
    selboxGroups: [],
  };
  const client = csvClient(() => [record], requests);
  const rows = await client.fetchFinancialOutcomes("access", filters, 1);
  const params = requests[0].searchParams;
  assert.deepEqual(Object.fromEntries([...params].filter(([key]) => key.startsWith("p_"))), {
    p_outcome: "DIFFERENCE",
    p_month: "2026-04-01",
    p_marketplace: "Amazon.com",
    p_limit: "50",
    p_offset: "50",
    p_reasons: "{NO_ID_ON_CHARGE,ROUNDING}",
  });
  assert.equal(params.get("order"), null);
  const selected = params.get("select").split(",");
  assert.deepEqual(selected, [...selected].sort());
  assert.equal(rows[0].seller_namespace, "test-seller");
  assert.equal(rows[0].amazon_scope, "NA");
  assert.equal(rows[0].sku, "SKU-A, SKU-B");

  for (const [overrides, message] of [
    [{ reason: "NOT_IN_LEDGER" }, /another reason/],
    [{ posted_date: "2026-05-01" }, /outside the selected month/],
    [{ currency: "CAD" }, /which charges in USD/],
    [{ source_row_id: null }, /without its source/],
    [{ source: "SETTLEMENT" }, /Unknown record source: SETTLEMENT/],
    [{ source: null }, /Unknown record source/],
    // A balancing entry has the source FINANCES; the earlier code KEY is no source.
    [{ source: "KEY" }, /Unknown record source: KEY/],
  ]) {
    const invalid = csvClient(() => [{ ...record, ...overrides }]);
    await assert.rejects(invalid.fetchFinancialOutcomes("access", filters, 0), message);
  }
  // None chosen is every reason or group, sent as no list; a code of the other outcome or
  // outside the vocabulary never reaches the database.
  const all = [];
  await csvClient(() => [], all).fetchFinancialOutcomes("access", { ...filters, reasons: [] }, 0);
  assert.equal(all[0].searchParams.has("p_reasons"), false);
  assert.equal(all[0].searchParams.has("p_selbox_groups"), false);
  const groups = [];
  await csvClient(() => [], groups).fetchFinancialOutcomes(
    "access",
    {
      ...filters,
      outcome: "SELBOX",
      reasons: [],
      selboxGroups: ["ACCOUNT_FEE", "TAX_RECLASSIFICATION"],
    },
    0,
  );
  assert.equal(groups[0].searchParams.get("p_selbox_groups"), "{ACCOUNT_FEE,TAX_RECLASSIFICATION}");
  for (const invalid of [
    { ...filters, outcome: "SELBOX" },
    { ...filters, reasons: ["ROUNDING}"] },
    { ...filters, selboxGroups: ["ACCOUNT_FEE"] },
  ])
    await assert.rejects(
      csvClient(() => assert.fail("must not be sent")).fetchFinancialOutcomes("access", invalid, 0),
    );
});

test("every marketplace has exactly one currency", () => {
  for (const marketplace of marketplaces)
    assert.match(marketplaceCurrency(marketplace), /^[A-Z]{3}$/);
  assert.deepEqual(["Amazon.com", "Amazon.de", "Amazon.co.jp"].map(marketplaceCurrency), [
    "USD",
    "EUR",
    "JPY",
  ]);
  assert.throws(() => marketplaceCurrency("Amazon.invalid"), /No currency/);
});

test("the review view keeps constant options; a month needs its marketplace", () => {
  const closed = {
    year: 2026,
    reasons: [],
    marketplace: null,
    panel: false,
    month: "",
    selboxGroups: [],
  };
  assert.deepEqual(decodeFinancialReviewView(null, NOW), closed);
  const month = {
    marketplace: "Amazon.de",
    year: "2025",
    month: "2025-04",
    reasons: ["ROUNDING", "NO_ASSIGNMENT"],
    selboxGroups: ["TAX_RECLASSIFICATION", "ACCOUNT_FEE"],
  };
  // A month opened from a count, and the same month opened from the marketplace's panel. The
  // codes keep their constant order.
  for (const panel of [false, true])
    assert.deepEqual(decodeFinancialReviewView({ ...month, panel }, NOW), {
      year: 2025,
      reasons: ["NO_ASSIGNMENT", "ROUNDING"],
      marketplace: "Amazon.de",
      panel,
      month: "2025-04",
      selboxGroups: ["ACCOUNT_FEE", "TAX_RECLASSIFICATION"],
    });
  assert.deepEqual(decodeFinancialReviewView({ marketplace: "Amazon.de", panel: true }, NOW), {
    ...closed,
    marketplace: "Amazon.de",
    panel: true,
  });
  // Nothing to open: a marketplace without its panel or a month, or a month without a marketplace.
  for (const value of [
    { marketplace: "Amazon.de" },
    { marketplace: "Amazon.de", panel: "yes" },
    { marketplace: "Amazon.zz", panel: true, month: "2026-04" },
    { panel: true, month: "2026-04", selboxGroups: ["ACCOUNT_FEE"] },
    { marketplace: "Amazon.de", year: 2031, month: "2025-04", selboxGroups: ["ACCOUNT_FEE"] },
  ])
    assert.deepEqual(decodeFinancialReviewView(value, NOW), closed);
  assert.equal(decodeFinancialReviewView({ year: FIRST_REVIEW_YEAR - 1 }, NOW).year, 2026);
  // The Reason filter is the tab's and stays without a month; groups need the month.
  assert.deepEqual(decodeFinancialReviewView({ reasons: ["ROUNDING"] }, NOW).reasons, ["ROUNDING"]);
  const unknown = {
    marketplace: "Amazon.de",
    month: "2026-04",
    reasons: ["SUBSCRIPTION", "ROUNDING", 3],
    selboxGroups: "ACCOUNT_FEE",
  };
  assert.deepEqual(decodeFinancialReviewView(unknown, NOW).reasons, ["ROUNDING"]);
  assert.deepEqual(decodeFinancialReviewView(unknown, NOW).selboxGroups, []);
  assert.deepEqual(reviewYears(NOW), [2026, 2025, 2024]);
  assert.deepEqual([reviewMonthCount(2025, NOW), reviewMonthCount(2026, NOW)], [12, 11]);
  assert.deepEqual(reviewMonths(2026, NOW).slice(-2), ["2026-10", "2026-11"]);
  assert.equal(reviewMonths(2025, NOW).length, 12);
});

const REVIEWER = { user_id: "reviewer", access_role: "administrator", company_id: null };

function reviewLocation(view) {
  return workspaceLocation(
    new URL("https://example.test/"),
    REVIEWER,
    new Map([
      ["tab", "financial-review"],
      ["financial-review:view", view],
    ]),
  );
}

test("a marketplace panel and a month opened from it round trip through the URL", () => {
  const year = new Date().getUTCFullYear();
  const view = {
    year,
    reasons: ["NO_ASSIGNMENT", "NOT_IN_LEDGER"],
    marketplace: "Amazon.de",
    panel: true,
    month: `${String(year)}-01`,
    selboxGroups: ["ACCOUNT_FEE", "BALANCE_MOVEMENT"],
  };
  const url = reviewLocation(view);
  assert.deepEqual(
    [...url.searchParams],
    [
      ["tab", "financial-review"],
      ["marketplace", "Amazon.de"],
      ["year", String(year)],
      ["row", view.month],
      ["reason", "NO_ASSIGNMENT"],
      ["reason", "NOT_IN_LEDGER"],
      ["group", "ACCOUNT_FEE"],
      ["group", "BALANCE_MOVEMENT"],
    ],
  );
  assert.deepEqual(locationPreference(url, REVIEWER, "financial-review:view", null), view);
  const panel = { ...view, month: "", reasons: [], selboxGroups: [] };
  const panelUrl = reviewLocation(panel);
  assert.deepEqual(Object.fromEntries(panelUrl.searchParams), {
    tab: "financial-review",
    marketplace: "Amazon.de",
    year: String(year),
  });
  assert.deepEqual(locationPreference(panelUrl, REVIEWER, "financial-review:view", null), panel);
});

test("a month opened from a count names its marketplace in `in`; nothing open is the year", () => {
  const year = new Date().getUTCFullYear();
  const open = {
    year,
    reasons: ["ROUNDING"],
    marketplace: "Amazon.de",
    panel: false,
    month: `${String(year)}-01`,
    selboxGroups: [],
  };
  const url = reviewLocation(open);
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    tab: "financial-review",
    year: String(year),
    row: open.month,
    reason: "ROUNDING",
    in: "Amazon.de",
  });
  assert.deepEqual(locationPreference(url, REVIEWER, "financial-review:view", null), open);
  // The Reason filter stays with nothing open.
  const closed = reviewLocation({ ...open, marketplace: null, month: "" });
  assert.deepEqual(Object.fromEntries(closed.searchParams), {
    tab: "financial-review",
    year: String(year),
    reason: "ROUNDING",
  });
  // With `marketplace` the month is the panel's, whatever `in` names.
  const linked = new URL(
    `https://example.test/?tab=financial-review&marketplace=Amazon.fr&in=Amazon.de&year=${String(year)}`,
  );
  const decoded = locationPreference(linked, REVIEWER, "financial-review:view", null);
  assert.deepEqual([decoded.panel, decoded.marketplace], [true, "Amazon.fr"]);
  // Another tab's location drops `in` with the other review parameters.
  const elsewhere = workspaceLocation(url, REVIEWER, new Map([["tab", "payouts"]]));
  assert.equal(elsewhere.searchParams.has("in"), false);
});

test("the year balances month by month and accumulates the difference including tax", () => {
  const review = buildReviewYear(
    [
      measure("2026-01", "FINANCES", "-10", "-1", null, 4),
      measure("2026-01", "COMPANY", "-8", "-0.8", null, 2),
      measure("2026-01", "DIFFERENCE", "-2.5", "-0.2", "NOT_IN_LEDGER"),
      measure("2026-01", "DIFFERENCE", "0.5", "0", "NO_ASSIGNMENT"),
      measure("2026-03", "FINANCES", "3", "0"),
      measure("2026-03", "SELBOX", "3", "0", "ACCOUNT_FEE"),
    ],
    SCOPE,
  );
  assert.deepEqual(
    review.months.map(({ month }) => month),
    ["2026-01", "2026-03"],
  );
  const [january] = review.months;
  assert.deepEqual(january.totals.finances, { amount: "-11", tax: "-1" });
  assert.deepEqual(january.totals.difference, { amount: "-2.2", tax: "-0.2" });
  assert.deepEqual(
    january.reasons.map(({ code, amount, count }) => [code, amount, count]),
    [
      ["NO_ASSIGNMENT", "0.5", 1],
      ["NOT_IN_LEDGER", "-2.7", 1],
    ],
  );
  assert.deepEqual(
    review.months.map(({ runningDifference }) => runningDifference),
    ["-2.2", "-2.2"],
  );
  assert.deepEqual(review.totals.selbox, { amount: "3", tax: "0" });
  assert.deepEqual(
    legendReasons(review.reasons).map(({ code }) => code),
    ["NOT_IN_LEDGER", "NO_ASSIGNMENT"],
  );
});

test("a month whose outcomes differ from Finances fails, for base and for tax", () => {
  const rows = [
    measure("2026-04", "FINANCES", "-10", "-1"),
    measure("2026-04", "COMPANY", "-10", "-1"),
  ];
  assert.doesNotThrow(() => buildReviewYear(rows, SCOPE));
  assert.throws(
    () =>
      buildReviewYear(
        [...rows, measure("2026-04", "DIFFERENCE", "-0.0001", "0", "ROUNDING")],
        SCOPE,
      ),
    /April 2026 does not add up: Finances base -10.00 USD, but .* -10.0001 USD/,
  );
  assert.throws(
    () => buildReviewYear([rows[0], measure("2026-04", "COMPANY", "-10", "-0.99")], SCOPE),
    /Finances tax -1.00 USD/,
  );
  assert.throws(() => buildReviewYear([...rows, rows[1]], SCOPE), /repeated a monthly measure/);
});

test("reasons stack up and down from zero and the chart leaves inactive months as gaps", () => {
  const segments = stackReasons(
    [
      { code: "NO_ASSIGNMENT", amount: "2", tax: "0", count: 1 },
      { code: "ROUNDING", amount: "-3", tax: "0", count: 1 },
      { code: "NOT_IN_LEDGER", amount: "1", tax: "0", count: 1 },
    ],
    "0",
  );
  assert.deepEqual(
    segments.map(({ start, end }) => [start, end]),
    [
      ["0", "2"],
      ["0", "-3"],
      ["2", "3"],
    ],
  );
  assert.throws(
    () => stackReasons([{ code: "ROUNDING", amount: "1", tax: "0", count: 1 }], "2"),
    /differ from the monthly difference/,
  );
  const review = buildReviewYear(
    [
      measure("2026-02", "FINANCES", "-3"),
      measure("2026-02", "DIFFERENCE", "-3", "0", "ROUNDING"),
      measure("2026-04", "FINANCES", "1"),
      measure("2026-04", "DIFFERENCE", "1", "0", "CHARGED_IN_ANOTHER_MONTH"),
    ],
    SCOPE,
  );
  const chart = projectDifferenceChart(review, 5);
  assert.deepEqual(
    chart.points.map((point) => point?.month ?? null),
    [null, "2026-02", null, "2026-04", null],
  );
  assert.deepEqual(chart.reasons, ["ROUNDING", "CHARGED_IN_ANOTHER_MONTH"]);
  const [february, april] = [chart.points[1], chart.points[3]];
  assert.equal(february.segments[0].top, chart.zero);
  assert.ok(Math.abs(april.segments[0].top + april.segments[0].height - chart.zero) < 1e-9);
  assert.deepEqual([february.runningDifference, april.runningDifference], ["-3", "-2"]);
  assert.equal(chart.lines.length, 2, "an inactive month breaks the running line");
  const balanced = buildReviewYear(
    [measure("2026-01", "FINANCES", "5"), measure("2026-01", "COMPANY", "5")],
    SCOPE,
  );
  assert.equal(projectDifferenceChart(balanced, 12), null);
});

test("a reason that nets to zero over the year still charts its months", () => {
  // Charged in another month: the charge's month and the report's month balance each other.
  const review = buildReviewYear(
    [
      measure("2026-01", "FINANCES", "0"),
      measure("2026-01", "COMPANY", "-5"),
      measure("2026-01", "DIFFERENCE", "5", "0", "CHARGED_IN_ANOTHER_MONTH"),
      measure("2026-02", "FINANCES", "0"),
      measure("2026-02", "COMPANY", "5"),
      measure("2026-02", "DIFFERENCE", "-5", "0", "CHARGED_IN_ANOTHER_MONTH"),
    ],
    SCOPE,
  );
  assert.deepEqual(
    review.reasons.map(({ code, amount }) => [code, amount]),
    [["CHARGED_IN_ANOTHER_MONTH", "0"]],
  );
  const chart = projectDifferenceChart(review, 2);
  assert.ok(chart, "the chart is empty only when every month is zero");
  assert.deepEqual(
    chart.points.map((point) => [point.difference, point.segments.length]),
    [
      ["5", 1],
      ["-5", 1],
    ],
  );
  const zero = buildReviewYear(
    [measure("2026-01", "FINANCES", "0"), measure("2026-01", "DIFFERENCE", "0", "0", "ROUNDING")],
    SCOPE,
  );
  assert.equal(projectDifferenceChart(zero, 1), null);
});

test("a month keeps only the groups it has; no month closes the drawer", () => {
  const review = buildReviewYear(
    [
      measure("2026-01", "FINANCES", "-3"),
      measure("2026-01", "SELBOX", "-1", "0", "ACCOUNT_FEE"),
      measure("2026-01", "DIFFERENCE", "-2", "0", "ROUNDING"),
      measure("2026-02", "FINANCES", "-2"),
      measure("2026-02", "DIFFERENCE", "-2", "0", "NO_ASSIGNMENT"),
    ],
    SCOPE,
  );
  const [january, february] = review.months;
  const selection = { month: "2026-01", selboxGroups: ["ACCOUNT_FEE", "BALANCE_MOVEMENT"] };
  assert.deepEqual(selectionFor(january, selection), {
    month: "2026-01",
    selboxGroups: ["ACCOUNT_FEE"],
  });
  assert.deepEqual(selectionFor(february, selection), { month: "2026-02", selboxGroups: [] });
  assert.deepEqual(selectionFor(undefined, selection), CLOSED_REVIEW_MONTH);
});

test("a year lists each active marketplace, differences first, with counts per month", () => {
  const years = buildReviewYears(
    [
      measure("2026-01", "FINANCES", "-3", "0", null, 3, "Amazon.de"),
      measure("2026-01", "DIFFERENCE", "-3", "0", "NO_ASSIGNMENT", 3, "Amazon.de"),
      measure("2026-02", "FINANCES", "-1", "0", null, 1, "Amazon.ca"),
      measure("2026-02", "DIFFERENCE", "-1", "0", "ROUNDING", 1, "Amazon.ca"),
      measure("2026-03", "FINANCES", "5", "0", null, 2, "Amazon.ca"),
      measure("2026-03", "DIFFERENCE", "2", "0", "ROUNDING", 1, "Amazon.ca"),
      measure("2026-03", "DIFFERENCE", "3", "0", "NOT_IN_LEDGER", 1, "Amazon.ca"),
      // Without differences: after the others, by name.
      measure("2026-01", "FINANCES", "7", "0"),
      measure("2026-01", "COMPANY", "7", "0"),
      measure("2026-01", "FINANCES", "2", "0", null, 1, "Amazon.co.uk"),
      measure("2026-01", "SELBOX", "2", "0", "ACCOUNT_FEE", 1, "Amazon.co.uk"),
    ],
    2026,
  );
  assert.deepEqual(
    years.marketplaces.map(({ marketplace, currency, differenceCount }) => [
      marketplace,
      currency,
      differenceCount,
    ]),
    [
      ["Amazon.ca", "CAD", 3],
      ["Amazon.de", "EUR", 3],
      ["Amazon.co.uk", "GBP", 0],
      ["Amazon.com", "USD", 0],
    ],
  );
  const canada = years.marketplaces[0];
  assert.deepEqual(
    canada.months.map(({ month, differenceCount }) => [month, differenceCount]),
    [
      ["2026-02", 1],
      ["2026-03", 2],
    ],
  );
  assert.deepEqual(canada.totals.difference, { amount: "4", tax: "0" });
  assert.deepEqual(buildReviewYears([], 2026), { year: 2026, marketplaces: [] });
});

test("the Reason filter narrows counts, Differences and order; Finances and zeros stay", () => {
  const years = buildReviewYears(
    [
      measure("2026-01", "FINANCES", "-3", "-0.3", null, 3, "Amazon.de"),
      measure("2026-01", "DIFFERENCE", "-3", "-0.3", "NO_ASSIGNMENT", 3, "Amazon.de"),
      measure("2026-02", "FINANCES", "-1", "0", null, 1, "Amazon.ca"),
      measure("2026-02", "DIFFERENCE", "-1", "0", "ROUNDING", 1, "Amazon.ca"),
      measure("2026-03", "FINANCES", "5", "0.5", null, 4, "Amazon.ca"),
      measure("2026-03", "DIFFERENCE", "2", "0", "ROUNDING", 2, "Amazon.ca"),
      measure("2026-03", "DIFFERENCE", "3", "0.5", "NOT_IN_LEDGER", 2, "Amazon.ca"),
    ],
    2026,
  );
  assert.equal(reviewYearsFor(years, []), years);
  const summary = (filtered) =>
    filtered.marketplaces.map((review) => [
      review.marketplace,
      review.differenceCount,
      review.totals.difference,
      review.totals.finances,
      review.months.map(({ month, differenceCount, totals, runningDifference }) => [
        month,
        differenceCount,
        totals.difference.amount,
        runningDifference,
      ]),
    ]);
  // Canada leads with every reason; under No assignment alone Germany leads and Canada stays,
  // with zeros, while Finances keep every amount.
  assert.deepEqual(
    summary(years).map(([marketplace]) => marketplace),
    ["Amazon.ca", "Amazon.de"],
  );
  assert.deepEqual(summary(reviewYearsFor(years, ["NO_ASSIGNMENT"])), [
    [
      "Amazon.de",
      3,
      { amount: "-3.3", tax: "-0.3" },
      { amount: "-3.3", tax: "-0.3" },
      [["2026-01", 3, "-3.3", "-3.3"]],
    ],
    [
      "Amazon.ca",
      0,
      { amount: "0", tax: "0" },
      { amount: "4.5", tax: "0.5" },
      [
        ["2026-02", 0, "0", "0"],
        ["2026-03", 0, "0", "0"],
      ],
    ],
  ]);
  // Two reasons add up month by month.
  const two = reviewYearsFor(years, ["ROUNDING", "NOT_IN_LEDGER"]);
  assert.deepEqual(summary(two)[0], [
    "Amazon.ca",
    5,
    { amount: "4.5", tax: "0.5" },
    { amount: "4.5", tax: "0.5" },
    [
      ["2026-02", 1, "-1", "-1"],
      ["2026-03", 4, "5.5", "4.5"],
    ],
  ]);
  assert.deepEqual(
    two.marketplaces[0].reasons.map(({ code }) => code),
    ["ROUNDING", "NOT_IN_LEDGER"],
  );
});

test("each marketplace balances on its own and names itself when it does not", () => {
  const balanced = [
    measure("2026-04", "FINANCES", "-10", "0"),
    measure("2026-04", "COMPANY", "-10", "0"),
  ];
  // Amazon.de alone does not add up, although every month adds up across marketplaces.
  const rows = [
    ...balanced,
    measure("2026-04", "FINANCES", "-1", "0", null, 1, "Amazon.de"),
    measure("2026-04", "COMPANY", "1", "0", null, 1, "Amazon.de"),
    measure("2026-04", "DIFFERENCE", "-2", "0", "ROUNDING", 1),
  ];
  assert.throws(() => buildReviewYears(rows, 2026), /Amazon.com, April 2026 does not add up/);
  // The same measure in two marketplaces is not repeated.
  assert.doesNotThrow(() =>
    buildReviewYears(
      [...balanced, ...balanced.map((row) => ({ ...row, marketplace: "Amazon.ca" }))],
      2026,
    ),
  );
});

test("the panel's chart counts the chosen reasons only; the cards and months stay whole", () => {
  const review = buildReviewYear(
    [
      measure("2026-01", "FINANCES", "-6"),
      measure("2026-01", "DIFFERENCE", "-4", "0", "NO_ASSIGNMENT", 2),
      measure("2026-01", "DIFFERENCE", "-2", "0", "ROUNDING"),
      measure("2026-02", "FINANCES", "3"),
      measure("2026-02", "DIFFERENCE", "3", "0", "NOT_IN_LEDGER"),
    ],
    SCOPE,
  );
  const reasonsOf = (chart) =>
    chart.points.map((point) => point && point.segments.map(({ reason }) => reason));
  const one = reviewYearFor(review, ["NO_ASSIGNMENT"]);
  assert.equal(reviewYearFor(review, []), review);
  assert.deepEqual(one.totals.finances, review.totals.finances);
  const oneChart = projectDifferenceChart(one, 2);
  assert.deepEqual(oneChart.reasons, ["NO_ASSIGNMENT"]);
  assert.deepEqual(reasonsOf(oneChart), [["NO_ASSIGNMENT"], []]);
  assert.deepEqual(
    oneChart.points.map((point) => point.runningDifference),
    ["-4", "-4"],
  );
  const two = projectDifferenceChart(reviewYearFor(review, ["ROUNDING", "NOT_IN_LEDGER"]), 2);
  assert.deepEqual(two.reasons, ["ROUNDING", "NOT_IN_LEDGER"]);
  assert.deepEqual(reasonsOf(two), [["ROUNDING"], ["NOT_IN_LEDGER"]]);
  assert.deepEqual(
    two.points.map((point) => [point.difference, point.runningDifference]),
    [
      ["-2", "-2"],
      ["3", "1"],
    ],
  );
  // A year without the chosen reasons keeps the empty frame.
  assert.equal(projectDifferenceChart(reviewYearFor(review, ["TOTALS_DIFFER"]), 2), null);
});
