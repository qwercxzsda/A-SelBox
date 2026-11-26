import { useEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { SummaryStatement, type SummaryStatementData } from "./SummaryStatement.tsx";

/** Body attribute that swaps the printed page from the open drawer to the statement. */
const PRINT_ATTRIBUTE = "data-print-summary";

/**
 * Print a statement through the browser's own print engine (every script, no font embedding):
 * render it under `body`, show only it while printing, and restore the page afterwards.
 */
export function useSummaryPrint() {
  const [printing, setPrinting] = useState<{ data: SummaryStatementData; at: Date } | null>(null);
  const finish = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      finish.current?.();
    },
    [],
  );
  function print(data: SummaryStatementData) {
    finish.current?.();
    flushSync(() => {
      setPrinting({ data, at: new Date() });
    });
    const { body } = document;
    const title = document.title;
    const restore = () => {
      window.removeEventListener("afterprint", restore);
      body.removeAttribute(PRINT_ATTRIBUTE);
      document.title = title;
      finish.current = null;
      setPrinting(null);
    };
    finish.current = restore;
    body.setAttribute(PRINT_ATTRIBUTE, "");
    document.title = data.documentTitle;
    window.addEventListener("afterprint", restore);
    window.print();
  }
  return {
    print,
    document: printing
      ? createPortal(
          <div className="summary-print">
            <SummaryStatement data={printing.data} generated={printing.at} />
          </div>,
          document.body,
        )
      : null,
  };
}
