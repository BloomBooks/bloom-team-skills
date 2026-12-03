import { test } from "node:test";
import assert from "node:assert/strict";
import { liveVersions, chainSteps, mergeUpOffer, mergeUpWorktree } from "./version-chain.mjs";

test("liveVersions: the versions of the live Publish configs, oldest first, each once", () => {
  const types = [
    { name: "Bloom 6.5 Beta Publish", projectId: "Bloom_Publish" },
    { name: "Bloom 6.10 Beta Publish", projectId: "Bloom_Publish" },
    { name: "Bloom 6.4 Release Publish", projectId: "Bloom_Publish" },
    { name: "Bloom 6.5 Release Publish", projectId: "Bloom_Publish" },
    { name: "Bloom 6.3 Release Publish", projectId: "Bloom_Publish_Old" },
    { name: "Bloom Alpha Publish", projectId: "Bloom_Publish" },
  ];
  assert.deepEqual(liveVersions(types), ["6.4", "6.5", "6.10"]);
});

test("chainSteps: each version into the next, the newest into master", () => {
  assert.deepEqual(chainSteps(["6.4", "6.5"]).map(s => `${s.lower}>${s.upper}`), ["Version6.4>Version6.5", "Version6.5>master"]);
  assert.deepEqual(chainSteps([]), []);
});

const steps = (a, b) => [{ lower: "Version6.4", upper: "Version6.5", ahead: a }, { lower: "Version6.5", upper: "master", ahead: b }];

test("mergeUpOffer: offered where commits wait and nothing waits below", () => {
  const offer = mergeUpOffer(steps(0, 5), 1, null);
  assert.equal(offer.label, "Merge up");
  assert.equal(offer.enabled, true);
  assert.equal(mergeUpOffer(steps(0, 5), 0, null), null);
});

test("mergeUpOffer: a step waits while the step below has commits waiting", () => {
  const offer = mergeUpOffer(steps(2, 5), 1, null);
  assert.equal(offer.enabled, false);
  assert.match(offer.reason, /^Merge Version6.4 into Version6.5 first/);
  assert.equal(mergeUpOffer(steps(2, 5), 0, null).enabled, true);
});

test("mergeUpOffer: a run under way is shown, not started again; a failed read offers nothing", () => {
  assert.equal(mergeUpOffer(steps(0, 5), 1, { path: "C:/w/merge-up-Version6.5-master-1" }).label, "Show the run in Orca");
  assert.equal(mergeUpOffer([{ lower: "Version6.5", upper: "master", ahead: 3, error: "x" }], 0, null), null);
});

test("mergeUpWorktree: a step's worktree, not another step's", () => {
  const list = [{ path: "C:/w/merge-up-Version6.4-Version6.5-20261203", branch: "" }];
  assert.equal(mergeUpWorktree(list, chainSteps(["6.4", "6.5"])[0]).path, list[0].path);
  assert.equal(mergeUpWorktree(list, chainSteps(["6.4", "6.5"])[1]), null);
});
