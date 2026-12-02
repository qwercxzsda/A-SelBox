// Exercise the real frontend client against the synthetic stack owned by test_frontend_client.py.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { stdout } from "node:process";
import { createApiClient } from "../../src/api/client.ts";
import { assignmentKey } from "../../src/api/assignment-types.ts";
import { DEFAULT_ASSIGNMENT_MEMO } from "../../src/api/assignments.ts";
import { DATASET_CONFIG } from "../../src/api/config.ts";
import { compareDecimals } from "../../src/decimal.ts";
import { readEmailLink } from "../../src/email-link.ts";
import { payoutVersionSelection } from "../../src/payout-report-scope.ts";
import { pageRequest, periodTotalsRequest } from "../api-fixtures.mjs";

const { publishableKey, mailUrl, admin, members } = JSON.parse(readFileSync(0, "utf8"));
const requests = new Set();
const methods = new Set();
const client = createApiClient(
  { supabaseUrl: "http://127.0.0.1:8000", publishableKey },
  (url, init) => {
    const { pathname, searchParams } = new URL(url);
    const grant = searchParams.get("grant_type");
    requests.add(`${init.method ?? "GET"} ${pathname}${grant ? "?grant_type=" + grant : ""}`);
    return fetch(url, init);
  },
);
// A new public method must complete successfully in at least one real caller's session.
const api = Object.fromEntries(
  Object.entries(client).map(([method, call]) => [
    method,
    async (...args) => {
      const result = await call(...args);
      methods.add(method);
      return result;
    },
  ]),
);
const refused = (action, status, code = null) =>
  assert.rejects(action, (error) => error.status === status && error.code === code);
const denied = (action, code) => refused(action, 403, code);
const month = "2026-08";
const REVIEW_YEAR = { year: 2026 };
const REVIEW_RECORDS = { marketplace: "Amazon.com", month, reasons: [], selboxGroups: [] };
const dateFrom = month + "-01";
const dateTo = month + "-31";
const scope = (token, id) =>
  api.fetchWorkspaceRevisions({ accessToken: token, userId: id, areas: [] });

const APP = "http://127.0.0.1:5173/";
const newAddress = () => `coverage-${randomUUID()}@example.invalid`;

async function readMail(path) {
  const response = await fetch(`${mailUrl}/api/v1/${path}`);
  assert.equal(response.status, 200);
  return response.json();
}

/** The link of the count-th email to an address, as the app reads it from the URL it opens. */
async function emailLink(address, count) {
  const query = new URLSearchParams({ query: `to:"${address}"` });
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const { messages } = await readMail(`search?${query}`);
    if (messages.length >= count) {
      const { HTML } = await readMail(`message/${messages[0].ID}`);
      const url = new URL(/href="([^"]+)"/.exec(HTML)[1].replaceAll("&amp;", "&"));
      assert.equal(url.origin + url.pathname, APP);
      return readEmailLink(url.hash);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("The email did not arrive");
}

/** The account's status in User access: "t" once its owner accepted, null without an account. */
async function listedStatus(address) {
  const search = { accessToken: admin.token, search: address };
  const { rows } = await api.fetchDatasetPage(pageRequest("accounts", search));
  return rows.find((row) => row.email === address)?.email_confirmed ?? null;
}

/** Invite, accept, choose a password, sign in and reset it, as the app does. */
async function verifyAccount() {
  const email = newAddress();
  const password = randomUUID();
  const userId = await api.sendInvitation(admin.token, email);
  assert.equal(await listedStatus(email), "f");
  await refused(api.signIn(email, password), 400, "invalid_credentials");
  const invitation = await emailLink(email, 1);
  assert.equal(invitation.type, "invite");
  const session = await api.verifyEmailLink(invitation);
  assert.equal(session.user.id, userId);
  assert.equal((await scope(session.access_token, userId)).account.access_role, "unassigned");
  await denied(api.verifyEmailLink(invitation), "otp_expired");
  assert.equal((await api.updatePassword(session.access_token, password)).id, userId);
  await refused(api.updatePassword(session.access_token, password), 422, "same_password");
  await api.signOut(session.access_token, "others");
  assert.equal(await listedStatus(email), "t");
  await refused(api.sendInvitation(admin.token, email), 409, "already_accepted");
  await refused(api.cancelInvitation(admin.token, userId), 409, "already_accepted");

  const signedIn = await api.signIn(email, password);
  const fresh = await api.refreshSession(signedIn.refresh_token);
  assert.equal((await api.fetchSessionUser(fresh.access_token)).id, userId);

  await api.requestPasswordRecovery(email);
  const recovery = await emailLink(email, 2);
  assert.equal(recovery.type, "recovery");
  const recovered = await api.verifyEmailLink(recovery);
  const newPassword = randomUUID();
  assert.equal((await api.updatePassword(recovered.access_token, newPassword)).id, userId);
  await api.signOut(recovered.access_token, "global");
  // Auth answers 403 to the token of a session it ended.
  await denied(api.fetchSessionUser(fresh.access_token));
  await refused(api.signIn(email, password), 400, "invalid_credentials");
  const changed = await api.signIn(email, newPassword);
  await api.signOut(changed.access_token);
}

async function verifyInvitations() {
  const email = newAddress();
  for (const { token } of members) {
    await denied(api.sendInvitation(token, email), "not_administrator");
    await denied(api.cancelInvitation(token, admin.userId), "not_administrator");
  }
  assert.equal(await listedStatus(email), null);
  await refused(api.sendInvitation(admin.token, "not-an-address"), 400, "invalid_email");
  await denied(api.cancelInvitation(admin.token, admin.userId), "administrator_account");
  const userId = await api.sendInvitation(admin.token, email);
  const link = await emailLink(email, 1);
  await api.cancelInvitation(admin.token, userId);
  assert.equal(await listedStatus(email), null);
  await denied(api.verifyEmailLink(link), "otp_expired");
  await refused(api.cancelInvitation(admin.token, userId), 404, "not_found");
}

async function verifyAuth() {
  await verifyAccount();
  await verifyInvitations();
  // The public acknowledgement is also valid for an unknown address, without sending mail.
  await api.requestPasswordRecovery(newAddress());
}

const RAW_REPORTS = ["ad_invoices", "storage", "aged_storage", "removal_orders"];

async function verifyDatasets(actor, isAdmin) {
  const { token } = actor;
  const pages = {};
  for (const dataset of Object.keys(DATASET_CONFIG)) {
    const search = dataset === "payouts" ? month : dataset === "accounts" ? "@example.invalid" : "";
    const options = pageRequest(dataset, { accessToken: token, search });
    if (!isAdmin && ["finances", "accounts"].includes(dataset)) {
      await denied(api.fetchDatasetPage(options));
      await denied(api.fetchDatasetCount(options));
      continue;
    }
    if (!isAdmin && RAW_REPORTS.includes(dataset)) {
      // The administrator views of Amazon reports give members no rows, not an error.
      const empty = await api.fetchDatasetPage(options);
      assert.deepEqual(empty, { rows: [], totalCount: null }, dataset);
      assert.equal(await api.fetchDatasetCount(options), 0, dataset);
      continue;
    }
    // Pages carry rows only; the count request gives their exact total.
    const page = await api.fetchDatasetPage(options);
    assert.ok(page.rows.length, dataset);
    assert.equal(page.totalCount, null, dataset);
    // The synthetic dataset fits one page.
    assert.equal(await api.fetchDatasetCount(options), page.rows.length, dataset);
    const { idColumns, sortColumns } = DATASET_CONFIG[dataset];
    const identities = (rows) => rows.map((r) => JSON.stringify(idColumns.map((c) => r[c]))).sort();
    for (const column of sortColumns) {
      for (const direction of ["asc", "desc"]) {
        const sorted = await api.fetchDatasetPage({ ...options, sort: { column, direction } });
        assert.deepEqual(identities(sorted.rows), identities(page.rows));
      }
    }
    if (!isAdmin) assert.ok(page.rows.every((row) => row.company_id === actor.company));
    if (dataset === "live") {
      const selections = ["applied", "missing_fee", "not_applicable"].map((status) => [
        { feeStatuses: [status] },
        (row) => row.fee_status === status.toUpperCase(),
      ]);
      if (isAdmin)
        for (const ids of [
          ["selbox"],
          ["selbox", page.rows.find((row) => row.company_id).company_id],
        ])
          selections.push([{ companyIds: ids }, (row) => ids.includes(row.company_id ?? "selbox")]);
      for (const [filters, matches] of selections) {
        const expected = page.rows.filter(matches);
        assert.deepEqual((await api.fetchDatasetPage({ ...options, filters })).rows, expected);
        assert.equal(await api.fetchDatasetCount({ ...options, filters }), expected.length);
      }
    }
    pages[dataset] = page.rows;
  }
  return pages;
}

async function verifyTotals(token) {
  const anchor = await api.fetchLatestTransactionDate({ accessToken: token });
  assert.ok(anchor >= dateFrom && anchor <= dateTo);
  const period = periodTotalsRequest({ accessToken: token, dateFrom, dateTo });
  assert.ok((await api.fetchTransactionPeriodTotals(period)).length);
  assert.ok((await api.fetchTransactionTypeTotals({ ...period, currency: "USD" })).length);
  for (const granularity of ["day", "week"]) {
    assert.ok((await api.fetchTransactionTrends({ ...period, granularity })).length);
  }
}

async function verifyPayout(token, version) {
  const report = { ...version, accessToken: token, pageIndex: 0 };
  assert.ok((await api.fetchPayoutHistory(report)).rows.some((r) => r.id === version.reportId));
  assert.equal((await api.fetchPayoutVersion(report)).id, version.reportId);
  const records = await api.fetchPayoutRecords(token, version.reportId, 0);
  assert.ok(records.rows.length);
  const amounts = await api.fetchPayoutTypeTotals(token, version.reportId, version.currency);
  assert.ok(amounts.length);
  const filtered = await api.fetchPayoutRecords(token, version.reportId, 0, undefined, [
    amounts[0].type,
  ]);
  assert.ok(filtered.rows.length && filtered.rows.every((r) => r.amount_type === amounts[0].type));
  const readiness = await api.fetchPayoutReadiness(token, month, [version.companyId]);
  assert.deepEqual(
    readiness.map((r) => r.company_id),
    [version.companyId],
  );
}

async function verifyAdminReads(token, rawRows, sku, companyId) {
  assert.ok((await api.fetchSkuOptions(token)).includes(sku));
  for (const row of rawRows) {
    const selection = { source: "FINANCES", rowId: row.id, versionId: row.version_id };
    const source = await api.fetchFinancialSourceRecord(token, selection);
    assert.equal(source?.id, row.id);
    // A SKU or account amount belongs to no invoice, removal order or storage month.
    const charges = await api.fetchFinancialDocumentCharges(token, selection);
    if (source.route === "SKU" || source.route === "SELBOX") assert.equal(charges, null);
    else if (charges) assert.equal(charges.currency, source.currency);
  }
  const raw = rawRows[0];
  // A raw row has one instant, in the UTC text format of the transaction rows.
  assert.match(raw.posted_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/);
  assert.ok(raw.unit_id && raw.transaction_id);
  const orders = new Set(rawRows.map((row) => row.customer_order_id).filter(Boolean));
  assert.ok(orders.size);
  for (const search of [raw.transaction_id, ...orders, "unknown-ID"]) {
    const options = pageRequest("finances", {
      accessToken: token,
      search,
      searchValues: { skus: [], sources: [], marketplaces: [], amountTypes: [] },
    });
    const expected = rawRows.filter(
      (row) => row.transaction_id === search || row.customer_order_id === search,
    );
    if (orders.has(search))
      assert.deepEqual(new Set(expected.map((row) => row.is_current)), new Set(["false", "true"]));
    assert.deepEqual((await api.fetchDatasetPage(options)).rows, expected);
    assert.equal(await api.fetchDatasetCount(options), expected.length);
  }
  await verifyFinancialReview(token);
  await api.fetchPayoutSetupBlockers(token, companyId, month);
}

/** The months' record counts are the exact totals of the matching records pages. */
async function verifyFinancialReview(token) {
  const months = (await api.fetchReviewMonths(token, REVIEW_YEAR)).filter(
    (row) => row.month === month && row.marketplace === REVIEW_RECORDS.marketplace,
  );
  assert.ok(months.some((row) => row.measure === "FINANCES"));
  for (const outcome of ["DIFFERENCE", "SELBOX"]) {
    const scope = { ...REVIEW_RECORDS, outcome };
    const rows = await api.fetchFinancialOutcomes(token, scope, 0);
    const counts = months.filter((row) => row.measure === outcome);
    const total = counts.reduce((sum, row) => sum + row.count, 0);
    assert.equal(rows.length, Math.min(total, 50));
    // One code, then two: the page holds the records of the listed reasons or groups.
    for (const chosen of [counts.slice(0, 1), counts.slice(0, 2)]) {
      if (!chosen.length) continue;
      const codes = chosen.map((row) => row.reason ?? row.selboxGroup);
      const narrowed = await api.fetchFinancialOutcomes(
        token,
        outcome === "DIFFERENCE" ? { ...scope, reasons: codes } : { ...scope, selboxGroups: codes },
        0,
      );
      const count = chosen.reduce((sum, row) => sum + row.count, 0);
      assert.equal(narrowed.length, Math.min(count, 50));
    }
  }
}

async function verifyReadWorkspace(actor, isAdmin) {
  const { token, userId } = actor;
  const { account } = await api.fetchWorkspaceRevisions({
    accessToken: token,
    userId,
    areas: ["finances", "references", "fees", "payouts", "inventory"],
  });
  assert.equal(account.access_role, isAdmin ? "administrator" : "member");
  const companies = await api.fetchCompanies(token);
  const skus = await api.fetchSkuAssignments(token);
  const inventory = await api.fetchInventoryRows(token, account);
  assert.ok((await api.fetchInventoryCaptures(token)).length);
  assert.ok(companies.length && skus.length && inventory.length);
  if (!isAdmin) {
    assert.equal(companies.length, 1);
    assert.ok(inventory.every((r) => r.company_id === actor.company));
  }
  const fees = await api.fetchSkuConfiguration(token);
  const owned = fees.items.find((item) => item.key_id && item.periods.length);
  assert.ok(owned);
  const history = await api.fetchSkuConfigurationHistory(token, owned.key_id);
  assert.ok(history.rows.some((version) => version.periods.length));

  const pages = await verifyDatasets(actor, isAdmin);
  await verifyTotals(token);
  const version = payoutVersionSelection(pages.payouts[0]);
  await verifyPayout(token, version);
  if (!isAdmin) {
    await denied(api.fetchSkuOptions(token));
    await denied(
      api.fetchFinancialOutcomes(token, { ...REVIEW_RECORDS, outcome: "DIFFERENCE" }, 0),
    );
    await denied(api.fetchReviewMonths(token, REVIEW_YEAR));
    // Members read only their own company's current assignments.
    const own = await api.fetchReferenceAssignments(token, "member");
    assert.ok(own.every((row) => row.companyId === actor.company && row.warning === null));
    await denied(api.fetchPayoutSetupBlockers(token, version.companyId, month));
    await denied(api.fetchPayoutRecords(token, actor.foreignReport, 0));
    return;
  }
  await verifyAdminReads(token, pages.finances, owned.sku, version.companyId);
  await verifyInvoiceLines(pages.ad_invoices[0]);
  await verifyReportSourceRecords(pages);
  await verifyImportTimes();
  verifyStorageFigures(pages.storage[0]);
}

/** The fixture's North American storage row keeps Amazon's figures in the two-rate form. */
function verifyStorageFigures(row) {
  const figures = {
    average_quantity_on_hand: "2.5",
    estimated_total_item_volume: "0.96",
    base_rate: "0.78",
    utilization_surcharge_rate: "0",
    est_vol_for_sus: "0",
    est_base_msf: "0.75",
    est_sus: "0",
  };
  for (const [column, value] of Object.entries(figures))
    assert.equal(compareDecimals(row[column], value), 0, column);
  assert.equal(row.storage_rate, null);
  assert.equal(row.storage_utilization_ratio, "9.2");
  assert.equal(row.product_size_tier, "Standard-Size");
  assert.equal(row.volume_units, "cubic feet");
}

/** One import time per source and region for the administrator; members are refused. */
async function verifyImportTimes() {
  const times = await api.fetchSourceImportTimes(admin.token);
  const scopes = times.map((row) => `${row.source} ${row.amazon_scope}`);
  assert.ok(times.length && new Set(scopes).size === times.length);
  for (const member of members) await denied(api.fetchSourceImportTimes(member.token));
}

/** An invoice's lines are read by its version; members get none of them. */
async function verifyInvoiceLines(invoice) {
  const request = { versionId: invoice.version_id, lineCount: Number(invoice.line_count) };
  const lines = await api.fetchAdInvoiceLines(admin.token, request);
  assert.ok(lines.length && lines.every((line) => line.currency === invoice.currency));
  for (const member of members)
    assert.deepEqual(await api.fetchAdInvoiceLines(member.token, { ...request, lineCount: 0 }), []);
}

/**
 * A report record opens the Raw data row it comes from; an invoice line opens its invoice.
 * Members read the same views and get no row.
 */
async function verifyReportSourceRecords(pages) {
  const invoice = pages.ad_invoices[0];
  const [line] = await api.fetchAdInvoiceLines(admin.token, {
    versionId: invoice.version_id,
    lineCount: Number(invoice.line_count),
  });
  const selections = [
    [{ source: "AD_INVOICE", rowId: line.id, versionId: invoice.version_id }, invoice.id],
    ...[
      ["STORAGE", "storage"],
      ["AGED_STORAGE", "aged_storage"],
      ["REMOVAL_ORDER", "removal_orders"],
    ].map(([source, dataset]) => {
      const [row] = pages[dataset];
      return [{ source, rowId: row.id, versionId: row.version_id }, row.id];
    }),
  ];
  for (const [selection, id] of selections) {
    assert.equal((await api.fetchReportSourceRecord(admin.token, selection))?.id, id);
    for (const member of members)
      assert.equal(await api.fetchReportSourceRecord(member.token, selection), null);
  }
}

async function verifyEdits() {
  const member = members[0];
  const created = await api.createCompany(admin.token, "Temporary client coverage");
  assert.ok(created.created);
  const original = (await scope(member.token, member.userId)).account;
  await denied(api.createCompany(member.token, "Member cannot create"));
  await denied(api.deleteCompany(member.token, created.id));
  await denied(
    api.setCompanyMembership({
      accessToken: member.token,
      account: original,
      companyId: created.id,
    }),
  );
  const moved = await api.setCompanyMembership({
    accessToken: admin.token,
    account: original,
    companyId: created.id,
  });
  assert.equal((await scope(member.token, member.userId)).account.company_id, created.id);
  await api.setCompanyMembership({
    accessToken: admin.token,
    account: moved,
    companyId: original.company_id,
  });
  assert.ok((await api.deleteCompany(admin.token, created.id)).deleted);
  const changes = [
    {
      sku: "COVERAGE-NEW",
      company_id: member.company,
      expected_version_id: null,
      periods: [],
    },
  ];
  await denied(api.publishSkuConfiguration({ accessToken: member.token, changes }));
  assert.equal(
    (await api.publishSkuConfiguration({ accessToken: admin.token, changes })).changed_count,
    1,
  );
  await verifyAssignmentEdits(member, members[1]);
}

/** An administrator assigns the seeded promotion to one member's company; only that member reads it. */
async function verifyAssignmentEdits(member, other) {
  const coupon = (await api.fetchReferenceAssignments(admin.token, "administrator")).find(
    (row) => row.kind === "PROMOTION" && row.nativeId === "coupon",
  );
  assert.ok(coupon, "the seeded promotion");
  assert.equal(coupon.companyId, null);
  assert.equal(coupon.warning, "NO_ASSIGNMENT");
  // Amazon's promotion record names its marketplace; no Finances charge names the promotion.
  assert.deepEqual(coupon.marketplaceNames, ["Amazon.com"]);
  const sameId = (row) => assignmentKey(row) === assignmentKey(coupon);
  const readBy = async (actor) => {
    const reader = actor === admin ? "administrator" : "member";
    return (await api.fetchReferenceAssignments(actor.token, reader)).find(sameId);
  };
  const change = (row, companyId, memo) => ({ companyId, memo, expectedVersionId: row.versionId });
  await denied(
    api.setReferenceAssignment(member.token, coupon, change(coupon, member.company, "Denied")),
  );
  assert.equal(await readBy(member), undefined);
  const versionId = await api.setReferenceAssignment(
    admin.token,
    coupon,
    change(coupon, member.company, "Synthetic assignment"),
  );
  const visible = await readBy(member);
  assert.ok(visible);
  assert.equal(visible.companyId, member.company);
  assert.equal(visible.versionId, versionId);
  assert.deepEqual(visible.marketplaceNames, ["Amazon.com"]);
  // Review fields reveal other companies' SKU ownership and never reach members.
  assert.deepEqual(
    [visible.origin, visible.warning, visible.suggestedCompanyId, visible.products],
    [null, null, null, []],
  );
  assert.equal(await readBy(other), undefined);
  const assigned = await readBy(admin);
  assert.equal(assigned.origin, "ADMINISTRATOR");
  // A save that names an older version is refused, not applied over the newer one.
  await assert.rejects(
    api.setReferenceAssignment(admin.token, assigned, change(coupon, null, "Stale")),
    (error) => error.status === 409,
  );
  const cleared = await api.setReferenceAssignment(
    admin.token,
    assigned,
    change(assigned, null, ""),
  );
  assert.equal(await readBy(member), undefined);
  const history = await api.fetchAssignmentHistory(admin.token, assigned.keyId, cleared);
  assert.deepEqual(
    history.slice(0, 2).map((version) => [version.companyId, version.memo]),
    [
      [null, DEFAULT_ASSIGNMENT_MEMO],
      [member.company, "Synthetic assignment"],
    ],
  );
}

await verifyAuth();
await verifyReadWorkspace(admin, true);
for (const member of members) await verifyReadWorkspace(member, false);
await verifyEdits();
assert.deepEqual([...methods].sort(), Object.keys(client).sort());
// Pin the wire contract independently of client composition. A method can still return
// successfully if a lookup, separate HEAD count or second phase of a paged read disappears.
const endpoints = {
  "POST /auth/v1/": [
    "verify",
    "token?grant_type=password",
    "token?grant_type=refresh_token",
    "recover",
    "logout",
  ],
  "GET /auth/v1/": ["user"],
  "PUT /auth/v1/": ["user"],
  "POST /functions/v1/": ["invitations"],
  "GET /rest/v1/": [
    "companies",
    "company_skus",
    "latest_inventory_captures",
    "latest_inventory_items",
    "latest_company_payout_reports",
    "company_payout_reports",
    "assignment_versions",
    "rpc/workspace_revisions",
    "rpc/account_directory",
    "rpc/payout_readiness",
    "rpc/payout_setup_blockers",
    "rpc/financial_outcome_page",
    "rpc/financial_review_months",
    "current_ad_invoices",
    "current_ad_invoice_lines",
    "current_storage_rows",
    "current_aged_storage_rows",
    "current_removal_order_rows",
  ],
  "HEAD /rest/v1/": [
    "latest_company_payout_reports",
    "rpc/account_directory",
    "current_ad_invoices",
    "current_storage_rows",
    "current_aged_storage_rows",
    "current_removal_order_rows",
  ],
  "POST /rest/v1/rpc/": [
    "sku_filter_options",
    "sku_configuration",
    "sku_configuration_history",
    "publish_sku_configuration",
    "create_company",
    "delete_company",
    "set_company_membership",
    "reference_assignments",
    "set_reference_assignment",
    "financial_source_record",
    "financial_document_charges",
    "transaction_page",
    "transaction_count",
    "source_transaction_page",
    "source_transaction_count",
    "source_import_times",
    "transaction_totals",
    "payout_report_records",
    "payout_report_totals",
    "payout_search_months",
  ],
};
assert.deepEqual(
  [...requests].sort(),
  Object.entries(endpoints)
    .flatMap(([prefix, names]) => names.map((name) => prefix + name))
    .sort(),
);
stdout.write(
  `${methods.size} frontend methods verified over ${requests.size} HTTP method/route combinations.\n`,
);
