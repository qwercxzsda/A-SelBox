export function csv(columns, rows) {
  const quote = (value) =>
    value === null || value === undefined ? "" : `"${String(value).replaceAll('"', '""')}"`;
  return [
    columns.join(","),
    ...rows.map((row) => columns.map((key) => quote(row[key])).join(",")),
  ].join("\n");
}

export function financesRow(index, amount = "10") {
  return {
    id: `finances-${index}`,
    version_id: "version-1",
    batch_id: "finances-batch-1",
    is_current: "true",
    unit_id: `unit-${index}`,
    transaction_id: `amazon-transaction-${index}`,
    deferred_transaction_id: null,
    release_transaction_id: null,
    amount_number: String(index),
    preprocess_version: "v0",
    seller_namespace: "synthetic-seller",
    document_number: "1",
    record_number: "1",
    route: "SKU",
    selbox_group: null,
    amount_type: "PRODUCT_SALES",
    amount_part: "BASE",
    customer_order_id: null,
    reference_id: null,
    covered_month: null,
    ledger_first_month: null,
    ledger_last_month: null,
    fnsku: null,
    asin: null,
    sku: `FINANCES-${index}`,
    marketplace_id: "ATVPDKIKX0DER",
    marketplace_name: "Amazon.com",
    amount,
    currency: "USD",
    quantity: "1",
    posted_date: "2026-09-01",
    posted_at: "2026-09-01T00:00:00.000000Z",
    transaction_type: "Shipment",
    transaction_status: "DEFERRED",
    account_type: "STANDARD_ORDERS",
    is_activity: "true",
    breakdown_path: '["ProductCharges","OurPricePrincipal"]',
    fee_base: amount,
    created_at: "2026-09-02T00:00:00Z",
  };
}

export function assignmentId(index) {
  return `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
}

export function skuAssignment(index) {
  return {
    key_id: assignmentId(index),
    sku: `GROUP-${String(index).padStart(3, "0")}`,
    company_id: "company-member-a",
    assignment_version_id: `assignment-version-${index}`,
  };
}

export function skuAssignments(skus, companyId = "company-member-a") {
  return [...new Set(skus)].map((sku, index) => ({
    ...skuAssignment(index + 1),
    sku,
    company_id: companyId,
  }));
}

export function feeRow(index, keyId = assignmentId(1)) {
  return {
    key_id: keyId,
    company_id: "company-member-a",
    assignment_version_id: "assignment-version-1",
    marketplace_name: index < 2 ? "Amazon.com" : "Amazon.co.uk",
    fee_period_id: `fee-${index}`,
    valid_period: `[2026-01-${String(index + 1).padStart(2, "0")},2026-01-${String(index + 2).padStart(2, "0")})`,
    fee_rate_percent: index === 25 ? "5.123456" : "4.8",
  };
}

export function liveRow(prefix, index, companyId = "company-member-a") {
  return {
    source: "FINANCES",
    source_row_id: `${prefix}-${index}`,
    source_version_id: "version-1",
    preprocess_version: "v0",
    seller_namespace: "synthetic-seller",
    amazon_scope: "NA",
    route: "SKU",
    reference_id: null,
    marketplace_name: "Amazon.com",
    posted_date: "2026-09-01",
    sku: `${prefix}-${String(index).padStart(3, "0")}`,
    amount_type: "PRINCIPAL",
    currency: "USD",
    source_amount: `${index}.123456789012345678`,
    quantity: "1",
    fee_base: `${index}.123456789012345678`,
    outcome: "COMPANY",
    selbox_group: null,
    company_id: companyId,
    fee_rate_percent: "5",
    fee_status: "APPLIED",
    fee_amount: "0.05",
    company_amount: "0.95",
  };
}
