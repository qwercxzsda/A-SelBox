import type { RefObject } from "react";
import { Alert, Button, Group, Text } from "@mantine/core";
import { AmountOrderingLimitError } from "./api/rpc-errors.ts";
import { ErrorAlert } from "./ErrorAlert.tsx";
import { loadErrorDetail } from "./load-error.ts";

/** A saved change, an amount order over its limit (with the date order instead), or a load error. */
export function DatasetAlerts({
  savedNotice,
  noticeRef,
  loadSubject,
  error,
  retrying,
  onRetry,
  onOrderByDate,
}: {
  savedNotice: string | null;
  /** Takes focus when the saved change removed the row that had it. */
  noticeRef: RefObject<HTMLDivElement | null>;
  loadSubject: string;
  error: Error | null;
  retrying: boolean;
  onRetry: () => void;
  onOrderByDate: () => void;
}) {
  return (
    <>
      {savedNotice ? (
        <Alert
          ref={noticeRef}
          tabIndex={-1}
          color="green"
          role="status"
          mb="md"
          style={{ overflowWrap: "anywhere" }}
        >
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
