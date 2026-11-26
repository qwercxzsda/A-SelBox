import { Fragment } from "react";
import "./SummaryFilters.css";

export interface SummaryFilter {
  label:
    | "Company"
    | "Reference"
    | "SKU"
    | "Marketplace"
    | "Source"
    | "Type"
    | "Service fee"
    | "Search";
  values: string[];
}

export function SummaryFilters({ filters }: { filters: SummaryFilter[] }) {
  return (
    <section className="summary-filters" aria-label="Applied filters">
      {filters.length === 0 ? (
        <p>All transactions</p>
      ) : (
        <dl>
          {filters.map(({ label, values }) => (
            <div key={label} className="summary-filter">
              <dt>{label}</dt>
              <dd>
                {values.map((value, index) => (
                  <Fragment key={`${String(index)}:${value}`}>
                    {index > 0 ? ", " : null}
                    <span>{value}</span>
                  </Fragment>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
