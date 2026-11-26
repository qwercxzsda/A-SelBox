import { Button } from "@mantine/core";
import { DisclosureChevron } from "./DisclosureChevron.tsx";
import "./TableDisclosure.css";

/** One disclosure style and keyboard behavior for expandable table groups. */
export function TableDisclosure({
  expanded,
  subject,
  context,
  controlsId,
  disabled,
  onToggle,
}: {
  expanded: boolean;
  subject: string;
  context: string;
  disabled?: boolean;
  controlsId?: string;
  onToggle: () => void;
}) {
  const label = `${expanded ? "Hide" : "Show"} ${subject}`;
  return (
    <Button
      type="button"
      disabled={disabled}
      variant="subtle"
      size="compact-xs"
      className="table-disclosure ui-disclosure"
      aria-expanded={expanded}
      aria-controls={controlsId}
      aria-label={`${label} for ${context}`}
      leftSection={<DisclosureChevron expanded={expanded} />}
      onClick={(event) => {
        event.stopPropagation();
        event.currentTarget.focus({ preventScroll: true });
        onToggle();
      }}
    >
      {label}
    </Button>
  );
}
