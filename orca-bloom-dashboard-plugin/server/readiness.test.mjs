import test from "node:test";
import assert from "node:assert/strict";
import { mergeOffer, followOffer, readinessTarget, MERGE_FRESH_MS, isMergeConflict, conflictOf, conflictStill, conflictOffer, conflictBrief, conflictWorktree, CONFLICT_DONE_FILE } from "./readiness.mjs";
import { followEntry, splitVersionCards } from "../../release-readiness/readiness.mjs";

const player = readinessTarget("b-p");
const now = 1_000_000_000;
const entry = { pendingChangeCount: 3, holdingUp: [] };
const result = more => ({ at: now - 60_000, fromSha: "abcdef1234567890", report: [{ ...entry }], ...more });

test("mergeOffer: offers the merge when nothing holds the release up", () => {
  const offer = mergeOffer(player, result(), now);
  assert.equal(offer.enabled, true);
  assert.equal(offer.label, "Merge master into release");
  assert.match(offer.reason, /3 commits of master \(up to abcdef1234\)/);
});

test("mergeOffer: Bloom Library's merge goes on into embed", () => {
  const offer = mergeOffer(readinessTarget("blorg"), result(), now);
  assert.equal(offer.label, "Merge master into release, then release into embed");
  assert.match(offer.reason, /, then merges release into embed$/);
});

test("mergeOffer: a card that holds the release up disables the merge", () => {
  const r = result();
  r.report[0].holdingUp = [{ id: "BL-1" }, { id: "BL-2" }];
  const offer = mergeOffer(player, r, now);
  assert.equal(offer.enabled, false);
  assert.equal(offer.reason, "2 cards hold this release up");
});

test("mergeOffer: a stale check must be run again before merging", () => {
  const offer = mergeOffer(player, result({ at: now - MERGE_FRESH_MS - 1 }), now);
  assert.equal(offer.enabled, false);
  assert.match(offer.reason, /run it again first/);
});

test("mergeOffer: no merge while the check runs again", () => {
  const offer = mergeOffer(player, result({ running: true }), now);
  assert.equal(offer.enabled, false);
  assert.equal(offer.reason, "The check is running again");
});

test("mergeOffer: once merged, the merge is not offered again until a new check", () => {
  const offer = mergeOffer(player, result({ merged: { at: now } }), now);
  assert.equal(offer.enabled, false);
  assert.match(offer.reason, /^Merged at/);
});

test("mergeOffer: no button for Bloom Desktop, a failed check, a missing head, or nothing waiting", () => {
  assert.equal(mergeOffer(readinessTarget("desktop"), result(), now), null);
  assert.equal(mergeOffer(player, result({ error: "boom" }), now), null);
  assert.equal(mergeOffer(player, result({ fromSha: null }), now), null);
  assert.equal(mergeOffer(player, null, now), null);
  const none = result();
  none.report[0].pendingChangeCount = 0;
  assert.equal(mergeOffer(player, none, now), null);
});

const blorg = readinessTarget("blorg");
const ghCommit = (sha, title) => ({ sha, author: { login: "jt" }, commit: { message: title + "\n\nbody", author: { name: "JT" }, committer: { date: "2026-12-05T10:00:00Z" } } });
const follow = (commits, total = commits.length) => followEntry({ repo: "BloomBooks/BloomLibrary2", to: "release", follow: "embed" }, { total_commits: total, commits }, "fedcba9876543210");

test("followEntry: the commits of release that embed lacks, with the head of release to merge", () => {
  const e = follow([ghCommit("1111111111aa", "Fix login"), ghCommit("2222222222bb", "BL-5 Tidy")]);
  assert.equal(e.channel, "follow");
  assert.equal(e.merge, "release into embed");
  assert.equal(e.pendingChangeCount, 2);
  assert.equal(e.headSha, "fedcba9876543210");
  assert.deepEqual(e.commits.map(c => `${c.commit} ${c.title}`), ["1111111111 Fix login", "2222222222 BL-5 Tidy"]);
  assert.deepEqual(e.holdingUp, []);
  assert.equal(follow([]).pendingChangeCount, 0);
  assert.throws(() => follow([ghCommit("1", "x")], 300), /300 commits of release are not in embed/);
});

test("followOffer: offers merging release into embed when embed lacks commits of release, even with master waiting", () => {
  const r = result({ report: [{ ...entry, holdingUp: [{ id: "BL-1" }] }, follow([ghCommit("1111111111aa", "Fix login")])] });
  assert.equal(mergeOffer(blorg, r, now).enabled, false, "sanity: master into release is held up");
  const offer = followOffer(blorg, r);
  assert.equal(offer.label, "Merge release into embed");
  assert.equal(offer.enabled, true);
  assert.match(offer.reason, /1 commit of release \(up to fedcba9876\) that embed lacks/);
});

test("followOffer: nothing when embed has all of release, for a target without one, or after a failed check", () => {
  assert.equal(followOffer(blorg, result({ report: [entry, follow([])] })), null);
  assert.equal(followOffer(player, result()), null);
  assert.equal(followOffer(blorg, result({ error: "boom", report: [entry, follow([ghCommit("1", "x")])] })), null);
});

test("followOffer: not offered again after a merge, or while the check runs again", () => {
  const r = more => result({ report: [entry, follow([ghCommit("1111111111aa", "Fix login")])], ...more });
  assert.match(followOffer(blorg, r({ followMerged: { at: now } })).reason, /^Merged/);
  assert.match(followOffer(blorg, r({ merged: { at: now } })).reason, /^Merged/);
  assert.equal(followOffer(blorg, r({ running: true })).enabled, false);
});

test("readinessTarget: an unknown key throws", () => {
  assert.throws(() => readinessTarget("nope"), /not a release readiness target/);
});

test("readinessTarget: Bloom Reader publishes by merging master into release, with nothing after", () => {
  const br = readinessTarget("br");
  assert.equal(br.repo, "BloomBooks/BloomReader");
  assert.equal(mergeOffer(br, result(), now).label, "Merge master into release");
});

test("isMergeConflict: GitHub's 409 is a conflict; other failures are not", () => {
  assert.equal(isMergeConflict({ stderr: "gh: Merge conflict (HTTP 409)" }), true);
  assert.equal(isMergeConflict(new Error("Command failed: gh api\ngh: Merge conflict (HTTP 409)")), true);
  assert.equal(isMergeConflict({ stderr: "gh: Not Found (HTTP 404)" }), false);
  assert.equal(isMergeConflict(new Error("timed out")), false);
});

test("conflictOf: the release merge takes the checked head of master; the follow merge release's", () => {
  assert.deepEqual(conflictOf(blorg, false, "abc", now), { lower: "master", upper: "release", head: "abc", follow: false, at: now });
  assert.deepEqual(conflictOf(blorg, true, "def", now), { lower: "release", upper: "embed", head: "def", follow: true, at: now });
});

test("a conflict disables both GitHub merges and offers Merge in Orca", () => {
  const r = result({ report: [{ ...entry }, follow([ghCommit("1111111111aa", "Fix login")])], conflict: conflictOf(blorg, false, "abcdef1234567890", now) });
  assert.equal(mergeOffer(blorg, null, now), null, "sanity: no check, no button");
  const merge = mergeOffer(blorg, r, now);
  assert.equal(merge.enabled, false);
  assert.match(merge.reason, /could not merge master into release, because they conflict; use Merge in Orca/);
  assert.equal(followOffer(blorg, r).enabled, false);
  const offer = conflictOffer(blorg, r, null);
  assert.equal(offer.label, "Merge in Orca");
  assert.equal(offer.enabled, true);
  assert.match(offer.reason, /merge master \(up to abcdef1234\), then release into embed, resolve/);
});

test("conflictOffer: nothing without a conflict; the run under way when there is one", () => {
  assert.equal(conflictOffer(blorg, result(), null), null);
  assert.equal(conflictOffer(blorg, null, null), null);
  const shown = conflictOffer(blorg, null, { path: "C:/w/blorg-release-merge-20261208" });
  assert.equal(shown.label, "Show the merge in Orca");
  assert.equal(shown.enabled, true);
});

test("conflictOffer: a follow conflict merges release into embed only", () => {
  const offer = conflictOffer(blorg, result({ conflict: conflictOf(blorg, true, "fedcba9876543210", now) }), null);
  assert.match(offer.reason, /merge release \(up to fedcba9876\), resolve/);
});

test("conflictStill: kept while its merge has commits waiting, dropped once they are merged", () => {
  const c = conflictOf(blorg, false, "abc", now);
  assert.equal(conflictStill(c, result()), c);
  const none = result();
  none.report[0].pendingChangeCount = 0;
  assert.equal(conflictStill(c, none), null);
  assert.equal(conflictStill(c, result({ error: "boom", report: null })), c, "a failed check says nothing about the branches");
  assert.equal(conflictStill(null, result()), null);
  const f = conflictOf(blorg, true, "def", now);
  assert.equal(conflictStill(f, result({ report: [entry, follow([ghCommit("1", "x")])] })), f);
  assert.equal(conflictStill(f, result({ report: [entry, follow([])] })), null);
});

test("conflictBrief: merges the checked commit, keeps release's pins, asks before pushing, and goes on into embed", () => {
  const b = conflictBrief(blorg, conflictOf(blorg, false, "abcdef1234567890", now));
  assert.match(b, /merge commit abcdef1234567890 into release/);
  assert.match(b, /keep release's pin/);
  assert.match(b, /Push to origin release only on their yes/);
  assert.match(b, /5\. Then merge the release you pushed into embed/);
  assert.match(b, new RegExp(CONFLICT_DONE_FILE.replace(".", "\\.")));
  assert.doesNotMatch(conflictBrief(player, conflictOf(player, false, "abc", now)), /Then merge/);
  assert.doesNotMatch(conflictBrief(blorg, conflictOf(blorg, true, "def", now)), /Then merge/);
});

test("conflictWorktree: a target's run, not another target's", () => {
  const list = [{ path: "C:/w/blorg-release-merge-20261208", branch: "" }];
  assert.equal(conflictWorktree(list, blorg).path, list[0].path);
  assert.equal(conflictWorktree(list, player), null);
});

test("splitVersionCards: a card an earlier build carried is shipped, not 'not in yet'; a waiting card is neither", () => {
  const card = (id, state) => ({ id, summary: "[6.5] " + id, state, assignee: null, board: "6.5" });
  const { notInYet, shippedOpen } = splitVersionCards(
    [card("BL-1", "Ready For Testing"), card("BL-2", "Ready For Work"), card("BL-3", "In Progress")],
    ["BL-3"], new Set(["BL-1"]));
  assert.deepEqual(notInYet.map(c => c.id), ["BL-2"]);
  assert.deepEqual(shippedOpen, [{ id: "BL-1", summary: "[6.5] BL-1", state: "Ready For Testing", assignee: null }]);
});
