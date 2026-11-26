import { useEffect, useMemo, useState } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { Paper, Stack, Text, Title } from "@mantine/core";
import { ErrorAlert } from "./ErrorAlert.tsx";
import { StatusBadge } from "./StatusBadge.tsx";
import type { Identity } from "./auth-session.ts";
import { FinanceWorkspace } from "./FinanceWorkspace.tsx";
import { createQueryClient } from "./query-client.ts";
import { useWorkspaceRefresh } from "./use-workspace-refresh.ts";
import { WorkspacePreferences } from "./WorkspacePreferences.tsx";
import { CompanyDirectoryProvider } from "./CompanyDirectoryProvider.tsx";
import { useCompanyDirectory } from "./company-directory-context.ts";
import { ConnectionStatus } from "./ConnectionStatus.tsx";

interface AuthenticatedProps {
  identity: Identity;
  onRefreshIdentity: (forceCatalog: boolean) => Promise<boolean>;
}

function WorkspaceContent({ identity, onRefreshIdentity }: AuthenticatedProps) {
  const { companies } = useCompanyDirectory();
  const visibleIdentity = useMemo(() => ({ ...identity, companies }), [identity, companies]);
  const { refresh, isUpdating, updateError } = useWorkspaceRefresh(identity, onRefreshIdentity);
  if (identity.account.access_role === "unassigned") {
    return (
      <Paper withBorder p="xl" maw={640} mx="auto">
        <Stack gap="md">
          <StatusBadge tone="neutral">Unassigned</StatusBadge>
          <Title order={2}>Awaiting company access</Title>
          <Text>Ask an administrator to assign you to a company.</Text>
          <Text size="sm" c="dimmed">
            This page updates automatically once you have access.
          </Text>
          {updateError ? (
            <ErrorAlert
              title="Could not check for updates"
              detail={updateError}
              retriesAutomatically
            />
          ) : null}
        </Stack>
      </Paper>
    );
  }
  return (
    <FinanceWorkspace
      identity={visibleIdentity}
      onRetry={refresh}
      isUpdating={isUpdating}
      updateError={updateError}
    />
  );
}

export default function AuthenticatedWorkspace(props: AuthenticatedProps) {
  const [client] = useState(createQueryClient);
  useEffect(
    () => () => {
      client.clear();
    },
    [client],
  );
  return (
    <QueryClientProvider client={client}>
      <WorkspacePreferences identity={props.identity}>
        <CompanyDirectoryProvider identity={props.identity}>
          <ConnectionStatus />
          <WorkspaceContent {...props} />
        </CompanyDirectoryProvider>
      </WorkspacePreferences>
    </QueryClientProvider>
  );
}
