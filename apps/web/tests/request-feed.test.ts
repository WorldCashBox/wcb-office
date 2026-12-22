import { test } from "node:test";
import assert from "node:assert/strict";
import { requestFeed } from "../src/lib/request-feed";
const sites = [
  { id: "site-worldcashbox", name: "WorldCashBox" },
  { id: "site-evobox", name: "EvoBox" },
];
const signal = new AbortController().signal;
const item = (n: number, s = 0) => ({
  id: String(n),
  created_at: new Date(n * 1000).toISOString(),
  source: sites[s].id,
});

test("global page keeps source identities when offsets shift", async () => {
  const next = requestFeed(
    sites,
    async (offset) =>
      offset === 0
        ? {
            items: Array.from({ length: 50 }, (_, i) => item(100 - i)),
            more: true,
          }
        : { items: [item(51), item(51, 1), item(50)], more: false },
    () => true,
    signal,
  );
  const first = await next();
  assert.equal(first.items.length, 50);
  const last = await next();
  assert.deepEqual(
    last.items.map((i) => i.id),
    ["51", "50"],
  );
  assert.equal(last.items[0].source, sites[1]);
  assert.equal(last.more, false);
});
test("bounded search resumes", async () => {
  const next = requestFeed(
    sites,
    async (offset) => ({ items: [item(10 - offset)], more: offset < 8 }),
    (row) => row.id === "2",
    signal,
  );
  assert.equal((await next()).more, true);
  const last = await next();
  assert.equal(last.items[0].id, "2");
  assert.equal(last.more, false);
});
test("abort stops stale queries", async () => {
  const controller = new AbortController();
  const next = requestFeed(
    sites,
    async () => {
      controller.abort();
      return { items: [], more: false };
    },
    () => true,
    controller.signal,
  );
  await assert.rejects(next(), { name: "AbortError" });
});
