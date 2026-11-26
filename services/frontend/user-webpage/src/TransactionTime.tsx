import "./TransactionTime.css";
import type { CanonicalRow } from "./api/types.ts";
import { formatRecordDate } from "./date-display.ts";
import { MutedValue } from "./StackedValue.tsx";

export function TransactionTime({ row }: { row: CanonicalRow }) {
  const value = row.posted_at;
  if (!value) return <MutedValue />;
  const [date, time] = formatRecordDate(value, { includeTimeZone: false }).split(" ");
  return (
    <time className="transaction-time" dateTime={value} title={value}>
      <span className="transaction-date">{date}</span>{" "}
      <small className="transaction-clock">{time}</small>
    </time>
  );
}
