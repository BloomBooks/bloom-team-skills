// While a merge or rebase that stopped on conflicts is under way in the service's code folder, its
// files hold conflict markers until someone settles or aborts it. A restart onto those files, or a
// page that reloads onto them, breaks the dashboard (a board.html that throws "Unexpected token
// '<<'" leaves the page black). So what a changed file sets off waits until the merge or rebase ends.

import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readJsonFile } from "./env.mjs";

const execFileP = promisify(execFile);

// The files that git keeps in its folder (`git rev-parse --absolute-git-dir`) for as long as a merge
// or rebase that stopped is under way.
const MARKERS = ["MERGE_HEAD", "rebase-merge", "rebase-apply"];
export const mergeUnderWay = gitDir => !!gitDir && MARKERS.some(f => fs.existsSync(path.join(gitDir, f)));

// Returns `whenSettled(fn)`, which calls `fn` once the files have stopped changing for `delay` ms
// and `underWay()` is false, checking again every `delay` ms while it is true: git writes a
// conflicting merge's files before it writes MERGE_HEAD, so the check comes after the delay. A
// function passed again before it runs runs once. `onWait` is told when a function first waits
// for a merge, and `onEnd` when the functions that waited run.
export function makeSettler({ underWay, delay = 1500, onWait = () => {}, onEnd = () => {}, timers = { setTimeout, clearTimeout } }) {
  const pending = new Map();
  let waiting = false;
  function whenSettled(fn) {
    timers.clearTimeout(pending.get(fn));
    pending.set(fn, timers.setTimeout(() => {
      if (underWay()) {
        if (!waiting) { waiting = true; onWait(); }
        return whenSettled(fn);
      }
      pending.delete(fn);
      if (waiting) { waiting = false; onEnd(); }
      fn();
    }, delay));
  }
  return whenSettled;
}

// The last day's update of the bloom-team-skills clone, when merging main into its branch
// conflicted (update-team-skills/auto-update.mjs records it in `stampFile`) and the clone is still
// at the commit `head` (a full or short sha) where it conflicted, as { day, problem }; otherwise
// null. Once the developer merges or checks out something else, the problem is theirs no longer.
export function readUpdateProblem(stampFile, head) {
  const stamp = readJsonFile(stampFile);
  if (!stamp?.problem || !head || !String(stamp.head || "").startsWith(head)) return null;
  return { day: String(stamp.day), problem: String(stamp.problem) };
}

// readUpdateProblem with the HEAD that the clone at `repoDir` has now.
export async function updateProblemNow(stampFile, repoDir) {
  const head = await execFileP("git", ["-C", repoDir, "rev-parse", "HEAD"], { windowsHide: true }).then(r => r.stdout.trim(), () => "");
  return readUpdateProblem(stampFile, head);
}
