import { test } from "node:test";
import assert from "node:assert/strict";
import { assignedAt, cardsIn, e2eRan, fixItemsOf, fixOrdersOf, fixStateOf, holderOf, isClean, jobsWithoutTests, keepLastGood, nightlyLines, nightlySummary, personOf, readFixItems, reposOf, streakOf, waitsOnOf } from "./nightly.mjs";

const shard = (n, conclusion, step) => ({ name: `BloomE2E shard ${n}`, conclusion, steps: step ? [{ name: "Set up toolchains and dependencies", conclusion: "success" }, { name: "Run BloomE2E tests", conclusion: step }] : [] });
const allJobs = [shard(1, "success", "success"), shard(2, "failure", "failure"), { name: "report", conclusion: "failure", steps: [] }];
const unticked = [{ name: "BloomE2E shard ${{ matrix.shard }}", conclusion: "skipped", steps: [] }, { name: "BloomE2E shard 1", conclusion: "skipped", steps: [] }, { name: "build-and-test", conclusion: "success", steps: [] }];

test("e2eRan: a run whose every BloomE2E shard was skipped did not run the suite; unknown jobs count as run", () => {
  assert.equal(e2eRan(allJobs), true);
  assert.equal(e2eRan(unticked), false);
  assert.equal(e2eRan([{ name: "build-and-test", conclusion: "success" }]), false, "no shard at all");
  assert.equal(e2eRan(null), true);
});

test("jobsWithoutTests: a job whose test steps were all skipped ran no tests; a skipped job or one with no test steps is left out", () => {
  const jobs = [
    shard(10, "failure", "skipped"), shard(2, "failure", "skipped"), shard(3, "failure", "failure"), shard(4, "success", "success"),
    { name: "build-and-test", conclusion: "failure", steps: [{ name: "Run C# tests", conclusion: "skipped" }, { name: "Run browser UI tests", conclusion: "failure" }] },
    { name: "report", conclusion: "failure", steps: [{ name: "Compose the nightly report", conclusion: "skipped" }] },
    { name: "BloomE2E shard 5", conclusion: "skipped", steps: [{ name: "Run BloomE2E tests", conclusion: "skipped" }] },
  ];
  assert.deepEqual(jobsWithoutTests(jobs), ["BloomE2E shard 2", "BloomE2E shard 10"]);
  assert.deepEqual(jobsWithoutTests(null), []);
});

const run = (id, conclusion, event = "workflow_dispatch", status = "completed") => ({ databaseId: id, event, status, conclusion, createdAt: `2026-12-${String(id).padStart(2, "0")}T04:00:00Z` });

test("streakOf: counts failed runs, newest first, hand-started ones too, until a run that passed", async () => {
  const runs = [run(9, "", "workflow_dispatch", "in_progress"), run(8, "failure"), run(7, "failure", "schedule"), run(6, "failure"), run(5, "success"), run(4, "failure")];
  const s = await streakOf(runs, async () => allJobs);
  assert.equal(s.count, 3, "the run still going is not counted, and the pass on the 5th ends the streak");
  assert.deepEqual(s.runs, [8, 7, 6]);
  assert.equal(s.since, "2026-12-06T04:00:00Z");
  assert.equal(s.ended, true);
});

test("streakOf: a run with the BloomE2E suite unticked neither ends nor extends the streak; nor does a cancelled one", async () => {
  const jobs = { 7: unticked, 5: unticked };
  const runs = [run(8, "failure"), run(7, "success"), run(6, "cancelled"), run(5, "failure"), run(4, "failure", "schedule"), run(3, "success", "schedule")];
  const asked = [];
  const s = await streakOf(runs, async id => { asked.push(id); return jobs[id] ?? allJobs; });
  assert.equal(s.count, 2);
  assert.deepEqual(s.runs, [8, 4]);
  assert.deepEqual(s.neutral.map(n => [n.id, n.why]), [[7, "e2e-unticked"], [6, "cancelled"], [5, "e2e-unticked"]]);
  assert.deepEqual(asked, [8, 7, 5], "only hand-started runs' jobs are read: a scheduled run runs every suite");
});

test("streakOf: with every run listed failing, the streak may be longer", async () => {
  const s = await streakOf([run(2, "failure"), run(1, "failure")], async () => allJobs);
  assert.equal(s.count, 2);
  assert.equal(s.ended, false);
  assert.equal((await streakOf([run(1, "success")], async () => allJobs)).count, 0);
});

test("cardsIn: each card a triage's note names, once", () => {
  assert.deepEqual(cardsIn("New: x [BL-17426](https://issues.bloomlibrary.org/youtrack/issue/BL-17426), back: bl-17244; BL-1708 BL-123"), ["BL-17426", "BL-17244", "BL-1708", "BL-123"]);
  assert.deepEqual(cardsIn(null), []);
});

const PR = "https://github.com/BloomBooks/BloomDesktop/pull/9152";
test("fixStateOf: the fix state of each work item status and PR state", () => {
  const item = (status, more = {}) => ({ id: 1, card: "BL-1", status, pr_url: null, finished_at: "2026-12-09T00:00:00Z", ...more });
  assert.equal(fixStateOf(undefined).kind, "none");
  assert.equal(fixStateOf(item("ready")).kind, "ready");
  assert.equal(fixStateOf(item("working")).kind, "working");
  assert.equal(fixStateOf(item("needs_help")).kind, "needs-help");
  assert.equal(fixStateOf(item("failed")).kind, "failed");
  assert.equal(fixStateOf(item("cancelled", { pr_url: PR })).kind, "cancelled");
  assert.deepEqual(fixStateOf(item("succeeded")), { kind: "no-pr", since: "2026-12-09T00:00:00Z", pr: null });
  const done = item("succeeded", { pr_url: PR });
  assert.deepEqual(fixStateOf(done, { state: "OPEN", isDraft: false, createdAt: "2026-12-08T00:00:00Z" }), { kind: "pr-open", since: "2026-12-08T00:00:00Z", pr: PR }, "waits on review since the PR opened");
  assert.equal(fixStateOf(done, { state: "OPEN", isDraft: true, createdAt: "x" }).kind, "pr-draft");
  assert.deepEqual(fixStateOf(done, { state: "MERGED", mergedAt: "2026-12-10T00:00:00Z" }), { kind: "pr-merged", since: "2026-12-10T00:00:00Z", pr: PR });
  assert.equal(fixStateOf(done, { state: "CLOSED", closedAt: "y" }).kind, "pr-closed");
  assert.equal(fixStateOf(done, undefined).kind, "pr-unknown", "the PR's state could not be read");
});

test("personOf: the assignee only while the card is In Progress", () => {
  assert.equal(personOf({ state: "In Progress", assignee: "John Thomson" }), "John Thomson");
  assert.equal(personOf({ state: "Open", assignee: "John Thomson" }), null);
  assert.equal(personOf({ state: "In Progress", assignee: null }), null);
  assert.equal(personOf({ state: "In Progress", assignee: "Greenhouse Worker", assigneeLogin: "Greenhouse_Worker" }), null, "the worker account is no person");
});

test("nightlyLines: an In Progress card assigned to the worker account is nobody's when its work item needs help, failed or was cancelled", () => {
  const states = ["needs_help", "failed", "cancelled", "working"];
  const cards = Object.fromEntries(states.map((_, i) => [`BL-${i + 1}`, card("x", { state: "In Progress", assignee: "Greenhouse Worker", assigneeLogin: "Greenhouse_Worker" })]));
  const items = states.map((status, i) => ({ id: i, card: `BL-${i + 1}`, status, pr_url: pr(i + 1) }));
  const lines = nightlyLines({ tagged: Object.keys(cards), cards, items });
  assert.deepEqual(Object.fromEntries(lines.map(l => [l.fix.kind, [l.person, l.nobody]])),
    { "needs-help": [null, true], failed: [null, true], cancelled: [null, true], working: [null, false] });
  const person = nightlyLines({ tagged: ["BL-1"], cards: { "BL-1": card("x", { state: "In Progress", assignee: "John Thomson", assigneeLogin: "john_thomson" }) }, items: [{ id: 1, card: "BL-1", status: "needs_help" }] })[0];
  assert.deepEqual([person.person, person.nobody], ["John Thomson", false], "a person's In Progress card is as before");
});

const card = (summary, more = {}) => ({ summary, state: "Open", assignee: null, resolved: false, repos: ["BloomBooks/BloomDesktop"], ...more });
const pr = n => `https://github.com/BloomBooks/BloomDesktop/pull/${n}`;

test("nightlyLines: the triage's unresolved cards, the tagged cards and the blockers, each once", () => {
  const lines = nightlyLines({
    named: ["BL-1", "BL-2", "BL-3"],
    tagged: ["BL-3", "BL-4"],
    blockers: [{ card: "BL-5", label: "", workItem: 50, prUrl: null, reason: "fails in every run" }, { card: null, label: "The runner image has no unzip", workItem: null, prUrl: null, reason: "x" }],
    cards: { "BL-1": card("one"), "BL-2": card("two", { resolved: true }), "BL-3": card("three"), "BL-4": card("four"), "BL-5": card("five") },
  });
  assert.deepEqual(lines.map(l => l.card ?? l.label).sort(), ["BL-1", "BL-3", "BL-4", "BL-5", "The runner image has no unzip"], "BL-2 is resolved, so it holds nothing up");
  const three = lines.find(l => l.card === "BL-3");
  assert.equal(three.named && three.tagged, true);
  assert.equal(three.label, "three");
  assert.deepEqual(lines.find(l => l.card === "BL-5").blocks, { reason: "fails in every run" });
  assert.equal(lines.find(l => l.card === "BL-5").workItem, 50);
  assert.equal(lines.find(l => !l.card).url, null);
});

test("nightlyLines: each card's fix state comes from its work item and that PR; a blocker's own PR when it has no work item", () => {
  const lines = nightlyLines({
    tagged: ["BL-1", "BL-2", "BL-3"],
    blockers: [{ card: "BL-3", label: "", workItem: 9, prUrl: pr(3), reason: "r" }],
    cards: { "BL-1": card("one"), "BL-2": card("two"), "BL-3": card("three") },
    items: [{ id: 7, card: "BL-1", status: "succeeded", pr_url: pr(1), finished_at: "t" }, { id: 8, card: "bl-2", status: "working", pr_url: null }],
    prs: { [pr(1).toLowerCase()]: { state: "MERGED", mergedAt: "m" }, [pr(3).toLowerCase()]: { state: "OPEN", isDraft: false, createdAt: "c" } },
  });
  const of = id => lines.find(l => l.card === id);
  assert.equal(of("BL-1").fix.kind, "pr-merged");
  assert.equal(of("BL-1").workItem, 7);
  assert.equal(of("BL-2").fix.kind, "working", "the work item's card is matched whatever its case");
  assert.equal(of("BL-3").fix.kind, "pr-open");
});

test("nightlyLines: 🚧 lines first, then the rest; within each, nobody on it first, then nights in a row, then id", () => {
  // Oldest first: BL-3 is named by all three, BL-6 by the newest two, BL-1 and BL-7 only by older ones.
  const triages = [{ note: "BL-1 BL-3 BL-7" }, { note: "BL-1 BL-3 BL-6" }, { note: "BL-3 BL-6 BL-8" }];
  const lines = nightlyLines({
    tagged: ["BL-1", "BL-2", "BL-3", "BL-4", "BL-5", "BL-6", "BL-7", "BL-8", "BL-9"],
    blockers: [{ card: "BL-4", label: "", reason: "r" }, { card: "BL-5", label: "", reason: "r" }, { card: "BL-8", label: "", reason: "r" }, { card: "BL-9", label: "", reason: "r" }],
    cards: {
      "BL-1": card("no work item"), "BL-2": card("needs help"), "BL-3": card("a worker on it"),
      "BL-4": card("blocker, a person on it", { state: "In Progress", assignee: "Andrew Polk" }), "BL-5": card("blocker, nobody"),
      "BL-6": card("no work item, but a person on it", { state: "In Progress", assignee: "John Hatton" }),
      "BL-7": card("a worker on it, failed once long ago"), "BL-8": card("blocker, a worker on it"), "BL-9": card("blocker, a worker on it, never named"),
    },
    items: [{ id: 2, card: "BL-2", status: "needs_help" }, { id: 3, card: "BL-3", status: "working" }, { id: 7, card: "BL-7", status: "working" }, { id: 8, card: "BL-8", status: "working" }, { id: 9, card: "BL-9", status: "working" }],
    triages: { "BloomBooks/BloomDesktop": triages },
  });
  assert.deepEqual(lines.map(l => l.card), ["BL-5", "BL-8", "BL-4", "BL-9", "BL-1", "BL-2", "BL-3", "BL-6", "BL-7"],
    "a blocker nobody is on, then the other blockers by nights and id; then BL-1 and BL-2, nobody on them, above the cards someone is on");
  assert.deepEqual(lines.map(l => !!l.blocks), [true, true, true, true, false, false, false, false, false]);
  assert.deepEqual(lines.map(l => l.nobody), [true, false, false, false, true, true, false, false, false]);
  assert.deepEqual(lines.map(l => l.nights), [0, 1, 0, 0, 0, 0, 3, 2, 0], "only the newest triages in a row count: BL-1's run ended a night ago");
  assert.equal(lines.find(l => l.card === "BL-6").person, "John Hatton");
  assert.equal(lines.find(l => l.card === "BL-3").person, null);
});

test("nightlyLines: which fix states count as nobody on it", () => {
  const states = { none: undefined, ready: "ready", working: "working", "needs-help": "needs_help", failed: "failed", cancelled: "cancelled", "no-pr": "succeeded" };
  const cards = Object.fromEntries(Object.keys(states).map((k, i) => [`BL-${i + 1}`, card(k)]));
  const items = Object.values(states).map((status, i) => status && { id: i, card: `BL-${i + 1}`, status, pr_url: null }).filter(Boolean);
  const lines = nightlyLines({ tagged: Object.keys(cards), cards, items });
  assert.deepEqual(Object.fromEntries(lines.map(l => [l.fix.kind, l.nobody])),
    { none: true, ready: false, working: false, "needs-help": true, failed: true, cancelled: true, "no-pr": true });
  const withPr = state => nightlyLines({ tagged: ["BL-1"], cards: { "BL-1": card("x") }, items: [{ id: 1, card: "BL-1", status: "succeeded", pr_url: pr(1) }], prs: { [pr(1).toLowerCase()]: { state } } })[0].nobody;
  assert.deepEqual([withPr("OPEN"), withPr("MERGED"), withPr("CLOSED")], [false, false, true]);
});

test("nightlyLines: a line says who claimed its fix's PR, while the PR is open", () => {
  const claims = [{ by: "hatton", at: "2026-12-07T09:00:00.000Z" }];
  const line = state => nightlyLines({ tagged: ["BL-1"], cards: { "BL-1": card("x") }, items: [{ id: 1, card: "BL-1", status: "succeeded", pr_url: pr(1) }], prs: { [pr(1).toLowerCase()]: { state, claims } } })[0].claims;
  assert.deepEqual(line("OPEN"), claims);
  assert.deepEqual(line("MERGED"), [], "a merged PR's leftover request is no claim that waits");
  assert.deepEqual(nightlyLines({ tagged: ["BL-1"], cards: { "BL-1": card("x") } })[0].claims, [], "no PR");
});

test("nightlySummary: the rail's tone and the count of lines with nobody on them", () => {
  const lines = [{ nobody: true }, { nobody: false }, { nobody: true }];
  const nightly = (name, conclusion, count = 0) => ({ name, lastFinished: conclusion && { conclusion }, streak: { count } });
  const tone = (...nightlies) => nightlySummary({ nightlies, lines: [] }).tone;
  assert.deepEqual(nightlySummary({ nightlies: [nightly("Bloom Desktop", "success"), nightly("Bloom Library", "failure", 4), nightly("Bloom Reader", null)], lines }),
    { tone: "failing", nobody: 2, failing: [{ name: "Bloom Library", streak: 4 }] }, "one failing nightly is enough");
  assert.equal(tone(nightly("a", "success"), nightly("b", "success")), "green");
  assert.equal(tone(nightly("a", "success"), nightly("b", null)), "unknown", "green only when every nightly is known to have passed");
  assert.equal(tone(nightly("a", "success"), nightly("b", "cancelled")), "unknown");
  assert.equal(tone(), "unknown");
  assert.equal(nightlySummary(null).nobody, 0);
});

test("isClean: a nightly that passed, with nothing about it that needs a look", () => {
  const clean = (more = {}) => isClean({ lastFinished: { conclusion: "success", noTests: [] }, streak: { count: 0 }, triage: null, ...more });
  assert.equal(clean(), true);
  assert.equal(clean({ triage: { status: "succeeded" } }), true);
  assert.equal(clean({ lastFinished: { conclusion: "failure", noTests: [] } }), false);
  assert.equal(clean({ lastFinished: null }), false);
  assert.equal(clean({ streak: { count: 2 } }), false, "it passed with BloomE2E unticked, so the streak stands");
  assert.equal(clean({ lastFinished: { conclusion: "success", noTests: ["build-and-test"] } }), false);
  assert.equal(clean({ triage: { status: "needs_help" } }), false);
});

test("reposOf: the repos whose runs the card links; BloomDesktop when it links none", () => {
  const run = repo => `Failed: ([run 1](https://github.com/BloomBooks/${repo}/actions/runs/1))`;
  assert.deepEqual(reposOf(run("BloomLibrary2")), ["BloomBooks/BloomLibrary2"]);
  assert.deepEqual(reposOf(run("BloomReader") + run("bloom-player") + run("BloomReader")), ["BloomBooks/bloom-player", "BloomBooks/BloomReader"]);
  assert.deepEqual(reposOf("Fixed in https://github.com/BloomBooks/bloom-player/pull/5"), ["BloomBooks/BloomDesktop"], "a PR's link is no failed run");
  assert.deepEqual(reposOf(null), ["BloomBooks/BloomDesktop"]);
});

test("nightlyLines: a line names the nightlies its card failed in, and counts only their triages' nights", () => {
  const library = "BloomBooks/BloomLibrary2", desktop = "BloomBooks/BloomDesktop";
  const lines = nightlyLines({
    tagged: ["BL-1", "BL-2", "BL-3"],
    blockers: [{ card: null, label: "no unzip", reason: "x" }],
    cards: { "BL-1": card("Bloom Player: x", { repos: [library] }), "BL-2": card("x"), "BL-3": card("x", { repos: [library, desktop] }) },
    triages: { [desktop]: [{ note: "BL-2 BL-3" }], [library]: [{ note: "BL-1 BL-2 BL-3" }, { note: "BL-1 BL-2 BL-3" }] },
  });
  const of = id => { const l = lines.find(x => x.card === id); return [l.nightlies, l.nights]; };
  assert.deepEqual(of("BL-1"), [["Library"], 2]);
  assert.deepEqual(of("BL-2"), [["Desktop"], 1], "Bloom Library's triages name it only in passing");
  assert.deepEqual(of("BL-3"), [["Desktop", "Library"], 2]);
  assert.deepEqual(of(null), [[], 0], "a blocker with no card");
});

test("keepLastGood: a nightly whose runs could not be listed keeps its last read; when none could, so do the lines", () => {
  const n = (repo, id) => ({ repo, newest: id ? { id } : null });
  const last = { at: 1, errors: [], nightlies: [n("a", 1), n("b", 2)], lines: ["old"] };
  assert.equal(keepLastGood(null, last), last);
  assert.deepEqual(keepLastGood(last, { at: 2, errors: ["b"], nightlies: [n("a", 3), n("b")], lines: ["new"] }),
    { at: 2, errors: ["b"], nightlies: [n("a", 3), n("b", 2)], lines: ["new"] });
  assert.deepEqual(keepLastGood(last, { at: 2, errors: ["all"], nightlies: [], lines: [] }), { ...last, at: 2, errors: ["all"] });
});

const john = { assignee: "John Thomson", assigneeLogin: "john_thomson" };
const worker = { assignee: "Greenhouse Worker", assigneeLogin: "Greenhouse_Worker" };

test("waitsOnOf: a card in Has Comments waits on its assignee's answer, unless the Greenhouse's worker account has it", () => {
  assert.equal(waitsOnOf({ state: "Has Comments", ...john }), "John Thomson");
  assert.equal(waitsOnOf({ state: "Has Comments", ...worker }), null);
  assert.equal(waitsOnOf({ state: "Has Comments", assignee: null, assigneeLogin: null }), null);
  assert.equal(waitsOnOf({ state: "In Progress", ...john }), null, "In Progress is personOf's");
});

test("assignedAt: the last time the activities assigned the card to that login", () => {
  const a = (field, at, ...logins) => ({ field: { name: field }, timestamp: Date.parse(at), added: logins.map(login => ({ login })) });
  const activities = [a("Assignee", "2026-12-01T00:00:00Z", "john_thomson"), a("Assignee", "2026-12-05T00:00:00Z", "Greenhouse_Worker"),
    a("Assignee", "2026-12-11T20:11:14.494Z", "john_thomson"), a("State", "2026-12-11T21:00:00Z")];
  assert.equal(assignedAt(activities, "john_thomson"), "2026-12-11T20:11:14.494Z");
  assert.equal(assignedAt(activities, "someone_else"), null);
  assert.equal(assignedAt(null, "john_thomson"), null);
});

test("nightlyLines: a card that waits on a person's answer has someone on it; one the worker account has, with a cancelled work item, has nobody", () => {
  const lines = nightlyLines({
    tagged: ["BL-1", "BL-2", "BL-3", "BL-4"],
    cards: {
      "BL-1": card("asks John", { state: "Has Comments", ...john, assignedAt: "2026-12-11T20:11:14.494Z" }),
      "BL-2": card("back with the worker", { state: "Has Comments", ...worker }),
      "BL-3": card("John has it", { state: "In Progress", ...john }),
      "BL-4": card("asks John, time unknown", { state: "Has Comments", ...john }),
    },
    items: [1, 2, 3, 4].map(n => ({ id: n, card: `BL-${n}`, status: "cancelled", pr_url: pr(n) })),
  });
  const of = id => lines.find(l => l.card === id);
  assert.deepEqual(of("BL-1").waitsOn, { person: "John Thomson", since: "2026-12-11T20:11:14.494Z" });
  assert.equal(of("BL-1").nobody, false, "it waits on John's answer, so it does not count toward the rail's number");
  assert.equal(of("BL-1").person, null);
  assert.equal(of("BL-1").fix.pr, pr(1), "it still shows its PR");
  assert.deepEqual(of("BL-4").waitsOn, { person: "John Thomson", since: null });
  assert.equal(of("BL-2").waitsOn, null);
  assert.equal(of("BL-2").nobody, true, "the worker account is no person, and its work item was cancelled");
  assert.equal(of("BL-3").person, "John Thomson");
  assert.equal(of("BL-3").waitsOn, null);
  assert.equal(of("BL-3").nobody, false);
  assert.deepEqual(lines.map(l => l.card), ["BL-2", "BL-1", "BL-3", "BL-4"], "the waiting cards sort with the cards someone is on");
  assert.equal(nightlySummary({ lines }).nobody, 1);
});

test("holderOf: a blocker's assignee holds it in any State but Has Comments, unless the Greenhouse's worker account has it", () => {
  assert.equal(holderOf({ state: "Ready For Code Review", ...john }, true), "John Thomson");
  assert.equal(holderOf({ state: "In Progress", ...john }, true), "John Thomson");
  assert.equal(holderOf({ state: "Ready For Code Review", ...worker }, true), null, "the worker account is no person");
  assert.equal(holderOf({ state: "Has Comments", ...john }, true), null, "Has Comments is waitsOnOf's");
  assert.equal(holderOf({ state: "Ready For Code Review", ...john }, false), null, "a card that blocks nothing");
  assert.equal(holderOf({ state: "Ready For Code Review", assignee: null, assigneeLogin: null }, true), null);
});

test("nightlyLines: a blocker that a person holds names them with when they were assigned, and is not nobody's; Has Comments still waits on them", () => {
  const draft = { state: "OPEN", isDraft: true, createdAt: "2026-12-10T00:00:00Z", mergedAt: null };
  const lines = nightlyLines({
    blockers: ["BL-1", "BL-2", "BL-3", "BL-4"].map(c => ({ card: c, reason: "the nightly cannot pass without it" })),
    tagged: ["BL-5"],
    cards: {
      "BL-1": card("John's draft fix", { state: "Ready For Code Review", ...john, assignedAt: "2026-12-15T22:28:00Z" }),
      "BL-2": card("the worker's draft fix", { state: "Ready For Code Review", ...worker, assignedAt: "2026-12-15T22:28:00Z" }),
      "BL-3": card("asks John", { state: "Has Comments", ...john, assignedAt: "2026-12-11T20:11:14.494Z" }),
      "BL-4": card("John has it", { state: "In Progress", ...john }),
      "BL-5": card("not a blocker", { state: "Ready For Code Review", ...john, assignedAt: "2026-12-15T22:28:00Z" }),
    },
    items: [1, 2, 3, 4, 5].map(n => ({ id: n, card: `BL-${n}`, status: n === 2 ? "cancelled" : "succeeded", pr_url: pr(n) })),
    prs: Object.fromEntries([1, 3, 4, 5].map(n => [pr(n).toLowerCase(), draft])),
  });
  const of = id => lines.find(l => l.card === id);
  assert.deepEqual(of("BL-1").holds, { person: "John Thomson", since: "2026-12-15T22:28:00Z" });
  assert.equal(of("BL-1").fix.kind, "pr-draft");
  assert.equal(of("BL-1").nobody, false);
  assert.equal(of("BL-2").holds, null, "the worker account is no person");
  assert.equal(of("BL-2").nobody, true, "its work item was cancelled and the worker account holds it");
  assert.equal(of("BL-3").holds, null);
  assert.deepEqual(of("BL-3").waitsOn, { person: "John Thomson", since: "2026-12-11T20:11:14.494Z" }, "Has Comments keeps its waits-on wording");
  assert.deepEqual(of("BL-4").holds, { person: "John Thomson", since: null });
  assert.equal(of("BL-4").person, "John Thomson");
  assert.equal(of("BL-5").holds, null, "only blocking lines name who holds them");
});

test("fixOrdersOf: the nightly-fix order 3 and every card-fixing order, whatever its status; only 3 when the orders could not be read", () => {
  const orders = [{ id: 3, kind: "fix_youtrack_cards", status: "open" }, { id: 5, kind: "fix_youtrack_cards", status: "open" }, { id: 9, kind: "triage_nightly_runs" },
    { id: 7, kind: "fix_youtrack_cards", status: "paused" }, { id: 8, kind: null }];
  assert.deepEqual(fixOrdersOf(orders), [3, 5, 7]);
  assert.deepEqual(fixOrdersOf(null), [3]);
});

test("fixItemsOf: order 3's work item wins; among the other orders a live item beats a cancelled one, then the newest", () => {
  const items = fixItemsOf([
    { order: 3, items: [{ id: 10, card: "BL-1", status: "cancelled" }] },
    { order: 5, items: [{ id: 635, card: "bl-1", status: "succeeded" }, { id: 640, card: "BL-2", status: "cancelled" }, { id: 600, card: "BL-2", status: "working" }, { id: 650, card: "BL-3", status: "ready" }] },
    { order: 7, items: [{ id: 700, card: "BL-3", status: "succeeded" }] },
    { order: 8, items: { error: "the read failed" } },
  ]);
  const of = id => items.find(i => String(i.card).toUpperCase() === id);
  assert.equal(items.length, 3, "one work item per card");
  assert.deepEqual([of("BL-1").id, of("BL-1").order], [10, 3], "order 3's item wins, even cancelled");
  assert.deepEqual([of("BL-2").id, of("BL-2").order], [600, 5], "a cancelled item is a fix nobody will make");
  assert.deepEqual([of("BL-3").id, of("BL-3").order], [700, 7], "the newest try");
});

/** A Greenhouse that answers `answers[path]`, or fails with a 500 when that is an Error or missing. */
const fakeGreenhouse = answers => async path => { const a = answers[path]; if (a === undefined || a instanceof Error) throw new Error(`the Greenhouse answered 500 to ${path}`); return a; };
const attempting = errors => async (what, fn, fallback) => { try { return await fn(); } catch (e) { errors.push(`${what}: ${e.message}`); return fallback; } };
const BL_17319 = { id: 635, card: "BL-17319", status: "succeeded", pr_url: pr(9046), finished_at: "t" };

test("readFixItems: a card whose only work item is in another card-fixing order gets that item's fix state and is not nobody's", async () => {
  const errors = [];
  const items = await readFixItems(fakeGreenhouse({
    "/api/orders": [{ id: 3, kind: "fix_youtrack_cards" }, { id: 5, kind: "fix_youtrack_cards" }, { id: 9, kind: "triage_nightly_runs" }],
    "/api/orders/3/cards": [{ id: 1, card: "BL-1", status: "working" }],
    "/api/orders/5/cards": [BL_17319],
  }), attempting(errors));
  assert.deepEqual(errors, []);
  const lines = nightlyLines({ tagged: ["BL-17319"], cards: { "BL-17319": card("x") }, items, prs: { [pr(9046).toLowerCase()]: { state: "OPEN", isDraft: false, createdAt: "c" } } });
  assert.equal(lines[0].fix.kind, "pr-open");
  assert.equal(lines[0].fix.pr, pr(9046));
  assert.deepEqual([lines[0].workItem, lines[0].workItemOrder], [635, 5]);
  assert.equal(lines[0].nobody, false);
  assert.equal(nightlySummary({ lines }).nobody, 0, "the rail counts nobody");
});

test("readFixItems: order 3's work item wins when the card has one in another order too", async () => {
  const items = await readFixItems(fakeGreenhouse({
    "/api/orders": [{ id: 5, kind: "fix_youtrack_cards" }],
    "/api/orders/3/cards": [{ id: 20, card: "BL-17319", status: "working" }],
    "/api/orders/5/cards": [BL_17319],
  }), attempting([]));
  const line = nightlyLines({ tagged: ["BL-17319"], cards: { "BL-17319": card("x") }, items })[0];
  assert.deepEqual([line.fix.kind, line.workItem, line.workItemOrder], ["working", 20, 3]);
});

test("readFixItems: a failed read of another order, or of the order list, is named in the errors and the rest still shows", async () => {
  const errors = [];
  const items = await readFixItems(fakeGreenhouse({
    "/api/orders": [{ id: 5, kind: "fix_youtrack_cards" }, { id: 6, kind: "fix_youtrack_cards" }],
    "/api/orders/3/cards": [{ id: 1, card: "BL-1", status: "working" }],
    "/api/orders/5/cards": new Error("down"),
    "/api/orders/6/cards": [BL_17319],
  }), attempting(errors));
  assert.deepEqual(errors, ["the work items of order 5: the Greenhouse answered 500 to /api/orders/5/cards"]);
  assert.deepEqual(items.map(i => [i.card, i.order]), [["BL-1", 3], ["BL-17319", 6]]);

  const noList = [];
  const only3 = await readFixItems(fakeGreenhouse({ "/api/orders/3/cards": [{ id: 1, card: "BL-1", status: "working" }] }), attempting(noList));
  assert.deepEqual(noList, ["the Greenhouse's orders: the Greenhouse answered 500 to /api/orders"]);
  assert.deepEqual(only3.map(i => [i.card, i.order]), [["BL-1", 3]], "order 3 is read without the list");
});
