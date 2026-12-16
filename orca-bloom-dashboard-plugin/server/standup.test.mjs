// Tests for the rules of History in standup.mjs (reviewed.mjs has its own). Run: node --test "orca-bloom-dashboard-plugin/**/*.test.mjs"
import { test } from "node:test";
import assert from "node:assert/strict";
import { beforeStandup, cardEvents, didOf, lineKey, readyTimes, teamRepos } from "./standup.mjs";
import { dayOf, historyStart } from "./history-days.mjs";

const ready = at => ({ __typename: "ReadyForReviewEvent", createdAt: at });
const draft = at => ({ __typename: "ConvertToDraftEvent", createdAt: at });
const MON = "2026-11-09T15:00:00Z", TUE = "2026-11-10T15:00:00Z", WED = "2026-11-11T15:00:00Z";

test("a PR opened ready counts as offered on the day it was opened", () => {
  assert.deepEqual(readyTimes({ createdAt: MON, isDraft: false, timelineItems: { nodes: [] } }), [MON]);
});

test("a PR opened ready and later made a draft still counts its opening", () => {
  assert.deepEqual(readyTimes({ createdAt: MON, isDraft: true, timelineItems: { nodes: [draft(TUE)] } }), [MON]);
  assert.deepEqual(readyTimes({ createdAt: MON, isDraft: false, timelineItems: { nodes: [ready(WED), draft(TUE)] } }), [MON, WED]);
});

test("a PR opened as a draft counts only when it was marked ready", () => {
  assert.deepEqual(readyTimes({ createdAt: MON, isDraft: true, timelineItems: { nodes: [] } }), []);
  assert.deepEqual(readyTimes({ createdAt: MON, isDraft: false, timelineItems: { nodes: [ready(TUE)] } }), [TUE]);
  assert.deepEqual(readyTimes({ createdAt: MON, isDraft: true, timelineItems: { nodes: [ready(TUE), draft(WED)] } }), [TUE]);
});

test("History starts two weekdays before today, skipping a weekend", () => {
  // Local times, as the page and standup.mjs use them.
  assert.equal(historyStart(new Date(2026, 10, 9, 10)), "2026-11-05");   // Monday -> Thursday
  assert.equal(historyStart(new Date(2026, 10, 11, 10)), "2026-11-09");  // Wednesday -> Monday
  assert.equal(dayOf(new Date(2026, 10, 9, 23, 30)), "2026-11-09");
});

test("work counts as before stand-up only on a weekday before 8:45 in Denver", () => {
  // UTC instants, so the test means the same in any time zone. In November Denver is on MST (UTC-7).
  assert.equal(beforeStandup("2026-11-09T15:44:00Z"), true);   // Monday 8:44 MST
  assert.equal(beforeStandup("2026-11-09T15:45:00Z"), false);  // Monday 8:45 MST
  assert.equal(beforeStandup("2026-11-08T14:00:00Z"), false);  // Sunday 7:00 MST
  // In July Denver is on MDT (UTC-6), and the meeting is still at 8:45 there.
  assert.equal(beforeStandup("2026-07-13T14:44:00Z"), true);   // Monday 8:44 MDT
  assert.equal(beforeStandup("2026-07-13T14:45:00Z"), false);  // Monday 8:45 MDT
  // Late Friday evening in Denver is already Saturday in UTC.
  assert.equal(beforeStandup("2026-11-14T05:00:00Z"), false);  // Friday 22:00 MST
  assert.equal(beforeStandup("2026-11-13T15:00:00Z"), true);   // Friday 8:00 MST
});

test("teamRepos keeps the repos Orca knows in the team's organizations", () => {
  const repos = [
    { path: "D:/bloom", gitRemoteIdentity: { canonicalKey: "github.com/BloomBooks/BloomDesktop" } },
    { path: "D:/l10n", gitRemoteIdentity: { canonicalKey: "github.com/sillsdev/l10nsharp" } },
    { path: "D:/other", gitRemoteIdentity: { canonicalKey: "github.com/someone/else" } },
    { path: "D:/none" },
  ];
  assert.deepEqual(teamRepos(repos), [{ path: "D:/bloom", slug: "BloomBooks/BloomDesktop", name: "BloomDesktop" }, { path: "D:/l10n", slug: "sillsdev/l10nsharp", name: "l10nsharp" }]);
  assert.deepEqual(teamRepos(undefined), []);
});

test("didOf adds up a line's actions and their comments", () => {
  const none = { tested: false, closed: false, edited: false };
  assert.deepEqual(didOf([{ act: "commented", comments: 1 }, { act: "changes", comments: 3 }, { act: "merged", comments: 0 }]),
    { merged: true, approved: false, changes: true, commented: true, comments: 4, ...none });
  assert.deepEqual(didOf([{ act: "approved", comments: 0 }]), { merged: false, approved: true, changes: false, commented: false, comments: 0, ...none });
  assert.deepEqual(didOf([{ act: "tested" }, { act: "closed" }]), { merged: false, approved: false, changes: false, commented: false, comments: 0, tested: true, closed: true, edited: false });
  assert.equal(didOf().comments, 0);
});

test("cardEvents: ticked boxes and leaving Ready For Testing count as testing", () => {
  const T = 1796839403092;
  const on = (category, more) => ({ timestamp: T, category: { id: category }, ...more });
  const comment = { target: { issue: { idReadable: "BL-1" } } }, card = { target: { idReadable: "BL-1" } };
  const acts = list => cardEvents(list).map(e => e.act.act);
  // A tick in a test-ideas comment that the Bot posted, edited by the developer.
  assert.deepEqual(acts([on("CommentTextCategory", { ...comment, removed: "- [ ] a\n- [ ] b", added: "- [x] a\n- [ ] b" })]), ["tested"]);
  // YouTrack records a second edit with each tick, with the same text before and after.
  assert.deepEqual(acts([on("CommentTextCategory", { ...comment, removed: "- [x] a", added: "- [x] a" })]), []);
  // Unticking, or rewording, is not testing.
  assert.deepEqual(acts([on("CommentTextCategory", { ...comment, removed: "- [x] a", added: "- [ ] a" })]), ["commented"]);
  assert.deepEqual(acts([on("DescriptionCategory", { ...card, removed: "old", added: "new" })]), ["edited"]);
  assert.deepEqual(acts([on("DescriptionCategory", { ...card, removed: "[ ] a", added: "[X] a" })]), ["tested"]);
  // State: Ready For Testing to Closed is both; Ready For Code Review to Closed only closes.
  const state = (from, to) => on("CustomFieldCategory", { ...card, field: { name: "State" }, removed: [{ name: from }], added: [{ name: to }] });
  assert.deepEqual(acts([state("Ready For Testing", "Closed")]), ["tested", "closed"]);
  assert.deepEqual(acts([state("Ready For Testing", "In Progress")]), ["tested"]);
  assert.deepEqual(acts([state("Ready For Testing", "Waiting for publish")]), ["tested"]);
  assert.deepEqual(acts([state("Ready For Testing", "Waiting for build")]), [], "put off, not tested");
  assert.deepEqual(acts([state("Ready For Code Review", "Closed")]), ["closed"]);
  assert.deepEqual(acts([state("In Progress", "Ready For Code Review")]), []);
  // Other fields make no event.
  assert.deepEqual(acts([on("CustomFieldCategory", { ...card, field: { name: "Assignee" }, removed: [], added: [{ name: "Hatton" }] })]), []);
  const added = cardEvents([on("CommentsCategory", { ...card, added: [{ text: "hi" }] })]);
  assert.deepEqual(added, [{ kind: "card", id: "BL-1", pr: "", at: new Date(T).toISOString(), act: { act: "commented", comments: 1 } }]);
  // Each card is a line of its own, split at stand-up like other work.
  assert.equal(lineKey(added[0], false), "BL-1");
});

test("lineKey: each reviewed PR is a line of its own; other work is one line per card, split at stand-up", () => {
  const ev = (kind, pr) => ({ kind, id: "BL-1", pr });
  assert.notEqual(lineKey(ev("reviewed", "pr/1"), false), lineKey(ev("reviewed", "pr/2"), false));
  assert.equal(lineKey(ev("finished", "pr/1"), false), lineKey(ev("finished", "pr/2"), false));
  assert.equal(lineKey(ev("worked", ""), false), lineKey(ev("worked", "pr/1"), false));
  assert.notEqual(lineKey(ev("worked", ""), true), lineKey(ev("worked", ""), false));
  // A finished card's key still matches its worked key, which is how a finished card leaves Worked on.
  assert.equal(lineKey(ev("finished", "pr/1"), true), lineKey(ev("worked", ""), true));
});
