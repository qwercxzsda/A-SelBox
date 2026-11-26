import { useEffect, useRef, useState } from "react";
import type { CanonicalRow, PageResult } from "./api/types.ts";
import { LOOKUP_PAGE_SIZE } from "./api/pagination.ts";
import { csvHeader, csvLine, downloadFile, type CsvColumn } from "./csv-export.ts";
import { loadErrorDetail } from "./load-error.ts";

/** The most records one file holds; a larger scope is refused before reading. */
export const EXPORT_RECORD_LIMIT = 100_000;
export const EXPORT_LIMIT_MESSAGE = `Narrow the period or filters: an export holds at most ${EXPORT_RECORD_LIMIT.toLocaleString("en-US")} records.`;

export interface RecordExportSource {
  fileName: string;
  columns: CsvColumn<CanonicalRow>[];
  /** One page of `LOOKUP_PAGE_SIZE` rows in the drawer's order; the first page carries the count. */
  readPage: (pageIndex: number, signal: AbortSignal) => Promise<PageResult>;
  rowKey: (row: CanonicalRow) => string;
}

export type RecordExportState =
  | { status: "idle" }
  | { status: "reading"; read: number; total: number | null }
  | { status: "failed"; read: number; total: number | null; detail: string; retry: boolean };

/** An export that stops with its own sentence; `restart` discards the rows read so far. */
class ExportStop extends Error {
  readonly retry: boolean;
  readonly restart: boolean;
  constructor(message: string, retry: boolean, restart = false) {
    super(message);
    this.retry = retry;
    this.restart = restart;
  }
}

/**
 * Read every row of a scope page by page into one CSV. A failure keeps the rows read and resumes
 * at the failed page; Cancel and unmounting (closing the drawer) abort the request in flight.
 */
export function useRecordExport(source: RecordExportSource, onFinish: () => void) {
  const [state, setState] = useState<RecordExportState>({ status: "idle" });
  // Each page becomes CSV lines at once, so a large scope keeps text rather than row objects.
  const progress = useRef({ lines: [] as string[], keys: new Set<string>(), page: 0 });
  const total = useRef<number | null>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      controller.current?.abort();
    },
    [],
  );

  function reset() {
    progress.current = { lines: [], keys: new Set(), page: 0 };
    total.current = null;
  }

  async function readRemaining(signal: AbortSignal) {
    const current = progress.current;
    for (;;) {
      const page = await source.readPage(current.page, signal);
      signal.throwIfAborted();
      if (page.totalCount !== null) {
        if (total.current !== null && page.totalCount !== total.current)
          throw new ExportStop("The records changed while exporting.", true, true);
        total.current = page.totalCount;
      }
      if (total.current !== null && total.current > EXPORT_RECORD_LIMIT)
        throw new ExportStop(EXPORT_LIMIT_MESSAGE, false);
      for (const row of page.rows) {
        const key = source.rowKey(row);
        if (current.keys.has(key))
          throw new ExportStop("The records changed while exporting.", true, true);
        current.keys.add(key);
        current.lines.push(csvLine(source.columns, row));
      }
      current.page += 1;
      setState({ status: "reading", read: current.lines.length, total: total.current });
      const done =
        total.current === null
          ? page.rows.length < LOOKUP_PAGE_SIZE
          : current.lines.length >= total.current;
      if (done) break;
      if (page.rows.length === 0)
        throw new ExportStop("The server returned an incomplete page.", true, true);
    }
    if (total.current !== null && current.lines.length !== total.current)
      throw new ExportStop("The records changed while exporting.", true, true);
    return current.lines;
  }

  async function run(restart: boolean) {
    controller.current?.abort();
    const next = new AbortController();
    controller.current = next;
    if (restart) reset();
    setState({ status: "reading", read: progress.current.lines.length, total: total.current });
    try {
      const lines = await readRemaining(next.signal);
      downloadFile(
        [csvHeader(source.columns), ...lines],
        source.fileName,
        "text/csv;charset=utf-8",
      );
      reset();
      setState({ status: "idle" });
      onFinish();
    } catch (error) {
      if (next.signal.aborted) return;
      const stop = error instanceof ExportStop ? error : null;
      if (stop?.restart) reset();
      setState({
        status: "failed",
        read: progress.current.lines.length,
        total: total.current,
        detail: stop ? stop.message : loadErrorDetail(error),
        retry: stop?.retry ?? true,
      });
    } finally {
      if (controller.current === next) controller.current = null;
    }
  }

  return {
    state,
    start: () => void run(true),
    retry: () => void run(false),
    cancel: () => {
      controller.current?.abort();
      controller.current = null;
      reset();
      setState({ status: "idle" });
      onFinish();
    },
  };
}
