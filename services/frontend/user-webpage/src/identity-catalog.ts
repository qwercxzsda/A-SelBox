import type { Identity } from "./auth-session.ts";
import type { Session, WorkspaceRevisionSnapshot } from "./api/types.ts";
import { FINANCIAL_AREAS, sameAccount } from "./workspace-revisions.ts";

/** Only a freshly verified, unchanged administrator scope can reuse this in-memory catalog. */
export function reusableAdministratorSkuOptions(
  previous: Identity | undefined,
  session: Session,
  snapshot: WorkspaceRevisionSnapshot,
  forceCatalog = false,
): string[] | null {
  if (
    forceCatalog ||
    !previous ||
    snapshot.account.access_role !== "administrator" ||
    snapshot.account.user_id !== session.user.id ||
    previous.session.user.id !== session.user.id ||
    !sameAccount(previous.account, snapshot.account) ||
    !FINANCIAL_AREAS.every((area) => {
      const revision = previous.revisions[area];
      return (
        typeof revision === "string" &&
        revision.trim() !== "" &&
        revision === snapshot.revisions[area]
      );
    })
  )
    return null;
  return previous.skuOptions;
}
