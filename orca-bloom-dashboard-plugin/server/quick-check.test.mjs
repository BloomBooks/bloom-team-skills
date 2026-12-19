// Tests for the first step of Refresh (quick-check.mjs). Run: node --test "orca-bloom-dashboard-plugin/**/*.test.mjs"
import { test } from "node:test";
import assert from "node:assert/strict";
import { issuesById } from "./gather.mjs";
import { applyQuick, gatheredRepos, prNodes, prQuery, prsToAdd } from "./quick-check.mjs";

const ME = "Hatton";
// A YouTrack issue as the quick check reads it (gather.mjs, FIELDS).
const issue = (id, { state = "In Progress", board = "Bloom 6.6", assignee = ME, resolved = null } = {}) => ({
  idReadable: id, summary: "Card " + id, updated: Date.parse("2026-12-13T10:00:00Z"), resolved, tags: [],
  customFields: [{ name: "State", value: { name: state } }, { name: "Kanban Board", value: { name: board } }, { name: "Assignee", value: assignee ? { login: assignee } : null }],
});
const card = (id, more = {}) => ({ id, url: "u/" + id, summary: "Card " + id, state: "In Progress", board: "Bloom 6.6", assignedToDeveloper: true, assignedToOther: false, approvedPlan: false, updated: "2026-12-01", resolved: null, ...more });
const prUrl = n => "https://github.com/BloomBooks/BloomDesktop/pull/" + n;
// A PR record as the gather keeps it (gather.mjs, openPrs).
const record = (n, cardId, more = {}) => ({ number: n, url: prUrl(n), title: `${cardId} work`, headRefName: `${cardId}-work`, isDraft: false, repo: "bloombooks/bloomdesktop", checks: "SUCCESS", report: null, reportDecisions: null, card: cardId, ...more });
// A PR as GitHub's GraphQL gives it (quick-check.mjs, PR_FIELDS).
const node = (n, more = {}) => ({
  url: prUrl(n), number: n, title: `BL-1 work`, state: "OPEN", headRefName: "BL-1-work", baseRefName: "master", isDraft: false, mergeable: "MERGEABLE",
  reviewDecision: null, additions: 5, deletions: 1, changedFiles: 2, updatedAt: "2026-12-13T10:00:00Z", body: "", repository: { nameWithOwner: "BloomBooks/BloomDesktop" },
  reviewRequests: { nodes: [{ requestedReviewer: { login: "JohnThomson" } }, { requestedReviewer: {} }] },
  commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: [{ __typename: "CheckRun", name: "build", status: "IN_PROGRESS", conclusion: null }] } } } }] },
  ...more,
});
const remote = (more = {}) => ({ board: "Bloom 6.6", cards: [card("BL-1")], prs: [record(1, "BL-1")], reviewRequests: [], worktrees: [{ card: "BL-1", repo: "github:bloombooks/bloomdesktop" }], ...more });
const apply = (r, facts) => applyQuick(r, { issues: [], prs: [], reviewRequests: null, ...facts }, ME);

test("a merged or closed PR leaves the page; an open one takes its fresh facts", () => {
  const r = remote({ prs: [record(1, "BL-1"), record(2, "BL-1", { reportDecisions: 3, report: "https://r" })] });
  const { next, notes } = apply(r, { prs: [node(1, { state: "MERGED" }), node(2, { isDraft: true, body: "Preflight report: https://r" })] });
  assert.deepEqual(next.prs.map(p => p.number), [2]);
  const p = next.prs[0];
  assert.equal(p.isDraft, true);
  assert.equal(p.checks, "PENDING");
  assert.deepEqual(p.reviewRequests, ["JohnThomson", undefined], "a team's request has no login, as in gather.mjs");
  assert.equal(p.reportDecisions, 3, "the same report keeps the decisions the gather counted");
  assert.ok(notes.includes("PR 1 is merged"));
  assert.ok(notes.includes("BL-1: PR 2 is draft"));
  assert.equal(apply(r, { prs: [node(2, { body: "Preflight report: https://other" })] }).next.prs[1].reportDecisions, null, "a new report's decisions wait for the gather");
});

test("a PR the check did not read stays as it was", () => {
  const r = remote();
  assert.deepEqual(apply(r, {}).next.prs, r.prs);
});

test("a card takes its fresh State, and leaves when it is neither assigned to you nor named by a worktree", () => {
  const r = remote({ cards: [card("BL-1"), card("BL-2"), card("BL-3")], worktrees: [{ card: "BL-1", repo: "github:bloombooks/bloomdesktop" }] });
  const { next, notes } = apply(r, { issues: [
    issue("BL-1", { state: "Ready For Testing", assignee: "JohnThomson" }), // reassigned, but its worktree keeps it
    issue("BL-2", { state: "Done", resolved: Date.parse("2026-12-13T11:00:00Z") }), // resolved: no longer counts as assigned
  ] });
  assert.deepEqual(next.cards.map(c => [c.id, c.state]), [["BL-1", "Ready For Testing"], ["BL-3", "In Progress"]], "BL-3 was not read, so it stays");
  assert.ok(notes.includes("BL-1: State In Progress -> Ready For Testing"));
  assert.ok(notes.includes("BL-2 left the page: no longer assigned to you"));
});

test("a card newly assigned to you joins the page only when it is on the page's board", () => {
  const { next, notes } = apply(remote(), { issues: [issue("BL-5"), issue("BL-6", { board: "Bloom 6.7" }), issue("BL-7", { assignee: "JohnThomson" })] });
  assert.deepEqual(next.cards.map(c => c.id), ["BL-1", "BL-5"]);
  assert.ok(notes.includes("BL-5 joined the page: assigned to you"));
  assert.deepEqual(apply(remote({ board: null }), { issues: [issue("BL-6", { board: "Bloom 6.7" })] }).next.cards.map(c => c.id), ["BL-1", "BL-6"], "with every board shown");
});

test("a PR of yours that the page lacks joins it for each card on the page it names, in a repo the gather reads", () => {
  const { next, notes } = apply(remote(), { issues: [issue("BL-5")], prs: [
    node(7, { title: "BL-5 and BL-9 work", headRefName: "fix-things" }),
    node(8, { title: "BL-5 other", headRefName: "BL-5-other", repository: { nameWithOwner: "BloomBooks/some-other-repo" } }),
  ] });
  assert.deepEqual(next.prs.map(p => [p.number, p.card, p.repo]), [[1, "BL-1", "bloombooks/bloomdesktop"], [7, "BL-5", "bloombooks/bloomdesktop"]]);
  assert.equal(next.prs[1].checks, "PENDING");
  assert.ok(notes.includes("BL-5: PR 7 joined the page"));
});

test("Yours to review becomes the fresh list, or stays when it was not read", () => {
  const r = remote({ reviewRequests: [{ pr: prUrl(3) }] });
  assert.deepEqual(apply(r, { reviewRequests: [] }).next.reviewRequests, []);
  assert.deepEqual(apply(r, {}).next.reviewRequests, [{ pr: prUrl(3) }]);
});

test("prQuery reads the shown PRs by id and searches the gathered repos for yours; prNodes tells them apart", () => {
  const q = prQuery([prUrl(1)], "hatton", gatheredRepos(remote({ worktrees: [{ card: "BL-1", repo: "github:BloomBooks/bloom-player" }, { card: "BL-2", repo: "folder" }] })));
  assert.match(q, /p0: repository\(owner: "BloomBooks", name: "BloomDesktop"\) \{ pullRequest\(number: 1\)/);
  assert.match(q, /is:pr is:open author:hatton repo:bloombooks\/bloomdesktop repo:bloombooks\/bloom-player"/);
  const { byId, found } = prNodes({ p0: { pullRequest: node(1) }, p1: { pullRequest: null }, mine: { nodes: [{ url: prUrl(7), title: "t", headRefName: "b" }, {}] } });
  assert.deepEqual(byId.map(n => n.number), [1]);
  assert.deepEqual(found.map(n => n.url), [prUrl(7)]);
});

test("issuesById reads the cards in one search, and each on its own when YouTrack refuses it for a missing id", async () => {
  const calls = [];
  const yt = async (path, params) => {
    calls.push(path + " " + (params.query || ""));
    if (path === "/issues") { if (params.query.includes("BL-404")) throw new Error("400 invalid_query"); return [issue("BL-1")]; }
    if (path === "/issues/BL-404") throw new Error("404");
    return issue(path.split("/").pop());
  };
  assert.deepEqual((await issuesById(["BL-1"], yt)).map(i => i.idReadable), ["BL-1"]);
  assert.deepEqual((await issuesById(["BL-1", "BL-404"], yt)).map(i => i.idReadable), ["BL-1"]);
  assert.deepEqual(calls.slice(1), ["/issues issue id: BL-1, BL-404", "/issues/BL-1 ", "/issues/BL-404 "]);
  assert.deepEqual(await issuesById([], yt), []);
});

test("a card that moved off the page's board leaves it, with its PRs, even when it is still yours", () => {
  const r = remote({ cards: [card("BL-1"), card("BL-2")], prs: [record(1, "BL-1"), record(2, "BL-2")] });
  const { next, notes } = apply(r, { issues: [issue("BL-1", { board: "Bloom 6.7" })] });
  assert.deepEqual(next.cards.map(c => c.id), ["BL-2"]);
  assert.deepEqual(next.prs.map(p => p.number), [2]);
  assert.ok(notes.includes("BL-1 left the page: moved to Bloom 6.7"));
  assert.deepEqual(apply(remote({ board: null }), { issues: [issue("BL-1", { board: "Bloom 6.7" })] }).next.cards.map(c => c.id), ["BL-1"], "with every board shown, nothing moves off it");
});

test("a card that leaves because it is no longer yours takes its PRs with it", () => {
  const r = remote({ cards: [card("BL-1"), card("BL-2")], prs: [record(1, "BL-1"), record(2, "BL-2")], worktrees: [] });
  const { next } = apply(r, { issues: [issue("BL-2", { assignee: "JohnThomson" })] });
  assert.deepEqual(next.prs.map(p => p.number), [1]);
  const all = apply({ ...r, board: null }, { issues: [issue("BL-2", { assignee: "JohnThomson" })] }).next;
  assert.deepEqual(all.prs.map(p => p.number), [1, 2], "with every board shown, the gather keeps every PR, and so does the quick check");
});

test("with every board shown, a new PR of yours that names no card joins the page, as in the gather", () => {
  const n = node(9, { title: "Tidy the build", headRefName: "tidy-build" });
  const { next, notes } = apply(remote({ board: null }), { prs: [n] });
  assert.deepEqual(next.prs.map(p => [p.number, p.card]), [[1, "BL-1"], [9, null]]);
  assert.ok(notes.includes("PR 9: PR 9 joined the page"));
  assert.deepEqual(apply(remote(), { prs: [n] }).next.prs.map(p => p.number), [1], "with one board shown, a PR for no card stays off");
});

test("prsToAdd: with one board shown, the new PRs for its cards; with every board shown, every new PR", () => {
  const found = [node(1), node(2), node(3, { title: "Tidy the build", headRefName: "tidy-build" })];
  assert.deepEqual(prsToAdd(found, [prUrl(1)], [card("BL-1")], "Bloom 6.6"), [prUrl(2)], "PR 1 is on the page, and PR 3 names no card");
  assert.deepEqual(prsToAdd(found, [prUrl(1)], [card("BL-1", { board: "Bloom 6.7" })], "Bloom 6.6"), [], "BL-1 is on another board");
  assert.deepEqual(prsToAdd(found, [prUrl(1)], [card("BL-1")], null), [prUrl(2), prUrl(3)]);
});
