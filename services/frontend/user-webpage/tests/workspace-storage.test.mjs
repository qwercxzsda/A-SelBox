import assert from "node:assert/strict";
import test from "node:test";
import {
  createWorkspaceStore,
  clearWorkspaceStorage,
  workspaceStoragePrefix,
} from "../src/workspace-storage.ts";
import { decodeWorkspaceTab } from "../src/workspace-tabs.ts";
import {
  decodeDatasetViews,
  decodeFeeView,
  decodeInventoryView,
} from "../src/workspace-view-codec.ts";
import { createFeeViewState } from "../src/workspace-view-state.ts";

const account = { user_id: "account-a", access_role: "administrator", company_id: null };
function storage() {
  const data = new Map();
  return {
    data,
    get length() {
      return data.size;
    },
    key(index) {
      return [...data.keys()][index] ?? null;
    },
    getItem(key) {
      return data.get(key) ?? null;
    },
    setItem(key, value) {
      data.set(key, value);
    },
    removeItem(key) {
      data.delete(key);
    },
  };
}
const text = (value) => (typeof value === "string" ? value : "default");
const prefix = workspaceStoragePrefix("https://project.example/");

test("fee group selection and folding preserve exact SKU text across session reloads", () => {
  const saved = storage();
  assert.deepEqual(createFeeViewState().expandedSkus, []);
  assert.deepEqual(createFeeViewState().skus, []);
  const view = {
    ...createFeeViewState(),
    selectedSku: " Padded SKU / sample ",
    expandedSkus: [" Padded SKU / sample ", "SKU-2"],
    skus: [" Padded SKU / sample ", "SKU-2"],
  };
  createWorkspaceStore(saved, prefix, account).write("fees", view);
  const restored = createWorkspaceStore(saved, prefix, account).read(
    "fees",
    createFeeViewState,
    decodeFeeView,
  );
  assert.equal(restored.selectedSku, view.selectedSku);
  assert.deepEqual(restored.expandedSkus, view.expandedSkus);
  assert.deepEqual(restored.skus, view.skus);
  assert.deepEqual(
    decodeFeeView({ skus: [" SKU ", "SKU", " SKU ", null, 42, "invalid\0SKU"] }).skus,
    [" SKU ", "SKU"],
  );
  assert.equal(restored.editing, null);
  assert.deepEqual(restored.drafts, []);
  assert.equal(decodeFeeView({ selectedSku: null }).selectedSku, null);
  for (const selectedSku of [42, [], {}, "invalid\0SKU", "x".repeat(10001)])
    assert.equal(decodeFeeView({ selectedSku }).selectedSku, null);
});

test("closed unfinished fee editors retain incomplete inputs separately from staged changes", () => {
  const unfinished = {
    sku: "",
    isNew: true,
    submitError: null,
    form: {
      sku: "",
      company_id: "company-a",
      expected_version_id: null,
      periods: [
        {
          marketplace_name: "Amazon.com",
          valid_from: "2026-01-01",
          valid_to: null,
          fee_rate_percent: "5.123456",
        },
      ],
    },
    visited: ["company_id", "periods.0.fee_rate_percent"],
  };
  const decoded = decodeFeeView({ ...createFeeViewState(), editorDrafts: [unfinished] });
  assert.equal(decoded.editing, null);
  assert.deepEqual(decoded.drafts, []);
  assert.deepEqual(decoded.editorDrafts, [unfinished]);
  // The editor holds no rate change of its own; Change fee rate is its own drawer body.
  assert.equal(
    "rateChange" in
      decodeFeeView({ editorDrafts: [{ ...unfinished, rateChange: { periodIndex: 0 } }] })
        .editorDrafts[0],
    false,
  );
});

test("fee editor restoration rejects malformed identity without normalizing unfinished fields", () => {
  const form = {
    sku: " Padded SKU ",
    company_id: null,
    expected_version_id: null,
    periods: [
      { marketplace_name: "", valid_from: "", valid_to: null, fee_rate_percent: "unfinished" },
    ],
  };
  const editor = {
    sku: form.sku,
    isNew: false,
    form,
    submitError: null,
    visited: ["periods.0.valid_from"],
  };
  assert.deepEqual(decodeFeeView({ editing: editor }).editing, editor);
  // Visited paths name the form's own fields; others are dropped, not the editor.
  assert.deepEqual(
    decodeFeeView({
      editing: {
        ...editor,
        visited: ["periods.1.valid_from", "periods.00.valid_to", "periods.0.other", 1, "sku"],
      },
    }).editing.visited,
    ["sku"],
  );
  assert.deepEqual(decodeFeeView({ editing: { ...editor, visited: "sku" } }).editing.visited, []);
  const newEditor = { ...editor, sku: "", isNew: true };
  assert.deepEqual(decodeFeeView({ editing: newEditor }).editing, newEditor);
  for (const invalid of [
    null,
    [],
    {},
    { ...editor, sku: form.sku.trim() },
    { ...editor, sku: 1 },
    { ...editor, isNew: "true" },
    { ...editor, form: { ...form, periods: [null] } },
    { ...editor, form: { ...form, periods: [{ ...form.periods[0], fee_rate_percent: 0 }] } },
  ]) {
    const restored = decodeFeeView({ editing: invalid, editorDrafts: [invalid] });
    assert.equal(restored.editing, null);
    assert.deepEqual(restored.editorDrafts, []);
  }
});

test("current role scopes retain drafts on reload and discard them after identity changes", () => {
  const member = { ...account, access_role: "member", company_id: "company-a" };
  for (const [original, next] of [
    [account, member],
    [member, { ...member, company_id: "company-b" }],
    [member, { ...account, access_role: "unassigned" }],
    [member, { ...member, user_id: "other-user" }],
  ]) {
    const saved = storage();
    const previous = createWorkspaceStore(saved, prefix, original);
    previous.write("tab", "fees");
    previous.write("fees", "unfinished draft");
    assert.equal(
      createWorkspaceStore(saved, prefix, original).read("fees", () => "default", text),
      "unfinished draft",
    );
    const current = createWorkspaceStore(saved, prefix, next);
    previous.write("fees", "late response from old scope");
    assert.equal(
      current.read("fees", () => "default", text),
      "default",
    );
    assert.equal(
      current.read("tab", () => "default", text),
      "default",
    );
    assert.equal([...saved.data.values()].includes(JSON.stringify("unfinished draft")), false);
  }
});

test("workspace restores in the same project and account and isolates permissions and other projects", () => {
  const saved = storage();
  createWorkspaceStore(saved, prefix, account).write("tab", "fees");
  assert.equal(
    createWorkspaceStore(saved, prefix, account).read("tab", () => "default", text),
    "fees",
  );
  const otherPrefix = workspaceStoragePrefix("https://other.example");
  const otherProject = createWorkspaceStore(saved, otherPrefix, account);
  assert.equal(
    otherProject.read("tab", () => "default", text),
    "default",
  );
  otherProject.write("tab", "inventory");
  const changed = createWorkspaceStore(saved, prefix, {
    ...account,
    access_role: "member",
    company_id: "company-a",
  });
  assert.equal(
    changed.read("tab", () => "default", text),
    "default",
  );
  assert.equal(
    otherProject.read("tab", () => "default", text),
    "inventory",
  );
});

test("clearing a session prevents old asynchronous writes from restoring drafts even for the same account", () => {
  const saved = storage();
  const old = createWorkspaceStore(saved, prefix, account);
  old.write("fees", "old draft");
  clearWorkspaceStorage(saved, prefix);
  const fresh = createWorkspaceStore(saved, prefix, account);
  old.write("fees", "late save result");
  assert.equal(
    fresh.read("fees", () => "default", text),
    "default",
  );
  fresh.write("fees", "new draft");
  old.write("fees", "late save result again");
  assert.equal(
    fresh.read("fees", () => "default", text),
    "new draft",
  );
});

test("corrupt, oversized and blocked browser storage falls back without crashing", () => {
  const saved = storage();
  const store = createWorkspaceStore(saved, prefix, account);
  store.write("tab", "fees");
  const key = [...saved.data.keys()].find((key) => key.endsWith(":tab"));
  saved.data.set(key, "not json");
  assert.equal(
    createWorkspaceStore(saved, prefix, account).read("tab", () => "default", text),
    "default",
  );
  store.write("tab", "x".repeat(2_000_001));
  assert.equal(saved.data.has(key), false);
  assert.equal(store.getPersistenceFailed(), true);
  const blocked = createWorkspaceStore(null, prefix, account);
  assert.equal(blocked.getPersistenceFailed(), true);
  blocked.write("tab", "inventory");
  assert.equal(
    blocked.read("tab", () => "default", text),
    "inventory",
  );
});

test("an actual write failure notifies once and retains current in-memory edits", () => {
  const saved = storage();
  const store = createWorkspaceStore(saved, prefix, account);
  let notifications = 0;
  const unsubscribe = store.subscribe(() => {
    notifications += 1;
  });
  store.write("fees", "original");
  assert.equal(store.getPersistenceFailed(), false);
  saved.setItem = () => {
    throw new DOMException("Synthetic quota failure", "QuotaExceededError");
  };
  store.write("fees", "edited draft");
  store.write("fees", "newer edited draft");
  assert.equal(store.getPersistenceFailed(), true);
  assert.equal(notifications, 1);
  assert.equal(
    store.read("fees", () => "default", text),
    "newer edited draft",
  );
  unsubscribe();
});

test("pagehide suspends writes, pageshow resumes them, and old activations remain invalid", () => {
  const saved = storage();
  const store = createWorkspaceStore(saved, prefix, account);
  store.write("tab", "fees");
  store.setSuspended(true);
  store.write("tab", "aborted callback");
  assert.equal(
    store.read("tab", () => "default", text),
    "fees",
  );
  store.setSuspended(false);
  store.write("tab", "inventory");
  assert.equal(
    createWorkspaceStore(saved, prefix, account).read("tab", () => "default", text),
    "inventory",
  );
  clearWorkspaceStorage(saved, prefix);
  const next = createWorkspaceStore(saved, prefix, account);
  store.setSuspended(false);
  store.write("tab", "stale callback");
  assert.equal(
    next.read("tab", () => "default", text),
    "default",
  );
});

test("view decoders whitelist table controls and preserve exact SKU text", () => {
  const value = decodeDatasetViews({
    live: {
      search: "sku",
      pagination: { pageIndex: -1, pageSize: 5000 },
      sorting: [{ id: "unsafe", desc: true }],
      filters: { skus: [" padded SKU ", 12], reportHistory: true },
      selectedRowId: "finances:one",
      access_token: "discarded",
    },
    invented: {},
  });
  assert.equal(value.live.pagination.pageIndex, 0);
  assert.equal(value.live.pagination.pageSize, 25);
  assert.deepEqual(value.live.sorting, [{ id: "posted_at", desc: true }]);
  assert.deepEqual(value.live.filters.skus, [" padded SKU "]);
  assert.equal(value.live.selectedRowId, "finances:one");
  assert.equal("access_token" in value.live, false);
  assert.equal("invented" in value, false);
  assert.equal(decodeWorkspaceTab("accounts", { ...account, access_role: "member" }), "live");
  assert.equal(decodeWorkspaceTab("financial-review", account), "financial-review");
  assert.equal(decodeWorkspaceTab("companies", account), "companies");
  for (const access_role of ["member", "unassigned"]) {
    assert.equal(decodeWorkspaceTab("companies", { ...account, access_role }), "live");
  }
  assert.equal(
    decodeWorkspaceTab("financial-review", { ...account, access_role: "member" }),
    "live",
  );
  assert.deepEqual(
    decodeInventoryView({ healthStatuses: [null, "Low stock", "unknown", 1], sortColumn: "unsafe" })
      .healthStatuses,
    [null, "Low stock"],
  );
  assert.equal(decodeInventoryView({ sortColumn: "unsafe" }).sortColumn, "sku");
  const inventory = decodeInventoryView({
    selectedRowId: '["capture","SKU"]',
    marketplaces: ["Amazon.com", "Amazon.ca", null, 1],
    companyIds: ["10000000-0000-0000-0000-000000000001", null, "invalid", 1],
    expanded: ["old"],
    available_quantity: "42",
  });
  assert.equal(inventory.selectedRowId, '["capture","SKU"]');
  assert.deepEqual(inventory.marketplaces, ["Amazon.com", "Amazon.ca"]);
  assert.deepEqual(inventory.companyIds, ["10000000-0000-0000-0000-000000000001", null]);
  assert.equal("expanded" in inventory, false);
  assert.equal("available_quantity" in inventory, false);
});

test("saved payout lists restore month grouping and discard the removed global history filter", () => {
  const { payouts } = decodeDatasetViews({
    payouts: {
      sorting: [{ id: "created_at", desc: false }],
      filters: { reportHistory: true, dateFrom: "2026-07-01", dateTo: "2026-07-01" },
    },
  });
  assert.deepEqual(payouts.sorting, [{ id: "month", desc: true }]);
  assert.equal("reportHistory" in payouts.filters, false);
  assert.equal(payouts.filters.dateFrom, "2026-07-01");
});

test("interrupted saves preserve drafts and optimistic versions without replaying a pending mutation", () => {
  const form = {
    sku: "S1",
    company_id: "company-a",
    expected_version_id: "original-version",
    periods: [
      {
        marketplace_name: "Amazon.com",
        valid_from: "",
        valid_to: null,
        fee_rate_percent: "invalid unfinished",
      },
    ],
  };
  const value = decodeFeeView({
    ...createFeeViewState(),
    drafts: [form],
    editing: { sku: "S1", isNew: false, form, submitError: null },
    reviewing: true,
    savePending: true,
    memo: "my reason",
  });
  assert.deepEqual(value.drafts, [form]);
  assert.deepEqual(value.editing.form, form);
  assert.equal(value.memo, "my reason");
  assert.equal(value.reviewing, true);
  assert.equal(value.requiresReload, true);
  assert.equal(value.savePending, false);
  assert.deepEqual(value.saveProblem, {
    title: "Could not save the fees",
    detail: "The page reloaded during the save. Refresh saved settings first.",
  });
  assert.deepEqual(decodeFeeView({ drafts: [{ sku: "missing expected version" }] }).drafts, []);
});

test("a stored fee save failure keeps its title and detail; malformed values are dropped", () => {
  const problem = {
    title: "Could not save the fees",
    detail: "Result unknown. Refresh saved settings first.",
  };
  assert.deepEqual(decodeFeeView({ saveProblem: problem }).saveProblem, problem);
  for (const saveProblem of [
    "Could not save the fees. Result unknown. Refresh saved settings first.",
    { ...problem, title: "Could not save the assignment" },
    { ...problem, detail: " " },
    { ...problem, detail: 1 },
    { detail: problem.detail },
    [],
  ])
    assert.equal(decodeFeeView({ saveProblem }).saveProblem, null);
});

test("checked SKUs and Change fee rate survive reloads; another drawer body closes it", () => {
  const rateChange = {
    sku: null,
    marketplaces: ["Amazon.com"],
    effectiveDate: "2027-01-01",
    feeRatePercent: "12.",
    visited: ["feeRatePercent"],
  };
  const view = { ...createFeeViewState(), checkedSkus: [" S1 ", "S2", "S2"], rateChange };
  const restored = decodeFeeView(view);
  assert.deepEqual(restored.checkedSkus, [" S1 ", "S2"]);
  assert.deepEqual(restored.rateChange, rateChange);
  assert.deepEqual(
    decodeFeeView({ ...view, rateChange: { ...rateChange, visited: ["other", "effectiveDate"] } })
      .rateChange.visited,
    ["effectiveDate"],
  );
  const editing = {
    sku: "S1",
    isNew: false,
    form: { sku: "S1", company_id: null, expected_version_id: null, periods: [] },
    submitError: null,
    visited: [],
  };
  for (const open of [{ selectedSku: "S1" }, { reviewing: true }, { editing }])
    assert.equal(decodeFeeView({ ...view, ...open }).rateChange, null);
  assert.equal(decodeFeeView({ ...view, rateChange: "open" }).rateChange, null);
  // One SKU's rate change belongs to that SKU's Fee details.
  const one = { ...rateChange, sku: "S1" };
  assert.deepEqual(decodeFeeView({ ...view, selectedSku: "S1", rateChange: one }).rateChange, one);
  for (const selectedSku of [null, "S2"])
    assert.equal(decodeFeeView({ ...view, selectedSku, rateChange: one }).rateChange, null);
  assert.equal(
    decodeFeeView({ ...view, selectedSku: "S1", reviewing: true, rateChange: one }).rateChange,
    null,
  );
});
