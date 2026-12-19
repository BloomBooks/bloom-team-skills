import test from "node:test";
import assert from "node:assert/strict";
import { allowAction, cardRows, codeSince, computeRow, groupOf, originalBranch, originalPrNote, prRowTitle, parseSequencePlan, reviewLine, testLine, runTarget, shownBuilds, mergeRefusal, readyForTestingRefusal, withCarried, keptCarried, withClaims, claimShown, leftReviewRequests, linesOnBoard, boardsWithLines, prSets, sequenceOf, sequencePosition, sequenceViews, splitOffBrief, splitOffCheck, splittingWorktree, stateOf, wantsRow, readyForWork, workUpForGrabs } from "./rows.mjs";

const card = { id: "BL-1", url: "u", summary: "A card", state: "In Progress", approvedPlan: false, updated: "2026-11-01" };
const pr = { url: "https://github.com/BloomBooks/BloomDesktop/pull/9", isDraft: true, mergeable: "MERGEABLE", checks: "SUCCESS", changedFiles: 3, additions: 10, deletions: 2, report: "https://bloombooks.github.io/dev-process-artifacts/r.html", reportDecisions: 0 };
const worktree = { path: "D:/bloom/BL-1-x", branch: "BL-1-x" };
const git = { head: "h1", tree: "t1", uncommitted: 0, untracked: 0, ahead: 2, behind: 0, base: "master", commitsSince: 0 };
const finished = { skill: "preflight", state: "finished", cause: "", signals: ["typed /preflight"], startedAt: 1, phases: {}, result: { head: "h1", tree: "t1" } };
const reviewed = { files: 3, reviewed: 3, left: [], reviewable: true };
const activity = { working: false, asking: false, orcaOk: true };
const base = { card, pr, worktree, git, preflight: finished, open: null, review: reviewed, comments: { total: 0, from: [] }, activity };
const stateWith = more => stateOf({ ...base, ...more }).state;
const step = (row, id) => row.steps.find(s => s.id === id);

test("with everything done, Request Peer Review is the step on offer", () => {
  const row = computeRow(base);
  assert.equal(row.state, "handoff-ready");
  assert.deepEqual(row.steps.map(s => s.state), ["done", "done", "done", "now", "later"]);
  assert.deepEqual(step(row, "request").buttons.map(b => [b.id, b.enabled]), [["request-peer-review", true]]);
});

test("a card with the Approved Plan tag also offers Merge without Peer Review", () => {
  const row = computeRow({ ...base, card: { ...card, approvedPlan: true } });
  assert.deepEqual(step(row, "request").buttons.map(b => b.id), ["request-peer-review", "merge-without-peer-review"]);
});

test("a commit after preflight makes Preflight the step again, and says why", () => {
  const row = computeRow({ ...base, git: { ...git, head: "h2", tree: "t2", commitsSince: 1 } });
  assert.equal(row.state, "preflight-needed");
  assert.equal(step(row, "preflight").note, "1 commit since preflight");
  assert.equal(step(row, "preflight").buttons[0].enabled, true);
  assert.equal(row.report.old, true);
});

test("the Preflight step carries the commits that its note counts", () => {
  const list = [{ sha: "h3", subject: "Second", body: "", url: null }, { sha: "h2", subject: "First", body: "Why", url: "https://github.com/o/r/commit/h2" }];
  const row = computeRow({ ...base, git: { ...git, head: "h3", tree: "t3", commitsSince: 2, commitsSinceList: list } });
  assert.deepEqual(step(row, "preflight").commits, { text: "2 commits", list });
  const uncommittedOnly = computeRow({ ...base, git: { ...git, uncommitted: 1, commitsSinceList: [] } });
  assert.equal(step(uncommittedOnly, "preflight").commits, null);
});

test("a squash that keeps the tree leaves preflight valid; untracked files do not count", () => {
  assert.equal(stateWith({ git: { ...git, head: "squashed", untracked: 4 } }), "handoff-ready");
});

test("an uncommitted change to a tracked file makes preflight stale", () => {
  assert.deepEqual(codeSince(finished, { ...git, uncommitted: 2 }), { changed: true, why: "uncommitted changes since preflight" });
  assert.equal(codeSince(finished, { ...git, head: "h2", tree: "t2", commitsSince: 3, uncommitted: 1 }).why, "3 commits and uncommitted changes since preflight");
});

test("a conflicting PR or failing CI sends the card back to Preflight", () => {
  assert.deepEqual(stateOf({ ...base, pr: { ...pr, mergeable: "CONFLICTING" } }).reasons, ["PR conflicts with its base branch"]);
  assert.deepEqual(stateOf({ ...base, pr: { ...pr, checks: "FAILURE" } }).reasons, ["CI is failing"]);
});

test("git that cannot be read is said to be unknown, never taken as unchanged", () => {
  const s = stateOf({ ...base, git: null });
  assert.equal(s.state, "preflight-needed");
  assert.match(s.reasons[0], /cannot tell/);
});

test("files left to review make Your review the step; a review that cannot be read offers the hand-off too", () => {
  const row = computeRow({ ...base, review: { files: 3, reviewed: 1, left: ["a", "b"], reviewable: true } });
  assert.equal(row.state, "review");
  assert.equal(step(row, "review").label, "Your review (2 of 3 files left)");
  assert.equal(step(row, "request").state, "later");
  const unknown = computeRow({ ...base, review: null });
  assert.equal(unknown.state, "review");
  assert.equal(step(unknown, "request").state, "now");
});

test("a report with decisions shows Needs your decision and disables the steps", () => {
  const row = computeRow({ ...base, pr: { ...pr, reportDecisions: 2 } });
  assert.equal(row.state, "decision");
  assert.deepEqual({ kind: row.badge.kind, url: row.badge.url }, { kind: "you", url: pr.report });
  assert.equal(row.report.decisions, 2);
  assert.equal(row.steps.flatMap(s => s.buttons || []).some(b => b.enabled), false);
});

test("decisions in a report from before the latest commit do not block: Preflight is next", () => {
  assert.equal(stateWith({ pr: { ...pr, reportDecisions: 2 }, git: { ...git, tree: "t2", head: "h2", commitsSince: 1 } }), "preflight-needed");
});

test("comments waiting on the PR come before preflight and the hand-off; the review stays offered", () => {
  const comments = { total: 4, from: [{ who: "you", you: true, count: 3 }, { who: "Andrew Polk", you: false, count: 1 }] };
  const row = computeRow({ ...base, comments, review: { files: 3, reviewed: 1, left: ["a", "b"], reviewable: true } });
  assert.equal(row.state, "comments");
  assert.equal(step(row, "comments").note, "3 comments from you, 1 from Andrew Polk");
  assert.equal(step(row, "comments").buttons[0].enabled, true);
  assert.equal(step(row, "review").state, "now");
  assert.equal(step(row, "request").state, "later");
});

test("a running preflight shows on its step with the run's start, and only showing the worktree stays enabled", () => {
  const open = { skill: "preflight", state: "waiting", cause: "monitor: poll CI", signals: ["typed /preflight"], startedAt: 5000, phases: { devin: { state: "running" } } };
  const row = computeRow({ ...base, preflight: open, open });
  assert.equal(row.state, "preflight-running");
  assert.deepEqual({ state: step(row, "preflight").state, since: step(row, "preflight").since, note: step(row, "preflight").runningNote }, { state: "running", since: 5000, note: "Waiting on reviewers and CI" });
  assert.deepEqual(row.run.phases, { devin: { state: "running" } });
  assert.deepEqual([row.actions.open.enabled, row.actions.vscode.enabled, row.actions.create.enabled], [true, true, false]);
});

test("a preflight that paused or died is the step to run again, with the cause", () => {
  const died = { ...finished, state: "ended", cause: "the session's process is gone", result: null };
  const row = computeRow({ ...base, preflight: died });
  assert.equal(row.state, "preflight-stopped");
  assert.match(step(row, "preflight").note, /process is gone/);
  assert.equal(step(row, "preflight").buttons[0].enabled, true);
});

test("an agent doing something else shows on Code and disables the steps", () => {
  const row = computeRow({ ...base, activity: { working: true, asking: false, orcaOk: true, since: 77 } });
  assert.equal(step(row, "code").state, "running");
  assert.equal(step(row, "code").since, 77);
  assert.equal(step(row, "request").buttons[0].enabled, false);
});

test("a question in the terminal shows above the steps and disables them", () => {
  const row = computeRow({ ...base, activity: { working: false, asking: true, question: "Which base?", orcaOk: true } });
  assert.deepEqual({ kind: row.badge.kind, question: row.question }, { kind: "asking", question: "Which base?" });
  assert.equal(step(row, "request").buttons[0].enabled, false);
  // The badge and the Orca button open the terminal where the question waits.
  assert.equal(row.actions.open.enabled, true);
});

test("a read of the review or the comments that failed shows on the row, with the time of the last good read", () => {
  const row = computeRow({ ...base, ages: { review: 1000, comments: 2000 }, failing: { review: "GitHub could not be read", comments: "Reviewable could not be read" } });
  assert.deepEqual(row.unknown, [
    { source: "your review", error: "GitHub could not be read", since: 1000 },
    { source: "the PR's comments", error: "Reviewable could not be read", since: 2000 },
  ]);
});

test("a decider form that a session waits on is the decision to answer", () => {
  const row = computeRow({ ...base, deciders: [{ url: "http://127.0.0.1:47600/decide/abc", name: "f", topic: "t" }] });
  assert.equal(row.badge.url, "http://127.0.0.1:47600/decide/abc");
});

test("a decider shown in a chat marks the row Needs your decision, and its badge names the decider and the chat instead of a page", () => {
  const waiting = { id: "a".repeat(24), url: null, name: "plan", topic: "t", chat: { orcaSession: "s-1", title: "Plan" }, place: "In the chat 'Plan' of BL-1-x" };
  const row = computeRow({ ...base, deciders: [waiting] });
  assert.deepEqual(row.badge, { kind: "you", text: "Needs your decision", url: null, decider: { id: "a".repeat(24), place: "In the chat 'Plan' of BL-1-x" } });
  assert.equal(step(row, "request").buttons[0].enabled, false, "the steps wait for the answers");
});

test("a card with no PR and no run is on Code, and Preflight is offered once the worktree holds work", () => {
  const fresh = { ...base, pr: null, preflight: null, review: null, comments: null };
  const empty = computeRow({ ...fresh, git: { ...git, ahead: 0 } });
  assert.equal(empty.state, "code");
  assert.equal(step(empty, "preflight").state, "later");
  const worked = computeRow(fresh);
  assert.equal(step(worked, "code").buttons[0].id, "open");
  assert.equal(step(worked, "preflight").buttons[0].enabled, true);
});

test("a card with no worktree offers to create one", () => {
  const row = computeRow({ ...base, pr: null, worktree: null, git: null, preflight: null, review: null, comments: null });
  assert.equal(row.state, "no-worktree");
  assert.deepEqual([step(row, "code").buttons[0].id, step(row, "code").buttons[0].enabled], ["create", true]);
});

test("a card in Ready For Code Review is in peer review, and can still have comments to process", () => {
  const row = computeRow({ ...base, card: { ...card, state: "Ready For Code Review" }, comments: { total: 1, from: [{ who: "Andrew Polk", you: false, count: 1 }] } });
  assert.equal(row.state, "peer-review");
  assert.equal(row.comments.button.enabled, true);
});

test("Has Comments leaves the peer review step as it is on any card", () => {
  const s = step(computeRow({ ...base, card: { ...card, state: "Has Comments" } }), "peer");
  assert.deepEqual([s.label, s.state], ["Peer review", "later"]);
});

test("the rule that enables a button is the rule that allows the action", () => {
  const ref = { state: "handoff-ready", worktree: "D:/x", card: "BL-1", offered: ["request-peer-review"] };
  assert.deepEqual(allowAction("request-peer-review", ref, activity), { ok: true });
  assert.match(allowAction("request-peer-review", ref, { ...activity, working: true }).reason, /working/);
  assert.match(allowAction("request-peer-review", ref, { ...activity, asking: true }).reason, /question/);
  assert.match(allowAction("preflight", ref, activity).reason, /not the next step/);
  assert.match(allowAction("open", ref, { ...activity, orcaOk: false }).reason, /Orca is not answering/);
  assert.deepEqual(allowAction("vscode", ref, { ...activity, orcaOk: false }), { ok: true });
});

test("a button whose run never began is reported, not left spinning", () => {
  const row = computeRow({ ...base, launch: { skill: "request-peer-review", at: 1000, failed: true } }, 60_000);
  assert.match(row.failed, /did not start it/);
  assert.equal(step(row, "request").state, "now");
});

test("groups: no PR, a large PR, a card left untouched with nothing, and the rest", () => {
  assert.equal(groupOf({ card, pr: null, worktree }), "nopr");
  assert.equal(groupOf({ card, pr: { ...pr, changedFiles: 31 }, worktree }), "large");
  assert.equal(groupOf({ card, pr, worktree }), "near");
  assert.equal(groupOf({ card: { ...card, updated: "2025-01-01" }, pr: null, worktree: null }, Date.parse("2026-11-13")), "cleanup");
});

test("the row explains itself: the rule that matched and each fact with its source", () => {
  const row = computeRow({ ...base, ages: { github: 5, git: 6 }, failing: { reviewable: "timeout" } });
  assert.match(row.why[0].text, /^handoff-ready: /);
  assert.deepEqual(row.why.find(w => w.label === "PR").source, "GitHub");
  assert.deepEqual(row.unknown, [{ source: "reviewable", error: "timeout", since: 0 }]);
});

test("a card with no assignee gets a row only while the developer has work on it", () => {
  const theirs = { ...card, assignedToDeveloper: false };
  const clean = { ...git, ahead: 0, uncommitted: 0, untracked: 1 };
  assert.equal(wantsRow({ card: theirs, prs: [], gits: [clean, clean] }), false);
  assert.equal(wantsRow({ card: theirs, prs: [pr], gits: [clean] }), true);
  assert.equal(wantsRow({ card: theirs, prs: [], gits: [clean, { ...clean, ahead: 1 }] }), true);
  assert.equal(wantsRow({ card: theirs, prs: [], gits: [{ ...clean, uncommitted: 2 }] }), true);
  assert.equal(wantsRow({ card: theirs, prs: [], gits: [null] }), true);
  assert.equal(wantsRow({ card: { ...card, assignedToDeveloper: true }, prs: [], gits: [] }), true);
});

test("a card assigned to another person gets no row, even with the developer's PRs and work on it", () => {
  const other = { ...card, assignedToDeveloper: false, assignedToOther: true };
  assert.equal(wantsRow({ card: other, prs: [pr], gits: [{ ...git, ahead: 1, uncommitted: 2 }, null] }), false);
});

test("when Request Peer Review is not on offer, its label starts it anyway, and only that skill", () => {
  const row = computeRow({ ...base, git: { ...git, head: "h2", tree: "t2", commitsSince: 1 } });
  const request = step(row, "request");
  assert.deepEqual(request.buttons, []);
  assert.deepEqual([request.labelButton.id, request.labelButton.anyway, request.labelButton.enabled], ["request-peer-review", true, true]);
  const ref = { state: row.state, worktree: worktree.path, card: card.id, offered: row.offered };
  assert.match(allowAction("request-peer-review", ref, activity).reason, /not the next step/);
  assert.deepEqual(allowAction("request-peer-review", ref, activity, true), { ok: true });
  assert.match(allowAction("merge-without-peer-review", ref, activity, true).reason, /not the next step/);
  assert.equal(step(computeRow(base), "request").labelButton, null);
});

test("a PR's row title leaves out the card id and the stack position", () => {
  assert.equal(prRowTitle("BL-17105 (2/3 in stack) Let each table text cell choose which languages it shows"), "Let each table text cell choose which languages it shows");
  assert.equal(prRowTitle("Table overflow marks follow resizing (BL-17110)"), "Table overflow marks follow resizing");
  assert.equal(prRowTitle("BL-1: Fix it (1 of 2)"), "Fix it");
  assert.equal(prRowTitle("🐝 🌙 BL-17385 Close the dialog"), "🌙 Close the dialog");
});

const prRow = (id, card, number, head, base, repo = "o/r") => ({ id, card, pr: { number, repo, headRefName: head, baseRefName: base } });

test("a stack across two cards is one set, from the PR on the base branch up", () => {
  const sets = prSets([
    prRow("BL-17078", "BL-17078", 8559, "BL-17078", "BL-16822-Inline-Fixes"),
    prRow("BL-16822", "BL-16822", 8530, "BL-16822-Inline-Fixes", "master"),
    prRow("BL-1", "BL-1", 10, "BL-1-x", "master"),
    { id: "BL-2", card: "BL-2", pr: null },
  ]);
  assert.deepEqual(sets, [{ ids: ["BL-16822", "BL-17078"], cards: ["BL-16822", "BL-17078"], stack: { "BL-16822": { at: 1, of: 2 }, "BL-17078": { at: 2, of: 2 } } }]);
});

test("a card with two PRs that are not stacked is a set, by PR number", () => {
  const sets = prSets([prRow("BL-5#12", "BL-5", 12, "b", "master"), prRow("BL-5#11", "BL-5", 11, "a", "master")]);
  assert.deepEqual(sets, [{ ids: ["BL-5#11", "BL-5#12"], cards: ["BL-5"], stack: {} }]);
});

test("a card with a PR in a stack brings its other PRs into the stack's set, after the stack", () => {
  const sets = prSets([
    prRow("BL-5#20", "BL-5", 20, "lone", "master"),
    prRow("BL-5#21", "BL-5", 21, "top", "bottom"),
    prRow("BL-6", "BL-6", 19, "bottom", "master"),
  ]);
  assert.deepEqual(sets.map(s => [s.ids, s.stack]), [[["BL-6", "BL-5#21", "BL-5#20"], { "BL-6": { at: 1, of: 2 }, "BL-5#21": { at: 2, of: 2 } }]]);
});

test("PRs in different repos with the same branch names are not a stack", () => {
  assert.deepEqual(prSets([prRow("A", "BL-1", 1, "x", "master", "o/one"), prRow("B", "BL-2", 2, "y", "x", "o/two")]), []);
});

test("a row counts its teammates' comments to answer apart from the answered ones", () => {
  const c = (answered, who) => ({ who, text: "t", answered, reply: "", url: "u", file: null, line: null });
  const toAnswer = [c(false, "Andrew Polk")], answered = [c(true, "John Thomson"), c(true, "John Thomson")];
  const both = computeRow({ ...base, card: { ...card, state: "Has Comments" }, comments: { total: 1, from: [], peers: [...answered, ...toAnswer] } });
  assert.deepEqual(both.peerComments, { parts: [{ text: "1 comment to answer", yours: true }, { text: "2 answered", yours: false }], toAnswer, answered });
  assert.deepEqual([step(both, "peer").label, step(both, "peer").state], ["Peer review", "later"]);
  const theirTurn = computeRow({ ...base, comments: { total: 0, from: [], peers: answered } });
  assert.deepEqual(theirTurn.peerComments.parts, [{ text: "2 answered", yours: false }]);
  assert.equal(computeRow(base).peerComments, null);
});

// One-at-a-time PR sequences (sequenceOf). The PRs are BL-17178's as the skill would name them.
const seqPr = (n, total, number, more = {}) => ({ number, url: "https://github.com/o/r/pull/" + number, title: `BL-17178 (${n}/${total}) Part ${n}`, headRefName: `BL-17178-part-${n}`, baseRefName: "master", isDraft: false, ...more });
const states = q => q.prs.map(p => p.state);

test("a PR's place in a sequence comes from (n/total) in its title, and a stack's title has none", () => {
  assert.deepEqual(sequencePosition("BL-17178 (2/4) Paste a table"), { n: 2, total: 4 });
  assert.equal(sequencePosition("BL-17105 (2/3 in stack) Let each table text cell choose"), null);
  assert.equal(sequencePosition("BL-1 Fix it"), null);
  assert.equal(sequencePosition("BL-1 (5/4) Fix it"), null);
});

test("with only PR 1 open, the rest are not split off yet and the original branch holds them", () => {
  const q = sequenceOf({ open: [seqPr(1, 4, 8700)], merged: [], branches: ["BL-17178-insert-table", "BL-17178-part-1"] });
  assert.equal(q.current, 1);
  assert.deepEqual(states(q), ["review", "not-split-off", "not-split-off", "not-split-off"]);
  assert.equal(q.rest, "BL-17178-insert-table");
  assert.equal(q.text, "PR 1 of 4 in review; 2–4 not split off yet (still on BL-17178-insert-table)");
});

test("PR 2 open after PR 1 merged: 1 merged, 2 current, 3-4 not split off", () => {
  const q = sequenceOf({ open: [seqPr(2, 4, 8710, { isDraft: true })], merged: [{ ...seqPr(1, 4, 8700), mergedAt: "2026-11-30T10:00:00Z" }], branches: ["BL-17178-insert-table"] });
  assert.equal(q.current, 2);
  assert.deepEqual(states(q), ["merged", "draft", "not-split-off", "not-split-off"]);
  assert.deepEqual([q.merged, q.notSplitOff], [[1], [3, 4]]);
  assert.equal(q.prs[0].url, "https://github.com/o/r/pull/8700");
  assert.equal(q.text, "PR 2 of 4 is a draft; 1 merged; 3–4 not split off yet (still on BL-17178-insert-table)");
});

test("the PRs before the open one count as merged when GitHub's merged list does not reach them", () => {
  const q = sequenceOf({ open: [seqPr(3, 4, 8720)], merged: [], branches: [] });
  assert.deepEqual(states(q), ["merged", "merged", "review", "not-split-off"]);
  assert.deepEqual([q.prs[0].url, q.rest], [null, null]);
  assert.equal(q.text, "PR 3 of 4 in review; 1–2 merged; 4 not split off yet");
});

test("between a merge and the next split-off, the next PR is the current place", () => {
  const q = sequenceOf({ open: [], merged: [{ ...seqPr(1, 3, 8700), mergedAt: "2026-11-30T10:00:00Z" }], branches: ["BL-17178-insert-table"] });
  assert.equal(q.current, 2);
  assert.deepEqual(states(q), ["merged", "next", "not-split-off"]);
  assert.equal(q.text, "PR 2 of 3 is next to split off; 1 merged; 3 not split off yet (still on BL-17178-insert-table)");
});

test("once every PR has merged, there is no current place and nothing is left on a branch", () => {
  const merged = [1, 2].map(n => ({ ...seqPr(n, 2, 8700 + n), mergedAt: `2026-11-2${n}T10:00:00Z` }));
  const q = sequenceOf({ open: [], merged, branches: ["BL-17178-insert-table"] });
  assert.deepEqual([q.current, q.rest, q.text], [null, null, "All 2 PRs merged"]);
});

test("the total comes from the latest PR split off, since the plan may grow", () => {
  const q = sequenceOf({ open: [seqPr(2, 5, 8710)], merged: [{ ...seqPr(1, 4, 8700), mergedAt: "2026-11-30T10:00:00Z" }] });
  assert.equal(q.total, 5);
  assert.deepEqual(q.notSplitOff, [3, 4, 5]);
});

test("open PRs that target each other's branches are a stack, not a sequence", () => {
  const lower = seqPr(1, 2, 8700), upper = seqPr(2, 2, 8701, { baseRefName: lower.headRefName });
  assert.equal(sequenceOf({ open: [lower, upper] }), null);
});

test("a card whose PRs have no place in their titles has no sequence", () => {
  assert.equal(sequenceOf({ open: [{ ...seqPr(1, 2, 8700), title: "BL-17178 Insert a table" }], merged: [] }), null);
});

test("a second open PR in the sequence is named, and the lower one is current", () => {
  const q = sequenceOf({ open: [seqPr(3, 4, 8720), seqPr(2, 4, 8710)], merged: [] });
  assert.equal(q.current, 2);
  assert.equal(q.text, "PR 2 of 4 in review; 3 also open; 1 merged; 4 not split off yet");
});

// A sequence's plan, SEQUENCE-PLAN.md (parseSequencePlan), alone and with the PRs.
const planText = [
  "# BL-17178 as a one-at-a-time PR sequence", "", "## Entry points that create a table in text", "",
  "## PR 1: keep an existing table in text safe", "- files", "",
  "## PR 2: edit a table in text (no way to create one yet)", "",
  "### PR 9: a sub-heading is not a PR", "## PR 3 drag without a colon is not a PR", "",
  "## PR 3: drag a table by its grip", "", "## PR 4: make it reachable  ", "", "## The e2e fixture",
].join("\r\n");
const plan = { path: "docs/insert-table/SEQUENCE-PLAN.md", prs: parseSequencePlan(planText) };

test("a plan's PRs are its headings of the form '## PR <n>: <what it adds>', and no others", () => {
  assert.deepEqual(plan.prs, [
    { n: 1, text: "keep an existing table in text safe" },
    { n: 2, text: "edit a table in text (no way to create one yet)" },
    { n: 3, text: "drag a table by its grip" },
    { n: 4, text: "make it reachable" },
  ]);
  assert.deepEqual(parseSequencePlan("## PR 2: second\n## PR 1: first\n## PR 2: again"), [{ n: 1, text: "first" }, { n: 2, text: "second" }]);
  assert.deepEqual(parseSequencePlan("# A plan with no PR headings\n## Steps"), []);
});

test("a plan with no PR split off yet shows every PR, PR 1 next to split off", () => {
  const original = { ...seqPr(1, 1, 8661), title: "BL-17178 Insert a table in a text box", headRefName: "BL-17178-insert-table" };
  assert.equal(sequenceOf({ open: [original], merged: [] }), null, "sanity check: the original PR alone is no sequence");
  const q = sequenceOf({ open: [original], merged: [], branches: ["BL-17178-insert-table"], plan });
  assert.equal(q.planned, true);
  assert.deepEqual([q.total, q.current, q.rest], [4, 1, null]);
  assert.deepEqual(states(q), ["next", "not-split-off", "not-split-off", "not-split-off"]);
  assert.deepEqual(q.prs.map(p => p.heading), plan.prs.map(p => p.text));
  assert.deepEqual(q.prs.map(p => [p.number, p.branch]), [[null, null], [null, null], [null, null], [null, null]]);
  assert.equal(q.text, "Sequence planned: PR 1 of 4 is next to split off (docs/insert-table/SEQUENCE-PLAN.md)");
});

test("with a plan and PRs, each place carries the plan's heading and its PR, and the total is the plan's", () => {
  const q = sequenceOf({ open: [seqPr(2, 3, 8710)], merged: [{ ...seqPr(1, 3, 8700), mergedAt: "2026-11-30T10:00:00Z" }], branches: ["BL-17178-insert-table", "BL-17178-part-2"], plan });
  assert.equal(q.planned, false);
  assert.equal(q.total, 4, "the plan has 4 PRs though the titles say 3");
  assert.deepEqual(states(q), ["merged", "review", "not-split-off", "not-split-off"]);
  assert.deepEqual(q.prs[1], { n: 2, state: "review", number: 8710, url: "https://github.com/o/r/pull/8710", title: "BL-17178 (2/3) Part 2", branch: "BL-17178-part-2", heading: "edit a table in text (no way to create one yet)" });
  assert.equal(q.prs[3].heading, "make it reachable");
  assert.equal(q.text, "PR 2 of 4 in review; 1 merged; 3–4 not split off yet (still on BL-17178-insert-table)");
});

test("a PR title whose total is more than the plan's sets the total; the extra place has no heading", () => {
  const q = sequenceOf({ open: [seqPr(2, 5, 8710)], merged: [], plan });
  assert.equal(q.total, 5);
  assert.deepEqual([q.prs[4].heading, q.prs[4].state], ["", "not-split-off"]);
});

test("a plan with no PR headings counts as no plan", () => {
  assert.equal(sequenceOf({ open: [], merged: [], plan: { path: "SEQUENCE-PLAN.md", prs: [] } }), null);
});

// The card's original branch, the PR being split off, and what each box selects (sequenceViews).
// The facts are BL-17178's on 2026-12-02: the plan and PR 8661 on BL-17178-insert-table in
// D:/bloom/insert-table, and PR 1 being split off in D:/bloom/t1 on BL-17178-table-groundwork, with
// two local commits and Orca's upstream origin/master.
const originalOpen = { number: 8661, url: "https://github.com/o/r/pull/8661", title: "BL-17178 Insert a table in a text box", headRefName: "BL-17178-insert-table", baseRefName: "master", isDraft: false };
const realWorktrees = [
  { key: "d:/bloom/insert-table", path: "D:/bloom/insert-table", branch: "BL-17178-insert-table", headTime: "2026-12-01T18:00:00-07:00" },
  { key: "d:/bloom/t1", path: "D:/bloom/t1", branch: "BL-17178-table-groundwork", headTime: "2026-12-02T09:40:00-07:00" },
];
const t1Git = { head: "3aeb853", tree: "t9", headTime: "2026-12-02T09:40:00-07:00", uncommitted: 0, untracked: 0, branch: "BL-17178-table-groundwork", upstream: true, upstreamRef: "origin/master", unpushed: 2, ahead: 2, behind: 0, base: "master", commitsSince: null };
const original = { key: "d:/bloom/insert-table", path: "D:/bloom/insert-table", branch: "BL-17178-insert-table" };
const t1Row = (more = {}) => computeRow({ ...base, pr: null, worktree: { path: "D:/bloom/t1", branch: "BL-17178-table-groundwork" }, git: t1Git, preflight: null, review: null, comments: null,
  activity: { working: true, asking: false, orcaOk: true, since: Date.parse("2026-12-02T09:00:00-07:00") }, card: { ...card, id: "BL-17178" }, ...more });
const realSequence = () => sequenceOf({ open: [originalOpen], merged: [], branches: realWorktrees.map(w => w.branch), plan, original: "BL-17178-insert-table", splitting: "BL-17178-table-groundwork" });

test("the original branch is the one whose worktree holds the plan, or else the open PR's with no place", () => {
  assert.equal(originalBranch({ planBranch: "BL-17178-insert-table", open: [seqPr(1, 4, 8700)] }), "BL-17178-insert-table");
  assert.equal(originalBranch({ planBranch: null, open: [seqPr(1, 4, 8700), originalOpen] }), "BL-17178-insert-table");
  assert.equal(originalBranch({ planBranch: null, open: [seqPr(1, 4, 8700)] }), null);
});

test("a card worktree on a branch with no PR, other than the original branch, is the PR being split off", () => {
  assert.equal(splittingWorktree({ worktrees: realWorktrees, original: "BL-17178-insert-table", heads: ["BL-17178-insert-table"] }).path, "D:/bloom/t1");
  assert.equal(splittingWorktree({ worktrees: realWorktrees, original: "BL-17178-insert-table", heads: ["BL-17178-insert-table", "BL-17178-table-groundwork"] }), null, "a branch with a PR is not being split off");
  assert.equal(splittingWorktree({ worktrees: [realWorktrees[0], { key: "m", path: "D:/m", branch: "master" }], original: "BL-17178-insert-table", heads: [] }), null);
  const older = { key: "o", path: "D:/o", branch: "BL-17178-old-try", headTime: "2026-11-01T00:00:00Z" };
  assert.equal(splittingWorktree({ worktrees: [older, ...realWorktrees], original: "BL-17178-insert-table", heads: [] }).path, "D:/bloom/t1", "the newest commit wins");
});

test("the PR being split off is its own state, and the current place", () => {
  const q = realSequence();
  assert.deepEqual(states(q), ["splitting", "not-split-off", "not-split-off", "not-split-off"]);
  assert.deepEqual([q.current, q.prs[0].branch, q.notSplitOff], [1, "BL-17178-table-groundwork", [1, 2, 3, 4]]);
  assert.equal(q.text, "Sequence planned: PR 1 of 4 is being split off (BL-17178-table-groundwork) (docs/insert-table/SEQUENCE-PLAN.md)");
  const after = sequenceOf({ open: [], merged: [{ ...seqPr(1, 4, 8700), mergedAt: "2026-12-03T10:00:00Z" }], plan, original: "BL-17178-insert-table", splitting: "BL-17178-part-2" });
  assert.deepEqual(states(after), ["merged", "splitting", "not-split-off", "not-split-off"]);
  assert.equal(after.rest, "BL-17178-insert-table", "the original branch is named, not the branch being split off");
  const withOpen = sequenceOf({ open: [seqPr(1, 4, 8700)], plan, original: "BL-17178-insert-table", splitting: "BL-17178-part-2" });
  assert.equal(withOpen.prs[1].state, "not-split-off", "while a PR is open, nothing is being split off");
});

test("a card in a sequence has one row: the current PR's, else the original PR's, else one on the original branch", () => {
  const q = realSequence();
  assert.deepEqual(cardRows({ sequence: q, open: [originalOpen], originalPr: originalOpen }), { listed: [originalOpen], base: originalOpen, seqOpen: [] });
  const two = sequenceOf({ open: [seqPr(2, 4, 8710), seqPr(3, 4, 8720), originalOpen], merged: [], original: "BL-17178-insert-table" });
  const other = { ...seqPr(1, 1, 9000), title: "BL-17178 Fix a typo", headRefName: "BL-17178-typo" };
  const r = cardRows({ sequence: two, open: [seqPr(3, 4, 8720), seqPr(2, 4, 8710), originalOpen, other], originalPr: originalOpen });
  assert.deepEqual(r.listed.map(p => p.number), [8710, 9000], "PR 3 shows through the boxes and the original PR has no row");
  assert.equal(r.base.number, 8710);
  const between = sequenceOf({ open: [], merged: [{ ...seqPr(1, 4, 8700), mergedAt: "x" }], original: "BL-17178-insert-table" });
  assert.deepEqual(cardRows({ sequence: between, open: [], originalPr: null }), { listed: [null], base: null, seqOpen: [] });
  assert.deepEqual(cardRows({ sequence: null, open: [originalOpen] }).listed, [originalOpen], "sanity check: a card with no sequence keeps a row per PR");
});

test("the box of the PR being split off shows its worktree, with Split off in hand until preflight runs", () => {
  const q = realSequence();
  const views = sequenceViews({ sequence: q, card: "BL-17178", original, splitting: { row: t1Row(), git: t1Git }, activity: { working: false, orcaOk: true } }, Date.parse("2026-12-02T10:00:00-07:00"));
  const v = views[1];
  assert.deepEqual([v.pr, v.worktree], [null, "D:/bloom/t1"], "no PR line, and not PR 8661");
  assert.deepEqual(v.steps.map(s => [s.id, s.state]), [["split", "running"], ["preflight", "later"], ["review", "later"], ["request", "later"], ["peer", "later"]]);
  assert.equal(v.steps[0].runningNote, "Agent working");
  assert.match(v.steps[0].note, /^2 commits on BL-17178-table-groundwork, not pushed; last commit (today|\d\d-\d\d) \d\d:\d\d$/);
  assert.equal(v.seqStands.text, "PR 1 of 4 is being split off in D:/bloom/t1 (BL-17178-table-groundwork): 2 commits, not pushed. Next, preflight will open it as a draft PR.");
  assert.equal(v.seqStands.heading, "keep an existing table in text safe");
  assert.equal(v.seqStands.button, null);
  assert.deepEqual([views[2].seqStands.text, views[2].seqStands.button], ["Not split off yet. Waits for PR 1 to merge.", null]);
});

test("once preflight runs in the worktree being split off, its progress is that box's Process", () => {
  const q = realSequence();
  const running = { ...finished, state: "working", result: null, phases: { local: { state: "running" } } };
  const row = t1Row({ preflight: running, open: running, activity: { working: true, orcaOk: true } });
  const v = sequenceViews({ sequence: q, card: "BL-17178", original, splitting: { row, git: t1Git } })[1];
  assert.equal(v.steps.find(s => s.id === "split").state, "done");
  assert.equal(v.steps.find(s => s.id === "preflight").state, "running");
  assert.deepEqual(v.run.phases, { local: { state: "running" } });
  assert.match(v.seqStands.text, /Preflight is running there and will open it as a draft PR\.$/);
});

test("a merged box shows every step done, its PR and when it merged; an open PR's box is its own row", () => {
  const m = { ...seqPr(1, 4, 8700), mergedAt: "2026-11-30T10:00:00Z", additions: 300, deletions: 20 };
  const q = sequenceOf({ open: [seqPr(2, 4, 8710)], merged: [m], plan, original: "BL-17178-insert-table" });
  const open = { ...computeRow(base), key: "d:/bloom/part-2" };
  const views = sequenceViews({ sequence: q, card: "BL-17178", rows: { 2: open }, merged: [m], original });
  assert.deepEqual([views[1].pr, views[1].prState, views[1].prAdditions, views[1].seqStands.at], [m.url, "merged", 300, m.mergedAt]);
  assert.ok(views[1].steps.every(s => s.state === "done"));
  assert.equal(views[1].seqStands.text, "PR 1 of 4 merged into master");
  assert.deepEqual([views[2].steps, views[2].key, views[2].seqStands], [open.steps, "d:/bloom/part-2", null]);
  assert.equal(views[3].seqStands.button.enabled, false, "the first PR not split off has the button, disabled");
  assert.equal(views[3].seqStands.button.reason, "PR 2 is still open; it merges before PR 3 is split off.");
  assert.equal(views[4].seqStands.button, null);
});

test("the next PR to split off offers Split off PR n, disabled while an agent works on the original branch", () => {
  const q = sequenceOf({ open: [], merged: [{ ...seqPr(1, 4, 8700), mergedAt: "2026-11-30T10:00:00Z" }], plan, original: "BL-17178-insert-table" });
  const next = act => sequenceViews({ sequence: q, card: "BL-17178", merged: [], original, activity: act })[2];
  const v = next({ orcaOk: true });
  assert.deepEqual(v.steps.map(s => [s.id, s.state]), [["split", "now"], ["preflight", "later"], ["review", "later"], ["request", "later"], ["peer", "later"]]);
  assert.equal(v.seqStands.text, "PR 2 of 4 is next to split off from BL-17178-insert-table");
  assert.deepEqual(v.seqStands.button, { id: "split-off", label: "Split off PR 2", enabled: true, reason: "", body: { action: "split-off", card: "BL-17178", place: 2 } });
  assert.deepEqual([next({ orcaOk: true, working: true }).seqStands.button.enabled, next({ orcaOk: true, working: true }).seqStands.button.reason], [false, "Claude is working in that worktree; wait for it to finish."]);
  assert.equal(sequenceViews({ sequence: q, card: "BL-17178", original: null })[2].seqStands.button.reason, "No worktree is on the card's original branch, which holds the work not yet in a PR.");
  const launched = sequenceViews({ sequence: q, card: "BL-17178", original, launch: { skill: "split-off", place: 2, at: 1000, failed: false } }, 5000)[2];
  assert.deepEqual([launched.steps[0].state, launched.steps[0].label, launched.seqStands.button.enabled], ["running", "Splitting off", false]);
});

test("Split off is allowed only for the next PR, in order, with none open", () => {
  const q = sequenceOf({ open: [seqPr(2, 4, 8710)], merged: [], plan });
  assert.deepEqual(splitOffCheck(q, 3, original), { ok: false, reason: "PR 2 is still open; it merges before PR 3 is split off." });
  assert.deepEqual(splitOffCheck(q, 1, original), { ok: false, reason: "PR 1 is already split off." });
  assert.deepEqual(splitOffCheck(realSequence(), 1, original), { ok: false, reason: "PR 1 is already being split off, on BL-17178-table-groundwork." });
  const planned = sequenceOf({ open: [originalOpen], plan });
  assert.deepEqual(splitOffCheck(planned, 1, original), { ok: true });
  assert.deepEqual(splitOffCheck(planned, 2, original), { ok: false, reason: "PR 1 has not merged yet; the PRs are split off one at a time, in order." });
  const allowed = (check, act) => allowAction("split-off", { splitOff: check }, { orcaOk: true, working: false, asking: false, ...act });
  assert.deepEqual(allowed({ ok: true }, {}), { ok: true });
  assert.equal(allowed({ ok: true }, { asking: true }).reason, "Claude is asking a question in that worktree; answer it first.");
  assert.equal(allowed({ ok: true }, { orcaOk: false }).ok, false);
});

test("the brief for PR 1 splits it off from the original branch; a later PR rebases first", () => {
  assert.equal(splitOffBrief({ card: "BL-17178", n: 1, total: 4, branch: "BL-17178-insert-table", heading: "keep an existing table in text safe" }),
    "Split off PR 1 of 4 (keep an existing table in text safe) of BL-17178 from BL-17178-insert-table, following the one-at-a-time-pr-sequence skill: split off PR 1 into its own worktree, named like its branch, with its tests, retire the original PR as the skill says, then run preflight there.");
  assert.equal(splitOffBrief({ card: "BL-17178", n: 3, total: 4, branch: "BL-17178-insert-table" }),
    "Split off PR 3 of 4 of BL-17178 from BL-17178-insert-table, following the one-at-a-time-pr-sequence skill: rebase BL-17178-insert-table onto master (PR 2 has merged), resolve what review changed, update SEQUENCE-PLAN.md, split off PR 3 into its own worktree, named like its branch, with its tests, then run preflight there.");
});

test("the original PR shows as replaced by the sequence, not as a PR to review", () => {
  assert.deepEqual(originalPrNote(realSequence(), originalOpen), { number: 8661, url: originalOpen.url, text: "holds the work not yet split off; it will close when PR 1 opens." });
  const late = sequenceOf({ open: [seqPr(1, 4, 8700), originalOpen], plan, original: "BL-17178-insert-table" });
  assert.match(originalPrNote(late, originalOpen).text, /^on BL-17178-insert-table is still open, though PR 1 has opened/);
  assert.equal(originalPrNote(late, null), null);
  // Its own Process never shows: the row is drawn with the selected place's view, whose steps are the sequence's.
  const v = sequenceViews({ sequence: realSequence(), card: "BL-17178", original, splitting: { row: t1Row(), git: t1Git } })[1];
  assert.ok(!v.steps.some(s => /Your review \(/.test(s.label)), "no file count to review");
});

test("reviewLine: a PR that a review list offers, and only a Back line whose next step is the review", () => {
  const pr = n => "https://github.com/BloomBooks/BloomDesktop/pull/" + n;
  const lists = {
    reviewRequests: [{ id: "BloomBooks/BloomDesktop#1", pr: pr(1) }],
    upForGrabs: [{ id: "BL-2", pr: pr(2) }],
    backForReview: [{ id: "BL-3", pr: pr(3), followUp: "responded" }, { id: "BL-4", pr: pr(4), followUp: "new" },
      { id: "BL-5", pr: pr(5), followUp: "forgot" }, { id: "BL-6", pr: pr(6), followUp: "merged" }, { id: "BL-8", pr: pr(8), followUp: "approved" }],
  };
  assert.deepEqual([1, 2, 3, 4, 8].map(n => reviewLine(lists, pr(n))?.pr), [1, 2, 3, 4, 8].map(pr));
  assert.equal(reviewLine(lists, pr(5)), null, "waiting on the author");
  assert.equal(reviewLine(lists, pr(6)), null, "already merged");
  assert.equal(reviewLine(lists, pr(7)), null, "not listed");
  assert.equal(reviewLine(lists, ""), null);
  assert.equal(reviewLine({ reviewRequests: null, upForGrabs: null, backForReview: null }, pr(1)), null, "lists not read yet");
});

test("testLine: any PR under Yours to review, every Back line whose PR is still open, and the branch that a merged one went into", () => {
  const pr = n => "https://github.com/BloomBooks/BloomDesktop/pull/" + n;
  const lists = {
    reviewRequests: [{ id: "BloomBooks/BloomDesktop#1", pr: pr(1) }],
    upForGrabs: [{ id: "BL-2", pr: pr(2) }],
    backForReview: [{ id: "BL-3", pr: pr(3), followUp: "responded" }, { id: "BL-4", pr: pr(4), followUp: "approved" },
      { id: "BL-5", pr: pr(5), followUp: "forgot" }, { id: "BL-6", pr: pr(6), followUp: "merged", merged: true, base: "master" },
      { id: "BL-8", pr: pr(8), followUp: "merged", merged: true, base: "" }],
  };
  assert.deepEqual([1, 3, 4, 5].map(n => testLine(lists, pr(n))?.pr), [1, 3, 4, 5].map(pr));
  assert.equal(testLine(lists, pr(2)), null, "up for grabs until claimed");
  assert.equal(testLine(lists, pr(6)), null, "already merged: the PR's own branch is not run");
  assert.equal(testLine(lists, "https://github.com/BloomBooks/BloomDesktop/tree/master")?.id, "BL-6", "a merged PR runs the branch it went into");
  assert.equal(testLine(lists, pr(8)), null, "a merged PR whose branch is not known runs nothing");
  assert.equal(testLine(lists, pr(7)), null, "not listed");
  assert.equal(testLine(lists, ""), null);
  assert.equal(testLine(lists, null), null);
});

test("runTarget: an open PR runs itself, a merged one the branch it went into, or nothing without a base", () => {
  const url = "https://github.com/BloomBooks/BloomDesktop/pull/9031";
  assert.equal(runTarget({ pr: url, merged: false, base: "master" }), url);
  assert.equal(runTarget({ pr: url, merged: true, base: "master" }), "https://github.com/BloomBooks/BloomDesktop/tree/master");
  assert.equal(runTarget({ pr: url, merged: true, base: "Version6.5" }), "https://github.com/BloomBooks/BloomDesktop/tree/Version6.5");
  assert.equal(runTarget({ pr: url, merged: true }), null);
});

test("readyForTestingRefusal: the flask moves only a card that a full gather judged, from all its PRs, as one whose last PR you merged", () => {
  const back = [{ id: "BL-1", followUp: "merged" }, { id: "BL-2", followUp: "approved" }];
  const carried = [{ line: { id: "BL-4", followUp: "merged" } }];
  const review = "Ready For Code Review";
  assert.equal(readyForTestingRefusal(back, carried, "BL-1", review), "");
  assert.match(readyForTestingRefusal(back, carried, "BL-1", "Has Comments"), /BL-1 is in Has Comments in YouTrack now/, "a teammate moved the card after the gather");
  assert.match(readyForTestingRefusal(back, carried, "BL-2", review), /BL-2 as one whose last PR you merged/);
  assert.match(readyForTestingRefusal(back, carried, "BL-4", review), /still reading BL-4's PRs/, "a carried line judged one PR only");
  assert.match(readyForTestingRefusal(null, [], "BL-1", review), /press Refresh/);
});

test("withCarried: a carried line replaces its PR's gathered line, or comes first when the gather has none", () => {
  const pr = n => "https://github.com/BloomBooks/BloomDesktop/pull/" + n;
  const gathered = [{ id: "BL-1", pr: pr(1), followUp: "approved" }, { id: "BL-2", pr: pr(2), followUp: "new" }];
  assert.equal(withCarried(gathered, []), gathered);
  assert.equal(withCarried(null, []), null, "not read yet, and nothing carried");
  const merged = { id: "BL-1", pr: pr(1), followUp: "merged" }, left = { id: "BL-3", pr: pr(3), followUp: "merged" };
  assert.deepEqual(withCarried(gathered, [{ line: merged }, { line: left }]).map(f => [f.id, f.followUp]), [["BL-1", "merged"], ["BL-3", "merged"], ["BL-2", "new"]]);
  assert.deepEqual(withCarried(null, [{ line: left }]), [left]);
});

test("keptCarried: a full gather judges every PR carried before it began, so only the later ones stay", () => {
  const c = (n, at) => ({ line: { id: "BL-" + n, pr: "https://github.com/BloomBooks/BloomDesktop/pull/" + n }, at });
  assert.deepEqual(keptCarried([c(1, 100), c(2, 200), c(3, 300)], 200).map(k => k.line.id), ["BL-3"]);
});

test("shownBuilds: a runnable PR's build or none, a running build always, a finished build of a PR no longer runnable never", () => {
  const ready = { state: "ready" }, building = { state: "building" }, failed = { state: "failed" };
  const shown = shownBuilds(["a", "b"], { a: ready, merged: failed, gone: building });
  assert.deepEqual(shown, { a: ready, b: { state: "none" }, gone: building });
});

test("mergeRefusal: Merge acts only on a PR you approved that GitHub says can merge now", () => {
  const pr = n => "https://github.com/BloomBooks/BloomDesktop/pull/" + n;
  const back = [
    { id: "BL-1", pr: pr(1), followUp: "approved", mergeState: "CLEAN", readyToMerge: true },
    { id: "BL-2", pr: pr(2), followUp: "approved", mergeState: "DIRTY", readyToMerge: false },
    { id: "BL-3", pr: pr(3), followUp: "forgot", mergeState: "CLEAN", readyToMerge: true },
  ];
  assert.equal(mergeRefusal(back, pr(1)), "");
  assert.match(mergeRefusal(back, pr(2)), /can merge now \(DIRTY\)/);
  assert.match(mergeRefusal(back, pr(3)), /as one you approved/);
  assert.match(mergeRefusal(back, pr(4)), /as one you approved/);
  assert.match(mergeRefusal(null, pr(1)), /as one you approved/);
});

test("claimShown: a claim ends once its PR is back with you, reviewed or merged before GitHub listed the request", () => {
  // BL-17203: claimed at 20:57:37, merged 21 s later; GitHub's search never listed the request.
  const pr = "https://github.com/BloomBooks/BloomDesktop/pull/9026";
  const lists = { reviewRequests: [], upForGrabs: [{ pr }] };
  assert.equal(claimShown(lists, { pr, claimed: true }), false, "not listed anywhere yet: the claim still shows");
  assert.equal(claimShown({ ...lists, backForReview: [{ pr, followUp: "merged" }] }, { pr, claimed: true }), true);
});

test("withClaims: a claim or unclaim shows in the review lists before a gather reads it", () => {
  const pr = n => "https://github.com/BloomBooks/BloomDesktop/pull/" + n;
  const grab = { id: "BL-2", pr: pr(2), summary: "two" };
  const lists = { reviewRequests: [{ id: "BL-1", pr: pr(1), claimed: true }, { id: "BL-3", pr: pr(3), claimed: false }], upForGrabs: [grab, { id: "BL-4", pr: pr(4) }], backForReview: [] };
  const claimed = withClaims(lists, [{ pr: pr(2), claimed: true, line: grab }]);
  assert.deepEqual(claimed.upForGrabs.map(f => f.pr), [pr(4)]);
  assert.deepEqual(claimed.reviewRequests.map(f => [f.pr, f.claimed]), [[pr(1), true], [pr(3), false], [pr(2), true]]);
  assert.equal(claimed.backForReview, lists.backForReview, "other lists pass through");
  const unclaimed = withClaims(lists, [{ pr: pr(1), claimed: false, line: lists.reviewRequests[0] }]);
  assert.deepEqual(unclaimed.reviewRequests.map(f => f.pr), [pr(3)]);
  assert.deepEqual(unclaimed.upForGrabs.map(f => f.pr), [pr(2), pr(4)], "the full gather decides whether it is up for grabs again");
  // A gather that already shows the claim is left as it is, line and all.
  const shown = { reviewRequests: [{ id: "BL-2", pr: pr(2), claimed: true, openedAt: "x" }], upForGrabs: [] };
  assert.deepEqual(withClaims(shown, [{ pr: pr(2), claimed: true, line: grab }]).reviewRequests, shown.reviewRequests);
  assert.deepEqual(withClaims({ reviewRequests: null, upForGrabs: null }, [{ pr: pr(2), claimed: true, line: grab }]), { reviewRequests: null, upForGrabs: null }, "lists not read yet");
});

test("withClaims: a Take over of a stale claim becomes the developer's own claim, made when they clicked", () => {
  const pr = "https://github.com/BloomBooks/BloomDesktop/pull/2";
  const grab = { id: "BL-2", pr, claims: [{ by: "hatton", at: "2026-12-01T09:00:00.000Z", hours: 30, stale: true }] };
  const at = Date.parse("2026-12-08T10:00:00.000Z");
  const [line] = withClaims({ reviewRequests: [], upForGrabs: [grab] }, [{ pr, claimed: true, line: grab, at }]).reviewRequests;
  assert.deepEqual(line, { id: "BL-2", pr, claimed: true, claimedAt: "2026-12-08T10:00:00.000Z" });
});

test("claimShown: whether the gathered lists show a claim or unclaim yet", () => {
  const pr = "https://github.com/BloomBooks/BloomDesktop/pull/2";
  const claim = { pr, claimed: true }, unclaim = { pr, claimed: false };
  assert.equal(claimShown({ reviewRequests: [{ pr, claimed: true }], upForGrabs: [] }, claim), true);
  assert.equal(claimShown({ reviewRequests: [], upForGrabs: [{ pr }] }, claim), false, "search not caught up");
  assert.equal(claimShown({ reviewRequests: [{ pr, claimed: true }], upForGrabs: [{ pr }] }, claim), false, "up for grabs not read again yet");
  assert.equal(claimShown({ reviewRequests: [{ pr, claimed: true }], upForGrabs: [] }, unclaim), false, "search not caught up");
  assert.equal(claimShown({ reviewRequests: [], upForGrabs: [{ pr }] }, unclaim), true);
  assert.equal(claimShown({ reviewRequests: null, upForGrabs: null }, unclaim), false, "not read");
});

test("linesOnBoard: the chosen board's PRs and those with no board; every PR with every board", () => {
  const lines = [{ pr: "a", board: "Bloom 6.6" }, { pr: "b", board: "Bloom 6.7" }, { pr: "c", board: null }];
  const shown = board => linesOnBoard(lines, board).map(l => l.pr);
  assert.deepEqual(shown("Bloom 6.6"), ["a", "c"]);
  assert.deepEqual(shown("bloom 6.7"), ["b", "c"], "whatever the case of the board's name");
  assert.deepEqual(shown(""), ["a", "b", "c"]);
  assert.equal(linesOnBoard(null, "Bloom 6.6"), null, "a list not read yet stays so");
});

test("boardsWithLines: the picker also offers a board that only a PR to review is on", () => {
  const boards = [{ name: "Bloom 6.6", cards: 3 }, { name: "Bloom 6.10", cards: 1 }];
  assert.deepEqual(boardsWithLines(boards, [[{ board: "Bloom 6.7" }, { board: "Bloom 6.6" }], null, [{ board: "Bloom 6.7" }, { board: null }]]),
    [{ name: "Bloom 6.6", cards: 3 }, { name: "Bloom 6.7", cards: 0 }, { name: "Bloom 6.10", cards: 1 }]);
});

test("leftReviewRequests: the PRs that a newer gather no longer lists under Yours to review", () => {
  const pr = n => "https://github.com/BloomBooks/BloomDesktop/pull/" + n;
  assert.deepEqual(leftReviewRequests([{ pr: pr(1) }, { pr: pr(2) }], [{ pr: pr(2) }, { pr: pr(3) }]), [pr(1)], "reviewed, so GitHub dropped the request");
  assert.deepEqual(leftReviewRequests([{ pr: pr(1) }], [{ pr: pr(1) }]), [], "still requested");
  assert.deepEqual(leftReviewRequests([{ pr: pr(1) }], null), [], "the newer gather could not read the requests");
  assert.deepEqual(leftReviewRequests(null, [{ pr: pr(1) }]), [], "nothing read before");
});

const readyCard = (id, state, assignedToDeveloper = true) => ({ id, url: "u/" + id, summary: "t " + id, state, assignedToDeveloper, board: "Bloom 6.6" });
const inColumn = (id, more = {}) => ({ id, url: "u/" + id, summary: "t " + id, board: "Bloom 6.6", assignee: null, needsDesign: false, ...more });

test("readyForWork: without the board's column, the developer's cards in Ready For Work, oldest first, each with its worktree", () => {
  const cards = [readyCard("BL-17100", "Ready For Work"), readyCard("BL-9", "Ready For Work"), readyCard("BL-17101", "In Progress"), readyCard("BL-17102", "Ready For Work", false)];
  const lines = readyForWork(cards, null, [{ path: "C:/w/BL-9-fix", card: "BL-9" }, { path: "C:/w/other", card: "BL-17101" }]);
  // BL-9 is older than BL-17100 although "BL-9" sorts after "BL-17100" as text.
  assert.deepEqual(lines.map(l => l.id), ["BL-9", "BL-17100"]);
  assert.equal(lines[0].worktree, "C:/w/BL-9-fix");
  assert.equal(lines[1].worktree, null);
  assert.deepEqual(readyForWork([], null, []), []);
});

test("readyForWork: in the board's order, with a card the column lacks after the rest", () => {
  const cards = ["BL-5", "BL-6", "BL-7", "BL-8"].map(id => readyCard(id, "Ready For Work"));
  const column = [inColumn("BL-99"), inColumn("BL-7"), inColumn("BL-5"), inColumn("BL-6")];
  assert.deepEqual(readyForWork(cards, column, []).map(l => l.id), ["BL-7", "BL-5", "BL-6", "BL-8"]);
});

test("workUpForGrabs: unassigned cards without Needs Design, in the board's order", () => {
  const column = [inColumn("BL-3"), inColumn("BL-1", { assignee: "hatton" }), inColumn("BL-2", { needsDesign: true }), inColumn("BL-4")];
  assert.deepEqual(workUpForGrabs(column).map(l => l.id), ["BL-3", "BL-4"]);
  assert.equal(workUpForGrabs(column)[0].state, "Ready For Work");
  assert.deepEqual(workUpForGrabs(null), []);
});