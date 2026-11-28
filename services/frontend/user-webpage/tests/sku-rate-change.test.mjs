import assert from "node:assert/strict";
import test from "node:test";
import { splitFeePeriod } from "../src/sku-rate-change.ts";
import { newSkuItem, validateSkuItem } from "../src/sku-configuration-form.ts";

const period = (from, to = null, rate = "5.123456") => ({
  marketplace_name: "Amazon.com",
  valid_from: from,
  valid_to: to,
  fee_rate_percent: rate,
});

test("a split inside a period keeps the exact rates and continuous half-open coverage without mutating input", () => {
  const periods = Object.freeze([Object.freeze(period("2026-01-01"))]);
  const split = splitFeePeriod(periods, 0, "2026-03-17", "0.000000");
  assert.deepEqual(split, [
    period("2026-01-01", "2026-03-17"),
    period("2026-03-17", null, "0.000000"),
  ]);
  assert.deepEqual(periods, [period("2026-01-01")]);
  assert.deepEqual(
    validateSkuItem({
      ...newSkuItem("S1"),
      company_id: "company",
      periods: split,
      requirements: [
        { marketplace_name: "Amazon.com", valid_from: "2026-01-01", valid_to: "2026-12-31" },
      ],
    }),
    [],
  );
});

test("a bounded period keeps its end and its neighbours; a split on its start replaces it whole", () => {
  const periods = [
    period("2026-01-01", "2026-04-01"),
    period("2026-04-01", "2026-07-01"),
    period("2026-07-01"),
  ];
  assert.deepEqual(splitFeePeriod(periods, 1, "2026-05-01", "6.123456"), [
    periods[0],
    period("2026-04-01", "2026-05-01"),
    period("2026-05-01", "2026-07-01", "6.123456"),
    periods[2],
  ]);
  assert.deepEqual(splitFeePeriod(periods, 1, "2026-04-01", "0"), [
    periods[0],
    period("2026-04-01", "2026-07-01", "0"),
    periods[2],
  ]);
});
