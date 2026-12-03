import test from "node:test";
import assert from "node:assert/strict";
import { mergeOffer, readinessTarget, MERGE_FRESH_MS } from "./readiness.mjs";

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

test("readinessTarget: an unknown key throws", () => {
  assert.throws(() => readinessTarget("nope"), /not a release readiness target/);
});
