import { test } from "node:test";
import assert from "node:assert/strict";
import { crowdinWorktree, languagesOf, strayFiles, strayCommits, crowdinStartOffer, parseDone, CROWDIN_FRESH_MS } from "./crowdin.mjs";

test("crowdinWorktree: finds the run's worktree by folder or branch, not others", () => {
  const list = [
    { path: "C:/dev/_worktrees/BloomDesktop/BL-1-crowdin-mergey", branch: "refs/heads/BL-1-crowdin-mergey" },
    { path: "C:/dev/_worktrees/BloomDesktop/x", branch: "refs/heads/AndrewPolk/crowdin-merge-20261203" },
  ];
  assert.equal(crowdinWorktree(list).path, "C:/dev/_worktrees/BloomDesktop/x");
  assert.equal(crowdinWorktree([{ path: "C:\\w\\crowdin-merge-20261203", branch: "" }]).path, "C:\\w\\crowdin-merge-20261203");
  assert.equal(crowdinWorktree([{ path: "C:/w/crowdin-merge-1", isArchived: true }]), null);
  assert.equal(crowdinWorktree([list[0]]), null);
});

test("languagesOf: counts changed files per language folder", () => {
  const files = ["DistFiles/localization/fr/Bloom.xlf", "DistFiles/localization/fr/Palaso.xlf", "DistFiles/localization/ne/Bloom.xlf", "src/x.cs"];
  assert.deepEqual(languagesOf(files), [{ lang: "fr", files: 2 }, { lang: "ne", files: 1 }]);
});

test("strayFiles and strayCommits: what is not a translation", () => {
  const files = ["DistFiles/localization/fr/Bloom.xlf", "DistFiles/localization/en/Bloom.xlf", "DistFiles/localization/fr/ReadMe-en.xlf", "crowdin.yml"];
  assert.deepEqual(strayFiles(files), ["DistFiles/localization/en/Bloom.xlf", "DistFiles/localization/fr/ReadMe-en.xlf", "crowdin.yml"]);
  assert.deepEqual(strayCommits(["Crowdin Bot | New translations bloom.xlf (French)", "Crowdin Bot | Update Crowdin configuration file", ""]), ["Crowdin Bot | Update Crowdin configuration file"]);
});

const now = 1_000_000_000;
const check = more => ({ at: now - 60_000, error: "", pr: { number: 1 }, commits: 40, strays: { commits: [], files: [] }, ...more });

test("crowdinStartOffer: starts after a fresh, clean check", () => {
  const offer = crowdinStartOffer(check(), null, now);
  assert.equal(offer.label, "Start merge");
  assert.equal(offer.enabled, true);
});

test("crowdinStartOffer: a run already under way is opened, not started again", () => {
  const offer = crowdinStartOffer(null, { path: "C:/w/crowdin-merge-1" }, now);
  assert.equal(offer.label, "Show the run in Orca");
  assert.equal(offer.enabled, true);
});

test("crowdinStartOffer: no start without a fresh check that found translations", () => {
  assert.equal(crowdinStartOffer(null, null, now).reason, "Check first");
  assert.equal(crowdinStartOffer(check({ error: "x" }), null, now).enabled, false);
  assert.equal(crowdinStartOffer(check({ pr: null }), null, now).reason, "Crowdin has no translations waiting");
  assert.equal(crowdinStartOffer(check({ commits: 0 }), null, now).enabled, false);
  assert.match(crowdinStartOffer(check({ at: now - CROWDIN_FRESH_MS - 1 }), null, now).reason, /check again first/);
});

test("crowdinStartOffer: stray changes still start, so Claude can raise them", () => {
  const offer = crowdinStartOffer(check({ strays: { commits: ["x"], files: [] } }), null, now);
  assert.equal(offer.enabled, true);
  assert.match(offer.reason, /more than translations/);
});

test("parseDone: reads the status line and the report", () => {
  assert.deepEqual(parseDone("\uFEFFDONE\r\nPushed abc to master.\nPicked onto Version6.5."), { status: "done", report: "Pushed abc to master.\nPicked onto Version6.5." });
  assert.equal(parseDone("STOPPED\nl10n_master moved").status, "stopped");
  assert.equal(parseDone("something odd").status, "stopped");
});
