import assert from "node:assert/strict";
import test from "node:test";
import { planRateBatch, rateBatchMarketplaces, RATE_BATCH_SKIPS } from "../src/fee-rate-batch.ts";
import { planFeeRateChange } from "../src/sku-rate-change.ts";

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
const batch = (overrides = {}) => ({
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

test("each checked SKU and chosen marketplace has a row; changing rows come first", () => {
  const items = [
    item("A", [period("Amazon.com", "12", "2026-01-01")]),
    item("B", [
      period("Amazon.com", "10", "2026-01-01"),
      period("Amazon.co.uk", "10", "2027-02-01"),
    ]),
    item("C", [period("Amazon.co.uk", "10.000", "2026-01-01")]),
  ];
  const plan = planRateBatch(source(items), batch());
  assert.deepEqual(plan.marketplaces, ["Amazon.co.uk", "Amazon.com"]);
  assert.deepEqual(reasons(plan), [
    ["B", "Amazon.com", "12", null],
    ["C", "Amazon.co.uk", "12", null],
    ["A", "Amazon.co.uk", null, RATE_BATCH_SKIPS.noPeriod],
    ["A", "Amazon.com", null, "Already 12%"],
    ["B", "Amazon.co.uk", null, RATE_BATCH_SKIPS.noPeriod],
    ["C", "Amazon.com", null, RATE_BATCH_SKIPS.noPeriod],
  ]);
  assert.deepEqual(
    plan.changes.map((change) => change.sku),
    ["B", "C"],
  );
});

test("a changed row is exactly the single rate change of the period that contains the date", () => {
  const periods = [
    period("Amazon.com", "5.5", "2026-01-01", "2026-07-01"),
    period("Amazon.com", "7", "2026-07-01"),
    period("Amazon.co.uk", "7", "2026-01-01"),
  ];
  const plan = planRateBatch(
    source([item("S1", periods)]),
    batch({ effectiveDate: "2026-03-01", feeRatePercent: "6.123456" }),
  );
  let expected = planFeeRateChange(periods, {
    periodIndex: 2,
    effectiveDate: "2026-03-01",
    feeRatePercent: "6.123456",
  }).plan.periods;
  expected = planFeeRateChange(expected, {
    periodIndex: 0,
    effectiveDate: "2026-03-01",
    feeRatePercent: "6.123456",
  }).plan.periods;
  assert.deepEqual(plan.changes, [
    { sku: "S1", company_id: "company-a", expected_version_id: "version-S1", periods: expected },
  ]);
  assert.deepEqual(
    plan.rows.map((row) => [row.marketplace, row.currentRate]),
    [
      ["Amazon.co.uk", "7"],
      ["Amazon.com", "5.5"],
    ],
  );
  // The input is never mutated.
  assert.equal(periods.length, 3);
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
  const plan = planRateBatch(
    source([effective], { savedItems: [saved], drafts: [draft] }),
    batch({ marketplaces: ["Amazon.com"] }),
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

test("SKUs with errors, setup issues or an unfinished edit keep their rates with the reason", () => {
  const items = ["D", "N", "U"].map((sku) => item(sku, [period("Amazon.com", "10", "2026-01-01")]));
  const draft = {
    sku: "D",
    company_id: null,
    expected_version_id: "version-D",
    periods: items[0].periods,
  };
  const plan = planRateBatch(
    source(items, {
      drafts: [draft],
      issueSkus: new Set(["D", "N"]),
      unfinishedSkus: new Set(["U"]),
    }),
    batch({ marketplaces: ["Amazon.com"] }),
  );
  assert.deepEqual(reasons(plan), [
    ["D", "Amazon.com", null, RATE_BATCH_SKIPS.draftErrors],
    ["N", "Amazon.com", null, RATE_BATCH_SKIPS.needsSetup],
    ["U", "Amazon.com", null, RATE_BATCH_SKIPS.unfinished],
  ]);
  assert.deepEqual(plan.changes, []);
});

test("invalid fields change nothing; a valid date alone already shows the current rates", () => {
  const items = [item("S1", [period("Amazon.com", "10", "2026-01-01")])];
  const noDate = planRateBatch(source(items), batch({ effectiveDate: "2027-02-30" }));
  assert.ok(noDate.errors.effectiveDate);
  assert.deepEqual(
    noDate.rows.map((row) => [row.currentRate, row.newRate, row.skipReason]),
    [[null, null, null]],
  );
  const noRate = planRateBatch(source(items), batch({ feeRatePercent: "100.5" }));
  assert.ok(noRate.errors.feeRatePercent);
  assert.deepEqual(
    noRate.rows.map((row) => [row.currentRate, row.newRate]),
    [["10", null]],
  );
  assert.deepEqual(noRate.changes, []);
  // Unchosen or unknown marketplaces have no rows.
  assert.deepEqual(planRateBatch(source(items), batch({ marketplaces: ["Amazon.de"] })).rows, []);
  assert.deepEqual(rateBatchMarketplaces(items), ["Amazon.com"]);
});
