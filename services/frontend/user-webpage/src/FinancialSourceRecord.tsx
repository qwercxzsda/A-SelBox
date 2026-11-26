import { companyNames } from "./view-model.ts";
import { useQuery } from "@tanstack/react-query";
import { Text } from "@mantine/core";
import { apiClient } from "./api/client.ts";
import type { FinancialSourceSelection } from "./api/financial-source.ts";
import type { Identity } from "./auth-session.ts";
import { DetailData } from "./DetailData.tsx";
import { RowDetail } from "./RowDetail.tsx";

export function FinancialSourceRecord({
  identity,
  selection,
  onClose,
  onExitTransitionEnd,
}: {
  identity: Identity;
  selection: FinancialSourceSelection | null;
  onClose: () => void;
  onExitTransitionEnd?: () => void;
}) {
  // Subscribe before the drawer's transition mounts its feedback content.
  const { data, isPending, isFetching, isError, isSuccess, error, refetch } = useQuery({
    queryKey: ["financial-source-record", identity.session.user.id, selection],
    queryFn: ({ signal }) => {
      if (!selection) throw new Error("Choose a source record");
      return apiClient().fetchFinancialSourceRecord(
        identity.session.access_token,
        selection,
        signal,
      );
    },
    enabled: selection !== null && identity.account.access_role === "administrator",
    staleTime: Infinity,
  });
  if (identity.account.access_role !== "administrator") return null;
  const feedback = { isPending, isFetching, isError, isSuccess, error, refetch };
  return (
    <RowDetail
      companies={companyNames(identity.companies)}
      dataset="finances"
      row={selection ? (data ?? null) : null}
      isAdministrator
      accessToken={identity.session.access_token}
      onClose={onClose}
      onExitTransitionEnd={onExitTransitionEnd}
      stackId="financial-review-source-record"
      requestFeedback={
        selection && data ? (
          <DetailData query={feedback} label="source record" rowCount={1} emptyMessage="">
            {isError ? (
              <Text size="sm" c="dimmed" mb="sm">
                Showing the last loaded record.
              </Text>
            ) : null}
          </DetailData>
        ) : null
      }
      fallbackContent={
        selection && !data ? (
          <DetailData
            query={feedback}
            label="source record"
            rowCount={0}
            emptyMessage="This record version is no longer available"
          />
        ) : null
      }
    />
  );
}
