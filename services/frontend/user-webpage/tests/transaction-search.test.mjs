import assert from "node:assert/strict";
import test from "node:test";
import { resolveTransactionSearch } from "../src/transaction-search.ts";
import { createDatasetScope } from "../src/dataset-query-cache.ts";

const empty = { skus: [], amountTypes: [], marketplaces: [], sources: [] };

test("literal search trims and ignores case while preserving exact punctuation and Unicode SKU keys", () => {
  const skus = ['  Test_%*.\\"(SKU)  ', "Other", "ＳＫＵ－１", "Ärger"];
  assert.deepEqual(resolveTransactionSearch("live", "member", skus, '  %*.\\"(sku) '), {
    ...empty,
    skus: [skus[0]],
  });
  assert.deepEqual(resolveTransactionSearch("live", "member", skus, "ｋｕ"), {
    ...empty,
    skus: ["ＳＫＵ－１"],
  });
  assert.deepEqual(resolveTransactionSearch("live", "member", skus, "ÄR"), {
    ...empty,
    skus: ["Ärger"],
  });
  assert.deepEqual(resolveTransactionSearch("live", "member", skus, "^[a-z]+$"), empty);
});

test("one term collects matches across fields using raw keys and displayed type/source labels", () => {
  const found = resolveTransactionSearch("live", "administrator", ["AMAZON-SKU"], "amazon");
  assert.deepEqual(found.skus, ["AMAZON-SKU"]);
  assert.ok(found.marketplaces.includes("Amazon.com"));
  assert.deepEqual(found.amountTypes, []);
  assert.ok(
    resolveTransactionSearch("live", "administrator", [], "coupon").amountTypes.includes(
      "COUPON_FEES",
    ),
  );
  assert.deepEqual(
    resolveTransactionSearch("live", "member", [], "monthly storage report").sources,
    ["STORAGE"],
  );
  assert.deepEqual(resolveTransactionSearch("live", "member", [], "ad_invoice").sources, [
    "AD_INVOICE",
  ]);
  assert.ok(
    resolveTransactionSearch("live", "member", [], "Product sales").amountTypes.includes(
      "PRODUCT_SALES",
    ),
  );
  assert.ok(
    resolveTransactionSearch("live", "member", [], "PRODUCT_SALES").amountTypes.includes(
      "PRODUCT_SALES",
    ),
  );
});

test("blank search is inactive while unmatched or currency-only text stays active with empty sets", () => {
  assert.equal(resolveTransactionSearch("live", "administrator", [], " \t "), null);
  for (const term of ["USD", "NO-SUCH-VALUE"])
    assert.deepEqual(resolveTransactionSearch("live", "administrator", [], term), empty);
  assert.deepEqual(
    resolveTransactionSearch("finances", "administrator", [], "Monthly storage report"),
    empty,
  );
});

test("member type search respects allocation categories and raw tabs search only their source", () => {
  const term = "Subscription fee";
  assert.deepEqual(resolveTransactionSearch("live", "member", [], term), empty);
  assert.ok(
    resolveTransactionSearch("live", "administrator", [], term).amountTypes.includes(
      "SUBSCRIPTION_FEES",
    ),
  );
  assert.deepEqual(resolveTransactionSearch("finances", "administrator", [], term).amountTypes, [
    "SUBSCRIPTION_FEES",
  ]);
});

test("new SKU matches change page/count scope while reordered catalog values preserve cache identity", () => {
  const identity = {
    session: { user: { id: "u" } },
    account: { access_role: "administrator", company_id: null },
    skuOptions: ["B"],
  };
  const options = { dataset: "live", search: "new-" };
  const old = createDatasetScope(identity, options);
  const fresh = createDatasetScope({ ...identity, skuOptions: ["NEW-1", "B"] }, options);
  assert.notDeepEqual(old.key, fresh.key);
  assert.notDeepEqual(old.countKey, fresh.countKey);
  assert.deepEqual(fresh.searchValues, { ...empty, skus: ["NEW-1"] });
  assert.deepEqual(
    fresh.key,
    createDatasetScope({ ...identity, skuOptions: ["B", "NEW-1", "NEW-1"] }, options).key,
  );
});
