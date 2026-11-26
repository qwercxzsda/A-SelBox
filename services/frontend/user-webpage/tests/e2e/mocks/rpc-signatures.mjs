/**
 * The public functions' arguments as the database declares them: `required` have no default.
 * PostgREST answers HTTP 404 (PGRST202) when a call names an undeclared argument or omits a
 * required one, so an old argument name fails here exactly as it fails against the database.
 */
const PAGE = ["p_limit", "p_offset"];
const FILTER_PAGE = { optional: ["p_filter", ...PAGE, "p_order_by", "p_direction"] };
const SIGNATURES = {
  source_import_times: {},
  transaction_page: FILTER_PAGE,
  source_transaction_page: FILTER_PAGE,
  transaction_count: { optional: ["p_filter"] },
  source_transaction_count: { optional: ["p_filter"] },
  transaction_totals: { required: ["p_filter"], optional: ["p_group_by_type", "p_granularity"] },
  financial_document_charges: { required: ["p_source_row_id", "p_source_version_id"] },
  financial_source_record: { required: ["p_source", "p_row_id", "p_version_id"] },
  payout_report_records: { required: ["p_report_id"], optional: [...PAGE, "p_amount_types"] },
  payout_report_totals: { required: ["p_report_id"], optional: PAGE },
  payout_setup_blockers: { required: ["p_company_id", "p_month"], optional: PAGE },
  payout_readiness: { required: ["p_month"], optional: ["p_company_ids", ...PAGE] },
  payout_search_months: {},
  financial_review_months: { required: ["p_marketplace", "p_year"] },
  financial_outcome_page: {
    required: ["p_outcome", "p_month", "p_marketplace"],
    optional: ["p_reason", "p_selbox_group", ...PAGE],
  },
  sku_configuration: {},
  sku_configuration_history: { required: ["p_key_id"], optional: PAGE },
  publish_sku_configuration: { required: ["p_changes", "p_memo"] },
  sku_filter_options: {},
  reference_assignments: {},
  set_reference_assignment: {
    required: [
      "p_seller_namespace",
      "p_amazon_scope",
      "p_kind",
      "p_native_id",
      "p_company_id",
      "p_expected_version_id",
      "p_memo",
    ],
  },
  workspace_revisions: { optional: ["p_areas"] },
  create_company: { required: ["p_name"] },
  delete_company: { required: ["p_company_id"] },
  set_company_membership: {
    required: ["p_user_id", "p_company_id", "p_expected_access_role", "p_expected_company_id"],
  },
  account_directory: {},
};

const FILTER_FUNCTIONS = new Set([
  "transaction_page",
  "source_transaction_page",
  "transaction_count",
  "source_transaction_count",
  "transaction_totals",
]);

export const FILTER_KEYS = new Set([
  "date_from",
  "date_to",
  "company_ids",
  "reference_ids",
  "skus",
  "marketplaces",
  "sources",
  "amount_types",
  "fee_statuses",
  "amazon_ids",
  "selbox",
  "search_skus",
  "search_amount_types",
  "search_marketplaces",
  "search_sources",
  "currency",
]);

/** PostgREST's reserved query parameters of a GET call; every other parameter is an argument. */
const RESERVED_PARAMETERS = new Set(["select", "order", "limit", "offset", "or", "and"]);

function callArguments(request, url) {
  if (request.method() === "POST") return Object.keys(request.postDataJSON() ?? {});
  return [...new Set(url.searchParams.keys())].filter((name) => !RESERVED_PARAMETERS.has(name));
}

/**
 * The error PostgREST or the function returns before any rows are read, or null for a valid call.
 * GET calls name their arguments in the query; PostgREST also reads unknown names there as column
 * filters, so only `p_` names are checked for them.
 */
export function rpcCallError(request, url, role) {
  const match = /^\/rest\/v1\/rpc\/(\w+)$/.exec(url.pathname);
  if (!match || request.method() === "OPTIONS" || request.method() === "HEAD") return null;
  const name = match[1];
  const signature = SIGNATURES[name];
  if (!signature) throw new Error(`Unmocked public function: ${name}`);
  const required = signature.required ?? [];
  const declared = new Set([...required, ...(signature.optional ?? [])]);
  const names = callArguments(request, url).filter(
    (argument) => request.method() === "POST" || argument.startsWith("p_"),
  );
  if (names.some((argument) => !declared.has(argument)) || required.some((r) => !names.includes(r)))
    return {
      status: 404,
      body: {
        code: "PGRST202",
        message: `Could not find the function public.${name}(${[...names].sort().join(", ")}) in the schema cache`,
      },
    };
  if (!FILTER_FUNCTIONS.has(name) || request.method() !== "POST") return null;
  const args = request.postDataJSON();
  if (!Object.hasOwn(args, "p_filter")) return null;
  const filter = args.p_filter;
  if (filter === null || typeof filter !== "object" || Array.isArray(filter))
    return { status: 400, body: { code: "22023", message: "The filter must be a JSON object" } };
  const raw = name.startsWith("source_");
  if (
    (raw && ("selbox" in filter || "fee_statuses" in filter)) ||
    (!raw && "amazon_ids" in filter) ||
    ("selbox" in filter && (role !== "administrator" || typeof filter.selbox !== "boolean")) ||
    ("fee_statuses" in filter &&
      filter.fee_statuses !== null &&
      (!Array.isArray(filter.fee_statuses) ||
        filter.fee_statuses.some(
          (value) => !["APPLIED", "MISSING_FEE", "NOT_APPLICABLE"].includes(value),
        )))
  )
    return { status: 400, body: { code: "22023", message: "Invalid transaction filter" } };
  const unknown = Object.keys(filter)
    .filter((key) => !FILTER_KEYS.has(key))
    .sort();
  if (unknown.length > 0)
    return {
      status: 400,
      body: { code: "22023", message: `Unknown filter keys: ${unknown.join(", ")}` },
    };
  return null;
}
