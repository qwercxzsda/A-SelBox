/** Expose the RPC's query semantics to the shared table fixtures and assertions. */
export function transactionPageParams(args) {
  const params = transactionFilterParams(args);
  params.set("limit", String(args.p_limit));
  params.set("offset", String(args.p_offset));
  const column = args.p_order_by === "amount" ? "source_amount" : "posted_at";
  const tieDirection = args.p_order_by === "amount" ? "asc" : args.p_direction;
  const nulls =
    args.p_order_by !== "amount" && args.p_direction === "desc" ? "nullsfirst" : "nullslast";
  params.set(
    "order",
    `${column}.${args.p_direction}.${nulls},source.${tieDirection},source_row_id.${tieDirection}`,
  );
  return params;
}

export function sourceTransactionPageParams(args) {
  const params = transactionFilterParams(args);
  params.set("limit", String(args.p_limit));
  params.set("offset", String(args.p_offset));
  const column = args.p_order_by === "amount" ? "amount" : "posted_at";
  const tieDirection = args.p_order_by === "amount" ? "asc" : args.p_direction;
  const nulls =
    args.p_order_by !== "amount" && args.p_direction === "desc" ? "nullsfirst" : "nullslast";
  params.set("order", `${column}.${args.p_direction}.${nulls},id.${tieDirection}`);
  return params;
}

/** A raw Finances row has the source FINANCES and no company, as the database reads it. */
export function rawTransactionRow(row) {
  return { ...row, source: "FINANCES", company_id: null };
}

export function transactionFilterParams(args) {
  const filter = args.p_filter ?? {};
  const params = new URLSearchParams();
  addSearch(params, filter);
  if (filter.currency) params.set("currency", `eq.${filter.currency}`);
  if (filter.fee_applicable !== undefined && filter.fee_applicable !== null)
    params.set("fee_applicable", String(filter.fee_applicable));
  addUtcDates(params, filter);
  if (filter.company_ids?.length > 0)
    params.set("company_id", `in.(${[...filter.company_ids].sort().join(",")})`);
  for (const [field, values] of [
    ["sku", filter.skus],
    ["marketplace_name", filter.marketplaces],
    ["source", filter.sources],
    ["amount_type", filter.amount_types],
  ]) {
    if (values?.length > 0) params.set(field, `in.(${values.map(JSON.stringify).join(",")})`);
  }
  return params;
}

/** When any search list is set, a row matches when any list names it; missing lists name nothing. */
function addSearch(params, filter) {
  const values = {
    sku: filter.search_skus,
    amount_type: filter.search_amount_types,
    marketplace_name: filter.search_marketplaces,
    source: filter.search_sources,
  };
  if (Object.values(values).every((selection) => selection === undefined || selection === null))
    return;
  params.set(
    "or",
    JSON.stringify(
      Object.fromEntries(Object.entries(values).map(([key, list]) => [key, list ?? []])),
    ),
  );
}

function addUtcDates(params, filter) {
  if (filter.date_from) params.append("posted_at", `gte.${filter.date_from}T00:00:00.000000Z`);
  if (filter.date_to) {
    const next = new Date(`${filter.date_to}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    params.append("posted_at", `lt.${next.toISOString().replace(".000Z", ".000000Z")}`);
  }
}
