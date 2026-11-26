import assert from "node:assert/strict";
import test from "node:test";
import { rateChangeLine, rateChangeSpans } from "../src/fee-change-summary.ts";

const period = (rate, from, to = null, marketplace = "Amazon.com") => ({
  marketplace_name: marketplace,
  valid_from: from,
  valid_to: to,
  fee_rate_percent: rate,
});
const lines = (saved, proposed) => rateChangeSpans(saved, proposed).map(rateChangeLine);

test("a split period reads as one change from its date", () => {
  assert.deepEqual(
    lines(
      [period("10", "2026-01-01")],
      [period("10", "2026-01-01", "2027-01-01"), period("12", "2027-01-01")],
    ),
    ["Amazon.com: 10% → 12% from 2027-01-01"],
  );
});

test("bounded changes, removed coverage and equal exact rates", () => {
  assert.deepEqual(
    lines(
      [
        period("5", "2026-01-01", "2026-02-01"),
        period("5", "2026-02-01", "2026-03-01"),
        period("5.0", "2026-01-01", null, "Amazon.co.uk"),
      ],
      [
        period("6.123456", "2026-01-01", "2026-02-01"),
        period("5.00", "2026-01-01", null, "Amazon.co.uk"),
      ],
    ),
    [
      "Amazon.com: 5% → 6.123456% from 2026-01-01 until 2026-02-01",
      "Amazon.com: 5% → No rate from 2026-02-01 until 2026-03-01",
    ],
  );
  assert.deepEqual(lines([], [period("7", "2026-01-01")]), [
    "Amazon.com: No rate → 7% from 2026-01-01",
  ]);
});

test("adjacent spans with the same change merge; unchanged schedules have none", () => {
  const saved = [period("5", "2026-01-01", "2026-02-01"), period("5", "2026-02-01")];
  assert.deepEqual(lines(saved, [period("6", "2026-01-01")]), [
    "Amazon.com: 5% → 6% from 2026-01-01",
  ]);
  assert.deepEqual(lines(saved, saved), []);
});
