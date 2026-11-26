import assert from "node:assert/strict";
import test from "node:test";
import { createApiClient } from "../src/api/client.ts";
import { SETTINGS, responseJson, pageRequest, datasetFilters } from "./api-fixtures.mjs";
import { searchValues } from "./search-fixtures.mjs";

test("resolved search preserves OR sets separately from column filters and distinguishes no matches", async () => {
  for (const dataset of ["live", "finances"]) {
    const requests = [];
    const client = createApiClient(SETTINGS, async (url, init) => {
      requests.push(JSON.parse(init.body));
      return responseJson(new URL(url).pathname.endsWith("_count") ? "0" : { rows: [] });
    });
    const selected = datasetFilters({ skus: ["COLUMN-SKU"], amountTypes: ["COLUMN-TYPE"] });
    const matches = searchValues({
      skus: [" exact SKU ", "SKU_100%", "SKU_100%"],
      amountTypes: ["PRODUCT_REFUNDS"],
      marketplaces: ["Amazon.com"],
      sources: dataset === "live" ? ["STORAGE"] : [],
    });
    await client.fetchDatasetPage(
      pageRequest(dataset, { search: "refund", searchValues: matches, filters: selected }),
    );
    assert.deepEqual(requests[0].p_filter.skus, ["COLUMN-SKU"]);
    assert.deepEqual(requests[0].p_filter.amount_types, ["COLUMN-TYPE"]);
    assert.deepEqual(requests[0].p_filter.search_skus, [" exact SKU ", "SKU_100%"]);
    assert.deepEqual(requests[0].p_filter.search_amount_types, ["PRODUCT_REFUNDS"]);
    assert.deepEqual(requests[0].p_filter.search_marketplaces, ["Amazon.com"]);
    assert.equal("search_currency" in requests[0].p_filter, false);
    assert.equal("search_sources" in requests[0].p_filter, dataset === "live");

    await client.fetchDatasetPage(
      pageRequest(dataset, { search: "no catalog match", searchValues: searchValues() }),
    );
    const searchKeys = ["search_skus", "search_amount_types", "search_marketplaces"];
    if (dataset === "finances")
      assert.deepEqual(requests[1].p_filter, { amazon_ids: ["no catalog match"] });
    else for (const key of searchKeys) assert.deepEqual(requests[1].p_filter[key], []);
    await client.fetchDatasetCount({ dataset, accessToken: "test-access", search: "" });
    assert.deepEqual(requests[2], { p_filter: {} });
  }
});

test("unresolved or malformed transaction search fails before any HTTP request", async () => {
  const client = createApiClient(SETTINGS, () => assert.fail("Invalid search must not reach HTTP"));
  const invalidValues = [undefined, null, {}, [], searchValues({ skus: Array(1) })];
  for (const field of ["skus", "amountTypes", "marketplaces", "sources"]) {
    for (const invalid of [null, "A", [null], [""], ["bad\0value"], [123]]) {
      invalidValues.push(searchValues({ [field]: invalid }));
    }
  }
  for (const values of invalidValues) {
    for (const dataset of ["live", "finances"]) {
      await assert.rejects(
        client.fetchDatasetPage(pageRequest(dataset, { search: "active", searchValues: values })),
      );
      await assert.rejects(
        client.fetchDatasetCount({
          accessToken: "test-access",
          dataset,
          search: "active",
          searchValues: values,
        }),
      );
    }
  }
  await assert.rejects(
    client.fetchDatasetPage(pageRequest("live", { search: " ", searchValues: searchValues() })),
  );
});
