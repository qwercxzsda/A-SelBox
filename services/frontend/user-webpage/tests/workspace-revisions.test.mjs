import assert from "node:assert/strict";
import test from "node:test";
import { QueryObserver } from "@tanstack/react-query";
import { createApiClient } from "../src/api/client.ts";
import { createQueryClient } from "../src/query-client.ts";
import {
  activeWorkspaceAreas,
  changedWorkspaceAreas,
  queryWorkspaceAreas,
  refreshWorkspaceQueries,
  isPolledDataset,
  needsAutomaticRefresh,
  sameAccount,
} from "../src/workspace-revisions.ts";

const SETTINGS = { supabaseUrl: "https://example.invalid", publishableKey: "sb_publishable_test" };
const account = { user_id: "user-a", access_role: "member", company_id: "company-a" };
const options = {
  accessToken: "private-test-token",
  userId: "user-a",
  areas: ["finances", "fees"],
};
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

test("poll requests only named revisions through authenticated REST, without counts or company overrides", async () => {
  let captured;
  const controller = new AbortController();
  const client = createApiClient(SETTINGS, async (url, init) => {
    captured = { url: new URL(url), init };
    return json({
      account,
      revisions: { finances: "opaque-token", fees: "9007199254740993", references: "ignored" },
    });
  });
  assert.deepEqual(
    await client.fetchWorkspaceRevisions({ ...options, signal: controller.signal }),
    {
      account,
      revisions: { finances: "opaque-token", fees: "9007199254740993" },
    },
  );
  assert.equal(captured.url.pathname, "/rest/v1/rpc/workspace_revisions");
  assert.deepEqual([...captured.url.searchParams], [["p_areas", "{finances,fees}"]]);
  assert.equal(captured.init.headers.Authorization, "Bearer private-test-token");
  assert.equal(captured.init.headers.Prefer, undefined);
  assert.equal(captured.init.cache, "no-store");
  assert.ok(captured.init.signal instanceof AbortSignal);
  assert.equal(captured.init.redirect, "error");
});

test("poll rejects omitted/malformed revisions, another user's account, and unauthorized responses", async () => {
  for (const body of [
    {},
    { account, revisions: { finances: "1" } },
    { account, revisions: { finances: 1, fees: "1" } },
    { account, revisions: { finances: "1", fees: " " } },
    { account: { ...account, user_id: "user-b" }, revisions: { finances: "1", fees: "1" } },
    ...[
      { ...account, access_role: "unregistered" },
      { ...account, company_id: null },
      { ...account, access_role: "administrator" },
    ].map((invalidAccount) => ({
      account: invalidAccount,
      revisions: { finances: "1", fees: "1" },
    })),
  ]) {
    const client = createApiClient(SETTINGS, async () => json(body));
    await assert.rejects(client.fetchWorkspaceRevisions(options));
  }
  for (const status of [401, 403, 503]) {
    const client = createApiClient(SETTINGS, async () =>
      json({ message: "private SQL error" }, status),
    );
    await assert.rejects(client.fetchWorkspaceRevisions(options), (error) => {
      assert.equal(error.status, status);
      assert.equal(error.message.includes("private SQL error"), false);
      return true;
    });
  }
});

test("changed opaque tokens are compared only for requested areas, including newly observed areas", () => {
  assert.deepEqual(changedWorkspaceAreas({ finances: "old", fees: "same" }, { fees: "same" }), []);
  assert.deepEqual(
    changedWorkspaceAreas({ finances: "zzz", fees: "same" }, { finances: "aaa", fees: "same" }),
    ["finances"],
  );
  assert.deepEqual(changedWorkspaceAreas({ fees: "same" }, { references: "0" }), ["references"]);
  assert.equal(sameAccount(account, { ...account }), true);
  assert.equal(sameAccount(account, { ...account, company_id: "company-b" }), false);
  assert.equal(
    sameAccount(account, { ...account, access_role: "administrator", company_id: null }),
    false,
  );
});

test("pages, choices, counts, cards and fees carry the correct area dependencies", () => {
  for (const family of ["dataset", "dataset-count"]) {
    assert.deepEqual(queryWorkspaceAreas([family, "u", "member", "a", "payouts"]), ["payouts"]);
    assert.deepEqual(queryWorkspaceAreas([family, "u", "administrator", null, "finances"]), [
      "finances",
    ]);
    assert.deepEqual(queryWorkspaceAreas([family, "u", "member", "a", "finances"]), [
      "finances",
      "fees",
    ]);
    assert.deepEqual(queryWorkspaceAreas([family, "u", "administrator", null, "live"]), [
      "finances",
      "references",
      "fees",
    ]);
    // Advertising invoices and warehouse reports refresh when the references area changes.
    for (const dataset of ["ad_invoices", "storage", "aged_storage", "removal_orders"])
      assert.deepEqual(queryWorkspaceAreas([family, "u", "administrator", null, dataset]), [
        "references",
      ]);
  }
  // A source record refreshes with the area of the Raw data list it comes from.
  assert.deepEqual(queryWorkspaceAreas(["financial-source-record", "u", "finances", {}]), [
    "finances",
  ]);
  for (const dataset of ["ad_invoices", "storage", "aged_storage", "removal_orders"])
    assert.deepEqual(queryWorkspaceAreas(["financial-source-record", "u", dataset, {}]), [
      "references",
    ]);
  // An invoice version's lines never change; a newer version is a different invoice row.
  assert.deepEqual(queryWorkspaceAreas(["ad-invoice-lines", "u", "version"]), []);
  assert.deepEqual(queryWorkspaceAreas(["dataset-count", "u", "administrator", null, "finances"]), [
    "finances",
  ]);
  assert.deepEqual(queryWorkspaceAreas(["sku-configuration", "u", "administrator"]), [
    "finances",
    "references",
    "fees",
  ]);
  assert.deepEqual(queryWorkspaceAreas(["company-type-totals"]), [
    "finances",
    "references",
    "fees",
  ]);
  assert.deepEqual(queryWorkspaceAreas(["transaction-latest-utc-date"]), [
    "finances",
    "references",
    "fees",
  ]);
  assert.deepEqual(queryWorkspaceAreas(["company-summary-records"]), [
    "finances",
    "references",
    "fees",
  ]);
  assert.deepEqual(queryWorkspaceAreas(["unrelated"]), []);
  for (const section of ["financial-review", "assignments"])
    assert.deepEqual(queryWorkspaceAreas([section]), ["finances", "references", "fees"]);
  assert.deepEqual(queryWorkspaceAreas(["inventory", "u", "member", "a"]), ["inventory", "fees"]);
});

test("poll scope includes active observers and lookup fees, but excludes inactive cached tables", () => {
  const client = createQueryClient();
  client.setQueryData(["assignments", "u"], {});
  const observer = new QueryObserver(client, {
    queryKey: ["dataset", "u", "administrator", null, "finances"],
    queryFn: async () => ({}),
    initialData: {},
    staleTime: Infinity,
  });
  const unsubscribe = observer.subscribe(() => {});
  try {
    assert.deepEqual(activeWorkspaceAreas(client), ["finances", "fees"]);
  } finally {
    unsubscribe();
    client.clear();
  }
});

test("polling refreshes account lists and failed operational reads, while payouts follow revision tokens", () => {
  const loaded = { status: "success", fetchStatus: "idle" };
  const failed = { status: "error", fetchStatus: "idle" };
  for (const family of ["inventory", "payout-readiness", "payout-blockers"]) {
    assert.equal(needsAutomaticRefresh({ queryKey: [family, "u"], state: loaded }), false);
    assert.equal(needsAutomaticRefresh({ queryKey: [family, "u"], state: failed }), true);
    assert.equal(
      needsAutomaticRefresh({
        queryKey: [family, "u"],
        state: { ...failed, fetchStatus: "fetching" },
      }),
      false,
    );
  }
  assert.equal(needsAutomaticRefresh({ queryKey: ["payout-history", "u"], state: failed }), false);
  for (const dataset of ["accounts", "payouts", "live", "finances", "references", "fees"]) {
    const expected = dataset === "accounts";
    assert.equal(isPolledDataset(dataset), expected);
    for (const key of [
      ["dataset", "u", "administrator", null, dataset],
      ["dataset-count", "u", "administrator", null, dataset],
    ])
      for (const state of [loaded, failed])
        assert.equal(needsAutomaticRefresh({ queryKey: key, state }), expected);
    assert.equal(
      needsAutomaticRefresh({
        queryKey: ["unrelated", "u", "administrator", null, dataset],
        state: failed,
      }),
      false,
    );
  }
});

test("revision refresh invalidates matching counts and inactive pages but only fetches active non-count queries", async () => {
  const client = createQueryClient();
  const reads = [];
  const keys = [
    ["dataset", "u", "administrator", null, "live"],
    ["dataset-count", "u", "administrator", null, "live"],
    ["dataset", "u", "administrator", null, "finances"],
  ];
  const unsubscribers = keys.map((key) =>
    new QueryObserver(client, {
      queryKey: key,
      initialData: "cached",
      staleTime: Infinity,
      queryFn: async () => {
        reads.push(key);
        return "fresh";
      },
    }).subscribe(() => {}),
  );
  const inactive = ["dataset", "u", "administrator", null, "live", "inactive"];
  client.setQueryData(inactive, "cached");
  try {
    await refreshWorkspaceQueries(client, ["fees"], false, new AbortController().signal);
    assert.deepEqual(reads, [keys[0]]);
    assert.equal(client.getQueryState(keys[1]).isInvalidated, true);
    assert.equal(client.getQueryState(inactive).isInvalidated, true);
    assert.equal(client.getQueryState(keys[2]).isInvalidated, false);
  } finally {
    for (const unsubscribe of unsubscribers) unsubscribe();
    client.clear();
  }
});

test("inventory tokens only invalidate inventory pages, while unchanged tokens preserve successful reads", async () => {
  const client = createQueryClient();
  const reads = [];
  const keys = [
    ["inventory", "u", "administrator", null],
    ["dataset", "u", "administrator", null, "live"],
    ["dataset-count", "u", "administrator", null, "live"],
    ["company-type-totals", "u"],
    ["sku-configuration", "u", "administrator"],
  ];
  const unsubscribers = keys.map((key) =>
    new QueryObserver(client, {
      queryKey: key,
      initialData: "cached",
      staleTime: Infinity,
      queryFn: async () => {
        reads.push(key);
        return "fresh";
      },
    }).subscribe(() => {}),
  );
  try {
    await refreshWorkspaceQueries(client, [], false, new AbortController().signal);
    assert.deepEqual(reads, []);
    await refreshWorkspaceQueries(client, ["inventory"], false, new AbortController().signal);
    assert.deepEqual(reads, [keys[0]]);
    for (const key of keys.slice(1)) assert.equal(client.getQueryState(key).isInvalidated, false);
  } finally {
    for (const unsubscribe of unsubscribers) unsubscribe();
    client.clear();
  }
});

test("inventory revisions are accepted and remain opaque without affecting financial areas", async () => {
  const client = createApiClient(SETTINGS, async () =>
    json({ account, revisions: { inventory: "capture-token", fees: "ownership-token" } }),
  );
  assert.deepEqual(
    await client.fetchWorkspaceRevisions({ ...options, areas: ["inventory", "fees"] }),
    { account, revisions: { inventory: "capture-token", fees: "ownership-token" } },
  );
  assert.deepEqual(
    changedWorkspaceAreas(
      { inventory: "before", fees: "same" },
      { inventory: "after", fees: "same" },
    ),
    ["inventory"],
  );
});

test("payout publication tokens refresh report pages, history and counts without refetching unchanged reports or immutable details", async () => {
  const client = createQueryClient();
  const reads = [];
  const page = ["dataset", "u", "member", "a", "payouts"];
  const count = ["dataset-count", "u", "member", "a", "payouts"];
  const history = ["payout-history", "u", "member", "a", "2026-07-01", "USD", 0];
  const details = ["payout-records", "report", true, 0];
  const keys = [page, count, history, details];
  const unsubscribers = keys.map((key) =>
    new QueryObserver(client, {
      queryKey: key,
      initialData: "cached",
      staleTime: Infinity,
      queryFn: async () => {
        reads.push(key);
        return "fresh";
      },
    }).subscribe(() => {}),
  );
  try {
    await refreshWorkspaceQueries(client, [], false, new AbortController().signal);
    assert.deepEqual(reads, []);
    await refreshWorkspaceQueries(
      client,
      ["fees", "references"],
      false,
      new AbortController().signal,
    );
    assert.deepEqual(reads, []);
    await refreshWorkspaceQueries(client, ["payouts"], false, new AbortController().signal);
    assert.deepEqual(reads, [page, history]);
    assert.equal(client.getQueryState(count).isInvalidated, true);
    assert.equal(client.getQueryState(details).isInvalidated, false);
  } finally {
    for (const unsubscribe of unsubscribers) unsubscribe();
    client.clear();
  }
});

test("payout publication revisions are accepted as opaque tokens", async () => {
  const client = createApiClient(SETTINGS, async () =>
    json({ account, revisions: { payouts: "published-report-token" } }),
  );
  assert.deepEqual(await client.fetchWorkspaceRevisions({ ...options, areas: ["payouts"] }), {
    account,
    revisions: { payouts: "published-report-token" },
  });
  assert.deepEqual(changedWorkspaceAreas({ payouts: "before" }, { payouts: "after" }), ["payouts"]);
});

test("an aborted workspace refresh leaves cached data untouched", async () => {
  const client = createQueryClient();
  const key = ["dataset", "u", "administrator", null, "live"];
  client.setQueryData(key, "cached");
  const controller = new AbortController();
  controller.abort();
  try {
    await assert.rejects(refreshWorkspaceQueries(client, ["fees"], false, controller.signal), {
      name: "AbortError",
    });
    assert.equal(client.getQueryState(key).isInvalidated, false);
  } finally {
    client.clear();
  }
});
