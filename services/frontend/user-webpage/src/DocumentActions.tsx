import { Button } from "@mantine/core";
import { InvoiceAction } from "./InvoiceAction.tsx";
import { useQueries } from "@tanstack/react-query";
import { use } from "react";
import type { Identity } from "./auth-session.ts";
import { datasetCountQueryOptions } from "./dataset-queries.ts";
import { normalizeDatasetFilters } from "./dataset-filters.ts";
import type { DocumentLink } from "./document-links.ts";
import { RecordNavigation } from "./record-navigation.ts";

/** Header actions to the lists that hold a document's records; one shows only when its list has any. */
export function DocumentActions({
  identity,
  links,
  onNavigate,
}: {
  identity: Identity;
  links: DocumentLink[];
  /** Runs before leaving, to close the drawer the action sits in. */
  onNavigate?: () => void;
}) {
  const navigate = use(RecordNavigation);
  const listLinks = links.filter((link) => !link.invoiceId);
  const invoice = links.find((link) => link.invoiceId);
  const counts = useQueries({
    queries: listLinks.map(({ dataset, filters, search = "" }) =>
      datasetCountQueryOptions(identity, {
        dataset,
        filters: normalizeDatasetFilters(filters),
        search,
      }),
    ),
  });
  if (!navigate) return null;
  return (
    <>
      {listLinks.map(({ dataset, label, search = "", filters = {} }, i) =>
        counts[i].data ? (
          <Button
            key={dataset}
            size="xs"
            variant="light"
            onClick={() => {
              onNavigate?.();
              navigate(dataset, search, filters);
            }}
          >
            {label}
          </Button>
        ) : null,
      )}
      {invoice?.invoiceId && (
        <InvoiceAction
          identity={identity}
          invoiceId={invoice.invoiceId}
          label={invoice.label}
          onNavigate={onNavigate}
        />
      )}
    </>
  );
}
