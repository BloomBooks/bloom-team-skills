// The Tools tab's Crowdin merge: Check reads what Crowdin's l10n_master branch holds (the
// merge-crowdin-translations skill's step 2, in BloomDesktop's own clone), and Start merge hands
// the run to Claude, on Opus, in an Orca worktree of its own. The run needs judgment and asks its
// questions on decider forms, which the dashboard shows under "Waiting for your answers".
//
// One run at a time has a worktree, named CROWDIN_NAME-<date>. Start uses one that is already there.
// The agent ends the run by writing its report to DONE_FILE at the worktree's root; the service
// then keeps the report and removes the worktree.

export const CROWDIN_NAME = "crowdin-merge";
export const DONE_FILE = "crowdin-merge-done.txt";
export const CROWDIN_MODEL = "opus";
export const CROWDIN_FRESH_MS = 30 * 60_000;
export const CROWDIN_SYNC_PAGE = "https://crowdin.com/project/sil-bloom/integrations/system/github";

/** The run's worktree among `orca worktree ps`'s worktrees: the one whose folder or branch is named for CROWDIN_NAME, or null. */
export function crowdinWorktree(worktrees) {
  const named = w => [w.path, w.branch].some(s => new RegExp(`(^|[\\\\/])${CROWDIN_NAME}(-|$)`).test(String(s || "").replace(/^refs\/heads\//, "")));
  return worktrees.find(w => !w.isArchived && named(w)) ?? null;
}

/** The languages that changed files are in: [{ lang, files }], from paths under DistFiles/localization/<lang>/. */
export function languagesOf(files) {
  const counts = new Map();
  for (const f of files) {
    const m = /^DistFiles\/localization\/([^/]+)\//.exec(f);
    if (m) counts.set(m[1], (counts.get(m[1]) || 0) + 1);
  }
  return [...counts].map(([lang, n]) => ({ lang, files: n })).sort((a, b) => a.lang.localeCompare(b.lang));
}

/** The changed files that are not translations (the skill's step 2): anything outside
 * DistFiles/localization/, and the English files in it. */
export function strayFiles(files) {
  return files.filter(f => !f.startsWith("DistFiles/localization/") || /^DistFiles\/localization\/(en\/|[^/]+\/ReadMe-en\.xlf$)/.test(f));
}

/** The commits that are not Crowdin's "New translations" ones, from `git log --format='%an | %s'` lines. */
export function strayCommits(lines) {
  return lines.filter(l => l && !l.includes("| New translations "));
}

/**
 * The Start merge button, as { label, enabled, reason }. `check` is the last Check's result
 * ({ at, error, pr, commits, strays }); `run` is the run's worktree when one exists.
 */
export function crowdinStartOffer(check, run, now = Date.now()) {
  if (run) return { label: "Show the run in Orca", enabled: true, reason: "A merge is under way in " + run.path + "; switch Orca to its Claude session" };
  const label = "Start merge";
  if (!check?.at) return { label, enabled: false, reason: "Check first" };
  if (check.error) return { label, enabled: false, reason: "The check failed" };
  if (!check.pr || !check.commits) return { label, enabled: false, reason: "Crowdin has no translations waiting" };
  if (now - check.at > CROWDIN_FRESH_MS) return { label, enabled: false, reason: "This check is more than 30 minutes old; check again first" };
  if (check.strays.commits.length || check.strays.files.length) return { label, enabled: true, reason: "l10n_master holds more than translations; Claude will put that to you on a decider form first" };
  return { label, enabled: true, reason: `Opens a ${CROWDIN_NAME} worktree from master and starts Claude (Opus) on merge-crowdin-translations` };
}

/** Claude's first message in the run's worktree. */
export function crowdinBrief() {
  return [
    "/merge-crowdin-translations",
    `This run was started from the dashboard's Tools tab, where the developer confirmed that they paused Crowdin's sync, so step 1 is done: go on from step 2. This worktree was made for it from origin/master: it is the clean worktree the skill asks for, so work here and don't make another, and don't remove this one.`,
    `When the run is over, finished or stopped for any reason, write your step 8 report to a file named ${DONE_FILE} at this worktree's root: first line DONE or STOPPED, then the report. The dashboard shows that report, reminds the developer to resume Crowdin's sync, and removes this worktree, so do the step 8 cleanup of anything outside it yourself.`,
  ].join("\n\n");
}

/** The report the agent wrote to DONE_FILE: { status: "done" | "stopped", report }. */
export function parseDone(text) {
  const [first, ...rest] = String(text).replace(/^﻿/, "").split(/\r?\n/);
  return { status: /^\s*DONE\b/i.test(first) ? "done" : "stopped", report: rest.join("\n").trim() || first.trim() };
}
