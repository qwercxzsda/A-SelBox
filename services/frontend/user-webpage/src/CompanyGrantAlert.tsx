import { use } from "react";
import { Alert, Button, Group, Text } from "@mantine/core";
import type { Company } from "./api/types.ts";
import { CompanyGrant } from "./company-grant-context.ts";
import { companyNames } from "./view-model.ts";

/** Grant access in Company details leads to User access, which asks for the account. */
export function CompanyGrantAlert({ companies }: { companies: Company[] }) {
  const grant = use(CompanyGrant);
  if (!grant?.companyId) return null;
  return (
    <Alert color="cyan" role="status" mb="md">
      <Group justify="space-between" gap="xs">
        <Text size="sm">
          Select an account to grant access to {companyNames(companies).get(grant.companyId)}.
        </Text>
        <Button variant="subtle" size="compact-sm" onClick={grant.clear}>
          Cancel
        </Button>
      </Group>
    </Alert>
  );
}
