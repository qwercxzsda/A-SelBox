import { sumExactDecimals } from "../../../src/decimal.ts";

function reportRecords(fixture, report) {
  return fixture.payoutRecords
    .filter((row) => row.report_id === report.id)
    .map((row) => {
      if (!row.source_row_id || Object.hasOwn(row, "id") || Object.hasOwn(row, "created_at"))
        throw new Error(
          "Payout record fixtures require source identity, without stored-row fields",
        );
      const field = (key, fallback) => (Object.hasOwn(row, key) ? row[key] : fallback);
      return {
        source: row.source ?? "FINANCES",
        source_row_id: row.source_row_id,
        source_version_id: row.source_version_id ?? "source-version",
        unit_id: row.unit_id ?? "source-unit",
        key_id: row.key_id ?? "source-key",
        assignment_version_id: row.assignment_version_id ?? "saved-assignment-version",
        fee_period_id: row.fee_period_id ?? null,
        sku: field("sku", "PAYOUT-SKU"),
        marketplace_name: field(
          "marketplace_name",
          report.marketplace_name === undefined ? "Amazon.com" : report.marketplace_name,
        ),
        posted_date: field("posted_date", report.month),
        amount_type: row.amount_type ?? "UNSPECIFIED",
        currency: field("currency", report.currency),
        source_amount: field("source_amount", "0"),
        base_amount: field("base_amount", row.source_amount ?? "0"),
        tax_amount: field("tax_amount", "0"),
        quantity: row.quantity ?? null,
        fee_base: row.fee_base ?? null,
        fee_rate_percent: row.fee_rate_percent ?? null,
        fee_amount: row.fee_amount ?? null,
        company_amount: row.company_amount ?? null,
        fee_status: row.fee_status ?? "APPLIED",
      };
    });
}

export async function respondWithPayouts(fixture, { url, request, user, reply }) {
  if (request.method() !== "POST") return reply({}, 405);
  const args = request.postDataJSON();
  const reportId = args.p_report_id;
  const report = fixture.payoutRows.find((row) => row.id === reportId);
  const administrator = fixture.roles[user] === "administrator";
  if (!report || (!administrator && report.company_id !== fixture.companyIds[user]))
    return reply({ code: "42501", message: "Report access required" }, 403);
  const records = reportRecords(fixture, report);
  const offset = args.p_offset ?? 0;
  if (url.pathname.endsWith("/payout_report_totals")) {
    const types = [...new Set(records.map((row) => row.amount_type))].sort();
    const rows = types.map((type) => {
      const group = records.filter((row) => row.amount_type === type);
      return {
        currency: report.currency,
        amount_type: type,
        source_amount: sumExactDecimals(group.map((row) => row.source_amount)),
        fee_amount: sumExactDecimals(group.map((row) => row.fee_amount)),
        company_amount: sumExactDecimals(group.map((row) => row.company_amount)),
        row_count: String(group.length),
        known_company_count: String(group.filter((row) => row.company_amount !== null).length),
      };
    });
    const limit = args.p_limit ?? 1000;
    return reply({
      rows: rows.slice(offset, offset + limit),
      has_next: offset + limit < rows.length,
    });
  }
  const rows = records
    .filter((row) => !args.p_amount_types?.length || args.p_amount_types.includes(row.amount_type))
    .sort(
      (a, b) =>
        b.posted_date.localeCompare(a.posted_date) ||
        b.source.localeCompare(a.source) ||
        b.source_row_id.localeCompare(a.source_row_id),
    );
  const limit = args.p_limit ?? 50;
  return reply({ rows: rows.slice(offset, offset + limit), total_count: String(rows.length) });
}
