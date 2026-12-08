// The Tools tab's release readiness: what release-readiness/readiness.mjs says about each product's
// next release, and whether the dashboard offers the merge that publishes it.
//
// Bloom Library, bloom-player and Bloom Reader publish by merging master into release, so their
// results come with a Merge button, which asks GitHub to do the merge. Bloom Desktop publishes from
// TeamCity, so its results have none. A merge that GitHub refuses because the branches conflict
// offers "Merge in Orca" instead, which hands the merge to Claude in a worktree of its own
// (agent-run.mjs): it resolves the conflicts, checks the result and pushes only on the developer's yes.

import { namedWorktree, doneInstructions } from "./agent-run.mjs";

export const CONFLICT_MODEL = "opus";
export const CONFLICT_DONE_FILE = "release-merge-done.txt";

export const READINESS_TARGETS = [
  { key: "desktop", name: "Bloom Desktop", arg: null },
  // Bloom Library's embed branch (the embeddable build) follows release: each release merge is
  // followed by a merge of release into embed.
  { key: "blorg", name: "Bloom Library", arg: "blorg", repo: "BloomBooks/BloomLibrary2", from: "master", to: "release", then: "embed" },
  { key: "b-p", name: "bloom-player", arg: "b-p", repo: "BloomBooks/bloom-player", from: "master", to: "release" },
  { key: "br", name: "Bloom Reader", arg: "br", repo: "BloomBooks/BloomReader", from: "master", to: "release" },
];
// A check older than this has to be run again before its merge is offered, because commits that
// came to master since then would go out without having been looked at.
export const MERGE_FRESH_MS = 30 * 60_000;

export const readinessTarget = key => {
  const t = READINESS_TARGETS.find(x => x.key === key);
  if (!t) throw new Error(`not a release readiness target: ${key}`);
  return t;
};

/**
 * The Merge button for a target's last check, as { label, enabled, reason }, or null when the
 * target has no merge, or the check failed, or nothing waits on `from`.
 * `result` is { at, report, fromSha, error, merged }: `fromSha` is the head of `from` read just before
 * the check, which is what the merge publishes, so a commit that came later never goes out unchecked.
 */
export function mergeOffer(target, result, now = Date.now()) {
  if (!target.repo || !result?.report || result.error || !result.fromSha) return null;
  const entry = result.report[0];
  if (!entry.pendingChangeCount) return null;
  const label = `Merge ${target.from} into ${target.to}` + (target.then ? `, then ${target.to} into ${target.then}` : "");
  if (result.running) return { label, enabled: false, reason: "The check is running again" };
  if (result.merged) return { label, enabled: false, reason: `Merged at ${new Date(result.merged.at).toLocaleTimeString()}; run the check again to see what is left` };
  if (result.conflict) return { label, enabled: false, reason: `GitHub could not merge ${result.conflict.lower} into ${result.conflict.upper}, because they conflict; use Merge in Orca` };
  const held = entry.holdingUp.length;
  if (held) return { label, enabled: false, reason: `${held} ${held === 1 ? "card holds" : "cards hold"} this release up` };
  if (now - result.at > MERGE_FRESH_MS) return { label, enabled: false, reason: "This check is more than 30 minutes old; run it again first" };
  return { label, enabled: true, reason: `Publishes ${entry.pendingChangeCount} ${entry.pendingChangeCount === 1 ? "commit" : "commits"} of ${target.from} (up to ${result.fromSha.slice(0, 10)}) by merging them into ${target.to}` + (target.then ? `, then merges ${target.to} into ${target.then}` : "") };
}

/** The report's entry for `then` (readiness.mjs's channel "follow"): the commits of `to` that `then` lacks. */
export const followEntryOf = result => result?.report?.find(e => e.channel === "follow") ?? null;

/**
 * The button that merges `to` into `then` when the last check found commits of `to` missing from
 * `then`, as { label, enabled, reason }, or null when there is nothing to merge. Nothing holds it
 * up, because those commits are already released; it merges the head of `to` that the check read.
 */
export function followOffer(target, result) {
  const entry = followEntryOf(result);
  if (!target.then || result.error || !entry?.pendingChangeCount) return null;
  const label = `Merge ${target.to} into ${target.then}`;
  if (result.running) return { label, enabled: false, reason: "The check is running again" };
  if (result.merged || result.followMerged) return { label, enabled: false, reason: "Merged; run the check again to see what is left" };
  if (result.conflict) return { label, enabled: false, reason: `GitHub could not merge ${result.conflict.lower} into ${result.conflict.upper}, because they conflict; use Merge in Orca` };
  const n = entry.pendingChangeCount;
  return { label, enabled: true, reason: `Merges ${n} ${n === 1 ? "commit" : "commits"} of ${target.to} (up to ${entry.headSha.slice(0, 10)}) that ${target.then} lacks into ${target.then}` };
}

/** Whether a failed `gh api .../merges` call was GitHub refusing the merge because the branches conflict. */
export const isMergeConflict = e => /Merge conflict|HTTP 409/i.test(String(e?.stderr || "") + String(e?.message || ""));

/**
 * What a merge that GitHub refused records on the check: the branch that would not merge (`lower`),
 * the one it would not merge into (`upper`), and the commit of `lower` to merge (`head`): for the
 * release merge, the head of `from` that the check read, so nothing newer goes out unchecked.
 * `follow` is true when `upper` is the target's `then`.
 */
export function conflictOf(target, follow, head, now = Date.now()) {
  return follow ? { lower: target.to, upper: target.then, head, follow, at: now } : { lower: target.from, upper: target.to, head, follow, at: now };
}

/**
 * The conflict that a new check (`result`) keeps from the last one: `conflict` while the merge it
 * names still has commits waiting in the new check, otherwise null. A failed check keeps it, since
 * it says nothing about the branches.
 */
export function conflictStill(conflict, result) {
  if (!conflict) return null;
  if (result.error || !result.report) return conflict;
  const entry = conflict.follow ? followEntryOf(result) : result.report[0];
  return entry?.pendingChangeCount ? conflict : null;
}

/** The worktree name of a target's conflicted-merge run. */
export const conflictRunName = target => `${target.key}-release-merge`;

/** The run's worktree of `target` among Orca's worktrees, or null. */
export const conflictWorktree = (worktrees, target) => namedWorktree(worktrees, conflictRunName(target));

/**
 * The Merge in Orca button, as { label, enabled, reason }, or null: shown while a run is under way
 * (`run` is its worktree), and after GitHub refused a merge because the branches conflict.
 */
export function conflictOffer(target, result, run) {
  if (run) return { label: "Show the merge in Orca", enabled: true, reason: `The ${target.name} merge is under way in ${run.path}; switch Orca to its Claude session` };
  const c = result?.conflict;
  if (!c) return null;
  const then = !c.follow && target.then ? `, then ${target.to} into ${target.then}` : "";
  return { label: "Merge in Orca", enabled: true, reason: `GitHub could not merge ${c.lower} into ${c.upper}, because they conflict. Makes a ${conflictRunName(target)} worktree from ${c.upper} and starts Claude (Opus) to merge ${c.lower} (up to ${c.head.slice(0, 10)})${then}, resolve the conflicts, check the result and ask you before pushing` };
}

/** Claude's first message in a target's conflicted-merge worktree, for the conflict `c` (conflictOf). */
export function conflictBrief(target, c) {
  const { lower, upper, head } = c;
  const steps = [
    `Merge ${lower} into ${upper} in ${target.repo} (${target.name}), and push it to ${upper} once the developer approves. GitHub refused this merge because the branches conflict. This run was started from the dashboard's Tools tab (Release readiness, ${target.name}), and this worktree was made for it from origin/${upper}: work here and don't make another.`,
    `1. Fetch origin and merge commit ${head} into ${upper} with the message "Merge ${lower} into ${upper}". That commit is the head of ${lower} that the dashboard's readiness check looked at; don't merge anything newer of ${lower}, because nobody has checked it for cards that would hold the release up.`,
    `2. Resolve the conflicts. ${upper} is a release branch: where it pins an exact version of one of the team's own packages (bloom-player and the like) and ${lower} floats it (such as "alpha"), keep ${upper}'s pin. Take everything else from ${lower}. A lockfile that conflicts is not merged by hand: resolve package.json first, then regenerate the lockfile with the repo's own package manager (see its AGENTS.md or README; never a different one). Any conflict whose resolution takes judgment goes to the developer.`,
    `3. Check the result the way the repo's AGENTS.md or README says to check a change: install the dependencies, then run its typecheck, lint and unit tests where it has them. Not end-to-end tests. If something can't be built on this machine, say so rather than skip it silently.`,
    `4. Put one decider form to the developer (decider skill) with: what the merge brings to ${upper}, each conflict and how you resolved it, and the check results. Push to origin ${upper} only on their yes. If ${upper} moved since you merged, fetch, merge again, check again and ask again.`,
  ];
  if (!c.follow && target.then) {
    steps.push(`5. Then merge the ${upper} you pushed into ${target.then} (the message "Merge ${upper} into ${target.then}"), the same way: resolve, check, ask, and push to origin ${target.then} only on the developer's yes. ${target.then} must take every commit of ${upper}.`);
  }
  steps.push(doneInstructions(CONFLICT_DONE_FILE) + " Say in the report what was pushed (or why nothing was), the conflicts and how you resolved them, and the check results.");
  return steps.join("\n\n");
}
