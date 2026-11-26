import { humanizeCode, financesVersion } from "./categories.ts";
import { POSTING_INSTANT_LABEL } from "./date-display.ts";
import { useRef, useState } from "react";
import { Button, Drawer, Group } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "./api/client.ts";
import {
  decodeFinancialSourceSelection,
  type FinancialSourceSelection,
} from "./api/financial-source.ts";
import type { Identity } from "./auth-session.ts";
import { DetailData } from "./DetailData.tsx";
import { DetailDrawer } from "./DetailDrawer.tsx";
import { ColumnValue } from "./column-kinds.tsx";
import { DetailTable } from "./DetailTable.tsx";
import { decodeDetailOpen, decodeDetailPage } from "./detail-view-state.ts";
import { FinancialSourceRecord } from "./FinancialSourceRecord.tsx";
import { HelpPopover } from "./HelpPopover.tsx";
import { useDrawerFocusReturn } from "./use-drawer-focus-return.ts";
import { useWorkspacePreference } from "./use-workspace-preference.ts";
import { LookupPagination } from "./LookupPagination.tsx";
import { revealSection } from "./reveal-section.ts";
import { SearchInput } from "./SearchInput.tsx";

export function FinancialSourceLookup({
  identity,
  onShowTransactions,
}: {
  identity: Identity;
  onShowTransactions: (sku: string) => void;
}) {
  const [opened, setOpened] = useWorkspacePreference(
    "finances:transaction-lookup:expanded",
    () => false,
    decodeDetailOpen,
  );
  const [amazonId, setAmazonId] = useWorkspacePreference(
    "finances:transaction-lookup",
    () => "",
    (value) => (typeof value === "string" && value.length <= 512 ? value : ""),
  );
  const [input, setInput] = useState(amazonId);
  const [pageIndex, setPageIndex] = useWorkspacePreference(
    "finances:transaction-lookup-page",
    () => 0,
    decodeDetailPage,
  );
  const [selection, setSelection] = useWorkspacePreference<FinancialSourceSelection | null>(
    "finances:transaction-lookup:selected",
    () => null,
    decodeFinancialSourceSelection,
  );
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const resultsRef = useRef<HTMLElement>(null);
  const lookupFocus = useDrawerFocusReturn({ opened, fallbackRef: triggerRef });
  const recordFocus = useDrawerFocusReturn({ opened: selection !== null, fallbackRef: inputRef });
  const query = useQuery({
    queryKey: ["financial-source-lookup", identity.session.user.id, amazonId, pageIndex],
    queryFn: ({ signal }) =>
      apiClient().fetchFinancialSourceTransactions(
        identity.session.access_token,
        amazonId,
        pageIndex,
        signal,
      ),
    enabled: opened && amazonId.length > 0 && identity.account.access_role === "administrator",
    staleTime: Infinity,
  });
  const rows = query.data?.rows ?? [];
  /** Paging keeps focus on the results; only the pager below them scrolls to their start. */
  function changePage(nextPage: number, fromBottom: boolean) {
    if (fromBottom) revealSection(resultsRef.current);
    else resultsRef.current?.focus({ preventScroll: true });
    setPageIndex(nextPage);
  }
  const pagination = {
    label: "matches",
    pageIndex,
    hasNext: query.data?.hasNext ?? false,
    disabled: query.isFetching,
  };
  if (identity.account.access_role !== "administrator") return null;
  return (
    <>
      <Button
        ref={triggerRef}
        variant="subtle"
        aria-haspopup="dialog"
        onClick={(event) => {
          event.currentTarget.focus();
          lookupFocus.rememberOpener();
          setOpened(true);
        }}
      >
        Find by transaction or order ID…
      </Button>
      <Drawer.Stack>
        <DetailDrawer
          stackId="financial-source-lookup"
          opened={opened}
          onClose={() => {
            setOpened(false);
          }}
          onExitTransitionEnd={lookupFocus.restoreFocus}
          width="wide"
          title="Find transaction or order"
          closeLabel="Close find transaction"
          context={amazonId ? `${amazonId} · Finances` : "Finances"}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              setAmazonId(input.trim());
              setPageIndex(0);
              setSelection(null);
            }}
          >
            <Group align="end" mb="sm">
              <SearchInput
                inputRef={inputRef}
                data-autofocus
                aria-label="Search Amazon transaction or order ID"
                placeholder="Exact Amazon transaction or order ID"
                value={input}
                maxLength={512}
                style={{ flex: 1, minWidth: 220 }}
                onChange={setInput}
              />
              <Group gap={6} wrap="nowrap">
                <Button type="submit" disabled={!input.trim()}>
                  Find
                </Button>
                <HelpPopover label="Transaction lookup help">
                  Each row is one amount. Current and Earlier are separate versions; do not add
                  them.
                </HelpPopover>
              </Group>
            </Group>
          </form>
          {amazonId ? (
            <section
              ref={resultsRef}
              tabIndex={-1}
              className="detail-data"
              aria-label="Amazon transaction results"
            >
              <DetailData
                query={query}
                label="Amazon transaction"
                rowCount={rows.length}
                emptyMessage={
                  pageIndex > 0 ? "No matches on this page" : "No transaction or order with this ID"
                }
              >
                {query.data || pageIndex > 0 ? (
                  <LookupPagination
                    {...pagination}
                    onPageChange={(nextPage) => {
                      changePage(nextPage, false);
                    }}
                    mb="sm"
                  />
                ) : null}
                {rows.length ? (
                  <DetailTable
                    label="Amazon transaction matches"
                    rows={rows}
                    rowKey={(row) => row.rowId}
                    selectedRowKey={selection?.rowId ?? null}
                    onSelectRow={(row) => {
                      recordFocus.rememberOpener();
                      setSelection({
                        source: row.source,
                        rowId: row.rowId,
                        versionId: row.versionId,
                      });
                    }}
                    columns={[
                      { key: "posted_at", label: POSTING_INSTANT_LABEL, kind: "instant" },
                      { key: "is_current", label: humanizeCode("is_current"), kind: "status" },
                      { key: "marketplace_name", kind: "marketplace", label: "Marketplace" },
                      { key: "breakdown_path", kind: "text", label: "Breakdown" },
                      { key: "amount_type", label: "Type", kind: "type" },
                      { key: "amount", label: "Amount", kind: "money" },
                    ]}
                    renderCell={(row, column) => {
                      if (column.key === "is_current")
                        return (
                          <ColumnValue kind="status" value={financesVersion(row.is_current)} />
                        );
                      if (column.key === "amount")
                        return (
                          <ColumnValue
                            kind="money"
                            value={row.amount}
                            currency={row.currency}
                            exact
                          />
                        );
                      return undefined;
                    }}
                  />
                ) : null}
                {rows.length > 10 ? (
                  <LookupPagination
                    {...pagination}
                    onPageChange={(nextPage) => {
                      changePage(nextPage, true);
                    }}
                    bottom
                  />
                ) : null}
              </DetailData>
            </section>
          ) : null}
        </DetailDrawer>
        <FinancialSourceRecord
          onShowTransactions={onShowTransactions}
          identity={identity}
          selection={opened ? selection : null}
          onClose={() => {
            setSelection(null);
          }}
          onExitTransitionEnd={recordFocus.restoreFocus}
        />
      </Drawer.Stack>
    </>
  );
}
