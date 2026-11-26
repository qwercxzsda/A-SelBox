import { ImportTimes } from "./ImportTimes.tsx";
import "./RawData.css";
import { Tabs } from "@mantine/core";
import { useRef, useState, type SetStateAction } from "react";
import type { RawDatasetKey, TableDatasetKey } from "./api/types.ts";
import type { Identity } from "./auth-session.ts";
import { DatasetHelp } from "./DatasetHelp.tsx";
import { FinanceDataset } from "./FinanceDataset.tsx";
import type { LoadingState } from "./LoadingStatus.tsx";
import { RAW_DATASETS, decodeRawDataset } from "./raw-data-view.ts";
import { useHeightHold } from "./scroll-hold.ts";
import { DATASET_PRESENTATION } from "./view-model.ts";
import { WorkspaceHeader } from "./WorkspaceHeader.tsx";
import { createDatasetViewState, type DatasetViewState } from "./workspace-view-state.ts";

type DatasetViewUpdate = (dataset: RawDatasetKey, update: SetStateAction<DatasetViewState>) => void;

/** Amazon's own records, one sub-tab per source. Each sub-tab keeps its own list state. */
export function RawData({
  raw,
  setRaw,
  identity,
  onRetry,
  updating,
  views,
  onViewChange,
  onViewCorrect,
  onShowTransactions,
}: {
  raw: RawDatasetKey;
  setRaw: (raw: RawDatasetKey) => void;
  identity: Identity;
  onRetry: () => Promise<void>;
  updating: boolean;
  views: Partial<Record<TableDatasetKey, DatasetViewState>>;
  onViewChange: DatasetViewUpdate;
  /** Corrects a sub-tab's view to its loaded data, replacing the history entry. */
  onViewCorrect: DatasetViewUpdate;
  onShowTransactions: (sku: string) => void;
}) {
  const [status, setStatus] = useState<LoadingState>("loading");
  const panel = useRef<HTMLDivElement>(null);
  // A newly opened source loads in a shorter panel; the page keeps its place meanwhile.
  const holdPanelHeight = useHeightHold(panel);
  return (
    <>
      <WorkspaceHeader
        title="Raw data"
        status={status}
        actions={<ImportTimes identity={identity} />}
        help={
          <>
            <DatasetHelp dataset={raw} />
            <p>Last import shows the latest download and coverage for each source and region.</p>
          </>
        }
      />
      <Tabs
        value={raw}
        onChange={(value) => {
          const next = decodeRawDataset(value);
          if (next !== raw) holdPanelHeight();
          setRaw(next);
        }}
        className="raw-data-tabs"
      >
        <Tabs.List aria-label="Raw data sources">
          {RAW_DATASETS.map((key) => (
            <Tabs.Tab key={key} value={key}>
              {DATASET_PRESENTATION[key].label}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        <Tabs.Panel ref={panel} value={raw} pt="md">
          <FinanceDataset
            key={raw}
            dataset={raw}
            identity={identity}
            onRetry={onRetry}
            updating={updating}
            viewState={views[raw] ?? createDatasetViewState(raw)}
            onViewStateChange={(update) => {
              onViewChange(raw, update);
            }}
            onViewStateCorrect={(update) => {
              onViewCorrect(raw, update);
            }}
            onShowTransactions={onShowTransactions}
            onStatusChange={setStatus}
          />
        </Tabs.Panel>
      </Tabs>
    </>
  );
}
