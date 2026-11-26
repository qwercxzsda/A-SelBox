import { useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Stack, Text } from "@mantine/core";
import type { SkuConfigurationItem } from "./api/sku-configuration-types.ts";
import { apiClient } from "./api/client.ts";
import type { Identity } from "./auth-session.ts";
import { DetailSection } from "./DetailSection.tsx";
import { LoadingStatus } from "./LoadingStatus.tsx";
import { LookupPagination } from "./LookupPagination.tsx";
import { SkuFeeScheduleCard, type FeeSchedule } from "./SkuFeeScheduleCard.tsx";
import type { PeriodRateAction } from "./SkuFeePeriods.tsx";
import { useWorkspacePreference } from "./use-workspace-preference.ts";
import { decodeDetailPage } from "./detail-view-state.ts";
import { ErrorAlert } from "./ErrorAlert.tsx";
import { loadErrorDetail } from "./load-error.ts";
import { revealSection } from "./reveal-section.ts";

interface FeeSchedulesProps {
  identity: Identity;
  item: SkuConfigurationItem;
  savedItem: SkuConfigurationItem | null;
  companies: Map<string, string>;
  hasDraft: boolean;
  /** Change rate on the periods of the schedule in effect (administrators). */
  rateAction?: PeriodRateAction;
}

function configurationSchedule(
  item: SkuConfigurationItem,
  status: "current" | "draft" = "current",
): FeeSchedule {
  return {
    id: status === "draft" ? "draft" : (item.assignment_version_id ?? "current"),
    companyId: item.company_id,
    periods: item.periods,
    status,
  };
}

export function SkuFeeSchedules(props: FeeSchedulesProps) {
  if (props.identity.account.access_role === "administrator" && props.savedItem?.key_id)
    return (
      <SavedFeeSchedules
        {...props}
        savedItem={{ ...props.savedItem, key_id: props.savedItem.key_id }}
      />
    );
  return (
    <DetailSection title="Marketplace fee periods">
      <SkuFeeScheduleCard
        sku={props.item.sku}
        schedule={configurationSchedule(props.item, props.hasDraft ? "draft" : "current")}
        companies={props.companies}
        primary
        rateAction={props.rateAction}
      />
    </DetailSection>
  );
}

function SavedFeeSchedules({
  identity,
  item,
  savedItem,
  companies,
  hasDraft,
  rateAction,
}: FeeSchedulesProps & { savedItem: SkuConfigurationItem & { key_id: string } }) {
  const section = useRef<HTMLElement>(null);
  const [pageIndex, setPageIndex] = useWorkspacePreference(
    `fees:${savedItem.key_id}:history-page`,
    () => 0,
    decodeDetailPage,
  );
  const query = useQuery({
    queryKey: [
      "sku-configuration-history",
      identity.session.user.id,
      identity.account.access_role,
      savedItem.key_id,
      savedItem.assignment_version_id,
      pageIndex,
    ],
    queryFn: ({ signal }) =>
      apiClient().fetchSkuConfigurationHistory(
        identity.session.access_token,
        savedItem.key_id,
        pageIndex,
        signal,
      ),
    staleTime: Infinity,
  });
  const schedules: FeeSchedule[] = (query.data?.rows ?? []).map((version) => ({
    id: version.id,
    companyId: version.company_id,
    periods: version.periods,
    status: version.id === savedItem.assignment_version_id ? "current" : null,
    versionNumber: version.version_number,
    savedAt: version.created_at,
    reason: version.memo,
  }));
  if (schedules.length === 0 && pageIndex === 0) schedules.push(configurationSchedule(savedItem));
  if (hasDraft) schedules.unshift(configurationSchedule(item, "draft"));
  return (
    <DetailSection
      ref={section}
      title="Marketplace fee periods"
      help="Each version is a complete fee schedule. Edit changes the current one."
      actions={
        <LoadingStatus state={query.isPending ? "loading" : query.isFetching ? "updating" : null} />
      }
    >
      {query.isError ? (
        <ErrorAlert
          title="Could not load saved fee versions"
          detail={loadErrorDetail(query.error)}
          retrying={query.isFetching}
          onRetry={() => {
            section.current?.focus({ preventScroll: true });
            void query.refetch();
          }}
        />
      ) : null}
      {query.isSuccess && query.data.rows.length === 0 && pageIndex > 0 ? (
        <Text c="dimmed" size="sm">
          No versions on this page
        </Text>
      ) : null}
      <Stack gap="md">
        {schedules.map((schedule) => {
          const primary =
            schedule.status === "draft" || (!hasDraft && schedule.status === "current");
          return (
            <SkuFeeScheduleCard
              key={schedule.id}
              sku={item.sku}
              schedule={schedule}
              companies={companies}
              primary={primary}
              loadingVersion={query.isPending && schedule.status === "current"}
              rateAction={primary ? rateAction : undefined}
            />
          );
        })}
      </Stack>
      {pageIndex > 0 || query.data?.hasNext ? (
        <LookupPagination
          label="saved versions"
          pageIndex={pageIndex}
          hasNext={query.data?.hasNext ?? false}
          disabled={query.isFetching}
          onPageChange={(page) => {
            setPageIndex(page);
            revealSection(section.current);
          }}
        />
      ) : null}
    </DetailSection>
  );
}
