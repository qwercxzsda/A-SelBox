import { StepNavigation } from "./StepNavigation.tsx";

/** Steps to the previous or next month a month drawer offers. */
export function MonthNavigation({
  label,
  previous,
  next,
  onStep,
}: {
  /** Names the months stepped through, such as "Months in 2026". */
  label: string;
  /** YYYY-MM, or undefined at the first or last month. */
  previous: string | undefined;
  next: string | undefined;
  onStep: (month: string) => void;
}) {
  return (
    <StepNavigation
      label={label}
      previousLabel="Previous month"
      nextLabel="Next month"
      previous={previous}
      next={next}
      onStep={onStep}
    />
  );
}
