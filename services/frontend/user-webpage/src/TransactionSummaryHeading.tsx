import { Button, Title } from "@mantine/core";
import type { ReactNode } from "react";
import { HelpPopover } from "./HelpPopover.tsx";
import { LoadingStatus } from "./LoadingStatus.tsx";

export function TransactionSummaryHeading({
  title,
  count,
  loading,
  controls,
  help,
  onShowFilters,
  appliedFilters,
}: {
  title: string;
  count: number;
  loading: boolean;
  controls: ReactNode;
  help: ReactNode;
  onShowFilters: () => void;
  appliedFilters: ReactNode;
}) {
  return (
    <>
      <div className="totals-heading">
        <div className="totals-heading-title">
          <Title order={3} className="totals-section-title">
            {title}
          </Title>
          <HelpPopover label={`${title} help`}>{help}</HelpPopover>
          <span className="totals-market-count">
            {count} {count === 1 ? "marketplace" : "marketplaces"}
          </span>
          <Button
            className="totals-filter-jump"
            variant="subtle"
            size="compact-sm"
            onClick={onShowFilters}
          >
            Search &amp; filters <span aria-hidden="true"> ↓</span>
          </Button>
          <LoadingStatus state={loading ? "updating" : null} />
        </div>
        {controls}
      </div>
      <div className="totals-scope">{appliedFilters}</div>
    </>
  );
}
