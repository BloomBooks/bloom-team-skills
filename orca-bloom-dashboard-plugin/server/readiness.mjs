// The Tools tab's release readiness: what release-readiness/readiness.mjs says about each product's
// next release, and whether the dashboard offers the merge that publishes it.
//
// Bloom Library and bloom-player publish by merging master into release, so their results come with
// a Merge button. Bloom Desktop publishes from TeamCity, so its results have none.

export const READINESS_TARGETS = [
  { key: "desktop", name: "Bloom Desktop", arg: null },
  // Bloom Library's embed branch (the embeddable build) follows release: each release merge is
  // followed by a merge of release into embed.
  { key: "blorg", name: "Bloom Library", arg: "blorg", repo: "BloomBooks/BloomLibrary2", from: "master", to: "release", then: "embed" },
  { key: "b-p", name: "bloom-player", arg: "b-p", repo: "BloomBooks/bloom-player", from: "master", to: "release" },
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
  const n = entry.pendingChangeCount;
  return { label, enabled: true, reason: `Merges ${n} ${n === 1 ? "commit" : "commits"} of ${target.to} (up to ${entry.headSha.slice(0, 10)}) that ${target.then} lacks into ${target.then}` };
}
