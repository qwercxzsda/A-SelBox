import { CompanyGrant } from "./company-grant-context.ts";
import { decodeFinancialReviewView } from "./financial-review-view.ts";
import { decodeRawDataset } from "./raw-data-view.ts";
import { decodeAssignmentList } from "./assignments-view.ts";
import { CLEARED_FEE_FILTERS } from "./fee-filters.ts";
import { RecordNavigation, type RecordDestination } from "./record-navigation.ts";
import { Tabs } from "@mantine/core";
import { useEffect, type SetStateAction } from "react";
import type { DatasetFilters, RawDatasetKey, TableDatasetKey } from "./api/types.ts";
import { ErrorAlert } from "./ErrorAlert.tsx";
import { FinanceDataset } from "./FinanceDataset.tsx";
import type { Identity } from "./auth-session.ts";
import { CurrentFees } from "./CurrentFees.tsx";
import { Inventory } from "./Inventory.tsx";
import { Assignments } from "./Assignments.tsx";
import { FinancialReview } from "./FinancialReview.tsx";
import { RawData } from "./RawData.tsx";
import { useSkuConfiguration } from "./use-sku-configuration.ts";
import {
  createDatasetViewState,
  createFeeViewState,
  pausedFeeDrafts,
  createInventoryViewState,
  type DatasetViewState,
} from "./workspace-view-state.ts";
import { useWorkspacePreference } from "./use-workspace-preference.ts";
import { decodeDatasetViews, decodeFeeView, decodeInventoryView } from "./workspace-view-codec.ts";
import { normalizeDatasetFilters } from "./dataset-filters.ts";
import { Companies } from "./Companies.tsx";
import { decodeCompanyReturnTab, type CompanyReturnTab } from "./companies-view.ts";
import { useWorkspaceNavigationFocus } from "./use-workspace-navigation-focus.ts";
import { decodeWorkspaceTab, workspaceDocumentTitle, type WorkspaceTab } from "./workspace-tabs.ts";
import { WorkspaceTabList } from "./WorkspaceTabList.tsx";

interface WorkspaceProps {
  identity: Identity;
  onRetry: () => Promise<void>;
  isUpdating: boolean;
  updateError: string | null;
}

export function FinanceWorkspace(props: WorkspaceProps) {
  const [tab, setTab] = useWorkspacePreference<WorkspaceTab>(
    "tab",
    () => "live",
    (value) => decodeWorkspaceTab(value, props.identity.account),
  );
  const activeTab = useWorkspaceNavigationFocus(tab);
  const [companyReturnTo, setCompanyReturnTo] = useWorkspacePreference<CompanyReturnTab | null>(
    "companies:return-to",
    () => null,
    decodeCompanyReturnTab,
  );
  const [inventoryViewState, setInventoryViewState, correctInventoryViewState] =
    useWorkspacePreference("inventory", createInventoryViewState, decodeInventoryView);
  const [datasetViews, setDatasetViews, correctDatasetViews] = useWorkspacePreference<
    Partial<Record<TableDatasetKey, DatasetViewState>>
  >("datasets", () => ({}), decodeDatasetViews);
  const [feeViewState, setFeeViewState] = useWorkspacePreference(
    "fees",
    createFeeViewState,
    decodeFeeView,
  );
  const reviewView = useWorkspacePreference(
    "financial-review:view",
    () => decodeFinancialReviewView(null),
    decodeFinancialReviewView,
  );
  const assignmentView = useWorkspacePreference(
    "assignments:list",
    () => decodeAssignmentList(null),
    decodeAssignmentList,
  );
  const [, setAssignmentView] = assignmentView;
  const [raw, setRaw] = useWorkspacePreference<RawDatasetKey>(
    "raw-data:dataset",
    () => "finances",
    decodeRawDataset,
  );
  const feeConfiguration = useSkuConfiguration(
    props.identity,
    props.onRetry,
    setFeeViewState,
    tab === "fees",
  );
  const [grantCompany, setGrantCompany] = useWorkspacePreference<string | null>(
    "grant-company",
    () => null,
    (value) => (typeof value === "string" ? value : null),
  );
  const documentTitle = workspaceDocumentTitle(tab, props.identity);
  useEffect(() => {
    document.title = documentTitle;
  }, [documentTitle]);

  function addCompany(from: CompanyReturnTab) {
    setCompanyReturnTo(from);
    setTab("companies");
  }

  /** Updates one dataset's view through `write`: a user's change, or a correction. */
  function datasetViewWriter(write: typeof setDatasetViews) {
    return (dataset: TableDatasetKey, update: SetStateAction<DatasetViewState>) => {
      write((current) => {
        const previous = current[dataset] ?? createDatasetViewState(dataset);
        return {
          ...current,
          [dataset]: typeof update === "function" ? update(previous) : update,
        };
      });
    };
  }
  const updateDatasetView = datasetViewWriter(setDatasetViews);
  const correctDatasetView = datasetViewWriter(correctDatasetViews);

  /** Open a list on its first page with only `filters` applied. */
  function showFiltered(
    dataset: "accounts" | "live" | RawDatasetKey,
    filters: Partial<DatasetFilters>,
    search = "",
  ) {
    updateDatasetView(dataset, (previous) => ({
      ...previous,
      search,
      filters: { ...normalizeDatasetFilters(), ...filters },
      pagination: { ...previous.pagination, pageIndex: 0 },
      selectedRowId: null,
    }));
    if (dataset !== "accounts" && dataset !== "live") {
      setRaw(dataset);
      setTab("raw-data");
    } else setTab(dataset);
  }

  function openRecordList(
    destination: RecordDestination,
    search: string,
    filters: Partial<DatasetFilters> = {},
  ) {
    if (destination === "assignments") {
      setAssignmentView((current) => ({
        ...decodeAssignmentList(null),
        pageSize: current.pageSize,
        search,
      }));
      setTab(destination);
    } else if (destination === "fees") {
      setFeeViewState((current) => ({
        ...current,
        editing: null,
        editorDrafts: pausedFeeDrafts(current),
        ...CLEARED_FEE_FILTERS,
        search,
        pageIndex: 0,
        selectedSku: null,
        reviewing: false,
      }));
      setTab(destination);
    } else showFiltered(destination, filters, search);
  }

  function showCompanyMembers(companyId: string) {
    setCompanyReturnTo(null);
    showFiltered("accounts", { companyIds: [companyId] });
  }

  function showSkuTransactions(sku: string) {
    showFiltered("live", { skus: [sku] });
  }
  return (
    <CompanyGrant
      value={{
        companyId: grantCompany,
        clear: () => {
          setGrantCompany(null);
        },
      }}
    >
      <RecordNavigation value={openRecordList}>
        {props.updateError ? (
          <ErrorAlert
            title="Could not check for updates"
            detail={props.updateError}
            // Inventory is a daily snapshot: its check repeats on its own, with no manual retry.
            // Elsewhere a Retry during a running check is queued, never ignored, so it stays enabled.
            {...(tab === "inventory"
              ? { retriesAutomatically: true as const }
              : { onRetry: () => void props.onRetry() })}
          />
        ) : null}
        <Tabs
          value={tab}
          onChange={(value) => {
            const next = decodeWorkspaceTab(value, props.identity.account);
            if (next !== value) return;
            if (next === "companies") setCompanyReturnTo(null);
            setGrantCompany(null);
            setTab(next);
          }}
          className="dataset-tabs"
        >
          <WorkspaceTabList identity={props.identity} active={tab} activeTabRef={activeTab} />
          <Tabs.Panel value={tab} pt="md">
            {tab === "companies" ? (
              <Companies
                updating={props.isUpdating}
                identity={props.identity}
                returnTo={companyReturnTo}
                onReturn={() => {
                  if (companyReturnTo) setTab(companyReturnTo);
                  setCompanyReturnTo(null);
                }}
                onGrantAccess={(id) => {
                  setGrantCompany(id);
                  showFiltered("accounts", {});
                }}
                onShowMembers={showCompanyMembers}
                onShowTransactions={showSkuTransactions}
              />
            ) : tab === "inventory" ? (
              <Inventory
                updating={props.isUpdating}
                identity={props.identity}
                viewState={inventoryViewState}
                onViewStateChange={setInventoryViewState}
                onViewStateCorrect={correctInventoryViewState}
                onShowTransactions={showSkuTransactions}
              />
            ) : tab === "assignments" ? (
              <Assignments
                view={assignmentView}
                updating={props.isUpdating}
                identity={props.identity}
                onShowTransactions={showSkuTransactions}
                onAddCompany={() => {
                  addCompany("assignments");
                }}
              />
            ) : tab === "raw-data" ? (
              <RawData
                raw={raw}
                setRaw={setRaw}
                updating={props.isUpdating}
                identity={props.identity}
                onRetry={props.onRetry}
                views={datasetViews}
                onViewChange={updateDatasetView}
                onViewCorrect={correctDatasetView}
                onShowTransactions={showSkuTransactions}
              />
            ) : tab === "financial-review" ? (
              <FinancialReview
                onShowTransactions={showSkuTransactions}
                identity={props.identity}
                preference={reviewView}
              />
            ) : tab === "fees" ? (
              <CurrentFees
                updating={props.isUpdating}
                identity={props.identity}
                controller={feeConfiguration}
                viewState={feeViewState}
                onViewStateChange={setFeeViewState}
                onShowTransactions={showSkuTransactions}
                onAddCompany={() => {
                  addCompany("fees");
                }}
              />
            ) : (
              <FinanceDataset
                updating={props.isUpdating}
                key={tab}
                dataset={tab}
                onAddCompany={() => {
                  addCompany("accounts");
                }}
                onShowTransactions={showSkuTransactions}
                identity={props.identity}
                onRetry={props.onRetry}
                viewState={datasetViews[tab] ?? createDatasetViewState(tab)}
                onViewStateChange={(update) => {
                  updateDatasetView(tab, update);
                }}
                onViewStateCorrect={(update) => {
                  correctDatasetView(tab, update);
                }}
              />
            )}
          </Tabs.Panel>
        </Tabs>
      </RecordNavigation>
    </CompanyGrant>
  );
}
