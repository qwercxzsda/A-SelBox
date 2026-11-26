import assert from "node:assert/strict";
import test from "node:test";
import { createApiClient } from "../src/api/client.ts";
import { ApiError } from "../src/api/transport.ts";
import { AMOUNT_ORDER_LIMIT_MESSAGE, AmountOrderingLimitError } from "../src/api/rpc-errors.ts";
import { pageRequest, responseJson, SETTINGS } from "./api-fixtures.mjs";

test("amount page limits become actionable errors without exposing other database details", async () => {
  for (const dataset of ["live", "finances"]) {
    const client = createApiClient(SETTINGS, async () =>
      responseJson(
        {
          code: "22023",
          message: "private database detail",
          details: JSON.stringify({ code: "AMOUNT_ORDER_LIMIT", limit: 10000 }),
          hint: "private hint",
        },
        400,
      ),
    );
    await assert.rejects(
      client.fetchDatasetPage(
        pageRequest(dataset, {
          sort: { column: dataset === "live" ? "source_amount" : "amount", direction: "desc" },
        }),
      ),
      (error) => {
        assert.ok(error instanceof AmountOrderingLimitError);
        assert.equal(error.message, AMOUNT_ORDER_LIMIT_MESSAGE);
        assert.equal(error.message.includes("private"), false);
        return true;
      },
    );
  }
});

const validDetails = JSON.stringify({ code: "AMOUNT_ORDER_LIMIT", limit: 10000 });

test("only the exact amount-limit contract is exposed and failed RPCs never fall back", async () => {
  for (const [dataset, column, code, details, status] of [
    ["live", "source_amount", "22023", "private SQL detail", 400],
    [
      "live",
      "source_amount",
      "22023",
      JSON.stringify({ code: "AMOUNT_ORDER_LIMIT", limit: 1 }),
      400,
    ],
    ["live", "source_amount", "42501", validDetails, 400],
    ["live", "posted_at", "22023", validDetails, 400],
    ["finances", "amount", "22023", validDetails, 503],
  ]) {
    let requests = 0;
    const client = createApiClient(SETTINGS, async () => {
      requests += 1;
      return responseJson({ code, message: "private database detail", details }, status);
    });
    await assert.rejects(
      client.fetchDatasetPage(pageRequest(dataset, { sort: { column, direction: "desc" } })),
      (error) => {
        assert.ok(error instanceof ApiError);
        assert.equal(error.status, status);
        assert.equal(error.message.includes("private"), false);
        return true;
      },
    );
    assert.equal(requests, 1);
  }
  const malformed = createApiClient(
    SETTINGS,
    async () => new Response("private non-JSON error", { status: 400 }),
  );
  await assert.rejects(
    malformed.fetchDatasetPage(
      pageRequest("live", { sort: { column: "source_amount", direction: "asc" } }),
    ),
    ApiError,
  );
});
