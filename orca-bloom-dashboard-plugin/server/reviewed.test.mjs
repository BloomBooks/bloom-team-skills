// Tests for the rules of "Back with you for review" in reviewed.mjs. Run: node --test "orca-bloom-dashboard-plugin/**/*.test.mjs"
import { test } from "node:test";
import assert from "node:assert/strict";
import { backFollowUps, cardFacts, cardFollowUps, cardPrs, cardReviewers, cardsUnderReview, foundByBranch, graphqlBatches, addJustHandled, handledInReview, isAssignee, leftLine, mergedByMe, somePrs, prFacts, readyToMerge, workerOwner } from "./reviewed.mjs";
import { emojisByPriority, grabbable, grabOrder } from "./up-for-grabs.mjs";

const ME = "johnthomson";
// A prFacts record with the given differences: an open PR by hatton that nobody has commented on.
const pr = (number, more = {}) => ({
  url: "https://github.com/BloomBooks/BloomDesktop/pull/" + number, number, cards: ["BL-1"], author: "hatton",
  draft: false, merged: false, closed: false, mergedAt: "", mergedBy: "", requested: [], mine: [], took: [], authorAt: "", ...more,
});
const merged = (number, by, at, more = {}) => pr(number, { merged: true, closed: true, mergedBy: by, mergedAt: at, ...more });
const verdicts = prs => cardFollowUps(prs, ME).map(f => `${f.pr.number} ${f.followUp}`);

test("old merged PRs you commented on don't count when a newer PR is open: the open one is new to you", () => {
  // BL-16822: a stack merged by someone else three weeks ago, then a PR for bugs found in testing.
  const prs = [
    merged(8319, "stephenmcconnel", "2026-10-19T16:15:44Z", { mine: ["2026-10-12T21:29:45.000Z"] }),
    merged(8320, "stephenmcconnel", "2026-10-19T16:17:06Z", { mine: ["2026-10-12T22:56:22.000Z"] }),
    merged(8321, "stephenmcconnel", "2026-10-19T19:23:33Z", { mine: ["2026-10-13T21:00:11.000Z"] }),
    pr(8323, { closed: true }),
    pr(8530),
  ];
  assert.deepEqual(verdicts(prs), ["8530 new"]);
});

test("an open PR you commented on: responded when the author answered since, otherwise forgot", () => {
  const mine = ["2026-11-09T10:00:00.000Z"];
  assert.deepEqual(verdicts([pr(1, { mine, authorAt: "2026-11-09T11:00:00.000Z" })]), ["1 responded"]);
  assert.deepEqual(verdicts([pr(1, { mine, authorAt: "2026-11-09T09:00:00.000Z" })]), ["1 forgot"]);
});

test("an open PR whose latest verdict from you is an approval waits to merge, until its author responds", () => {
  // BL-17167: approved in Reviewable, which removed the review request, but not merged.
  const mine = ["2026-12-13T15:07:10.000Z"];
  assert.deepEqual(verdicts([pr(8910, { mine, myVerdict: "approved", authorAt: "2026-12-13T14:00:00.000Z" })]), ["8910 approved"]);
  assert.deepEqual(verdicts([pr(8910, { mine, myVerdict: "approved", authorAt: "2026-12-13T16:00:00.000Z" })]), ["8910 responded"]);
  assert.deepEqual(verdicts([pr(8910, { mine, myVerdict: "changes", authorAt: "2026-12-13T14:00:00.000Z" })]), ["8910 forgot"]);
});

test("prFacts: myVerdict is the latest review that approved or asked for changes, ignoring later comments", () => {
  const review = (state, submittedAt, login = "JohnThomson") => ({ author: { login }, submittedAt, state, body: "" });
  const facts = reviews => prFacts({
    url: "u", number: 1, title: "BL-1 x", headRefName: "b", isDraft: false, merged: false, closed: false, mergeStateStatus: "DIRTY",
    author: { login: "hatton" }, repository: { name: "BloomDesktop" }, comments: { nodes: [] }, reviews: { nodes: reviews }, commits: { nodes: [] },
  }, ME);
  assert.equal(facts([review("CHANGES_REQUESTED", "2026-12-01T00:00:00Z"), review("APPROVED", "2026-12-02T00:00:00Z"), review("COMMENTED", "2026-12-03T00:00:00Z")]).myVerdict, "approved");
  assert.equal(facts([review("APPROVED", "2026-12-01T00:00:00Z"), review("CHANGES_REQUESTED", "2026-12-02T00:00:00Z")]).myVerdict, "changes");
  assert.equal(facts([review("APPROVED", "2026-12-01T00:00:00Z", "StephenMcConnel")]).myVerdict, "");
  assert.equal(facts([]).mergeState, "DIRTY");
});

test("readyToMerge: only a clean merge state lets the PR merge now", () => {
  assert.deepEqual(["CLEAN", "HAS_HOOKS", "DIRTY", "BLOCKED", "BEHIND", "UNSTABLE", "UNKNOWN", ""].filter(readyToMerge), ["CLEAN", "HAS_HOOKS"]);
});

test("a new PR that asks someone else for review is theirs; one that asks you is yours", () => {
  assert.deepEqual(verdicts([pr(1, { requested: ["stephenmcconnel"] })]), []);
  assert.deepEqual(verdicts([pr(1, { requested: ["stephenmcconnel", ME] })]), ["1 new"]);
});

test("a draft is not ready for review, and while it is open the card waits for nobody", () => {
  assert.deepEqual(verdicts([pr(1, { draft: true }), merged(2, ME, "2026-11-01T00:00:00Z")]), []);
});

test("with every PR merged: Ready For Testing only when you merged the last one", () => {
  assert.deepEqual(verdicts([merged(1, "hatton", "2026-11-01T00:00:00Z"), merged(2, ME, "2026-11-02T00:00:00Z")]), ["2 merged"]);
  assert.deepEqual(verdicts([merged(1, ME, "2026-11-01T00:00:00Z"), merged(2, "hatton", "2026-11-02T00:00:00Z")]), []);
});

test("a PR closed without merging needs nothing more from its reviewer", () => {
  assert.deepEqual(verdicts([pr(1, { closed: true, mine: ["2026-11-09T10:00:00.000Z"] })]), []);
});

test("prFacts: the developer's own comments without an agent's, the author's latest activity, the cards", () => {
  const f = prFacts({
    url: "u", number: 7, title: "Fix it (BL-16822)", headRefName: "BL-99-other", isDraft: false, merged: true, closed: true,
    mergedAt: "2026-10-19T16:15:44Z", mergedBy: { login: "StephenMcConnel" }, author: { login: "hatton" }, repository: { name: "BloomDesktop" },
    reviewRequests: { nodes: [{ requestedReviewer: { login: "JohnThomson" } }, { requestedReviewer: {} }] },
    comments: { nodes: [
      { author: { login: "JohnThomson" }, createdAt: "2026-10-12T10:00:00Z", body: "Looks good" },
      { author: { login: "JohnThomson" }, createdAt: "2026-10-13T10:00:00Z", body: "[Claude for John] preflight report" },
      { author: { login: "hatton" }, createdAt: "2026-10-12T11:00:00Z", body: "thanks" },
    ] },
    reviews: { nodes: [{ author: { login: "JohnThomson" }, submittedAt: "2026-10-11T10:00:00Z", body: "" }] },
    commits: { nodes: [{ commit: { committedDate: "2026-10-12T12:00:00Z" } }] },
  }, ME);
  assert.deepEqual(f.cards, ["BL-16822"]);
  assert.deepEqual(f.mine, ["2026-10-11T10:00:00.000Z", "2026-10-12T10:00:00.000Z"]);
  assert.equal(f.authorAt, "2026-10-12T12:00:00.000Z");
  assert.equal(f.mergedBy, "stephenmcconnel");
  assert.deepEqual(f.requested, [ME]);
  assert.equal(f.byWorker, false);
});

test("prFacts: a PR whose title starts with a bee was opened by a Greenhouse worker", () => {
  const none = { nodes: [] };
  const f = prFacts({ url: "u", number: 8, title: "🐝 🚜 BL-17001 Fix it", headRefName: "BL-17001-fix", author: { login: "hatton" },
    comments: none, reviews: none, commits: none }, ME);
  assert.equal(f.byWorker, true);
  assert.equal(f.author, "hatton");
  assert.equal(f.workstream, "🚜");
});

test("prFacts: the developer's merge of someone else's PR is one of their acts, but not a review that the other lists count", () => {
  const none = { nodes: [] };
  const base = { url: "u", number: 9, title: "🐝 BL-17182 Fix it", headRefName: "BL-17182-fix", author: { login: "bloom-greenhouse", __typename: "Bot" },
    merged: true, mergedAt: "2026-12-07T21:51:03Z", comments: none, reviews: none, commits: none };
  const f = prFacts({ ...base, mergedBy: { login: "JohnThomson", name: "John Thomson" } }, ME);
  assert.deepEqual(f.myActs, [{ at: "2026-12-07T21:51:03.000Z", act: "merged", comments: 0 }]);
  assert.deepEqual(f.mine, []);
  assert.deepEqual(cardReviewers([f], []), []);
  // Someone else's merge, the author's own merge, and no merge at all are none of the developer's acts.
  assert.deepEqual(prFacts({ ...base, mergedBy: { login: "andrew-polk" } }, ME).myActs, []);
  assert.deepEqual(prFacts({ ...base, author: { login: "JohnThomson" }, mergedBy: { login: "JohnThomson" } }, ME).myActs, []);
  assert.deepEqual(prFacts({ ...base, merged: false, mergedAt: null, mergedBy: null }, ME).myActs, []);
});

test("prFacts: what each of the developer's actions was, with the comments it posted", () => {
  const me = { login: "JohnThomson", __typename: "User", name: "John Thomson" };
  const f = prFacts({
    url: "u", number: 9, title: "🐝 BL-17182 Fix it", headRefName: "b", author: { login: "bloom-greenhouse", __typename: "Bot" },
    merged: true, mergedAt: "2026-12-07T21:00:00Z", mergedBy: { login: "andrew-polk", __typename: "User", name: "Andrew Polk" },
    comments: { nodes: [
      { author: { login: "bloom-greenhouse", __typename: "Bot" }, createdAt: "2026-12-05T01:00:00Z", body: "[🐝 Greenhouse Worker for work item 611. Andrew Polk's machine, Opus 5.5]\n\nReady." },
      { author: me, createdAt: "2026-12-07T10:00:00Z", body: "why?" },
    ] },
    reviews: { nodes: [
      { author: me, submittedAt: "2026-12-07T11:00:00Z", body: "", state: "CHANGES_REQUESTED", comments: { totalCount: 4 } },
      { author: me, submittedAt: "2026-12-07T12:00:00Z", body: "Looks fine now", state: "COMMENTED", comments: { totalCount: 0 } },
      { author: me, submittedAt: "2026-12-07T13:00:00Z", body: "LGTM", state: "APPROVED", comments: { totalCount: 0 } },
    ] },
    commits: { nodes: [] },
  }, ME);
  assert.deepEqual(f.myActs.map(a => [a.act, a.comments]), [["commented", 1], ["changes", 4], ["commented", 1], ["approved", 0]]);
  assert.equal(f.owner, "Andrew Polk");
  assert.equal(f.mergedByName, "Andrew Polk");
});

test("workerOwner: the person named in a worker's comment, or nobody", () => {
  assert.equal(workerOwner([{ body: "hi" }, { body: "[🐝 Greenhouse Worker for work item 604. John Thomson's machine, Opus 5.5]" }]), "John Thomson");
  assert.equal(workerOwner([{ body: "hi" }]), "");
});

// The rule both lists share: who a card's reviewers are.
const JOHN = [{ login: "john_thomson", fullName: "John Thomson" }];
const said = (who, name = "") => ({ [who]: { name, acts: [{ at: "2026-11-09T10:00:00.000Z", act: "commented", comments: 1 }] } });

test("cardReviewers: whoever commented, apart from anyone who is or was assigned to the card", () => {
  const prs = [pr(1, { people: { ...said("stephenmcconnel"), ...said("johnthomson", "John Thomson") } })];
  assert.deepEqual(cardReviewers(prs, []), ["johnthomson", "stephenmcconnel"]);
  // John is the card's assignee, matched by his name since his logins differ.
  assert.deepEqual(cardReviewers(prs, JOHN), ["stephenmcconnel"]);
});

test("cardReviewers: a comment on any of the card's PRs counts, even a merged one", () => {
  assert.deepEqual(cardReviewers([merged(1, "hatton", "2026-11-01T00:00:00Z", { people: said("stephenmcconnel") }), pr(2, { people: {} })], []), ["stephenmcconnel"]);
});

test("cardFacts: an assignment that began after the card first reached Ready For Code Review counts only while it lasts", async () => {
  const user = login => ({ login, fullName: login });
  const assign = (timestamp, from, to) => ({ timestamp, field: { name: "Assignee" }, added: to ? [user(to)] : [], removed: from ? [user(from)] : [] });
  const state = (timestamp, name) => ({ timestamp, field: { name: "State" }, added: [{ name }], removed: [] });
  const facts = async (now, history) => {
    const f = await cardFacts(async path => path.endsWith("/activities") ? history : { summary: "s", customFields: [{ name: "State", value: { name: "Ready For Code Review" } }, { name: "Assignee", value: user(now) }] }, "BL-1");
    return { ...f, assignees: f.assignees.map(a => a.login).sort() };
  };
  const asked = [assign(1, "creator", "worker"), state(2, "Ready For Code Review"), state(3, "Has Comments"), assign(4, "worker", "reviewer")];
  const back = await facts("worker", [...asked, assign(5, "reviewer", "worker"), state(6, "Ready For Code Review")]);
  assert.deepEqual(back.assignees, ["creator", "worker"], "the reviewer was only asked a question");
  assert.equal(back.readyAt, new Date(6).toISOString());
  assert.deepEqual((await facts("reviewer", asked)).assignees, ["creator", "reviewer", "worker"], "whoever has it now counts");
  assert.deepEqual((await facts("b", [assign(1, "", "a"), assign(2, "a", "b")])).assignees, ["a", "b"], "never in review: everyone counts");
});

test("isAssignee: by the developer's known YouTrack login, by the same login, or by full name", () => {
  const assignees = [{ login: "andrew-polk", fullName: "Andrew Polk" }, { login: "Hatton", fullName: "John Hatton" }];
  assert.equal(isAssignee("andrewp", "", assignees, { andrewp: "andrew-polk" }), true);
  assert.equal(isAssignee("hatton", "", assignees), true);
  assert.equal(isAssignee("someone", "Andrew Polk", assignees), true);
  assert.equal(isAssignee("someone", "Someone Else", assignees), false);
  assert.equal(isAssignee("someone", "", assignees), false);
});

test("prFacts: people leaves out the PR's author, bots and an agent's posts", () => {
  const f = prFacts({
    url: "u", number: 7, title: "BL-1 fix", headRefName: "b", author: { login: "hatton" }, repository: { name: "BloomDesktop" },
    reviewRequests: { nodes: [] },
    comments: { nodes: [
      { author: { login: "hatton", __typename: "User" }, createdAt: "2026-10-12T10:00:00Z", body: "ready" },
      { author: { login: "devin-ai-integration", __typename: "Bot" }, createdAt: "2026-10-12T10:00:00Z", body: "found a bug" },
      { author: { login: "andrew-polk", __typename: "User", name: "Andrew Polk" }, createdAt: "2026-10-12T11:00:00Z", body: "[Claude for Andrew] preflight" },
      { author: { login: "JohnThomson", __typename: "User", name: "John Thomson" }, createdAt: "2026-10-12T12:00:00Z", body: "why?" },
    ] },
    reviews: { nodes: [] }, commits: { nodes: [] },
  }, ME);
  assert.deepEqual(Object.keys(f.people), [ME]);
  assert.equal(f.people[ME].name, "John Thomson");
});

// "Review up for grabs": the inverse of "Back with you for review".
const grabs = (prs, assignees = []) => grabbable(prs, assignees, ME, {}).map(p => p.number);

test("grabbable: a PR is up for grabs until someone takes on its review; a comment alone only notes who commented", () => {
  assert.deepEqual(grabs([pr(1, { people: {} })]), [1]);
  assert.deepEqual(grabs([pr(1, { people: said("stephenmcconnel"), took: ["stephenmcconnel"] })]), []);
  // BL-17278: andrew-polk asked a question on PR 9097 without claiming it.
  const [line] = grabbable([pr(1, { people: said("andrew-polk") })], [], ME, {});
  assert.deepEqual(line.commenters, ["andrew-polk"]);
  assert.deepEqual(grabs([pr(1, { people: said(ME) })]), [], "the commenter has it under Back with you");
});

test("prFacts: took is who gave a verdict, or commented after being asked or claiming, but not who only commented", () => {
  const at = h => `2026-12-08T${h}:00:00Z`;
  const comment = (who, h) => ({ author: { login: who }, createdAt: at(h), body: "Why?" });
  const review = (who, h, state) => ({ author: { login: who }, submittedAt: at(h), state, body: "x" });
  const ask = (who, h) => ({ createdAt: at(h), actor: { login: "hatton" }, requestedReviewer: { login: who } });
  const f = prFacts({
    url: "u", number: 7, title: "BL-1 fix", headRefName: "b", author: { login: "hatton" }, repository: { name: "BloomDesktop" },
    // GitHub drops a request once its reviewer submits a review, so only the event still names them.
    reviewRequests: { nodes: [] }, timelineItems: { nodes: [ask("Claimer", 10), ask("Early", 12)] },
    comments: { nodes: [comment("Asker", 10), comment("Early", 11)] },
    reviews: { nodes: [review("Remarks", 10, "COMMENTED"), review("Claimer", 11, "COMMENTED"), review("Approver", 10, "APPROVED"), review("Objector", 10, "CHANGES_REQUESTED")] },
    commits: { nodes: [] },
  }, ME);
  assert.deepEqual(f.took.sort(), ["approver", "claimer", "objector"]);
});

test("grabbable: a review of one of the card's PRs leaves its other PRs up for grabs", () => {
  // BL-17113: John approved the merged bloom-player PR, Stephen reviewed the Bloom Reader PR, and nobody the Bloom Library one.
  assert.deepEqual(grabs([merged(1, "hatton", "2026-11-01T00:00:00Z", { people: said("johnthomson") }), pr(2, { people: said("stephenmcconnel"), took: ["stephenmcconnel"] }), pr(3, { people: {} })]), [3]);
});

test("grabbable: the assignee's own comments don't make them its reviewer", () => {
  assert.deepEqual(grabs([pr(1, { people: said("someone", "John Thomson"), took: ["someone"] })], JOHN), [1]);
});

test("grabbable: not the developer's own card, nor a draft, nor a PR that asks anyone by name for a review", () => {
  assert.deepEqual(grabs([pr(1, { people: {} })], [{ login: ME, fullName: "" }]), []);
  assert.deepEqual(grabs([pr(1, { people: {}, draft: true })]), []);
  assert.deepEqual(grabs([pr(1, { people: {}, requested: ["stephenmcconnel"] })]), []);
  // BL-17241: the developer claimed PR 8905 and merged it; the request stays on the PR.
  assert.deepEqual(grabs([pr(1, { people: {}, requested: [ME] })]), [], "it is on the developer's Yours to review");
});

test("grabOrder: a person's PRs first, then the workers' by their order's priority, then workers' PRs of an order not listed", () => {
  const lines = [
    { pr: "other", byWorker: true, workstream: "", readyAt: "2026-11-01T00:00:00.000Z" },
    { pr: "moon", byWorker: true, workstream: "🌙", readyAt: "2026-11-02T00:00:00.000Z" },
    { pr: "tractor-new", byWorker: true, workstream: "🚜", readyAt: "2026-11-10T00:00:00.000Z" },
    { pr: "human", byWorker: false, workstream: "", readyAt: "2026-11-20T00:00:00.000Z" },
    { pr: "tractor-old", byWorker: true, workstream: "🚜", readyAt: "2026-11-03T00:00:00.000Z" },
    { pr: "folders", byWorker: true, workstream: "🗂️", readyAt: "2026-10-01T00:00:00.000Z" },
  ];
  const emojis = emojisByPriority([{ emoji: "🌙" }, { emoji: null }, { emoji: "🚜" }]);
  assert.deepEqual(grabOrder(lines, emojis).map(l => l.pr), ["human", "moon", "tractor-old", "tractor-new", "folders", "other"]);
});

test("grabOrder: when the Greenhouse could not be read, the workers' PRs follow a person's, longest-waiting first", () => {
  const lines = [
    { pr: "moon", byWorker: true, workstream: "🌙", readyAt: "2026-11-02T00:00:00.000Z" },
    { pr: "tractor", byWorker: true, workstream: "🚜", readyAt: "2026-11-01T00:00:00.000Z" },
    { pr: "human", byWorker: false, workstream: "", readyAt: "2026-11-20T00:00:00.000Z" },
  ];
  assert.deepEqual(grabOrder(lines, emojisByPriority(undefined)).map(l => l.pr), ["human", "tractor", "moon"]);
});

test("grabOrder: a person's PRs come before a worker's, and within each the longest-waiting card first", () => {
  const lines = [
    { pr: "worker-old", byWorker: true, readyAt: "2026-11-01T00:00:00.000Z" },
    { pr: "human-new", byWorker: false, readyAt: "2026-11-20T00:00:00.000Z" },
    { pr: "worker-new", byWorker: true, readyAt: "2026-11-15T00:00:00.000Z" },
    { pr: "human-old", byWorker: false, readyAt: "2026-11-05T00:00:00.000Z" },
  ];
  assert.deepEqual(grabOrder(lines).map(l => l.pr), ["human-old", "human-new", "worker-old", "worker-new"]);
});

test("grabOrder: the workers' PRs that block something come first among the workers', each part by priority; a person's PRs stay ahead", () => {
  const blocks = [{ what: "nightly", reason: "r" }];
  const lines = [
    { pr: "moon", byWorker: true, workstream: "🌙", readyAt: "2026-11-01T00:00:00.000Z", blocks: null },
    { pr: "tractor-blocks", byWorker: true, workstream: "🚜", readyAt: "2026-11-10T00:00:00.000Z", blocks: blocks },
    { pr: "human", byWorker: false, workstream: "", readyAt: "2026-11-20T00:00:00.000Z", blocks: null },
    { pr: "moon-blocks", byWorker: true, workstream: "🌙", readyAt: "2026-11-12T00:00:00.000Z", blocks: blocks },
    { pr: "other-blocks", byWorker: true, workstream: "", readyAt: "2026-10-01T00:00:00.000Z", blocks: blocks },
    { pr: "tractor", byWorker: true, workstream: "🚜", readyAt: "2026-11-02T00:00:00.000Z", blocks: null },
  ];
  const emojis = emojisByPriority([{ emoji: "🌙" }, { emoji: "🚜" }]);
  assert.deepEqual(grabOrder(lines, emojis).map(l => l.pr), ["human", "moon-blocks", "tractor-blocks", "other-blocks", "moon", "tractor"]);
  assert.deepEqual(grabOrder(lines, []).map(l => l.pr).slice(0, 4), ["human", "other-blocks", "tractor-blocks", "moon-blocks"], "without the orders, blocking first, longest-waiting first");
});

test("graphqlBatches asks again in halves when GitHub times out, and gives up on any other error", async () => {
  const parts = Array.from({ length: 30 }, (_, k) => `a${k}: x`);
  const sizes = [];
  // GitHub times out on more than 10 parts in one request.
  const ask = query => {
    const aliases = query.match(/a\d+/g);
    sizes.push(aliases.length);
    if (aliases.length > 10) throw new Error("gh api graphql failed: gh: HTTP 502");
    return { data: Object.fromEntries(aliases.map(a => [a, a])) };
  };
  const data = await graphqlBatches(parts, ask);
  assert.equal(Object.keys(data).length, 30);
  assert.deepEqual(sizes, [25, 13, 7, 6, 12, 6, 6, 5]);
  await assert.rejects(graphqlBatches(parts, () => { throw new Error("gh api graphql failed: gh: HTTP 401"); }), /401/);
});

test("graphqlBatches sends its requests at once instead of one after another", async () => {
  const parts = Array.from({ length: 30 }, (_, k) => `a${k}: x`);
  let inFlight = 0, most = 0;
  const ask = async query => {
    inFlight++; most = Math.max(most, inFlight);
    await new Promise(resolve => setTimeout(resolve, 5));
    inFlight--;
    return { data: Object.fromEntries(query.match(/a\d+/g).map(a => [a, a])) };
  };
  const data = await graphqlBatches(parts, ask, 10);
  assert.equal(Object.keys(data).length, 30);
  assert.equal(most, 3, "all three requests of ten were in flight together");
});

test("cardPrs asks GitHub about eight cards to a request", async () => {
  const ids = Array.from({ length: 20 }, (_, k) => `BL-${k + 1}`);
  const sizes = [];
  const ask = query => {
    const aliases = query.match(/c\d+(?=: search)/g);
    sizes.push(aliases.length);
    return { data: Object.fromEntries(aliases.map(a => [a, { nodes: [] }])) };
  };
  const byCard = await cardPrs(ids, ME, ask);
  assert.deepEqual(sizes, [8, 8, 4]);
  assert.deepEqual([...byCard.keys()], ids);
});

test("handledInReview: of the cards in Ready For Code Review, the PRs you commented on or merged, without a search by commenter", async () => {
  const daysAgo = n => new Date(Date.now() - n * 864e5).toISOString();
  const raw = (number, card, more = {}) => ({
    url: "https://github.com/BloomBooks/BloomDesktop/pull/" + number, number, title: card + " Fix it", headRefName: "x", isDraft: false, merged: false, closed: false,
    author: { login: "hatton" }, repository: { name: "BloomDesktop" }, reviewRequests: { nodes: [] }, comments: { nodes: [] }, reviews: { nodes: [] }, commits: { nodes: [] }, ...more,
  });
  const said = n => ({ comments: { nodes: [{ author: { login: "JohnThomson" }, createdAt: daysAgo(n), body: "Why?" }] } });
  const mergedBy = (who, n) => ({ merged: true, closed: true, mergedAt: daysAgo(n), mergedBy: { login: who } });
  const found = {
    "BL-1": [raw(1, "BL-1", said(90)), raw(2, "BL-1")],
    "BL-2": [raw(3, "BL-2", mergedBy("JohnThomson", 11)), raw(4, "BL-2", mergedBy("StephenMcConnel", 1))],
    "BL-3": [raw(5, "BL-3", { ...said(90), ...mergedBy("StephenMcConnel", 80) })],
  };
  let asked;
  const yt = async (path, params) => { asked = params.query; return Object.keys(found).map(idReadable => ({ idReadable })); };
  const ask = async query => ({ data: Object.fromEntries([...query.matchAll(/(c\d+): search\(query: "[^"]*(BL-\d+)/g)].map(([, alias, id]) => [alias, { nodes: found[id] }])) });
  const urls = await handledInReview(yt, ME, ask);
  assert.match(asked, /State: \{Ready For Code Review\}/);
  assert.deepEqual(urls.map(u => Number(u.split("/").pop())), [1, 3], "an open PR however long ago you commented; a merged one only for 60 days");
});

test("mergedByMe: the developer's merges, from each organization's merged PRs one day at a time, asking again only for a day with more", async () => {
  const today = new Date().toISOString().slice(0, 10);
  const pr = (org, n, by) => ({ url: `https://github.com/${org}/r/pull/${n}`, number: n, repository: { name: "r", owner: { login: org } }, mergedBy: by && { login: by } });
  const page = (nodes, next) => ({ nodes, pageInfo: { hasNextPage: !!next, endCursor: next || null } });
  // The searches each request asks, by their query and cursor.
  const asked = [];
  const ask = query => {
    const parts = [...query.matchAll(/(s\d+): search\(query: ("(?:[^"\\]|\\.)*"), type: ISSUE, first: 100, after: (null|"[^"]*")\)/g)];
    asked.push(parts.map(([, , q, after]) => JSON.parse(q) + " after " + after));
    return { data: Object.fromEntries(parts.map(([, alias, q, after]) => {
      q = JSON.parse(q);
      if (q.includes("org:BloomBooks") && q.endsWith("merged:" + today)) {
        return [alias, after === "null" ? page([pr("BloomBooks", 1, "Hatton"), pr("BloomBooks", 2, "andrew-polk")], "c1") : page([pr("BloomBooks", 3, "hatton"), pr("BloomBooks", 4, null)])];
      }
      if (q.includes("org:sillsdev") && q.endsWith("merged:" + today)) return [alias, page([pr("sillsdev", 5, "hatton")])];
      return [alias, page([])];
    })) };
  };
  assert.deepEqual((await mergedByMe("hatton", today, ask)).map(p => `${p.owner}/${p.repo}#${p.number}`), ["BloomBooks/r#1", "sillsdev/r#5", "BloomBooks/r#3"]);
  // The day before `from`, `from` itself and the day after, for each organization, two to a request.
  assert.deepEqual(asked.slice(0, 3).map(r => r.length), [2, 2, 2]);
  assert.ok(asked.slice(0, 3).flat().every(q => q.includes("is:merged") && q.includes("-author:hatton") && q.endsWith("after null")));
  // Then only the day that had more.
  assert.deepEqual(asked.slice(3), [[`is:pr is:merged org:BloomBooks -author:hatton merged:${today} after "c1"`]]);
});

test("mergedByMe: when GitHub times out on a request, it asks again in halves instead of giving up", async () => {
  const today = new Date().toISOString().slice(0, 10);
  const sizes = [], answered = [];
  // GitHub times out on more than 1 search in one request; every search finds one PR that hatton merged.
  const ask = query => {
    const aliases = query.match(/s\d+(?=: search)/g);
    sizes.push(aliases.length);
    if (aliases.length > 1) throw new Error("gh api graphql failed: gh: HTTP 502");
    answered.push(aliases.length);
    return { data: Object.fromEntries(aliases.map(a => [a, { nodes: [{ url: "u" + a, number: 1, repository: { name: "r", owner: { login: "o" } }, mergedBy: { login: "hatton" } }], pageInfo: { hasNextPage: false, endCursor: null } }])) };
  };
  const found = await mergedByMe("hatton", today, ask);
  assert.equal(sizes[0], 2, "the first request asks two searches");
  assert.deepEqual(answered, [1, 1, 1, 1, 1, 1], "it splits each refused request until GitHub answers");
  assert.equal(found.length, 6, "every search's merge is found");
});

test("cardsUnderReview: a card in Ready For Code Review counts once the developer commented, reviewed or merged, and keeps a line that said something", () => {
  const line = (id, said, more = {}) => ({ id, state: "Ready For Code Review", said, mergedByMe: false, pr: id + "-pr", ...more });
  const cards = cardsUnderReview([
    line("BL-1", false),
    line("BL-2", true),
    line("BL-3", false, { mergedByMe: true }), line("BL-3", true),
    line("BL-4", true, { state: "Ready For Testing" }),
    line("BL-5", false, { mergedByMe: true }),
  ]);
  assert.deepEqual([...cards.keys()], ["BL-2", "BL-3", "BL-5"]);
  assert.equal(cards.get("BL-3").said, true);
  assert.equal(cards.get("BL-5").said, false, "a card the developer only merged");
});

test("backFollowUps: a card the developer only merged shows only as merged by them, never as one to review", () => {
  const prs = [merged(1, ME, "2026-11-02T00:00:00Z")];
  assert.deepEqual(backFollowUps({ said: false }, prs, ME).map(f => f.followUp), ["merged"]);
  const open = [merged(1, ME, "2026-11-02T00:00:00Z"), pr(2, { requested: [ME] })];
  assert.deepEqual(backFollowUps({ said: false }, open, ME), [], "an open PR is not the merger's to review");
  assert.deepEqual(backFollowUps({ said: true }, open, ME).map(f => f.followUp), ["new"]);
});

test("foundByBranch: a card's PRs that the search by title missed, which the developer commented on, reviewed or merged", () => {
  const line = (id, pr, said, mergedByMe = false) => ({ id, pr, said, mergedByMe });
  const reviewed = [line("BL-1", "a", true), line("BL-1", "b", false), line("BL-1", "c", true), line("BL-1", "e", false, true), line("BL-2", "d", true)];
  assert.deepEqual(foundByBranch(reviewed, "BL-1", new Set(["a"])).map(r => r.pr), ["c", "e"]);
});

// Claimed reviews (claims.mjs): a PR whose every request is an unanswered claim may come back.
const claim = (by, at = "2026-12-07T09:00:00.000Z") => ({ by, at });

test("grabbable: a PR whose every requested reviewer claimed it, unreviewed since, may come back; the service shows it once the claims are stale", () => {
  assert.deepEqual(grabs([pr(1, { people: {}, requested: ["hatton"], claims: [claim("Hatton")] })]), [1]);
  // The claimer's earlier comments do not make them its reviewer; anyone else's review still does.
  assert.deepEqual(grabs([pr(1, { people: said("hatton"), requested: ["hatton"], claims: [claim("hatton")] })]), [1]);
  assert.deepEqual(grabs([pr(1, { people: said("stephenmcconnel"), took: ["stephenmcconnel"], requested: ["hatton"], claims: [claim("hatton")] })]), []);
  // A request that the author made for a named person is not a claim, so the PR stays theirs.
  assert.deepEqual(grabs([pr(1, { people: {}, requested: ["hatton", "stephenmcconnel"], claims: [claim("hatton")] })]), []);
  // A claim of the developer's own keeps the PR on their Yours to review.
  assert.deepEqual(grabs([pr(1, { people: {}, requested: [ME], claims: [claim("JohnThomson")] })]), []);
});

test("prFacts: claims lists who requested their own review and has not reviewed since", () => {
  const f = prFacts({
    url: "u", number: 7, title: "BL-1 fix", headRefName: "b", author: { login: "hatton" }, repository: { name: "BloomDesktop" },
    reviewRequests: { nodes: [{ requestedReviewer: { login: "StephenMcConnel" } }, { requestedReviewer: { login: "andrew-polk" } }] },
    timelineItems: { nodes: [
      { createdAt: "2026-12-07T09:00:00Z", actor: { login: "StephenMcConnel" }, requestedReviewer: { login: "StephenMcConnel" } },
      { createdAt: "2026-12-07T09:00:00Z", actor: { login: "hatton" }, requestedReviewer: { login: "andrew-polk" } },
    ] },
    comments: { nodes: [] }, reviews: { nodes: [] }, commits: { nodes: [] },
  }, ME);
  assert.deepEqual(f.claims, [{ by: "StephenMcConnel", at: "2026-12-07T09:00:00.000Z" }]);
  assert.deepEqual(f.requested, ["stephenmcconnel", "andrew-polk"]);
});

test("grabOrder then claimAges: a stale claimed PR comes back in its normal priority place", async () => {
  const { claimAges } = await import("./claims.mjs");
  const lines = [
    { pr: "worker", byWorker: true, workstream: "", readyAt: "2026-11-01T00:00:00.000Z" },
    { pr: "worker-blocker-claimed", byWorker: true, workstream: "", blocks: [{ what: "nightly" }], readyAt: "2026-11-05T00:00:00.000Z", claims: [claim("hatton", "2026-11-30T09:00:00.000Z")] },
    { pr: "human", byWorker: false, workstream: "", readyAt: "2026-11-20T00:00:00.000Z" },
  ];
  const shown = claimAges({ upForGrabs: grabOrder(lines, []) }, Date.parse("2026-12-02T09:00:00.000Z")).upForGrabs;
  assert.deepEqual(shown.map(l => l.pr), ["human", "worker-blocker-claimed", "worker"]);
  assert.equal(shown[1].claims[0].stale, true);
});

test("leftLine: a PR that left Yours to review is back with you at once when you merged or approved it", () => {
  // BL-17274: claimed, then approved and merged on GitHub within a minute, while GitHub's search did not know of the review yet.
  const card = { id: "BL-17274", url: "https://issues.bloomlibrary.org/youtrack/issue/BL-17274", summary: "Read-only collection", state: "Ready For Code Review", board: "Bloom 6.7" };
  const mine = ["2026-12-14T20:06:19.000Z"];
  const done = leftLine(card, merged(9031, ME, "2026-12-14T20:06:35Z", { mine, myVerdict: "approved", base: "master" }), ME);
  assert.deepEqual([done.id, done.board, done.followUp, done.merged, done.base, done.commentedAt], ["BL-17274", "Bloom 6.7", "merged", true, "master", mine[0]]);
  assert.equal(leftLine(card, pr(9031, { mine, myVerdict: "approved", authorAt: "2026-12-14T19:00:00.000Z" }), ME).followUp, "approved");
  assert.equal(leftLine(card, merged(9031, ME, "2026-12-14T20:06:35Z"), ME).followUp, "merged", "merged with no review of yours");
  assert.equal(leftLine(card, merged(9031, "hatton", "2026-12-14T20:06:35Z", { mine }), ME), null, "someone else's merge is theirs to follow through");
  assert.equal(leftLine(card, pr(9031, { closed: true, mine }), ME), null, "closed without merging");
  assert.equal(leftLine(card, pr(9031), ME), null, "you neither reviewed nor merged it: the request was taken back");
});

test("somePrs: reads the PRs by their URLs in one request, with the branch each merges into, leaving out what is no PR", async () => {
  let query = "";
  const ask = async q => { query = q; return { data: { p: { pullRequest: {
    url: "https://github.com/BloomBooks/BloomDesktop/pull/9031", number: 9031, title: "BL-17274 Fix", headRefName: "BL-17274-fix", baseRefName: "master",
    merged: true, closed: true, mergedAt: "2026-12-14T20:06:35Z", mergedBy: { login: "JohnThomson" }, author: { login: "bloom-greenhouse" },
    comments: { nodes: [] }, reviews: { nodes: [] }, commits: { nodes: [] },
  } } } }; };
  const url = "https://github.com/BloomBooks/BloomDesktop/pull/9031";
  const found = await somePrs(["https://example.com/x", url], "JohnThomson", async q => { const d = await ask(q); return { data: { p1: d.data.p } }; });
  assert.match(query, /p1: repository\(owner: "bloombooks", name: "bloomdesktop"\) \{ pullRequest\(number: 9031\)/);
  assert.deepEqual([...found.keys()], [url]);
  const f = found.get(url);
  assert.deepEqual([f.base, f.merged, f.mergedBy, f.cards], ["master", true, "johnthomson", ["BL-17274"]]);
  assert.equal((await somePrs([url], "JohnThomson", async () => ({ data: { p0: { pullRequest: null } } }))).size, 0, "GitHub has no such PR");
  assert.equal((await somePrs([], "JohnThomson", async () => assert.fail("no request for nothing"))).size, 0);
});

test("addJustHandled: the PRs you just reviewed or merged are read whether GitHub's search lists them yet or not", () => {
  const listed = "https://github.com/BloomBooks/BloomDesktop/pull/1";
  const found = new Map([[listed, { owner: "BloomBooks", repo: "BloomDesktop", number: 1 }]]);
  addJustHandled(found, [listed, "https://github.com/BloomBooks/BloomDesktop/pull/9026", "https://example.com/x"]);
  assert.deepEqual([...found.values()], [{ owner: "BloomBooks", repo: "BloomDesktop", number: 1 }, { owner: "bloombooks", repo: "bloomdesktop", number: 9026 }]);
});
