// The Tools tab's harvester update: the harvester runs Bloom Desktop built from one of two branches
// of BloomBooks/BloomDesktop, and each is brought up to date by merging master or a VersionX.Y
// branch into it, never the other harvester branch. The branch to merge is the master or VersionX.Y
// that the newest such merge in the branch's history took ("Merge master into
// harvester-development"), so it follows whatever the team last chose. A merge of one harvester
// branch into the other brings that merge's history along, so production's history also shows which
// branch development took when production last took development.
//
// Check reads that branch and the commits it would bring; Merge merges exactly the commit that the
// check read, so nothing newer goes out unchecked.

export const HARVESTER_REPO = "BloomBooks/BloomDesktop";
export const HARVESTER_TARGETS = [
  { key: "development", name: "Development harvester", branch: "harvester-development" },
  { key: "production", name: "Production harvester", branch: "harvester-production" },
];
export const HARVESTER_FRESH_MS = 30 * 60_000;

export const harvesterTarget = key => {
  const t = HARVESTER_TARGETS.find(x => x.key === key);
  if (!t) throw new Error(`not a harvester: ${key}`);
  return t;
};

/**
 * The master or VersionX.Y branch that the newest merge into a harvester branch took, from a
 * harvester branch's commit messages newest first: the dashboard's "Merge master into
 * harvester-development", and git's own "Merge branch 'Version6.5' into …" or "Merge remote-tracking
 * branch 'origin/master' into …". Merges of anything else (pull requests, the other harvester
 * branch) are not counted. Null when none of the messages is such a merge.
 */
export function lastSource(messages) {
  const into = /^Merge (?:remote-tracking branch |branch )?'?(?:origin\/)?(master|Version\d+\.\d+)'? into '?harvester-(?:development|production)'?\s*$/;
  for (const message of messages) {
    const m = into.exec(message.split("\n")[0].trim());
    if (m) return m[1];
  }
  return null;
}

/**
 * The Merge button for a harvester's last check, as { label, enabled, reason }, or null when the
 * check failed or found nothing to merge. `result` is { at, source, sourceSha, ahead, error,
 * merged, running }.
 */
export function harvesterMergeOffer(target, result, now = Date.now()) {
  if (!result?.sourceSha || result.error || !result.ahead) return null;
  const label = `Merge ${result.source} into ${target.branch}`;
  if (result.running) return { label, enabled: false, reason: "The check is running again" };
  if (result.merged) return { label, enabled: false, reason: `Merged at ${new Date(result.merged.at).toLocaleTimeString()}; check again to see what is left` };
  if (now - result.at > HARVESTER_FRESH_MS) return { label, enabled: false, reason: "This check is more than 30 minutes old; check again first" };
  return { label, enabled: true, reason: `Merges ${result.ahead} ${result.ahead === 1 ? "commit" : "commits"} of ${result.source} (up to ${result.sourceSha.slice(0, 10)}) into ${target.branch}` };
}
