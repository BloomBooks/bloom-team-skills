import test from "node:test";
import assert from "node:assert/strict";
import { mergeOffer, followOffer, readinessTarget, MERGE_FRESH_MS } from "./readiness.mjs";
import { followEntry } from "../../release-readiness/readiness.mjs";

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
