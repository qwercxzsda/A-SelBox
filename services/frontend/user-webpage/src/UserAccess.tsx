import type { RefObject } from "react";
import { accountName } from "./account-status.ts";
import type { CanonicalRow } from "./api/types.ts";
import type { Identity } from "./auth-session.ts";
import { CompanyGrantAlert } from "./CompanyGrantAlert.tsx";
import { CompanyMembership } from "./CompanyMembership.tsx";
import { ErrorAlert } from "./ErrorAlert.tsx";
import { InviteUser } from "./InviteUser.tsx";
import { useAccountProblems } from "./use-account-problems.ts";

/** User access above its list: failed changes, the Invite user dialog and the open account. */
export function UserAccess({
  identity,
  row,
  inviting,
  noticeRef,
  onInviteClose,
  onClose,
  onNotice,
  onSaved,
  onAddCompany,
}: {
  identity: Identity;
  /** The open account. */
  row: CanonicalRow | null;
  inviting: boolean;
  /** The page's notice, which takes focus when a saved change removed the account's row. */
  noticeRef: RefObject<HTMLDivElement | null>;
  onInviteClose: () => void;
  onClose: () => void;
  /** A change that finished after its dialog or drawer closed, or that closed the dialog. */
  onNotice: (notice: string) => void;
  /** A successful change closes the drawer; the page names the account. */
  onSaved: (notice: string) => void;
  onAddCompany?: () => void;
}) {
  const problems = useAccountProblems(row ? accountName(row) : "");
  return (
    <>
      <CompanyGrantAlert companies={identity.companies} />
      {problems.onPage.map(({ account, error }, index) => (
        <ErrorAlert
          key={account}
          ref={index === problems.onPage.length - 1 ? problems.latestRef : undefined}
          title={`${error.title}: ${account}`}
          detail={error.detail}
          onDismiss={() => {
            problems.report(account, null);
          }}
        />
      ))}
      <InviteUser
        identity={identity}
        opened={inviting}
        onClose={onInviteClose}
        onNotice={onNotice}
        onProblem={problems.report}
      />
      <CompanyMembership
        accessToken={identity.session.access_token}
        companies={identity.companies}
        row={row}
        problem={problems.inDrawer}
        noticeRef={noticeRef}
        pageProblemRef={problems.latestRef}
        onAddCompany={onAddCompany}
        onClose={onClose}
        onNotice={onNotice}
        onProblem={problems.report}
        onSaved={onSaved}
      />
    </>
  );
}
