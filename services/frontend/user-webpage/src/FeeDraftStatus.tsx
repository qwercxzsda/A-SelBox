import type { Ref } from "react";
import { Button, Group, Text } from "@mantine/core";

export function FeeDraftStatus({
  draftCount,
  unfinishedCount,
  reviewDisabled,
  reviewButtonRef,
  onResume,
  onReview,
}: {
  draftCount: number;
  unfinishedCount: number;
  reviewDisabled: boolean;
  reviewButtonRef: Ref<HTMLButtonElement>;
  onResume: () => void;
  onReview: () => void;
}) {
  const hasChanges = draftCount > 0 || unfinishedCount > 0;
  if (!hasChanges) return null;
  const summary = `Unsaved changes: ${[
    draftCount ? `${String(draftCount)} SKU ${draftCount === 1 ? "draft" : "drafts"}` : "",
    unfinishedCount
      ? `${String(unfinishedCount)} unfinished ${unfinishedCount === 1 ? "edit" : "edits"}`
      : "",
  ]
    .filter(Boolean)
    .join(" · ")}`;
  return (
    <Group
      justify="space-between"
      className="fee-draft-status"
      mb="md"
      role="region"
      aria-label="Fee changes"
    >
      <Text size="sm">{summary}</Text>
      <Group gap="xs">
        {unfinishedCount > 0 ? (
          <Button
            variant="light"
            onClick={(event) => {
              event.currentTarget.focus({ preventScroll: true });
              onResume();
            }}
          >
            Resume unfinished edit
          </Button>
        ) : null}
        <Button
          ref={reviewButtonRef}
          disabled={draftCount === 0 || reviewDisabled}
          onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true });
            onReview();
          }}
        >
          Review changes{draftCount ? ` (${String(draftCount)})` : ""}
        </Button>
      </Group>
    </Group>
  );
}
