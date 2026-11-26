import { Button } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { use } from "react";
import type { Identity } from "./auth-session.ts";
import { apiClient } from "./api/client.ts";
import { DATASET_CONFIG } from "./api/config.ts";
import { RecordNavigation } from "./record-navigation.ts";
import { rowId, PAGE_SIZES } from "./view-model.ts";

/**
 * "Open invoice": the Advertising invoice list searched for the ID, on the page that holds exactly
 * this invoice, with its panel open. Hidden until the invoice is found.
 */
export function InvoiceAction({
  identity,
  invoiceId,
  label,
  onNavigate,
}: {
  identity: Identity;
  invoiceId: string;
  label: string;
  onNavigate?: () => void;
}) {
  const navigate = use(RecordNavigation);
  const { data: target } = useQuery({
    queryKey: ["invoice-destination", identity.session.user.id, invoiceId],
    queryFn: async ({ signal }) => {
      const pageSize = PAGE_SIZES[0];
      for (let pageIndex = 0; ; pageIndex++) {
        const { rows } = await apiClient().fetchDatasetPage({
          dataset: "ad_invoices",
          accessToken: identity.session.access_token,
          signal,
          search: invoiceId,
          sort: DATASET_CONFIG.ad_invoices.defaultSort,
          pageSize,
          pageIndex,
        });
        const index = rows.findIndex((row) => row.invoice_id === invoiceId);
        if (index >= 0) return { key: rowId(rows[index]), index: pageIndex * pageSize + index };
        if (rows.length < pageSize) return null;
      }
    },
  });
  return navigate && target ? (
    <Button
      size="xs"
      variant="light"
      onClick={() => {
        onNavigate?.();
        navigate("ad_invoices", invoiceId, undefined, target);
      }}
    >
      {label}
    </Button>
  ) : null;
}
