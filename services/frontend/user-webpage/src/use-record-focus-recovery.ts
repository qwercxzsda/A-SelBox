import { useLayoutEffect, useRef, type FocusEvent } from "react";

/**
 * A record drawer whose content a refresh replaces: feedback with a record, or a removed record
 * with feedback. Recovers only focus lost with that content, without interrupting another control:
 * to the title when a record shows, otherwise to the close button.
 */
export function useRecordFocusRecovery(hasRecord: boolean, hasFallback: boolean) {
  const titleRef = useRef<HTMLSpanElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const lastFocused = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (!hasRecord && !hasFallback) {
      lastFocused.current = null;
      return;
    }
    const active = document.activeElement;
    if (
      lastFocused.current &&
      !lastFocused.current.isConnected &&
      (active === document.body || active === document.documentElement)
    )
      (hasRecord ? titleRef.current : closeButtonRef.current)?.focus({ preventScroll: true });
  }, [hasRecord, hasFallback]);
  return {
    titleRef,
    closeButtonRef,
    /** On the content's wrapper, to remember which control had focus. */
    onFocusCapture: (event: FocusEvent) => {
      lastFocused.current = event.target;
    },
  };
}
