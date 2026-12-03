// What the Tools tab's agent runs (Crowdin merge, merge up the version chain) share: each run
// works in an Orca worktree of its own, named for its tool, and ends by writing a report to a file
// at the worktree's root. The service then keeps the report and removes the worktree.

/** The worktree among Orca's whose folder or branch is named `name`, or `name`-something, or null. Case is ignored. */
export function namedWorktree(worktrees, name) {
  const re = new RegExp(`(^|[\\\\/])${name.replace(/[.]/g, "\\.")}(-|$)`, "i");
  return worktrees.find(w => !w.isArchived && [w.path, w.branch].some(s => re.test(String(s || "").replace(/^refs\/heads\//, "")))) ?? null;
}

/** The report an agent wrote at the end of its run: first line DONE or STOPPED, then the report. Returns { status: "done" | "stopped", report }. */
export function parseDone(text) {
  const [first, ...rest] = String(text).replace(/^﻿/, "").split(/\r?\n/);
  return { status: /^\s*DONE\b/i.test(first) ? "done" : "stopped", report: rest.join("\n").trim() || first.trim() };
}

/** The part of a run's brief that says how to end it, for a report file named `file`. */
export function doneInstructions(file) {
  return `When the run is over, finished or stopped for any reason, write your report to a file named ${file} at this worktree's root: first line DONE or STOPPED, then the report. The dashboard shows that report and removes this worktree, so clean up anything outside it yourself, and don't remove this worktree.`;
}
