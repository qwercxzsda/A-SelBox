import { Alert, Button, Group, Text } from "@mantine/core";
import { AmountOrderingLimitError } from "./api/rpc-errors.ts";
import { ErrorAlert } from "./ErrorAlert.tsx";
import { loadErrorDetail } from "./load-error.ts";

/** A saved change, an amount order over its limit (with the date order instead), or a load error. */
export function DatasetAlerts({
  savedNotice,
  loadSubject,
  error,
  retrying,
  onRetry,
  onOrderByDate,
}: {
  savedNotice: string | null;
  loadSubject: string;
  error: Error | null;
  retrying: boolean;
  onRetry: () => void;
  onOrderByDate: () => void;
}) {
  return (
    <>
      {savedNotice ? (
        <Alert color="green" role="status" mb="md">
          {savedNotice}
        </Alert>
      ) : null}
      {error instanceof AmountOrderingLimitError ? (
        <Alert color="orange" role="alert" mb="md">
          <Group justify="space-between" gap="xs">
            <Text size="sm">{error.message}</Text>
            <Button variant="subtle" size="compact-sm" onClick={onOrderByDate}>
              Order by date
            </Button>
          </Group>
        </Alert>
      ) : error ? (
        <ErrorAlert
          title={`Could not load ${loadSubject}`}
          detail={loadErrorDetail(error)}
          retrying={retrying}
          onRetry={onRetry}
        />
      ) : null}
    </>
  );
}
