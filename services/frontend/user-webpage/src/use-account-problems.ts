import { useEffect, useRef, useState } from "react";
import type { SaveError } from "./save-error.ts";

interface AccountProblem {
  account: string;
  error: SaveError;
}

/** Auth keeps an address in lower case, whatever was typed. */
function isSameAccount(one: string, other: string): boolean {
  return one.toLowerCase() === other.toLowerCase();
}

/**
 * The last failed change of each account, by the name it is listed under or was invited with: the
 * open one's is shown in its drawer, the others' on the page.
 */
export function useAccountProblems(openAccount: string) {
  const [problems, setProblems] = useState<AccountProblem[]>([]);
  const latestRef = useRef<HTMLDivElement>(null);
  const focusesLatest = useRef(false);
  useEffect(() => {
    if (focusesLatest.current) latestRef.current?.focus();
    focusesLatest.current = false;
  }, [problems]);

  /** Replace an account's problem, or clear it; `focus` moves there from what it replaces. */
  function report(account: string, error: SaveError | null, focus = false) {
    focusesLatest.current = focus;
    setProblems((current) => [
      ...current.filter((problem) => !isSameAccount(problem.account, account)),
      ...(error ? [{ account, error }] : []),
    ]);
  }

  return {
    inDrawer: problems.find(({ account }) => isSameAccount(account, openAccount))?.error ?? null,
    onPage: problems.filter(({ account }) => !isSameAccount(account, openAccount)),
    latestRef,
    report,
  };
}
