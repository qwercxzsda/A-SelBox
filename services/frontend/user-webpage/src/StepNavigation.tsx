import { Button, Group } from "@mantine/core";
import "./StepNavigation.css";

const ARROWS = { previous: "m10 3-5 5 5 5", next: "m6 3 5 5-5 5" } as const;

function StepArrow({ path }: { path: string }) {
  return (
    <svg viewBox="0 0 16 16" width={14} height={14} aria-hidden="true">
      <path
        d={path}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Steps to the previous or next item a drawer shows (a month, a marketplace), in the drawer header
 * so it never moves with the content. Narrow drawers show the arrows only; the names stay the
 * same. An unavailable step keeps focus but does nothing.
 */
export function StepNavigation({
  label,
  previousLabel,
  nextLabel,
  previous,
  next,
  onStep,
}: {
  /** Names the items stepped through, such as "Marketplaces". */
  label: string;
  /** "Previous month", "Next month". */
  previousLabel: string;
  nextLabel: string;
  /** The neighbouring items, or undefined at the first or last one. */
  previous: string | undefined;
  next: string | undefined;
  onStep: (target: string) => void;
}) {
  const steps = [
    { key: "previous", label: previousLabel, target: previous },
    { key: "next", label: nextLabel, target: next },
  ] as const;
  return (
    <Group component="nav" aria-label={label} className="step-navigation" gap="xs" wrap="nowrap">
      {steps.map(({ key, label, target }) => {
        const arrow = <StepArrow path={ARROWS[key]} />;
        return (
          <Button
            key={key}
            variant="default"
            size="xs"
            className="step-button"
            aria-label={label}
            aria-disabled={!target}
            data-disabled={!target || undefined}
            tabIndex={target ? undefined : -1}
            leftSection={key === "previous" ? arrow : undefined}
            rightSection={key === "next" ? arrow : undefined}
            onClick={() => {
              if (target) onStep(target);
            }}
          >
            <span className="step-label">{label}</span>
          </Button>
        );
      })}
    </Group>
  );
}
