import test from "node:test";
import assert from "node:assert/strict";
import { lastSource, harvesterMergeOffer, harvesterTarget, HARVESTER_FRESH_MS } from "./harvester.mjs";

test("lastSource: the branch of the newest merge into a harvester branch, skipping PR merges", () => {
  const messages = [
    "Merge pull request #8885 from BloomBooks/TC-268-libreoffice-paste\n\nmore",
    "Merge master into harvester-development",
    "Merge Version6.5 into harvester-development",
  ];
  assert.equal(lastSource(messages), "master");
});

test("lastSource: reads git's own merge messages too", () => {
  assert.equal(lastSource(["Merge branch 'Version6.5' into harvester-development"]), "Version6.5");
  assert.equal(lastSource(["Merge remote-tracking branch 'origin/master' into harvester-production"]), "master");
});

test("lastSource: only master or a version branch, never the other harvester branch", () => {
  // production's history, as of a merge of development into production
  const production = ["Merge harvester-development into harvester-production", "Merge Version6.5 into harvester-development", "Merge master into harvester-development"];
  assert.equal(lastSource(production), "Version6.5");
  assert.equal(lastSource(["Merge harvester-development into harvester-production", "Merge some-feature into harvester-development"]), null);
  assert.equal(lastSource(["Merge master into release"]), null);
});

const dev = harvesterTarget("development");
const now = 1_000_000_000;
const result = more => ({ at: now - 60_000, source: "master", sourceSha: "abcdef1234567890", ahead: 4, error: "", merged: null, running: false, ...more });

test("harvesterMergeOffer: offers the merge of the checked commit", () => {
  const offer = harvesterMergeOffer(dev, result(), now);
  assert.equal(offer.enabled, true);
  assert.equal(offer.label, "Merge master into harvester-development");
  assert.match(offer.reason, /4 commits of master \(up to abcdef1234\)/);
});

test("harvesterMergeOffer: disabled while checking again, after merging, or when the check is stale", () => {
  assert.equal(harvesterMergeOffer(dev, result({ running: true }), now).enabled, false);
  assert.match(harvesterMergeOffer(dev, result({ merged: { at: now } }), now).reason, /^Merged at/);
  assert.match(harvesterMergeOffer(dev, result({ at: now - HARVESTER_FRESH_MS - 1 }), now).reason, /check again first/);
});

test("harvesterMergeOffer: no button when nothing waits or the check failed", () => {
  assert.equal(harvesterMergeOffer(dev, result({ ahead: 0 }), now), null);
  assert.equal(harvesterMergeOffer(dev, result({ error: "boom" }), now), null);
  assert.equal(harvesterMergeOffer(dev, null, now), null);
});
