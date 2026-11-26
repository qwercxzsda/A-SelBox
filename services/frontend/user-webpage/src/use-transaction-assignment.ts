import { useQuery } from "@tanstack/react-query";
import { assignmentKey, type AssignmentKind } from "./api/assignment-types.ts";
import type { CanonicalRow } from "./api/types.ts";
import { assignmentsQuery } from "./assignments-query.ts";
import type { Identity } from "./auth-session.ts";
import { transactionReference } from "./record-navigation.ts";

export interface TransactionReferenceDetail {
  kind: AssignmentKind;
  nativeId: string;
  name?: string | null;
  matched: boolean;
}

export function useTransactionAssignment(
  identity: Identity,
  row: CanonicalRow | null,
): TransactionReferenceDetail | undefined {
  const reference = transactionReference(row);
  const query = useQuery({
    ...assignmentsQuery(identity),
    enabled: Boolean(reference) && identity.account.access_role !== "unassigned",
  });
  if (!reference) return;
  const key = assignmentKey(reference);
  const match = query.data?.find((item) => assignmentKey(item) === key);
  return { ...reference, name: match?.name, matched: Boolean(match) };
}
