import {
  formatExactAmount,
  formatMoney,
  formatAmount,
  formatExactMoney,
  formatExactDecimal,
} from "./decimal.ts";
import { formatRecordDate, formatRecordDay, formatRecordMonth } from "./date-display.ts";
import { humanizeCode } from "./categories.ts";
import { StatusBadge, type StatusTone } from "./StatusBadge.tsx";
import { TransactionTypeValue } from "./TransactionTypeValue.tsx";
import { MutedValue } from "./StackedValue.tsx";
import "./column-kinds.css";

interface ValueProps {
  value: string;
  currency?: string | null;
  showCurrency?: boolean;
  exact?: boolean;
  tone?: StatusTone;
}

function InstantValue({ value }: ValueProps) {
  const [day, clock] = formatRecordDate(value, { includeTimeZone: false }).split(" ");
  return (
    <time className="instant-value" dateTime={value} title={value}>
      <span>{day}</span> <small className="stacked-cell-secondary">{clock}</small>
    </time>
  );
}

/** An instant inside a sentence: the day and the time on one line. */
export function InlineInstant({ value }: { value: string }) {
  return <time dateTime={value}>{formatRecordDate(value, { includeTimeZone: false })}</time>;
}

export function DayValue({ value }: ValueProps) {
  const day = formatRecordDay(value);
  return <time dateTime={day}>{day}</time>;
}

export function MonthValue({ value }: ValueProps) {
  return <time dateTime={value.slice(0, 7)}>{formatRecordMonth(value)}</time>;
}

function TextValue({ value }: ValueProps) {
  return value;
}

/** In lists, identifiers stay on one line. Aligned Raw data columns ellipsize long identifiers. */
function IdValue({ value }: ValueProps) {
  return (
    <span className="id-value" title={value}>
      {value}
    </span>
  );
}

function MoneyValue({ value, currency, exact, showCurrency = currency !== undefined }: ValueProps) {
  if (exact)
    return showCurrency
      ? formatExactMoney(value, currency ?? null)
      : formatExactAmount(value, currency ?? null);
  return showCurrency ? formatMoney(value, currency ?? null) : formatAmount(value);
}

function PercentValue({ value }: ValueProps) {
  return `${formatExactDecimal(value)}%`;
}

function QuantityValue({ value }: ValueProps) {
  return formatExactDecimal(value);
}

function SourceValue({ value }: ValueProps) {
  return humanizeCode(value);
}

function StatusValue({ value, tone = "neutral" }: ValueProps) {
  return (
    <StatusBadge tone={tone} title={value}>
      {value}
    </StatusBadge>
  );
}

const COLUMN_KINDS = {
  instant: InstantValue,
  day: DayValue,
  month: MonthValue,
  company: TextValue,
  sku: TextValue,
  marketplace: TextValue,
  source: SourceValue,
  type: TransactionTypeValue,
  status: StatusValue,
  money: MoneyValue,
  percent: PercentValue,
  quantity: QuantityValue,
  id: IdValue,
  name: TextValue,
  text: TextValue,
  metrics: TextValue,
};

export type ColumnKind = keyof typeof COLUMN_KINDS;

export type ColumnValueProps = Omit<ValueProps, "value"> & {
  kind: ColumnKind;
  value: string | null;
};

export function ColumnValue({ kind, value, ...props }: ColumnValueProps) {
  if (value === null) return <MutedValue />;
  const Value = COLUMN_KINDS[kind];
  return <Value value={value} {...props} />;
}
