import assert from "node:assert/strict";
import test from "node:test";
import { createApiClient } from "../src/api/client.ts";
import { SETTINGS, COMPANY_ID, OTHER_COMPANY_ID, csvRecord } from "./api-fixtures.mjs";
import {
  byUrgency,
  payoutReadinessState,
  readinessCounts,
  readinessDetail,
  readinessSummary,
} from "../src/payout-readiness.ts";

const row = {
  company_id: COMPANY_ID,
  company_name: "Company A",
  month: "2026-04-01",
  eligible: "t",
  mature: "t",
  refresh_pending: "t",
  failure_count: "1",
  failure_reason: "SETUP_REQUIRED",
  has_activity: "f",
  has_report: "f",
  last_success_at: null,
  next_attempt_at: "2026-10-18T18:00:00Z",
};

test("readiness reads the requested month and company without a count or source scan", async () => {
  const controller = new AbortController();
  const client = createApiClient(SETTINGS, async (url, init) => {
    const parsed = new URL(url);
    const params = parsed.searchParams;
    assert.equal(parsed.pathname, "/rest/v1/rpc/payout_readiness");
    assert.equal(params.get("p_month"), "2026-04-01");
    assert.equal(params.get("p_company_ids"), `{${COMPANY_ID}}`);
    assert.equal(params.get("p_limit"), "100");
    assert.equal(params.get("p_offset"), "0");
    assert.equal(init.headers.Prefer, undefined);
    assert.ok(init.signal instanceof AbortSignal);
    const selected = params.get("select").split(",");
    assert.deepEqual(selected, [...selected].sort());
    return new Response(csvRecord(row));
  });
  const rows = await client.fetchPayoutReadiness(
    "access",
    "2026-04",
    [COMPANY_ID],
    controller.signal,
  );
  assert.deepEqual(rows, [
    {
      ...row,
      eligible: true,
      mature: true,
      refresh_pending: true,
      failure_count: 1,
      has_report: false,
      has_activity: false,
    },
  ]);
});

test("blocker details retain exact SKU spelling and use a single company/month", async () => {
  const client = createApiClient(SETTINGS, async (url) => {
    const parsed = new URL(url);
    assert.equal(parsed.pathname, "/rest/v1/rpc/payout_setup_blockers");
    assert.equal(parsed.searchParams.get("p_company_id"), COMPANY_ID);
    assert.equal(parsed.searchParams.get("p_month"), "2026-04-01");
    const columns = parsed.searchParams.get("select").split(",");
    assert.deepEqual(columns, [...columns].sort());
    return new Response(
      csvRecord({
        sku: "SKU.(exact)",
        reason: "MISSING_FEE",
        amount_count: "9007199254740993",
      }),
    );
  });
  const result = await client.fetchPayoutSetupBlockers("access", COMPANY_ID, "2026-04");
  assert.equal(result.rows[0].sku, "SKU.(exact)");
  assert.equal(result.rows[0].amount_count, "9007199254740993");
});

test("readiness rejects invalid request scope and untrusted response scope", async () => {
  const noRequest = createApiClient(SETTINGS, () =>
    assert.fail("Invalid request reached transport"),
  );
  for (const month of ["2026-4", "2026-04-01", "0000-01", "2026-13"])
    await assert.rejects(noRequest.fetchPayoutReadiness("access", month));
  await assert.rejects(noRequest.fetchPayoutReadiness("access", "2026-04", ["other"]));
  await assert.rejects(noRequest.fetchPayoutSetupBlockers("access", "other", "2026-04"));
  for (const bad of [
    { ...row, month: "2026-05-01" },
    { ...row, failure_reason: "SECRET" },
    { ...row, eligible: "yes" },
    { ...row, has_activity: null },
    { ...row, failure_count: "-1" },
    { ...row, company_id: "bad" },
  ]) {
    const client = createApiClient(SETTINGS, async () => new Response(csvRecord(bad)));
    await assert.rejects(client.fetchPayoutReadiness("access", "2026-04"));
  }
});

test("selected-company readiness cannot silently return another company's status", async () => {
  const client = createApiClient(
    SETTINGS,
    async () => new Response(csvRecord({ ...row, company_id: OTHER_COMPANY_ID })),
  );
  await assert.rejects(client.fetchPayoutReadiness("access", "2026-04", [COMPANY_ID]));
});

test("readiness presentation is derived from operational facts in the browser", () => {
  const facts = {
    ...row,
    eligible: true,
    mature: true,
    refresh_pending: false,
    failure_count: 0,
    failure_reason: null,
    has_report: false,
    has_activity: false,
  };
  for (const [changes, status, reason, nextAttemptAt] of [
    [{}, "PENDING", null, null],
    [{ refresh_pending: true }, "PENDING", null, row.next_attempt_at],
    [{ refresh_pending: true, has_report: true }, "UPDATING", null, row.next_attempt_at],
    [
      { refresh_pending: true, failure_count: 1, failure_reason: "SOURCE_REQUIRED" },
      "BLOCKED",
      "SOURCE_REQUIRED",
      row.next_attempt_at,
    ],
    [{ has_report: true, has_activity: true }, "COMPLETE", null, null],
    [{ has_report: true }, "NO_ACTIVITY", null, null],
    [{ eligible: false }, "NOT_SCHEDULED", "NO_ASSIGNED_SKUS", null],
    [{ eligible: false, has_report: true, has_activity: true }, "COMPLETE", null, null],
    [
      { mature: false, refresh_pending: true, failure_count: 1, failure_reason: "SETUP_REQUIRED" },
      "IMMATURE",
      null,
      null,
    ],
  ]) {
    assert.deepEqual(payoutReadinessState({ ...facts, ...changes }), {
      status,
      reason,
      nextAttemptAt,
    });
  }
});

test("readiness reads past a full batch even at an exact multiple of 100", async () => {
  const offsets = [];
  const client = createApiClient(SETTINGS, async (url) => {
    const params = new URL(url).searchParams;
    assert.equal(params.get("p_limit"), "100");
    offsets.push(params.get("p_offset"));
    const [header, line] = csvRecord(row).split("\n");
    return new Response([header, ...Array(offsets.length === 1 ? 100 : 0).fill(line)].join("\n"));
  });
  assert.equal((await client.fetchPayoutReadiness("access", "2026-04")).length, 100);
  assert.deepEqual(offsets, ["0", "100"]);
});

/** Facts in one status, named after it. */
function company(status) {
  const facts = {
    ...row,
    company_name: status,
    eligible: true,
    mature: true,
    refresh_pending: false,
    failure_count: 0,
    failure_reason: null,
    has_report: true,
    has_activity: true,
    next_attempt_at: null,
  };
  return {
    BLOCKED: {
      ...facts,
      refresh_pending: true,
      failure_count: 1,
      failure_reason: "SETUP_REQUIRED",
    },
    PENDING: { ...facts, has_report: false, has_activity: false },
    UPDATING: { ...facts, refresh_pending: true },
    COMPLETE: facts,
    NO_ACTIVITY: { ...facts, has_activity: false },
    NOT_SCHEDULED: { ...facts, eligible: false, has_report: false, has_activity: false },
  }[status];
}
const companies = (...statuses) => statuses.map(company);

test("companies are counted and listed most urgent first", () => {
  const rows = companies("COMPLETE", "NOT_SCHEDULED", "PENDING", "BLOCKED", "COMPLETE", "UPDATING");
  assert.deepEqual(readinessCounts(rows), [
    { status: "BLOCKED", count: 1 },
    { status: "PENDING", count: 1 },
    { status: "UPDATING", count: 1 },
    { status: "COMPLETE", count: 2 },
    { status: "NOT_SCHEDULED", count: 1 },
  ]);
  assert.deepEqual(
    [...rows].sort(byUrgency).map((facts) => facts.company_name),
    ["BLOCKED", "PENDING", "UPDATING", "COMPLETE", "COMPLETE", "NOT_SCHEDULED"],
  );
});

test("the summary names what is blocked, else in progress, else complete, and counts the rest", () => {
  for (const [statuses, label, tone, note] of [
    [
      ["COMPLETE", "BLOCKED", "PENDING", "BLOCKED", "UPDATING"],
      "2 companies blocked",
      "warning",
      "1 pending · 1 updating · 1 complete",
    ],
    [["BLOCKED"], "1 company blocked", "warning", "1 company"],
    [["PENDING", "UPDATING", "COMPLETE"], "2 reports in progress", "info", "1 complete"],
    [["UPDATING", "NO_ACTIVITY"], "1 report in progress", "info", "1 no activity"],
    [["COMPLETE", "NO_ACTIVITY"], "All reports complete", "success", "2 companies"],
    [["COMPLETE", "NOT_SCHEDULED"], "All reports complete", "success", "1 not scheduled"],
    [["NOT_SCHEDULED"], "No reports scheduled", "neutral", "1 company"],
    [[], "No companies", "neutral", "0 companies"],
  ])
    assert.deepEqual(readinessSummary(companies(...statuses)), {
      headline: { label, tone },
      note,
    });
});

test("a company's note is kept where it adds to the status", () => {
  const detail = (status) => readinessDetail(payoutReadinessState(company(status)));
  assert.equal(detail("BLOCKED"), "Missing fee rates");
  assert.equal(detail("PENDING"), "Waiting for processing");
  assert.equal(detail("COMPLETE"), null);
  assert.equal(detail("NO_ACTIVITY"), null);
});
