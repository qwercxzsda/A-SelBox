const LABEL = "Missing fee rate";

/** The warning sign of a missing fee rate. `decorative` hides it where the words stand beside it. */
export function MissingFeeIcon({ decorative = false }: { decorative?: boolean }) {
  return (
    <svg
      {...(decorative ? { "aria-hidden": true } : { role: "img", "aria-label": LABEL })}
      width="16"
      height="16"
      viewBox="0 0 16 16"
      className="warning-value"
    >
      {!decorative && <title>{LABEL}</title>}
      <rect width="16" height="16" rx="5" fill="var(--ui-status-warning-bg)" />
      <path
        d="M5.8 5.7a2.2 2.2 0 0 1 4.4 0c0 1.8-2.2 1.8-2.2 3.6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <circle cx="8" cy="12" r=".9" fill="currentColor" />
    </svg>
  );
}
