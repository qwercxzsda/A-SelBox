import assert from "node:assert/strict";
import test from "node:test";
import { createAuthFlowStore } from "../src/auth-flow-storage.ts";

const KEY = "flow";
const link = { stage: "link", type: "invite", tokenHash: "t".repeat(56) };
const password = { stage: "password", type: "recovery", userId: "verified-user" };

function storage() {
  const values = new Map();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
}

test("each step survives a reload, and nothing typed or claimed is kept with it", () => {
  for (const flow of [{ stage: "request" }, link, password]) {
    const disk = storage();
    createAuthFlowStore(disk, KEY).write({
      ...flow,
      password: "must-not-persist",
      access_role: "administrator",
      access_token: "must-not-persist",
    });
    const reloaded = createAuthFlowStore(disk, KEY);
    assert.deepEqual(reloaded.read(), flow);
    assert.deepEqual(JSON.parse(disk.values.get(KEY)), flow);
    reloaded.clear();
    assert.equal(disk.values.has(KEY), false);
    assert.equal(reloaded.read(), null);
  }
});

test("a stored step that is malformed or was edited is not restored", () => {
  for (const raw of [
    "not JSON",
    "null",
    "[]",
    "{}",
    ...[
      { stage: "workspace" },
      { ...link, type: "signup" },
      { ...link, tokenHash: "short" },
      { ...link, tokenHash: `${"t".repeat(40)}<` },
      { ...password, type: "signup" },
      { ...password, userId: " " },
      { ...password, userId: 7 },
    ].map((value) => JSON.stringify(value)),
  ]) {
    const disk = storage();
    disk.values.set(KEY, raw);
    assert.equal(createAuthFlowStore(disk, KEY).read(), null, raw);
  }
});

test("a browser without storage keeps the step in memory only", () => {
  const blocked = () => {
    throw new Error("blocked");
  };
  for (const disk of [null, { getItem: blocked, setItem: blocked, removeItem: blocked }]) {
    const store = createAuthFlowStore(disk, KEY);
    store.write(link);
    assert.deepEqual(store.read(), link);
    store.clear();
    assert.equal(store.read(), null);
  }
});
