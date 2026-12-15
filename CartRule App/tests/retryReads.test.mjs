import { test } from "node:test";
import assert from "node:assert/strict";
import { describeOperation, withReadRetries } from "../app/utils/retryReads.js";

const READ = `#graphql
  query ListCartRules { shop { id } }`;
const WRITE = `#graphql
  # query in a comment must not count
  mutation CreateRule { metaobjectCreate { metaobject { id } } }`;

function failing(times, error) {
  const fn = async () => {
    fn.calls++;
    if (fn.calls <= times) throw error;
    return "ok";
  };
  fn.calls = 0;
  return fn;
}
const wrap = (fn) => withReadRetries(fn, { shop: "a.myshopify.com", delays: [0, 0] });

test("recognises reads, writes and shorthand queries", () => {
  assert.deepEqual(describeOperation(READ), { isRead: true, name: "ListCartRules" });
  assert.deepEqual(describeOperation(WRITE), { isRead: false, name: "CreateRule" });
  assert.equal(describeOperation("{ shop { id } }").isRead, true);
  assert.equal(describeOperation("fragment F on Shop { id } mutation M { x }").isRead, false);
});

test("a read recovers from temporary server and connection failures", async () => {
  for (const error of [new Response(null, { status: 500 }), new Response(null, { status: 502 }), new Error("GraphQL Client: fetch failed")]) {
    const fn = failing(2, error);
    assert.equal(await wrap(fn)(READ), "ok");
    assert.equal(fn.calls, 3);
  }
});

test("a read that keeps failing is logged and rethrown unchanged", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  const error = new Response(null, { status: 500 });
  const fn = failing(Infinity, error);
  await assert.rejects(wrap(fn)(READ), (e) => e === error);
  assert.equal(fn.calls, 3);
  assert.equal(log.mock.callCount(), 1);
  assert.equal(log.mock.calls[0].arguments[1].reason, "HTTP 500");
});

test("a write is never repeated, but its failure is logged", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  const fn = failing(1, new Response(null, { status: 500 }));
  await assert.rejects(wrap(fn)(WRITE));
  assert.equal(fn.calls, 1);
  assert.equal(log.mock.callCount(), 1);
});

test("auth responses and GraphQL errors pass straight through", async () => {
  for (const error of [new Response(null, { status: 302 }), new Response(null, { status: 401 }), new Error("Field 'x' doesn't exist")]) {
    const fn = failing(1, error);
    await assert.rejects(wrap(fn)(READ), (e) => e === error);
    assert.equal(fn.calls, 1);
  }
});
