import { createContext } from "react";
import type { Identity } from "./auth-session.ts";

/**
 * Given by a drawer that lists amount records (Transaction totals, Payout report details): its
 * records open Transaction details stacked over it, and a link that leaves closes it as well.
 */
export const AmountRecordContext = createContext<{ identity: Identity; close: () => void } | null>(
  null,
);
