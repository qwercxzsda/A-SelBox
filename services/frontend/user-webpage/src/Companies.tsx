import { paginateLocalList } from "./local-list.ts";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Group, Text } from "@mantine/core";
import type { Company } from "./api/types.ts";
import type { Identity } from "./auth-session.ts";
import { CompanyCreateModal } from "./CompanyCreateModal.tsx";
import { useCompanyDirectory } from "./company-directory-context.ts";
import { ListToolbar } from "./ListToolbar.tsx";
import { ListPageNavigation } from "./ListPageNavigation.tsx";
import { revealSection } from "./reveal-section.ts";
import { showsBottomPager } from "./pagination.ts";
import { CompanyTable } from "./CompanyTable.tsx";
import { CompanyDetails } from "./CompanyDetails.tsx";
import { DetailDrawer } from "./DetailDrawer.tsx";
import { useWorkspacePreference } from "./use-workspace-preference.ts";
import { useDrawerFocusReturn } from "./use-drawer-focus-return.ts";
import { WorkspaceHeader } from "./WorkspaceHeader.tsx";
import {
  COMPANY_RETURN_TABS,
  decodeCompanyList,
  companyPageIndex,
  orderCompanies,
  type CompanyListState,
  type CompanyReturnTab,
} from "./companies-view.ts";
import "./Companies.css";

export function Companies({
  identity,
  returnTo,
  onReturn,
  onGrantAccess,
  onShowMembers,
  onShowTransactions,
  updating,
}: {
  identity: Identity;
  returnTo: CompanyReturnTab | null;
  onReturn: () => void;
  onGrantAccess: (companyId: string) => void;
  onShowMembers: (companyId: string) => void;
  onShowTransactions: (sku: string) => void;
  updating: boolean;
}) {
  const { companies, isCreating } = useCompanyDirectory();
  const [notice, setNotice] = useState<string | null>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (notice) noticeRef.current?.focus();
  }, [notice]);
  const [state, setState] = useWorkspacePreference(
    "companies:list",
    () => decodeCompanyList(null),
    decodeCompanyList,
  );
  const [creating, setCreating] = useWorkspacePreference(
    "company-create:opened",
    () => returnTo !== null,
    (value) => value === true,
  );
  useEffect(() => {
    if (returnTo !== null) setCreating(true);
  }, [returnTo, setCreating]);
  const returnLabel = returnTo ? COMPANY_RETURN_TABS[returnTo] : null;
  const assignments = useMemo(() => {
    const grouped = new Map<string, Set<string>>();
    for (const assignment of identity.assignments) {
      const skus = grouped.get(assignment.company_id) ?? new Set<string>();
      skus.add(assignment.sku);
      grouped.set(assignment.company_id, skus);
    }
    return new Map([...grouped].map(([companyId, skus]) => [companyId, [...skus].sort()]));
  }, [identity.assignments]);
  const query = state.search.trim().toLocaleLowerCase();
  const filtered = orderCompanies(
    companies.filter((company) =>
      [company.name, company.id].some((value) => value.toLocaleLowerCase().includes(query)),
    ),
    assignments,
    state,
  );
  const {
    visibleItems: visible,
    pageIndex,
    pageCount,
  } = paginateLocalList(filtered, state.pageIndex, state.pageSize);
  const selected = companies.find(({ id }) => id === state.selected) ?? null;
  const detailsFocus = useDrawerFocusReturn({
    opened: selected !== null && !creating,
    fallbackRef: controlsRef,
  });
  function change(patch: Partial<CompanyListState>) {
    if (patch.selected) detailsFocus.rememberOpener();
    setState((current) => ({ ...current, ...patch }));
  }
  function showControls() {
    revealSection(controlsRef.current);
  }
  function returnToOrigin() {
    if (isCreating) return;
    setCreating(false);
    onReturn();
  }
  function revealCompany(company: Company) {
    setNotice(null);
    setState((current) => ({
      ...current,
      search: "",
      pageIndex: companyPageIndex(companies, company, assignments, current),
      selected: company.id,
    }));
  }

  return (
    <div className="companies-panel">
      <WorkspaceHeader
        title="Companies"
        status={updating ? "updating" : null}
        actions={
          <Button
            variant="light"
            onClick={() => {
              setCreating(true);
            }}
          >
            Add company
          </Button>
        }
        help={
          <>
            <p>
              Open a company to review its saved SKU assignments. View members opens its User access
              list.
            </p>
            <p>
              Add company creates a company; assign SKUs in Current fees. Selecting a SKU opens its
              transactions.
            </p>
          </>
        }
      />
      {returnLabel ? (
        <Alert color="cyan" mb="md">
          <Group justify="space-between" gap="sm" align="center">
            <Text size="sm" className="company-return-guide">
              Add a company, then return to {returnLabel}.
            </Text>
            <Button variant="light" onClick={returnToOrigin}>
              Return to {returnLabel}
            </Button>
          </Group>
        </Alert>
      ) : null}
      {notice ? (
        <Alert
          ref={noticeRef}
          tabIndex={-1}
          role="status"
          color="green"
          className="company-create-notice"
          mb="md"
        >
          {notice}
        </Alert>
      ) : null}
      <ListToolbar
        label="Company list controls"
        controlsRef={controlsRef}
        search={{
          inputRef: searchInput,
          ariaLabel: "Search companies",
          placeholder: "Company name or ID",
          value: state.search,
          onChange: (search) => {
            change({ search, pageIndex: 0 });
          },
        }}
        pageSize={state.pageSize}
        onPageSizeChange={(pageSize) => {
          change({ pageSize, pageIndex: 0 });
        }}
        pagination={{
          pageIndex,
          pageCount,
          canPrevious: pageIndex > 0,
          canNext: pageIndex < pageCount - 1,
          ariaLabel: "Companies pagination",
          onPageChange: (pageIndex) => {
            change({ pageIndex });
          },
        }}
        rowCount={visible.length}
        totalCount={filtered.length}
        items="companies"
      />
      <CompanyTable
        visible={visible}
        assignments={assignments}
        state={state}
        onChange={change}
        searchInput={searchInput}
      />
      {showsBottomPager(visible.length, pageIndex) ? (
        <ListPageNavigation
          labels={{
            navigation: "Company list navigation at bottom",
            items: "companies",
            back: "Back to company controls",
          }}
          pageIndex={pageIndex}
          pageCount={pageCount}
          canPrevious={pageIndex > 0}
          canNext={pageIndex < pageCount - 1}
          onBackToFilters={showControls}
          onPageChange={(pageIndex) => {
            change({ pageIndex });
            showControls();
          }}
        />
      ) : null}
      <DetailDrawer
        opened={selected !== null && !creating}
        title="Company details"
        context={selected?.name ?? ""}
        width="record"
        headerActions={
          selected ? (
            <>
              <Button
                size="xs"
                variant="light"
                onClick={() => {
                  onGrantAccess(selected.id);
                }}
              >
                Grant access
              </Button>
              <Button
                size="xs"
                onClick={() => {
                  change({ selected: null });
                  onShowMembers(selected.id);
                }}
              >
                View members
              </Button>
            </>
          ) : undefined
        }
        returnFocus={false}
        onClose={() => {
          change({ selected: null });
        }}
        onExitTransitionEnd={detailsFocus.restoreFocus}
      >
        {selected ? (
          <CompanyDetails
            key={selected.id}
            company={selected}
            skus={assignments.get(selected.id) ?? []}
            onShowTransactions={(sku) => {
              change({ selected: null });
              onShowTransactions(sku);
            }}
            onDeleted={(company, deleted) => {
              setNotice(
                `${deleted ? "Company deleted" : "Company already deleted"}: ${company.name}`,
              );
              change({ selected: null });
            }}
          />
        ) : null}
      </DetailDrawer>
      <CompanyCreateModal
        opened={creating}
        returnLabel={returnLabel}
        returnFocus={selected === null}
        onClose={() => {
          setCreating(false);
        }}
        onReturn={returnToOrigin}
        onCreated={revealCompany}
      />
    </div>
  );
}
