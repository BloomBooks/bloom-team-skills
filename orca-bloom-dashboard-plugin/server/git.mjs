// A worktree's git state, read when something says it may have changed: a file watch on the
// worktree's git folder (a commit, a checkout, a staged file), a tool call in a session there, or
// a timer while a surface shows the worktree. Each read starts four or five git processes, so
// nothing reads on a short timer.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { parseSequencePlan } from "./rows.mjs";

const execFileP = promisify(execFile);
const git = async (wt, ...args) => (await execFileP("git", ["-C", wt, ...args], { windowsHide: true, timeout: 30_000, maxBuffer: 16 << 20 })).stdout.trim();

const bases = new Map();   // worktree -> its base branch, e.g. "origin/master"
async function baseOf(wt) {
  if (!bases.has(wt)) bases.set(wt, await git(wt, "rev-parse", "--abbrev-ref", "origin/HEAD").catch(() => "origin/master"));
  return bases.get(wt);
}

const repos = new Map();   // worktree -> origin's GitHub page, e.g. "https://github.com/BloomBooks/BloomDesktop", or null
async function githubRepoOf(wt) {
  if (!repos.has(wt)) {
    const url = await git(wt, "remote", "get-url", "origin").catch(() => "");
    const m = /github\.com[:/]([^/]+)\/(.+?)(?:\.git)?\/?$/.exec(url);
    repos.set(wt, m ? `https://github.com/${m[1]}/${m[2]}` : null);
  }
  return repos.get(wt);
}

/**
 * The commits on the branch after `since`, newest first, following first parents:
 * [{ sha, subject, body, url }], where `url` is the commit's page on GitHub, or null when the
 * commit has not been pushed or origin is not on GitHub. Null when `since` is no longer in the
 * branch's history.
 */
async function commitsAfter(wt, since) {
  try { await git(wt, "merge-base", "--is-ancestor", since, "HEAD"); } catch { return null; }
  const [log, unpushed, repo] = await Promise.all([
    git(wt, "log", "--first-parent", "--format=%H%x1f%s%x1f%b%x1e", since + "..HEAD"),
    // With no upstream nothing has been pushed; the rev-list fails and every commit counts as unpushed.
    git(wt, "rev-list", "@{u}..HEAD").then(out => new Set(out.split(/\s+/).filter(Boolean))).catch(() => null),
    githubRepoOf(wt),
  ]);
  return log.split("\x1e").map(s => s.trim()).filter(Boolean).map(entry => {
    const [sha, subject, body = ""] = entry.split("\x1f");
    const pushed = unpushed && !unpushed.has(sha);
    return { sha, subject, body: body.trim(), url: pushed && repo ? `${repo}/commit/${sha}` : null };
  });
}

/**
 * The plan of a one-at-a-time PR sequence (the one-at-a-time-pr-sequence skill) that the checkout
 * holds, committed or not: the first SEQUENCE-PLAN.md that has a `## PR <n>: ...` heading, looked for
 * in each folder under docs/ (BloomDesktop's plan folders, docs/<slug>/), then in docs/ and the
 * checkout's root. { path, prs } with `path` relative to the checkout, in forward slashes, and `prs`
 * as parseSequencePlan gives them; null when there is none. Reads only the folder list of docs/ and
 * the files of that name, so it costs no git process.
 */
export async function readSequencePlan(wt) {
  const docs = await fs.promises.readdir(path.join(wt, "docs"), { withFileTypes: true }).catch(() => []);
  const candidates = [
    ...docs.filter(d => d.isDirectory()).map(d => d.name).sort().map(name => `docs/${name}/SEQUENCE-PLAN.md`),
    "docs/SEQUENCE-PLAN.md",
    "SEQUENCE-PLAN.md",
  ];
  for (const rel of candidates) {
    const text = await fs.promises.readFile(path.join(wt, rel), "utf8").catch(() => null);
    if (text == null) continue;
    const prs = parseSequencePlan(text);
    if (prs.length) return { path: rel, prs };
  }
  return null;
}

/**
 * What the row and the panel need from a checkout:
 *   head, tree, headTime   HEAD's commit, its tree, and its commit time
 *   uncommitted            tracked files with uncommitted changes (what makes preflight stale)
 *   untracked              untracked files (the panel counts them as uncommitted; preflight does not)
 *   branch, upstream       the branch and whether it has an upstream
 *   upstreamRef            the upstream's name, e.g. "origin/BL-1-x", or "" (Orca makes a new
 *                          worktree's branch track the branch it started from, often origin/master)
 *   unpushed               commits ahead of the upstream, or null with no upstream
 *   base, behind, ahead    the base branch, and commits behind and beyond it
 *   added, removed         lines added and removed since the base, or null when nothing differs
 *   commitsSince           with `since` (the commit a preflight run ended on): how many commits
 *                          follow it, or null when that commit is no longer in the branch's history
 *   commitsSinceList       those commits, as commitsAfter gives them, or null
 *   plan                   the one-at-a-time PR sequence plan in the checkout (readSequencePlan), or null
 * Throws when git cannot read the folder.
 */
export async function readGit(wt, since = null) {
  const base = await baseOf(wt);
  const [head, status, counts, commitsSinceList, plan, shortstat] = await Promise.all([
    git(wt, "log", "-1", "--format=%H %T %cI"),
    git(wt, "status", "--porcelain=v2", "--branch"),
    git(wt, "rev-list", "--left-right", "--count", `${base}...HEAD`).catch(() => ""),
    since ? commitsAfter(wt, since).catch(() => null) : null,
    readSequencePlan(wt),
    git(wt, "diff", "--shortstat", `${base}...HEAD`).catch(() => ""),
  ]);
  const commitsSince = commitsSinceList ? commitsSinceList.length : null;
  const [sha, tree, headTime] = head.split(" ");
  let uncommitted = 0, untracked = 0, branch = "", upstream = false, upstreamRef = "", unpushed = null;
  for (const line of status.split(/\r?\n/)) {
    if (line.startsWith("# branch.head ")) branch = line.slice(14);
    else if (line.startsWith("# branch.upstream ")) { upstream = true; upstreamRef = line.slice(18).trim(); }
    else if (line.startsWith("# branch.ab ")) unpushed = Number((/\+(\d+)/.exec(line) || [])[1] ?? 0);
    else if (line.startsWith("? ")) untracked++;
    else if (line && !line.startsWith("#") && !line.startsWith("! ")) uncommitted++;
  }
  const [behind, ahead] = counts ? counts.split(/\s+/).map(Number) : [null, null];
  // Lines added and removed since the base, as a PR of this branch would show them.
  const added = shortstat ? Number((/(\d+) insertion/.exec(shortstat) || [0, 0])[1]) : null;
  const removed = shortstat ? Number((/(\d+) deletion/.exec(shortstat) || [0, 0])[1]) : null;
  return { added, removed, head: sha, tree, headTime, uncommitted, untracked, branch, upstream, upstreamRef, unpushed: upstream ? unpushed ?? 0 : null, base: base.replace(/^origin\//, ""), behind, ahead, commitsSince, commitsSinceList, plan };
}

/**
 * HEAD's commit and a digest of the uncommitted changes (the diff of tracked files, and the name,
 * size and time of last change of each untracked file that git does not ignore), to tell whether
 * the checkout's code changed: { head, changes }.
 */
export async function checkoutNow(wt) {
  const [head, diff, status] = await Promise.all([
    git(wt, "rev-parse", "HEAD"),
    git(wt, "diff", "HEAD", "--binary"),
    git(wt, "status", "--porcelain=v1", "-uall", "-z"),
  ]);
  const hash = crypto.createHash("sha1").update(diff).update("\0").update(status);
  // An untracked file is a "?? <name>" entry of the status.
  const untracked = status.split("\0").filter(e => e.startsWith("?? ")).map(e => e.slice(3));
  const stats = await Promise.all(untracked.map(name => fs.promises.stat(path.join(wt, name)).catch(() => null)));
  untracked.forEach((name, i) => hash.update(`\0${name}\0${stats[i]?.size}\0${stats[i]?.mtimeMs}`));
  return { head, changes: hash.digest("hex") };
}

/** Whether two checkoutNow readings are of the same code; a reading that is missing is never the same. */
export const unchanged = (before, after) => !!before && !!after && before.head === after.head && before.changes === after.changes;

/**
 * Watches the git folders of the given worktrees and calls onChange(worktree) a second after one
 * changes. `set(paths)` replaces the watched set; `close()` stops everything.
 */
export function gitWatcher(onChange) {
  const watched = new Map();   // worktree -> { watcher, timer }
  const stop = wt => { const w = watched.get(wt); if (!w) return; clearTimeout(w.timer); try { w.watcher.close(); } catch {} watched.delete(wt); };
  async function start(wt) {
    watched.set(wt, { watcher: null, timer: null });
    try {
      const dir = await git(wt, "rev-parse", "--absolute-git-dir");
      const entry = watched.get(wt);
      if (!entry) return;
      entry.watcher = fs.watch(dir, { persistent: false }, (event, file) => {
        // Git writes lock files and FETCH_HEAD constantly; these say the checkout itself moved.
        if (file && !/^(HEAD|index|ORIG_HEAD|MERGE_HEAD|REBASE_HEAD)$/.test(String(file))) return;
        clearTimeout(entry.timer);
        entry.timer = setTimeout(() => onChange(wt), 1000);
      });
      entry.watcher.on("error", () => stop(wt));
    } catch { watched.delete(wt); }
  }
  return {
    set(paths) {
      const want = new Set(paths);
      for (const wt of [...watched.keys()]) if (!want.has(wt)) stop(wt);
      for (const wt of want) if (!watched.has(wt)) start(wt);
    },
    close() { for (const wt of [...watched.keys()]) stop(wt); },
  };
}
