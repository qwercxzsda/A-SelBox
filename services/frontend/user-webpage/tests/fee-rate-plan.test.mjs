import assert from "node:assert/strict";
import test from "node:test";
import {
  FEE_RATE_SKIPS,
  planRateChange,
  skuScopeContext,
  rateChangeMarketplaces,
  skuSkipReason,
} from "../src/fee-rate-plan.ts";
import { splitFeePeriod } from "../src/sku-rate-change.ts";

const period = (marketplace, rate, from, to = null) => ({
  marketplace_name: marketplace,
  valid_from: from,
  valid_to: to,
  fee_rate_percent: rate,
});
const item = (sku, periods, overrides = {}) => ({
  sku,
  key_id: `key-${sku}`,
  company_id: "company-a",
  assignment_version_id: `version-${sku}`,
  periods,
  requirements: [],
  issues: [],
  ...overrides,
});
const state = (overrides = {}) => ({
  sku: null,
  marketplaces: ["Amazon.com", "Amazon.co.uk"],
  effectiveDate: "2027-01-01",
  feeRatePercent: "12",
  visited: [],
  ...overrides,
});
const source = (items, overrides = {}) => ({
  items,
  savedItems: items,
  drafts: [],
  issueSkus: new Set(),
  unfinishedSkus: new Set(),
  ...overrides,
});
const reasons = (plan) =>
  plan.rows.map((row) => [row.sku, row.marketplace, row.newRate, row.skipReason]);

test("each SKU has a row per chosen marketplace it has periods in; changing rows come first", () => {
  const items = [
    item("A", [period("Amazon.com", "12", "2026-01-01")]),
    item("B", [
      period("Amazon.com", "10", "2026-01-01"),
      period("Amazon.co.uk", "10", "2027-02-01"),
    ]),
    item("C", [period("Amazon.co.uk", "10.000", "2026-01-01")]),
  ];
  const plan = planRateChange(source(items), state());
  assert.deepEqual(plan.available, ["Amazon.co.uk", "Amazon.com"]);
  assert.deepEqual(reasons(plan), [
    ["B", "Amazon.com", "12", null],
    ["C", "Amazon.co.uk", "12", null],
    ["A", "Amazon.com", null, FEE_RATE_SKIPS.sameRate],
    ["B", "Amazon.co.uk", null, FEE_RATE_SKIPS.noPeriod],
  ]);
  assert.deepEqual(
    plan.changes.map((change) => change.sku),
    ["B", "C"],
  );
});

test("one SKU in scope plans like many; a single marketplace is always chosen", () => {
  const one = [item("S1", [period("Amazon.com", "10", "2026-01-01")])];
  const plan = planRateChange(source(one), state({ sku: "S1", marketplaces: [] }));
  assert.deepEqual(plan.marketplaces, ["Amazon.com"]);
  assert.deepEqual(reasons(plan), [["S1", "Amazon.com", "12", null]]);
  assert.equal(plan.changes.length, 1);
});

test("a changing row carries the end of the period it splits", () => {
  const items = [
    item("S1", [
      period("Amazon.com", "10", "2026-01-01", "2027-06-01"),
      period("Amazon.co.uk", "10", "2026-01-01"),
    ]),
  ];
  const plan = planRateChange(source(items), state());
  assert.deepEqual(
    plan.rows.map((row) => [row.marketplace, row.currentRate, row.newRate, row.validTo]),
    [
      ["Amazon.co.uk", "10", "12", null],
      ["Amazon.com", "10", "12", "2027-06-01"],
    ],
  );
});

test("the same rate is not a change and splits nothing", () => {
  const items = [item("S1", [period("Amazon.com", "12.000000", "2026-01-01")])];
  const plan = planRateChange(source(items), state());
  assert.deepEqual(reasons(plan), [["S1", "Amazon.com", null, FEE_RATE_SKIPS.sameRate]]);
  assert.equal(plan.rows[0].currentRate, "12.000000");
  assert.deepEqual(plan.changes, []);
});

test("the date picks the period: a date in a later period changes that one exactly", () => {
  const periods = [
    period("Amazon.com", "5.5", "2026-01-01", "2026-07-01"),
    period("Amazon.com", "7", "2026-07-01"),
    period("Amazon.co.uk", "7", "2026-01-01"),
  ];
  const plan = planRateChange(
    source([item("S1", periods)]),
    state({ effectiveDate: "2026-09-01", feeRatePercent: "6.123456" }),
  );
  const expected = splitFeePeriod(
    splitFeePeriod(periods, 2, "2026-09-01", "6.123456"),
    1,
    "2026-09-01",
    "6.123456",
  );
  assert.deepEqual(plan.changes, [
    { sku: "S1", company_id: "company-a", expected_version_id: "version-S1", periods: expected },
  ]);
  assert.deepEqual(
    plan.rows.map((row) => [row.marketplace, row.currentRate]),
    [
      ["Amazon.co.uk", "7"],
      ["Amazon.com", "7"],
    ],
  );
  // The input is never mutated.
  assert.equal(periods.length, 3);
});

test("unticked or unknown marketplaces have no rows", () => {
  const items = [
    item("S1", [period("Amazon.com", "10", "2026-01-01"), period("Amazon.de", "10", "2026-01-01")]),
  ];
  assert.deepEqual(
    planRateChange(source(items), state({ marketplaces: ["Amazon.de", "Amazon.fr"] })).rows.map(
      (row) => row.marketplace,
    ),
    ["Amazon.de"],
  );
  assert.deepEqual(planRateChange(source(items), state({ marketplaces: [] })).rows, []);
  assert.deepEqual(rateChangeMarketplaces(items), ["Amazon.com", "Amazon.de"]);
});

test("a staged draft is changed on top of the draft and says so", () => {
  const saved = item("S1", [period("Amazon.com", "10", "2026-01-01")]);
  const draft = {
    sku: "S1",
    company_id: "company-b",
    expected_version_id: "version-S1",
    periods: [period("Amazon.com", "11", "2026-01-01")],
  };
  const effective = { ...saved, company_id: "company-b", periods: draft.periods };
  const plan = planRateChange(
    source([effective], { savedItems: [saved], drafts: [draft] }),
    state({ marketplaces: ["Amazon.com"] }),
  );
  assert.equal(plan.rows[0].hasDraft, true);
  assert.equal(plan.rows[0].currentRate, "11");
  assert.deepEqual(plan.changes[0], {
    ...draft,
    periods: [
      period("Amazon.com", "11", "2026-01-01", "2027-01-01"),
      period("Amazon.com", "12", "2027-01-01"),
    ],
  });
});

test("SKUs with errors, setup issues or an unfinished edit have one row with the reason", () => {
  const items = ["D", "N", "U"].map((sku) =>
    item(sku, [period("Amazon.com", "10", "2026-01-01"), period("Amazon.de", "10", "2026-01-01")]),
  );
  const draft = {
    sku: "D",
    company_id: null,
    expected_version_id: "version-D",
    periods: items[0].periods,
  };
  const blocked = source(items, {
    drafts: [draft],
    issueSkus: new Set(["D", "N"]),
    unfinishedSkus: new Set(["U"]),
  });
  const plan = planRateChange(blocked, state({ marketplaces: ["Amazon.com", "Amazon.de"] }));
  assert.deepEqual(reasons(plan), [
    ["D", null, null, FEE_RATE_SKIPS.draftErrors],
    ["N", null, null, FEE_RATE_SKIPS.needsSetup],
    ["U", null, null, FEE_RATE_SKIPS.unfinished],
  ]);
  assert.deepEqual(plan.changes, []);
  assert.deepEqual(
    ["D", "N", "U", "other"].map((sku) => skuSkipReason(sku, blocked)),
    [FEE_RATE_SKIPS.draftErrors, FEE_RATE_SKIPS.needsSetup, FEE_RATE_SKIPS.unfinished, null],
  );
});

test("invalid fields change nothing; a valid date alone already shows the current rates", () => {
  const items = [item("S1", [period("Amazon.com", "10", "2026-01-01")])];
  const noDate = planRateChange(source(items), state({ effectiveDate: "2027-02-30" }));
  assert.ok(noDate.errors.effectiveDate);
  assert.deepEqual(
    noDate.rows.map((row) => [row.currentRate, row.newRate, row.skipReason]),
    [[null, null, null]],
  );
  const noRate = planRateChange(source(items), state({ feeRatePercent: "100.5" }));
  assert.ok(noRate.errors.feeRatePercent);
  assert.deepEqual(
    noRate.rows.map((row) => [row.currentRate, row.newRate, row.skipReason]),
    [["10", null, null]],
  );
  assert.deepEqual(noRate.changes, []);
});

test("a SKU without periods in the chosen marketplaces has one row; none at all is not a change", () => {
  const items = [item("E", []), item("F", [period("Amazon.de", "10", "2026-01-01")])];
  const plan = planRateChange(source(items), state({ marketplaces: ["Amazon.de"] }));
  assert.deepEqual(reasons(plan), [
    ["F", "Amazon.de", "12", null],
    ["E", null, null, FEE_RATE_SKIPS.noPeriod],
  ]);
  const none = planRateChange(source([items[0]]), state());
  assert.deepEqual(none.marketplaces, []);
  assert.deepEqual(reasons(none), [["E", null, null, FEE_RATE_SKIPS.noPeriod]]);
  assert.deepEqual(none.changes, []);
  const noDate = planRateChange(source([items[0]]), state({ effectiveDate: "" }));
  assert.deepEqual(reasons(noDate), [["E", null, null, null]]);
});

test("spaces around the rate are ignored and never staged", () => {
  const items = [item("S1", [period("Amazon.com", "10", "2026-01-01")])];
  const plan = planRateChange(source(items), state({ feeRatePercent: " 12.5 " }));
  assert.equal(plan.errors.feeRatePercent, undefined);
  assert.equal(plan.rows[0].newRate, "12.5");
  assert.equal(plan.changes[0].periods[1].fee_rate_percent, "12.5");
});

test("the context names one SKU, or the count, and the company when there is one", () => {
  const companies = new Map([
    ["company-a", "Alpha"],
    ["company-b", "Beta"],
  ]);
  const a = item("S1", []);
  const b = item("S2", [], { company_id: "company-b" });
  assert.equal(skuScopeContext([a], companies), "S1 · Alpha");
  assert.equal(skuScopeContext([a, item("S3", [])], companies), "2 SKUs · Alpha");
  assert.equal(skuScopeContext([a, b], companies), "2 SKUs");
});
