import assert from "node:assert/strict";
import test from "node:test";
import { csvCell, csvDocument, csvFileName } from "../src/csv-export.ts";
import { financialRecordCsvColumns } from "../src/record-export-columns.ts";

const BOM = "﻿";

test("quotes only cells that need it, doubling inner quotes", () => {
  assert.equal(csvCell("plain"), "plain");
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell("a,b"), '"a,b"');
  assert.equal(csvCell("two\nlines"), '"two\nlines"');
  assert.equal(csvCell("carriage\rreturn"), '"carriage\rreturn"');
  assert.equal(csvCell(null), "");
  assert.equal(csvCell(""), "");
});

test("prefixes text that a spreadsheet would run as a formula", () => {
  for (const value of ["=SUM(A1)", "+1", "-1", "@cmd", "\tx"])
    assert.equal(csvCell(value), `'${value}`);
  assert.equal(csvCell('=HYPERLINK("x","y")'), '"\'=HYPERLINK(""x"",""y"")"');
  assert.equal(csvCell("a=b"), "a=b");
});

test("leaves number cells exactly as given", () => {
  for (const value of ["-5.123456789012345678", "1000000.5", "-0.0002", "0", "100"])
    assert.equal(csvCell(value, "number"), value);
});

test("writes a byte order mark, a header and CRLF after every line", () => {
  const columns = [
    { header: "SKU", value: (row) => row.sku },
    { header: "Reported amount", value: (row) => row.amount, kind: "number" },
  ];
  const text = csvDocument(columns, [
    { sku: "한국어-SKU", amount: "-12.345" },
    { sku: "-LEADING", amount: null },
  ]);
  assert.ok(text.startsWith(BOM));
  assert.equal(text, `${BOM}SKU,Reported amount\r\n한국어-SKU,-12.345\r\n'-LEADING,\r\n`);
  assert.equal(csvDocument(columns, []), `${BOM}SKU,Reported amount\r\n`);
});

test("names files in lower case with spaces as hyphens", () => {
  assert.equal(
    csvFileName(["payout-report", "Monthly Company", "2026-08", "Amazon.com", "USD"]),
    "payout-report_monthly-company_2026-08_amazon.com_usd.csv",
  );
  assert.equal(
    csvFileName(["transactions", "2026-02-01", "2026-02-28", "USD"]),
    "transactions_2026-02-01_2026-02-28_usd.csv",
  );
  assert.equal(
    csvFileName(["payout-report", "A/B: 株式会社 テスト"]),
    "payout-report_ab-株式会社-テスト.csv",
  );
  assert.equal(csvFileName(["transactions", "", "2026-02-28"]), "transactions_2026-02-28.csv");
});

test("record columns state one value per column with exact padded amounts and ISO UTC instants", () => {
  const row = {
    posted_at: "2026-03-15 08:30:00+00",
    posted_date: "2026-03-15",
    company_id: null,
    outcome: "SELBOX",
    sku: "=SKU",
    marketplace_name: "Amazon.com",
    source: "FINANCES",
    amount_type: "PRODUCT_SALES",
    quantity: "2",
    base_amount: "1000.5",
    tax_amount: "0",
    source_amount: "1000.5000",
    fee_amount: "-50.025",
    fee_rate_percent: "5",
    fee_status: "APPLIED",
    company_amount: "950.475",
    currency: "USD",
  };
  const columns = financialRecordCsvColumns({ timeline: true, companies: new Map() });
  const values = Object.fromEntries(columns.map((column) => [column.header, column.value(row)]));
  assert.deepEqual(values, {
    "Date (UTC)": "2026-03-15T08:30:00Z",
    Company: "SelBox",
    SKU: "=SKU",
    Marketplace: "Amazon.com",
    Source: "Finances",
    Type: "Product sales",
    "Type group": values["Type group"],
    "Type code": "PRODUCT_SALES",
    Quantity: "2",
    "Base amount": "1000.50",
    "Tax amount": "0.00",
    "Reported amount": "1000.50",
    "Service fee": "-50.025",
    "Fee rate (%)": "5",
    "Fee status": "Fee applied",
    "Company amount": "950.475",
    Currency: "USD",
  });
  assert.ok(values["Type group"]);
  const csv = csvDocument(columns, [row]);
  assert.ok(csv.includes(",'=SKU,"));
  assert.ok(csv.includes(",1000.50,-50.025,5,Fee applied,950.475,USD\r\n"));
  const yen = { ...row, currency: "JPY", base_amount: "-68.0", fee_amount: "-3.150" };
  const yenValues = columns.map((column) => column.value(yen));
  assert.ok(yenValues.includes("-68") && yenValues.includes("-3.15"));
  assert.throws(() => columns.map((column) => column.value({ ...row, currency: null })));
  assert.deepEqual(
    financialRecordCsvColumns({ timeline: false })
      .map((column) => column.header)
      .slice(0, 2),
    ["Posting date", "SKU"],
  );
});
