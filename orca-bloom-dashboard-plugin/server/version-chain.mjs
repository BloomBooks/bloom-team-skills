// The Tools tab's "Merge up BloomDesktop's version chain", for BloomDesktop only: commits on a live
// VersionX.Y branch must reach every newer live version branch and then master, by merging each
// branch into the next one up. The live versions are those of TeamCity's Beta Publish and Release
// Publish configs that are not paused, so a version drops out once its configs are paused.
//
// Each step of the chain (e.g. Version6.4 into Version6.5, Version6.5 into master) is read with one
// GitHub compare in the service. A step with commits waiting offers Merge up, which hands the merge
// to Claude, on Opus, in an Orca worktree of its own (agent-run.mjs): it merges everything, builds
// and tests, asks the developer on a decider form, and pushes straight to the upper branch only on
// their yes. Merging everything is the norm; a commit is held back (by a null merge or by reverting
// it on the upper branch) only in the rare case that a code comment or commit message says it must not
// come up.

import { namedWorktree, doneInstructions } from "./agent-run.mjs";

export const CHAIN_REPO = "BloomBooks/BloomDesktop";
export const CHAIN_MODEL = "opus";
export const MERGE_UP_DONE_FILE = "merge-up-done.txt";
export const PUBLISH_PROJECT = "Bloom_Publish";

/** The live versions, oldest first ("6.4", "6.5"), from TeamCity build configs ({ name, projectId }) of the Publish project. */
export function liveVersions(buildTypes) {
  const versions = new Set();
  for (const b of buildTypes) {
    const m = b.projectId === PUBLISH_PROJECT && /^Bloom (\d+\.\d+) (Beta|Release) Publish$/.exec(b.name);
    if (m) versions.add(m[1]);
  }
  return [...versions].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

/** The steps of the chain, oldest first: each live version branch into the next one up, the newest into master. */
export function chainSteps(versions) {
  const branches = [...versions.map(v => "Version" + v), "master"];
  return branches.slice(0, -1).map((lower, i) => ({ key: `${lower}-${branches[i + 1]}`, lower, upper: branches[i + 1] }));
}

/** The worktree name of a step's run. */
export const mergeUpName = step => `merge-up-${step.lower}-${step.upper}`;

/** The run's worktree of `step` among Orca's worktrees, or null. */
export const mergeUpWorktree = (worktrees, step) => namedWorktree(worktrees, mergeUpName(step));

/**
 * The Merge up button of step `i` of `steps` ({ lower, upper, ahead, error }), as { label,
 * enabled, reason }, or null when nothing waits. `run` is the step's worktree when one exists.
 * The chain goes up oldest first, so a step waits while the step below it has commits waiting:
 * merging those first brings them along.
 */
export function mergeUpOffer(steps, i, run) {
  const step = steps[i];
  if (run) return { label: "Show the run in Orca", enabled: true, reason: `Merging ${step.lower} into ${step.upper} is under way in ${run.path}; switch Orca to its Claude session` };
  if (step.error || !step.ahead) return null;
  const label = "Merge up";
  const below = steps[i - 1];
  if (below?.ahead) return { label, enabled: false, reason: `Merge ${below.lower} into ${below.upper} first, so its commits come up with this merge` };
  return { label, enabled: true, reason: `Makes a ${mergeUpName(step)} worktree from ${step.upper} and starts Claude (Opus) to merge ${step.lower} into it, check it and ask you before pushing` };
}

/** Claude's first message in a step's worktree. */
export function mergeUpBrief(step) {
  return [
    `Merge ${step.lower} into ${step.upper} in ${CHAIN_REPO}, and push it straight to ${step.upper} once the developer approves. This run was started from the dashboard's Tools tab ("Merge up BloomDesktop's version chain"), and this worktree was made for it from origin/${step.upper}: work here and don't make another.`,
    `1. Fetch origin, and list the commits on origin/${step.lower} that origin/${step.upper} lacks. Note which already have the same change on ${step.upper} (a cherry-pick, such as a Crowdin translations commit).`,
    `2. Merge origin/${step.lower} into ${step.upper} locally with the message "Merge ${step.lower} into ${step.upper}". Merging everything is the norm. The exceptions are rare, and they are written down: a commit message, or a code comment in the changed code, says that the change is only for ${step.lower} or must not come up to ${step.upper}. Only for a commit like that, propose holding it back (a null merge, git merge -s ours with the message "Null-Merge ${step.lower} into ${step.upper}", when nothing waiting should come up; otherwise merging and reverting that commit's change on ${step.upper}), quoting the comment or message that says so. Don't hold anything back on your own judgment. Resolve conflicts; any conflict whose resolution takes judgment goes to the developer.`,
    `3. Verify: build the C# (build/agent-dotnet.sh) and run the test projects that the merged changes touch; when front-end files changed, run pnpm typecheck and pnpm test in src/BloomBrowserUI. Not the whole suite.`,
    `4. Put one decider form to the developer (decider skill) with: what the merge brings up, the conflicts and how you resolved them, any commit you propose holding back with the comment or message that says so, and the build and test results. Push to origin ${step.upper} only on their yes. If ${step.upper} moved since you merged, fetch, merge again, verify again and ask again.`,
    doneInstructions(MERGE_UP_DONE_FILE) + " Say in the report what was pushed (or why nothing was), the conflicts, and the test results.",
  ].join("\n\n");
}
