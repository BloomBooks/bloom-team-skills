// Tests for gh.mjs: its limit on how many gh calls run at once, and what it makes of a failed one. Run: node --test "orca-bloom-dashboard-plugin/**/*.test.mjs"
import { test } from "node:test";
import assert from "node:assert/strict";
import { AT_ONCE, inTurn, partialAnswer } from "./gh.mjs";

test("inTurn runs at most AT_ONCE calls at a time, and every call gets its turn", async () => {
  assert.ok(AT_ONCE > 1 && AT_ONCE < 10, "the test starts more calls than the limit allows");
  let running = 0, most = 0;
  const call = async k => {
    running++; most = Math.max(most, running);
    await new Promise(resolve => setTimeout(resolve, 5));
    running--;
    return k;
  };
  const results = await Promise.all(Array.from({ length: 10 }, (_, k) => inTurn(() => call(k))));
  assert.deepEqual(results, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(most, AT_ONCE);
});

test("partialAnswer: the data of a query that partly failed, and otherwise gh's own message, even when GitHub sent an HTML page", () => {
  const args = ["api", "graphql", "--input", "-"];
  assert.deepEqual(partialAnswer(args, { stdout: '{"data":{"p0":null},"errors":[{}]}', stderr: "gh: Could not resolve" }), { data: { p0: null }, errors: [{}] });
  const page = "<!DOCTYPE html>\n<html><style>body { color: red }</style></html>";
  assert.throws(() => partialAnswer(args, { stdout: page, stderr: "gh: HTTP 502\n" }), { message: "gh api graphql failed: gh: HTTP 502" });
  assert.throws(() => partialAnswer(args, { stdout: '{"message":"Validation Failed"}', stderr: "gh: Validation Failed (HTTP 422)\n" }), /HTTP 422/);
});

test("inTurn frees the turn of a call that fails", async () => {
  const failures = Array.from({ length: AT_ONCE }, () => inTurn(async () => { throw new Error("gh: HTTP 401"); }));
  for (const f of failures) await assert.rejects(f, /401/);
  assert.equal(await inTurn(async () => "after"), "after");
});
