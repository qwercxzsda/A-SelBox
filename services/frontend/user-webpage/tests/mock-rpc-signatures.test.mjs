import assert from "node:assert/strict";
import test from "node:test";
import { rpcCallError } from "./e2e/mocks/rpc-signatures.mjs";

const post = (name, body) => [
  { method: () => "POST", postDataJSON: () => body },
  new URL(`https://example.invalid/rest/v1/rpc/${name}`),
];
const get = (name, query) => [
  { method: () => "GET" },
  new URL(`https://example.invalid/rest/v1/rpc/${name}?${query}`),
];

test("browser mocks answer old argument names and filter keys as the database does", () => {
  assert.equal(rpcCallError(...post("transaction_page", { p_filter: {}, p_limit: 25 })), null);
  for (const [name, body] of [
    ["transaction_page", { p_date_from: "2026-01-01" }],
    ["transaction_totals", { p_group_by_type: false }],
    ["financial_source_transaction_lookup", { p_transaction_id: "A" }],
    ["financial_source_transaction_lookup", { p_native_transaction_id: "A" }],
    ["publish_sku_configuration", { p_changes: [], p_change_reason: "x" }],
    ["create_company", { company_name: "A" }],
  ])
    assert.equal(rpcCallError(...post(name, body))?.body.code, "PGRST202", name);
  assert.equal(rpcCallError(...get("workspace_revisions", "p_sources=%7Bfees%7D")).status, 404);
  assert.equal(rpcCallError(...get("workspace_revisions", "p_areas=%7Bfees%7D")), null);
  assert.deepEqual(rpcCallError(...post("transaction_count", { p_filter: { types: [], p: 1 } })), {
    status: 400,
    body: { code: "22023", message: "Unknown filter keys: p, types" },
  });
  assert.equal(
    rpcCallError(...post("source_transaction_count", { p_filter: [] })).body.message,
    "The filter must be a JSON object",
  );
});
