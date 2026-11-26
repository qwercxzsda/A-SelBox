import { Button } from "@mantine/core";

/** Keep focus on an unavailable step without allowing another navigation request. */
export function NavigationStepButton({
  label,
  disabled,
  onClick,
}: {
  label: "Previous" | "Next";
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      variant="default"
      aria-disabled={disabled}
      data-disabled={disabled || undefined}
      tabIndex={disabled ? -1 : undefined}
      onClick={() => {
        if (!disabled) onClick();
      }}
    >
      {label}
    </Button>
  );
}
