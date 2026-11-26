import "./ExportMenu.css";
import { useEffect, useId, useRef, useState } from "react";
import { Button, Loader, Menu, Tooltip, VisuallyHidden } from "@mantine/core";
import { loadErrorDetail } from "./load-error.ts";
import type { SummaryStatementData } from "./SummaryStatement.tsx";
import { useSummaryPrint } from "./use-summary-print.tsx";
import {
  EXPORT_LIMIT_MESSAGE,
  EXPORT_RECORD_LIMIT,
  useRecordExport,
  type RecordExportSource,
  type RecordExportState,
} from "./use-record-export.ts";

type SummaryState =
  | { status: "idle" }
  | { status: "preparing" }
  | { status: "failed"; detail: string };

function ChevronDown() {
  return (
    <svg viewBox="0 0 16 16" width={12} height={12} aria-hidden="true">
      <path
        d="m4 6 4 4 4-4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function progressText(state: Exclude<RecordExportState, { status: "idle" }>): string {
  const read = state.read.toLocaleString("en-US");
  const of = state.total === null ? "" : ` of ${state.total.toLocaleString("en-US")}`;
  if (state.status === "failed")
    return state.read === 0 ? "Export failed" : `Export stopped at ${read}${of}`;
  return state.read === 0 && state.total === null ? "Exporting…" : `Exporting ${read}${of}…`;
}

function ItemText({ label, description }: { label: string; description: string }) {
  return (
    <>
      <span className="export-menu-label">{label}</span>
      <span className="export-menu-description">{description}</span>
    </>
  );
}

/**
 * The Export control of a drawer's header: a printed summary (PDF through the print dialog) and
 * a CSV of every record in the drawer's scope, with progress, Retry and Cancel in its place.
 */
export function ExportMenu({
  items,
  recordCount,
  prepareSummary,
  details,
}: {
  /** What one CSV row is, plural: "records" or "transactions". */
  items: "records" | "transactions";
  /** The scope's record count when known; zero disables Export. */
  recordCount: number | null;
  /** Loads everything the summary states before the print dialog opens. */
  prepareSummary: () => Promise<SummaryStatementData>;
  details: RecordExportSource;
}) {
  const [opened, setOpened] = useState(false);
  const [summary, setSummary] = useState<SummaryState>({ status: "idle" });
  const request = useRef(0);
  const target = useRef<HTMLButtonElement>(null);
  const dropdown = useRef<HTMLDivElement>(null);
  const progressAction = useRef<HTMLButtonElement>(null);
  const reasonId = useId();
  const summaryPrint = useSummaryPrint();
  const exporter = useRecordExport(details, () => {
    requestAnimationFrame(() => target.current?.focus());
  });
  const { state } = exporter;
  useEffect(() => {
    if (state.status !== "idle") progressAction.current?.focus();
  }, [state.status]);
  // Inside a drawer the menu's own initial focus can miss the items, which then never receive the
  // arrow keys; until focus is inside the open menu, move it to the first item once it renders.
  useEffect(() => {
    if (!opened) return;
    let frame = 0;
    let attempts = 0;
    const focusFirstItem = () => {
      const menu = dropdown.current;
      if (menu?.contains(document.activeElement)) return;
      const item = menu?.querySelector<HTMLElement>("[data-menu-item]:not(:disabled)");
      item?.focus();
      if (document.activeElement !== item && ++attempts < 20)
        frame = requestAnimationFrame(focusFirstItem);
    };
    frame = requestAnimationFrame(focusFirstItem);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [opened]);

  async function printSummary() {
    const current = ++request.current;
    setSummary({ status: "preparing" });
    try {
      const data = await prepareSummary();
      if (current !== request.current) return;
      setSummary({ status: "idle" });
      setOpened(false);
      summaryPrint.print(data);
    } catch (error) {
      if (current === request.current)
        setSummary({ status: "failed", detail: loadErrorDetail(error) });
    }
  }

  if (state.status !== "idle") {
    const failed = state.status === "failed";
    return (
      <div className="export-progress" data-failed={failed || undefined}>
        <div className="export-progress-text" role="status">
          {failed ? null : <Loader size={12} aria-hidden="true" />}
          <span>
            {progressText(state)}
            {failed ? <span className="export-progress-detail">{state.detail}</span> : null}
          </span>
        </div>
        {failed && state.retry ? (
          <Button ref={progressAction} size="xs" variant="default" onClick={exporter.retry}>
            Retry
          </Button>
        ) : null}
        <Button
          ref={failed && state.retry ? undefined : progressAction}
          size="xs"
          variant="subtle"
          onClick={exporter.cancel}
        >
          {failed ? "Dismiss" : "Cancel"}
        </Button>
      </div>
    );
  }

  if (recordCount === 0)
    return (
      <>
        <Tooltip label={`No ${items} to export`} events={{ hover: true, focus: true, touch: true }}>
          <Button
            size="xs"
            variant="default"
            data-disabled
            aria-disabled="true"
            aria-describedby={reasonId}
            onClick={(event) => {
              event.preventDefault();
            }}
          >
            Export
          </Button>
        </Tooltip>
        <VisuallyHidden id={reasonId}>No {items} to export</VisuallyHidden>
      </>
    );

  const tooMany = recordCount !== null && recordCount > EXPORT_RECORD_LIMIT;
  const one = items.slice(0, -1);
  return (
    <>
      <Menu
        opened={opened}
        onChange={(next) => {
          setOpened(next);
          if (!next) {
            request.current += 1;
            setSummary({ status: "idle" });
          }
        }}
        position="bottom-end"
        // Inside the drawer, so its focus trap lets the arrow keys reach the items.
        withinPortal={false}
        width={272}
        shadow="md"
        classNames={{ dropdown: "export-menu", item: "export-menu-item" }}
      >
        <Menu.Target>
          <Button ref={target} size="xs" variant="default" rightSection={<ChevronDown />}>
            Export
          </Button>
        </Menu.Target>
        <Menu.Dropdown ref={dropdown}>
          <Menu.Item
            closeMenuOnClick={false}
            data-failed={summary.status === "failed" || undefined}
            aria-busy={summary.status === "preparing" || undefined}
            rightSection={
              summary.status === "preparing" ? (
                <Loader size={12} aria-hidden="true" />
              ) : summary.status === "failed" ? (
                <span className="export-menu-retry">Retry</span>
              ) : null
            }
            onClick={() => {
              if (summary.status !== "preparing") void printSummary();
            }}
          >
            <ItemText
              label="Summary (PDF)"
              description={
                summary.status === "preparing"
                  ? "Preparing…"
                  : summary.status === "failed"
                    ? `Could not prepare it. ${summary.detail}`
                    : "Totals and amounts by type"
              }
            />
          </Menu.Item>
          <Menu.Item
            disabled={tooMany}
            onClick={() => {
              setOpened(false);
              exporter.start();
            }}
          >
            <ItemText
              label="Details (CSV)"
              description={tooMany ? EXPORT_LIMIT_MESSAGE : `Every ${one}, one row each`}
            />
          </Menu.Item>
          <Menu.Divider />
          <p className="export-menu-hint">In the print dialog, choose Save as PDF.</p>
        </Menu.Dropdown>
      </Menu>
      {summaryPrint.document}
    </>
  );
}
