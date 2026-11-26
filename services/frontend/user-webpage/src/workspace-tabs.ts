import type { AppAccount } from "./api/types.ts";
import type { Identity } from "./auth-session.ts";
import { DATASET_PRESENTATION, accountLabel } from "./view-model.ts";

const TAB_GROUPS = [
  ["live", "inventory", "payouts", "fees", "assignments"],
  ["accounts", "companies"],
  ["raw-data", "financial-review"],
] as const;
export type WorkspaceTab = (typeof TAB_GROUPS)[number][number];

/** Members see only the first group; an unassigned account has no workspace. */
const VISIBLE_GROUP_COUNT = { administrator: TAB_GROUPS.length, member: 1, unassigned: 0 };

export function workspaceTabGroups(account: AppAccount): readonly (readonly WorkspaceTab[])[] {
  return TAB_GROUPS.slice(0, VISIBLE_GROUP_COUNT[account.access_role]);
}

/** A saved or linked tab opens only for an account that sees it; anything else opens Transactions. */
export function decodeWorkspaceTab(value: unknown, account: AppAccount): WorkspaceTab {
  return (
    workspaceTabGroups(account)
      .flat()
      .find((tab) => tab === value) ?? "live"
  );
}

export function tabLabel(tab: WorkspaceTab): string {
  if (tab === "inventory") return "Inventory";
  if (tab === "assignments") return "Assignments";
  if (tab === "companies") return "Companies";
  if (tab === "financial-review") return "Financial review";
  if (tab === "raw-data") return "Raw data";
  return DATASET_PRESENTATION[tab].label;
}

/** "<Tab> · <Administrator or the member's company> · A-SelBox". */
export function workspaceDocumentTitle(tab: WorkspaceTab, identity: Identity): string {
  return `${tabLabel(tab)} · ${accountLabel(identity)} · A-SelBox`;
}
