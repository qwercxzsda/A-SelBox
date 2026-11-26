import { createContext } from "react";

/** The next editable account selected in User access receives this company as its draft. */
export const CompanyGrant = createContext<{
  companyId: string | null;
  clear: () => void;
} | null>(null);
