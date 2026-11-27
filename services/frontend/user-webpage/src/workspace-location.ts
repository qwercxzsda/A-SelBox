import type { AppAccount } from "./api/types.ts";
import { isTableDataset } from "./api/config.ts";
import { isJsonObject } from "./api/validation.ts";
import { decodeWorkspaceTab } from "./workspace-tabs.ts";
import { decodeDatasetView, decodeFeeView, decodeInventoryView } from "./workspace-view-codec.ts";
import { decodeCompanyList } from "./companies-view.ts";
import {
  decodeAssignmentList,
  memberAssignmentList,
  readAssignmentLocation,
  writeAssignmentLocation,
  type AssignmentListState,
} from "./assignments-view.ts";
import { decodeReadinessDrawer, decodePayoutHistoryState } from "./payout-report-view.ts";
import { SELBOX_COMPANY } from "./filter-options.ts";
import { decodePayoutVersionSelection } from "./payout-report-scope.ts";
import { decodeFinancialReviewView } from "./financial-review-view.ts";
import { withoutWorkspaceLocation } from "./router-search.ts";
import { pausedFeeDrafts } from "./workspace-view-state.ts";
import { decodeRawDataset } from "./raw-data-view.ts";
import {
  nullableValues,
  readDatasetLocation,
  readInventoryLocation,
  readListPosition,
  writeDatasetLocation,
  writeInventoryLocation,
  writeListPosition,
} from "./workspace-list-location.ts";

type Preferences = ReadonlyMap<string, unknown>;

function memberScoped(account: AppAccount, view: AssignmentListState): AssignmentListState {
  return account.access_role === "administrator" ? view : memberAssignmentList(view);
}

function reportSelection(params: URLSearchParams) {
  const currency = params.get("reportCurrency");
  const marketplace = params.get("reportMarketplace");
  return decodePayoutVersionSelection({
    reportId: params.get("report"),
    companyId: params.get("reportCompany"),
    month: params.get("reportMonth"),
    currency: currency === "" ? null : (currency ?? undefined),
    marketplaceName: marketplace === "" ? null : (marketplace ?? undefined),
  });
}

/** Only read-only navigation is shareable. Drafts, tokens, amounts and access roles never enter URLs. */
export function locationPreference(
  url: URL,
  account: AppAccount,
  name: string,
  saved: unknown,
): unknown {
  if (!url.searchParams.has("tab")) return saved;
  const p = url.searchParams;
  const tab = decodeWorkspaceTab(p.get("tab"), account);
  const selected = reportSelection(p);
  if (name === "tab") return tab;
  // Raw data names its open sub-tab in `raw=`; that sub-tab's list uses the dataset parameters.
  const listed =
    tab === "raw-data" ? decodeRawDataset(p.get("raw")) : isTableDataset(tab) ? tab : null;
  if (name === "raw-data:dataset" && tab === "raw-data") return listed;
  if (name === "datasets" && listed) {
    const views = isJsonObject(saved) ? saved : {};
    const view = readDatasetLocation(p, listed);
    if (account.access_role !== "administrator")
      view.filters.companyIds = view.filters.companyIds.filter((id) => id !== SELBOX_COMPANY);
    if (listed === "payouts") view.selectedRowId = selected?.reportId ?? null;
    return { ...views, [listed]: view };
  }
  if (name === "inventory" && tab === "inventory") {
    const view = readInventoryLocation(p);
    if (account.access_role !== "administrator") view.companyIds = [];
    return view;
  }
  if (name === "payout-readiness-drawer" && tab === "payouts")
    return account.access_role === "administrator" && !selected
      ? decodeReadinessDrawer({ month: p.get("readiness") })
      : null;
  if (name === "payout-report-history" && tab === "payouts") {
    return { ...decodePayoutHistoryState(saved), selected };
  }
  if (name === "fees" && tab === "fees") {
    const selectedSku = p.get("row");
    const administrator = account.access_role === "administrator";
    const view = {
      ...(isJsonObject(saved) ? saved : {}),
      ...readListPosition(p),
      selectedSku,
      skus: p.getAll("sku"),
      companyIds: administrator ? nullableValues(p, "company") : [],
      marketplaces: p.getAll("marketplace"),
      statuses: administrator ? p.getAll("status") : [],
    };
    if (!selectedSku) return view;
    const decoded = decodeFeeView(view);
    const { editing } = decoded;
    if (!editing || (!editing.isNew && editing.sku === selectedSku))
      return { ...view, reviewing: false };
    return { ...view, reviewing: false, editing: null, editorDrafts: pausedFeeDrafts(decoded) };
  }
  if (name === "companies:list" && tab === "companies")
    return decodeCompanyList({
      ...readListPosition(p),
      selected: p.get("row"),
      sortColumn: p.get("sort"),
      sortDirection: p.get("order"),
    });
  if (name === "assignments:list" && tab === "assignments")
    return memberScoped(account, readAssignmentLocation(p, saved));
  if (tab === "financial-review" && name === "financial-review:view") {
    // `marketplace` is an open panel; `in` names the marketplace of a month opened from a count.
    const marketplace = p.get("marketplace");
    return decodeFinancialReviewView({
      panel: marketplace !== null,
      marketplace: marketplace ?? p.get("in"),
      year: p.get("year"),
      month: p.get("row"),
      reasons: p.getAll("reason"),
      selboxGroups: p.getAll("group"),
    });
  }
  return saved;
}

export function workspaceLocation(url: URL, account: AppAccount, preferences: Preferences): URL {
  const next = withoutWorkspaceLocation(url);
  const p = next.searchParams;
  const tab = decodeWorkspaceTab(preferences.get("tab"), account);
  p.set("tab", tab);
  let selected = null;
  if (isTableDataset(tab)) {
    const views = preferences.get("datasets");
    const view = decodeDatasetView(isJsonObject(views) ? views[tab] : null, tab);
    writeDatasetLocation(p, view);
    if (tab === "payouts") {
      const drawer = decodeReadinessDrawer(
        preferences.has("payout-readiness-drawer")
          ? preferences.get("payout-readiness-drawer")
          : locationPreference(url, account, "payout-readiness-drawer", null),
      );
      if (drawer && account.access_role === "administrator" && !view.selectedRowId)
        p.set("readiness", drawer.month);
      const history = decodePayoutHistoryState(preferences.get("payout-report-history"));
      if (history.selected?.reportId === view.selectedRowId) selected = history.selected;
      if (
        !preferences.has("payout-report-history") &&
        decodeWorkspaceTab(url.searchParams.get("tab"), account) === "payouts"
      ) {
        const incoming = reportSelection(url.searchParams);
        if (!preferences.has("datasets") || incoming?.reportId === view.selectedRowId)
          selected = incoming;
      }
    }
  } else if (tab === "inventory") {
    const view = decodeInventoryView(preferences.get("inventory"));
    if (account.access_role !== "administrator") view.companyIds = [];
    writeInventoryLocation(p, view);
  } else if (tab === "fees") {
    const view = decodeFeeView(
      preferences.get("fees") ?? locationPreference(url, account, "fees", null),
    );
    const administrator = account.access_role === "administrator";
    writeListPosition(p, { ...view, selectedRowId: view.selectedSku });
    for (const sku of view.skus) p.append("sku", sku);
    if (administrator) {
      for (const id of view.companyIds) p.append("company", JSON.stringify(id));
      for (const status of view.statuses) p.append("status", status);
    }
    for (const marketplace of view.marketplaces) p.append("marketplace", marketplace);
  } else if (tab === "companies") {
    const view = decodeCompanyList(
      preferences.get("companies:list") ?? locationPreference(url, account, "companies:list", null),
    );
    writeListPosition(p, { ...view, selectedRowId: view.selected });
    p.set("sort", view.sortColumn);
    p.set("order", view.sortDirection);
  } else if (tab === "assignments") {
    const view = decodeAssignmentList(
      preferences.get("assignments:list") ??
        locationPreference(url, account, "assignments:list", null),
    );
    writeAssignmentLocation(p, memberScoped(account, view));
  }
  if (tab === "raw-data") {
    const raw = decodeRawDataset(
      preferences.get("raw-data:dataset") ??
        locationPreference(url, account, "raw-data:dataset", null),
    );
    const views = preferences.get("datasets");
    p.set("raw", raw);
    writeDatasetLocation(p, decodeDatasetView(isJsonObject(views) ? views[raw] : null, raw));
  }
  if (tab === "financial-review") {
    const review = decodeFinancialReviewView(
      preferences.get("financial-review:view") ??
        locationPreference(url, account, "financial-review:view", null),
    );
    if (review.panel && review.marketplace) p.set("marketplace", review.marketplace);
    p.set("year", String(review.year));
    const month = review.marketplace ? review.month : "";
    if (month) p.set("row", month);
    // The Reason filter is the tab's; groups belong to the open month.
    for (const reason of review.reasons) p.append("reason", reason);
    if (month) {
      for (const group of review.selboxGroups) p.append("group", group);
      if (!review.panel && review.marketplace) p.set("in", review.marketplace);
    }
  }
  if (selected) {
    p.set("report", selected.reportId);
    p.set("reportCompany", selected.companyId);
    p.set("reportMonth", selected.month);
    p.set("reportCurrency", selected.currency ?? "");
    p.set("reportMarketplace", selected.marketplaceName ?? "");
  }
  return next;
}
