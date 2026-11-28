import type { TableDatasetKey } from "./api/types.ts";
import { DATASET_PRESENTATION } from "./view-model.ts";

/** What each date column of Amazon's records is: an instant shown in UTC, or Amazon's own date. */
const DATE_HELP: Partial<Record<TableDatasetKey, string>> = {
  finances: "Date (UTC) is Amazon's posted date and time.",
  ad_invoices: "Invoice date and Billing period are Amazon Ads' calendar dates, with no time zone.",
  storage: "Month of charge is the month as Amazon reports it, with no time zone.",
  aged_storage: "Snapshot month (UTC) is the month of Amazon's snapshot time.",
  removal_orders:
    "Request date (UTC) is the day of Amazon's request time, so it can differ from the day Amazon printed.",
};

export function DatasetHelp({ dataset }: { dataset: TableDatasetKey }) {
  return (
    <>
      <p>{DATASET_PRESENTATION[dataset].description}</p>
      {DATE_HELP[dataset] ? <p>{DATE_HELP[dataset]}</p> : null}
      {dataset === "finances" ? (
        <>
          <p>
            Included entries count as activity, including funds still held by Amazon. Linked
            releases and bank transfers are excluded. A released status alone does not exclude a
            directly posted fee.
          </p>
          <p>Rows marked Earlier version belong to a superseded capture.</p>
        </>
      ) : null}
      {dataset === "payouts" ? (
        <p>
          Reports appear two months after each month ends. Latest marks the newest saved version for
          each company, month, marketplace, and currency. Show versions opens earlier snapshots.
          Saved amounts retain their original inputs. Readiness says how far the newest month's
          reports are.
        </p>
      ) : null}
      <p>
        Use column headings to filter or sort. Select a row, or press Enter on it, to open details.
        The column arrows move wide tables horizontally.
      </p>
    </>
  );
}
