import { datasetRecord } from "../api-fixtures.mjs";
import { rpcCallError } from "./mocks/rpc-signatures.mjs";

export const transaction = "AMAZON-LONG-RETAINED-LOOKUP";
export const versionId = "0198b50b-701a-7000-8000-000000000042";
const recordId = (index) => `0198b50b-701a-7000-8000-${String(index + 100).padStart(12, "0")}`;
export const sourceDetail = (page) =>
  page.getByRole("dialog", { name: "Finances record details", exact: true });
function sourceRow(index = 0, transactionId = transaction) {
  return datasetRecord("finances", {
    id: recordId(index),
    version_id: versionId,
    sku: `RETAINED-${String(index).padStart(2, "0")}`,
    transaction_id: transactionId,
    is_current: index ? "false" : "true",
    is_activity: "true",
    amount: "4.10",
    quantity: "1",
    fee_base: "4.10",
    currency: "USD",
    posted_date: "2026-07-15",
    marketplace_name: "Amazon.com",
    amount_type: "STORAGE_FEES",
    transaction_type: "ServiceFee",
    breakdown_path: '["AmazonFees","StorageFee"]',
  });
}

export async function sourceRoutes(page, { count = 25, nativeId = transaction } = {}) {
  const state = {
    status: 200,
    missing: false,
    wait: null,
    requests: [],
    rows: Array.from({ length: count }, (_, index) => sourceRow(index, nativeId)),
  };
  await page.route("**/rest/v1/rpc/financial_source_record", async (route) => {
    const args = route.request().postDataJSON();
    state.requests.push(args);
    const callError = rpcCallError(route.request(), new URL(route.request().url()));
    if (callError)
      return route.fulfill({
        status: callError.status,
        contentType: "application/json",
        body: JSON.stringify(callError.body),
      });

    if (state.wait) await state.wait;
    return route.fulfill({
      status: state.status,
      contentType: "application/json",
      body: JSON.stringify(
        state.status !== 200
          ? { message: "Temporary source failure" }
          : state.missing
            ? null
            : {
                ...(state.rows.find((row) => row.id === args.p_row_id) ?? sourceRow()),
                id: args.p_row_id,
                version_id: args.p_version_id,
              },
      ),
    });
  });
  return state;
}
