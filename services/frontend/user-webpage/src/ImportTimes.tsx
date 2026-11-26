import { Button } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { Identity } from "./auth-session.ts";
import { apiClient } from "./api/client.ts";
import { regionLabel } from "./amazon-codes.ts";
import { humanizeCode } from "./categories.ts";
import { formatRecordDate } from "./date-display.ts";
import { DetailDrawer } from "./DetailDrawer.tsx";
import { DetailTable } from "./DetailTable.tsx";
import { DetailData } from "./DetailData.tsx";

export function ImportTimes({ identity }: { identity: Identity }) {
  const [opened, setOpened] = useState(false);
  const query = useQuery({
    queryKey: ["source-import-times", identity.session.user.id],
    queryFn: ({ signal }) =>
      apiClient().fetchSourceImportTimes(identity.session.access_token, signal),
  });
  // In the order of the names on screen, which is not the order of Amazon's codes.
  const rows = [...(query.data ?? [])].sort(
    (a, b) =>
      humanizeCode(a.source).localeCompare(humanizeCode(b.source)) ||
      regionLabel(a.amazon_scope).localeCompare(regionLabel(b.amazon_scope)),
  );
  // Formatted in UTC first: the instants may arrive with different offsets.
  const latest = rows
    .map((row) => formatRecordDate(row.downloaded_at))
    .sort()
    .at(-1);
  return (
    <>
      <Button
        variant="default"
        aria-haspopup="dialog"
        onClick={() => {
          setOpened(true);
        }}
      >
        {latest ? `Last import: ${latest.slice(0, 16)} UTC` : "Imports"}
      </Button>
      <DetailDrawer
        opened={opened}
        onClose={() => {
          setOpened(false);
        }}
        title="Imports"
        context=""
        width="record"
      >
        <DetailData
          query={query}
          label="imports"
          rowCount={rows.length}
          emptyMessage="No imports yet"
        >
          {rows.length > 0 && (
            <DetailTable
              label="Imports"
              rows={rows}
              columns={[
                { key: "source", label: "Source", kind: "source" },
                { key: "amazon_scope", label: "Region" },
                { key: "downloaded_at", label: "Downloaded (UTC)", kind: "instant" },
                { key: "asked_until", label: "Covers until (UTC)", kind: "day" },
              ]}
              rowKey={(row) => row.source + ":" + row.amazon_scope}
              renderCell={(row, column) =>
                column.key === "amazon_scope" ? regionLabel(row.amazon_scope) : undefined
              }
            />
          )}
        </DetailData>
      </DetailDrawer>
    </>
  );
}
