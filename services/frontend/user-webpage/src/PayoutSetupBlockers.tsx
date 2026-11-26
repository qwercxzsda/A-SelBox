import { useQuery } from "@tanstack/react-query";
import { RecordNavigation } from "./record-navigation.ts";
import { use, useRef } from "react";
import { Button, Text } from "@mantine/core";
import type { Identity } from "./auth-session.ts";
import type { CanonicalRow } from "./api/types.ts";
import { apiClient } from "./api/client.ts";
import { DetailData } from "./DetailData.tsx";
import { DetailTable } from "./DetailTable.tsx";
import { useWorkspacePreference } from "./use-workspace-preference.ts";
import { decodeDetailPage } from "./detail-view-state.ts";
import { LookupPagination } from "./LookupPagination.tsx";
import { revealSection } from "./reveal-section.ts";

/** The table lists missing fee rates only, so any other fee status fails loudly. */
function requireMissingFees<Page extends { rows: CanonicalRow[] }>(page: Page): Page {
  if (page.rows.some((row) => row.fee_status !== "MISSING_FEE"))
    throw new Error("Payout setup returned a requirement other than a missing fee rate");
  return page;
}

/** A company's missing fee rates for one month: one row per SKU and marketplace. */
export function PayoutSetupBlockers({
  identity,
  companyId,
  month,
}: {
  identity: Identity;
  companyId: string;
  month: string;
}) {
  const navigate = use(RecordNavigation);
  const listRef = useRef<HTMLDivElement>(null);
  const [pageIndex, setPageIndex] = useWorkspacePreference(
    `payout-setup:${companyId}:${month}`,
    () => 0,
    decodeDetailPage,
  );
  const query = useQuery({
    queryKey: ["payout-blockers", identity.session.user.id, companyId, month, pageIndex],
    queryFn: async ({ signal }) =>
      requireMissingFees(
        await apiClient().fetchPayoutSetupBlockers(
          identity.session.access_token,
          companyId,
          month,
          pageIndex,
          signal,
        ),
      ),
    staleTime: Infinity,
  });
  const rows = query.data?.rows ?? [];
  function changePage(nextPage: number) {
    setPageIndex(nextPage);
    revealSection(listRef.current);
  }
  return (
    <div
      ref={listRef}
      tabIndex={-1}
      role="region"
      aria-label="Payout setup requirements"
      className="payout-setup-blockers"
      style={{ scrollMarginTop: 16 }}
    >
      <Text size="sm" mb="xs">
        Add these fee rates in Current fees.
      </Text>
      <DetailData
        query={query}
        label="payout setup requirements"
        rowCount={rows.length}
        emptyMessage="No missing fee rates"
      >
        {rows.length ? (
          <DetailTable
            label="Payout setup requirements"
            rows={rows}
            rowKey={(row) => `${row.sku ?? ""}:${row.marketplace_name ?? ""}`}
            renderCell={(row, column) => {
              const sku = row.sku;
              return column.key === "action" ? (
                sku && navigate ? (
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    onClick={() => {
                      navigate("fees", sku, undefined, { key: sku });
                    }}
                  >
                    Fee periods
                  </Button>
                ) : null
              ) : undefined;
            }}
            columns={[
              { key: "sku", kind: "sku", label: "SKU", empty: "Unavailable SKU" },
              { key: "marketplace_name", kind: "marketplace", label: "Marketplace" },
              { key: "first_date", kind: "day", label: "First affected date" },
              { key: "last_date", kind: "day", label: "Last affected date" },
              { key: "action", label: "Action" },
            ]}
          />
        ) : null}
      </DetailData>
      {pageIndex > 0 || query.data?.hasNext ? (
        <LookupPagination
          label="requirements"
          pageLabel="Setup page"
          pageIndex={pageIndex}
          hasNext={query.data?.hasNext ?? false}
          disabled={query.isFetching}
          onPageChange={changePage}
          mt="xs"
        />
      ) : null}
    </div>
  );
}
