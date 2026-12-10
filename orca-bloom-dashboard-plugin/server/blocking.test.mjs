import { test } from "node:test";
import assert from "node:assert/strict";
import { blockerOf, blockingByPr, markLine, markLines, markRow, prKey, readBlockers, readBlocking } from "./blocking.mjs";

const PR = "https://github.com/BloomBooks/BloomDesktop/pull/9001";
const url = async () => "https://greenhouse.example";
const answering = (status, body) => {
  const calls = [];
  const fetchFn = async (address) => { calls.push(address); return { status, ok: status >= 200 && status < 300, json: async () => body }; };
  return { fetchFn, calls };
};

test("blockingByPr: each work item's PR with what it blocks and why; a work item with no PR yet is left out", () => {
  const answer = [
    { card: "BL-1", workItem: "w1", prUrl: PR, reason: "the e2e suite fails on master without it", what: "nightly" },
    { card: "BL-2", workItem: "w2", prUrl: null, reason: "no PR yet", what: "nightly" },
    { card: "BL-3", workItem: "w3", prUrl: "https://github.com/BloomBooks/bloom-player/pull/12/", reason: "", what: "release" },
  ];
  assert.deepEqual(blockingByPr(answer), {
    [prKey(PR)]: [{ what: "nightly", reason: "the e2e suite fails on master without it" }],
    "https://github.com/bloombooks/bloom-player/pull/12": [{ what: "release", reason: "" }],
  });
});

test("blockingByPr: a PR that blocks several things lists each once; an answer that is not a list blocks nothing", () => {
  const answer = [{ prUrl: PR, what: "nightly", reason: "a" }, { prUrl: PR, what: "release", reason: "b" }, { prUrl: PR, what: "nightly", reason: "a" }];
  assert.deepEqual(blockingByPr(answer), { [prKey(PR)]: [{ what: "nightly", reason: "a" }, { what: "release", reason: "b" }] });
  assert.deepEqual(blockingByPr({ error: "nope" }), {});
  assert.deepEqual(blockingByPr(null), {});
});

test("readBlocking: reads every kind of blocking from GET /api/blocking, with no filter", async () => {
  const { fetchFn, calls } = answering(200, [{ card: "BL-1", workItem: "w1", prUrl: PR, reason: "r", what: "nightly" }]);
  assert.deepEqual(await readBlocking({ url, fetchFn }), { [prKey(PR)]: [{ what: "nightly", reason: "r" }] });
  assert.deepEqual(calls, ["https://greenhouse.example/api/blocking"]);
});

test("readBlocking: nothing blocks when the Greenhouse answers 404 (not deployed), an error, or cannot be reached", async () => {
  assert.deepEqual(await readBlocking({ url, fetchFn: answering(404, { error: "not found" }).fetchFn }), {});
  assert.deepEqual(await readBlocking({ url, fetchFn: answering(500, [{ prUrl: PR }]).fetchFn }), {});
  assert.deepEqual(await readBlocking({ url, fetchFn: async () => { throw new Error("ECONNREFUSED"); } }), {});
  const { fetchFn, calls } = answering(200, [{ prUrl: PR }]);
  assert.deepEqual(await readBlocking({ url: async () => null, fetchFn }), {}, "the Greenhouse's address is not known");
  assert.equal(calls.length, 0);
});

test("markLine: a line whose PR blocks something carries what and why, matched whatever the URL's case or trailing slash", () => {
  const blocking = blockingByPr([{ prUrl: PR, reason: "r", what: "nightly" }]);
  assert.deepEqual(markLine({ pr: PR.toLowerCase() + "/" }, blocking).blocks, [{ what: "nightly", reason: "r" }]);
  assert.equal(markLine({ pr: "https://github.com/BloomBooks/BloomDesktop/pull/9002" }, blocking).blocks, null);
  assert.equal(markLine({ pr: null }, blocking).blocks, null);
  assert.deepEqual(markLines([{ pr: PR }, { pr: "x" }], blocking).map(l => !!l.blocks), [true, false]);
  assert.equal(markLines(null, blocking), null, "a list that could not be read stays unread");
});

test("markRow: the row's PR and each PR of its sequence are marked by their own PR", () => {
  const blocking = blockingByPr([{ prUrl: PR, reason: "r", what: "nightly" }]);
  const row = { pr: "https://github.com/BloomBooks/BloomDesktop/pull/1", sequence: { current: 2, views: { 1: { pr: "https://github.com/BloomBooks/BloomDesktop/pull/1" }, 2: { pr: PR }, 3: { pr: null } } } };
  const marked = markRow(row, blocking);
  assert.equal(marked.blocks, null);
  assert.equal(marked.sequence.views[1].blocks, null);
  assert.deepEqual(marked.sequence.views[2].blocks, [{ what: "nightly", reason: "r" }]);
  assert.equal(marked.sequence.views[3].blocks, null, "so the row's own mark never shows for a PR not split off");
  assert.equal(marked.sequence.current, 2);
  assert.deepEqual(markRow({ pr: PR }, blocking).blocks, [{ what: "nightly", reason: "r" }]);
});

test("readBlockers: the blockers of one thing, from GET /api/blocking?what=, once for each card", async () => {
  const { fetchFn, calls } = answering(200, [
    { card: "BL-1", workItem: 1, prUrl: PR, reason: "r", what: "nightly" },
    { card: "bl-1", workItem: 1, prUrl: PR, reason: "r", what: "nightly" },
    { card: "BL-2", workItem: 2, prUrl: null, reason: "", what: "nightly" },
  ]);
  const blockers = await readBlockers("nightly", { url, fetchFn });
  assert.deepEqual(calls, ["https://greenhouse.example/api/blocking?what=nightly"]);
  assert.deepEqual(blockers, [
    { card: "BL-1", label: "", workItem: 1, prUrl: PR, reason: "r", fixState: null, since: null },
    { card: "BL-2", label: "", workItem: 2, prUrl: null, reason: "", fixState: null, since: null },
  ]);
});

test("blockerOf: a blocker with no card is named by its label, or else its reason; the coming fields pass through", () => {
  assert.deepEqual(blockerOf({ card: null, label: "The runner image has no unzip", reason: "r", fixState: "none", since: "2026-12-08" }),
    { card: null, label: "The runner image has no unzip", workItem: null, prUrl: null, reason: "r", fixState: "none", since: "2026-12-08" });
  assert.equal(blockerOf({ card: null, reason: "four shards never ran a test" }).label, "four shards never ran a test");
});

test("readBlockers: none while the call is not deployed (404); an error or no address throws, so the tab can say so", async () => {
  assert.deepEqual(await readBlockers("nightly", { url, fetchFn: answering(404, {}).fetchFn }), []);
  await assert.rejects(readBlockers("nightly", { url, fetchFn: answering(500, []).fetchFn }), /500/);
  await assert.rejects(readBlockers("nightly", { url: async () => null, fetchFn: answering(200, []).fetchFn }));
  assert.deepEqual(await readBlockers("nightly", { url, fetchFn: answering(200, [{ card: null, label: "", reason: "" }]).fetchFn }), [], "a blocker with nothing to name it by");
});
