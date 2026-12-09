// Tests for greenhouse-needs.mjs, the count and the changes behind the dashboard page's "Greenhouse
// needs", and for what a trial copy of the service turns off.
// Run: node --test "orca-bloom-dashboard-plugin/**/*.test.mjs"
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

process.env.GREENHOUSE_URL = "http://greenhouse.test/";
const { helpPath, needsCount, workingItems, readNeeds, passChange } = await import("./greenhouse-needs.mjs");
const here = path.dirname(fileURLToPath(import.meta.url));

/** Runs `fn` with global fetch answering each request from `answer(url, init)`, and gives back the
 * requests made. */
async function withFetch(answer, fn) {
  const was = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), init }); return answer(String(url), init); };
  try { await fn(); } finally { globalThis.fetch = was; }
  return calls;
}

test("only a plain path under /api/help/ may be passed on", () => {
  for (const ok of ["/api/help/answers", "/api/help/answers/12", "/api/help/a_b-c"]) assert.equal(helpPath(ok), true, ok);
  for (const no of ["/api/orders", "/api/help", "/api/help/", "/api/help/../orders", "/api/help/answers?x=1", "/api/help//answers",
    "/api/helpers/x", "https://elsewhere/api/help/answers", "api/help/answers", "/api/help/answers/", null, undefined, 42, ["/api/help/answers"]])
    assert.equal(helpPath(no), false, String(no));
});

test("the count is the number of items in the Greenhouse's answer", () => {
  assert.equal(needsCount({ items: [{}, {}, {}], claims: [], answers: [] }), 3);
  assert.equal(needsCount({ items: [] }), 0);
  assert.equal(needsCount({}), null);
  assert.equal(needsCount(null), null);
});

test("the work items in progress are the summaries of the Greenhouse's active work items", () => {
  assert.deepEqual(workingItems({ active: [{ id: 4, summary: "Fix nightly failure in x.spec" }, { id: 5, summary: "Convert case 12" }], queue: [] }),
    ["Fix nightly failure in x.spec", "Convert case 12"]);
  assert.deepEqual(workingItems({ active: [] }), []);
  assert.deepEqual(workingItems({ active: [{ id: 6 }] }), [""]);
  assert.equal(workingItems({}), null);
  assert.equal(workingItems(null), null);
});

test("each read sends its own last ETag, a 304 keeps what was read last, and a failed read gives null", async () => {
  const answers = {
    "/api/help": { etag: '"h1"', body: { items: [{ id: 1 }, { id: 2 }], claims: [], answers: [] } },
    "/api/dashboard": { etag: '"d1"', body: { active: [{ id: 9, summary: "Fix nightly failures" }], queue: [] } },
  };
  const calls = await withFetch((url, init) => {
    const answer = answers[new URL(url).pathname];
    if (init.headers?.["If-None-Match"] === answer.etag) return new Response(null, { status: 304 });
    return new Response(JSON.stringify(answer.body), { status: 200, headers: { etag: answer.etag, "content-type": "application/json" } });
  }, async () => {
    const expected = { count: 2, working: ["Fix nightly failures"], greenhouseUrl: "http://greenhouse.test" };
    assert.deepEqual(await readNeeds(), expected);
    assert.deepEqual(await readNeeds(), expected);
  });
  const sent = path => calls.filter(c => c.url === "http://greenhouse.test" + path).map(c => c.init.headers["If-None-Match"]);
  assert.deepEqual(sent("/api/help"), [undefined, '"h1"']);
  assert.deepEqual(sent("/api/dashboard"), [undefined, '"d1"']);
  await withFetch(url => {
    if (url.endsWith("/api/dashboard")) throw new Error("connect ECONNREFUSED");
    return new Response(null, { status: 304 });
  }, async () => {
    assert.deepEqual(await readNeeds(), { count: 2, working: null, greenhouseUrl: "http://greenhouse.test" });
  });
});

test("a change outside /api/help/ is refused before anything is sent", async () => {
  let asked = false;
  const calls = await withFetch(() => new Response("{}"), async () => {
    const answer = await passChange({ path: "/api/orders", body: {} }, { ghToken: async () => { asked = true; return "t"; } });
    assert.equal(answer.ok, false);
    assert.match(answer.error, /only changes under \/api\/help\//);
  });
  assert.equal(calls.length, 0);
  assert.equal(asked, false);
});

test("a change is posted with the developer's token, and the Greenhouse's answer or its error comes back", async () => {
  const calls = await withFetch((url, init) => JSON.parse(init.body).bad
    ? new Response(JSON.stringify({ error: "that work item no longer waits for help" }), { status: 409 })
    : new Response(JSON.stringify({ ok: true, answer: { id: 7 } }), { status: 200 }), async () => {
    assert.deepEqual(await passChange({ path: "/api/help/answers", body: { item: 3 } }, { ghToken: async () => "tok" }),
      { ok: true, body: { ok: true, answer: { id: 7 } } });
    assert.deepEqual(await passChange({ path: "/api/help/answers", body: { bad: true } }, { ghToken: async () => "tok" }),
      { ok: false, error: "that work item no longer waits for help" });
  });
  assert.equal(calls[0].url, "http://greenhouse.test/api/help/answers");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers.Authorization, "Bearer tok");
  assert.equal(calls[0].init.headers["content-type"], "application/json");
  assert.deepEqual(JSON.parse(calls[0].init.body), { item: 3 });
});

test("BLOOM_DASHBOARD_DATA moves the data folder", async () => {
  const { dataDir, dataFile } = await import("./env.mjs");
  const was = process.env.BLOOM_DASHBOARD_DATA;
  try {
    process.env.BLOOM_DASHBOARD_DATA = path.join("x", "trial-data");
    assert.equal(dataDir(), path.resolve("x", "trial-data"));
    assert.equal(dataFile("service.key"), path.resolve("x", "trial-data", "service.key"));
  } finally {
    if (was === undefined) delete process.env.BLOOM_DASHBOARD_DATA; else process.env.BLOOM_DASHBOARD_DATA = was;
  }
});

test("a trial copy answers the worker's gate with no, saves no settings on the Greenhouse, and writes no prose", () => {
  const worker = pathToFileURL(path.join(here, "greenhouse-worker.mjs")).href, prose = pathToFileURL(path.join(here, "prose.mjs")).href;
  const code = `const w = await import(${JSON.stringify(worker)}); const p = await import(${JSON.stringify(prose)}); const gate = await w.workerGateNow(); let saved = "saved"; try { await w.saveDeveloperSettings({ useRest: true }); } catch (e) { saved = e.message; } console.log(JSON.stringify({ gate, saved, prose: p.config().prose }));`;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", code], {
    encoding: "utf8",
    env: { ...process.env, BLOOM_DASHBOARD_TRIAL: "1", BLOOM_DASHBOARD_DATA: path.join(here, "no-such-folder-for-a-trial"), GREENHOUSE_URL: "http://greenhouse.test" },
  });
  assert.equal(run.status, 0, run.stderr);
  const out = JSON.parse(run.stdout.trim().split("\n").at(-1));
  assert.equal(out.gate.mayWork, false);
  assert.match(out.saved, /trial copy/);
  assert.equal(out.prose, false);
});

test("a trial copy obeys only the buttons that read, open VS Code or change its own data folder", async () => {
  const { trialRefusal } = await import("./env.mjs");
  for (const action of ["refresh", "refresh-card", "restart", "show", "set-board", "open-change", "open-commit", "vscode", "readiness", "harvester-check", "task-add", "task-done"])
    assert.equal(trialRefusal(action, true), "", action);
  for (const action of ["preflight", "request-peer-review", "prompt", "create", "open", "remove-worktree", "claim", "unclaim", "split-off", "review-pr", "work-on-card", "release-merge", "harvester-merge", "", "anything-new"])
    assert.match(trialRefusal(action, true), /trial copy/, action);
  assert.equal(trialRefusal("remove-worktree", false), "");
});

test("the Status pill is the worker's share of the week less what it used, and no more than the week has left", async () => {
  const { workerWeekLeft } = await import("./greenhouse-worker-plan.mjs");
  const p = { weekShare: 0.4, left: 0.6 };
  assert.ok(Math.abs(workerWeekLeft(p, 0.1) - 0.3) < 1e-9);
  assert.equal(workerWeekLeft(p, 0.5), 0);
  assert.ok(Math.abs(workerWeekLeft({ weekShare: 0.4, left: 0.25 }, 0.05) - 0.25) < 1e-9);
  assert.equal(workerWeekLeft(p, null), null);
  assert.equal(workerWeekLeft({ weekShare: 0, left: 0.6 }, null), 0);
  assert.equal(workerWeekLeft(null, 0.1), null);
  // While the worker may use the rest of the week, it may use what is left less the share kept.
  assert.ok(Math.abs(workerWeekLeft({ weekShare: 0, left: 0.6 }, null, { kept: 0.02 }) - 0.58) < 1e-9);
});
