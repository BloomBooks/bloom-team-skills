// Tests for the parts of orca-worktrees.mjs that need no Orca. Run: node --test "*.test.mjs"
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { agentState, baseTarget, branchWorktreeName, parseBranch, parsePr, pickAgentTerminal, prWorktree, quote, titleWords, updateToBranch, updateToPr } from "./orca-worktrees.mjs";

const term = (tabId, leafId, handle) => ({ tabId, leafId, handle });
const agent = (paneKey, state) => ({ paneKey, state });

test("without a pane named, a waiting agent's terminal comes first, then a working one's", () => {
  const terms = [term("a", "1", "h1"), term("b", "1", "h2"), term("c", "1", "h3")];
  const agents = [agent("a:1", "done"), agent("b:1", "working"), agent("c:1", "waiting")];
  assert.equal(pickAgentTerminal(agents, terms).handle, "h3");
  assert.equal(pickAgentTerminal(agents.slice(0, 2), terms).handle, "h2");
});

test("an agent with no terminal is passed over, and none at all is null", () => {
  assert.equal(pickAgentTerminal([agent("x:1", "waiting"), agent("a:1", "done")], [term("a", "1", "h1")]).handle, "h1");
  assert.equal(pickAgentTerminal([agent("x:1", "waiting")], []), null);
});

test("with no agent on a terminal, the Claude terminal that printed last is the target", () => {
  const terms = [term("a", "1", "h1"), { ...term("b", "1", "h2"), agentIdentity: "claude", lastOutputAt: 5 }, { ...term("c", "1", "h3"), agentIdentity: "claude", lastOutputAt: 9 }];
  assert.deepEqual(pickAgentTerminal([agent("x:1", "done")], terms), { handle: "h3", agent: null });
  assert.equal(pickAgentTerminal([], [term("a", "1", "h1")]), null);
});

test("a named pane is that agent's terminal, or an error when it has closed", () => {
  const terms = [term("a", "1", "h1"), term("b", "1", "h2")];
  const agents = [agent("a:1", "waiting"), agent("b:1", "done")];
  assert.equal(pickAgentTerminal(agents, terms, "b:1").handle, "h2");
  assert.throws(() => pickAgentTerminal(agents, terms, "z:9"), /has closed/);
});

test("an agent waiting on its Monitor counts as done", () => {
  assert.equal(agentState({ state: "working", workingMode: "monitoring" }), "done");
  assert.equal(agentState({ state: "working" }), "working");
});

test("quote refuses what a shell would misread, and quotes spaces", () => {
  assert.equal(quote("D:/BL-1-x"), "D:/BL-1-x");
  assert.equal(quote("D:/My Work"), '"D:/My Work"');
  assert.throws(() => quote('a"b'));
  assert.throws(() => quote("100%"));
});

test("titleWords and parsePr", () => {
  assert.deepEqual(titleWords("[6.5] Fix the Undo button, again"), ["Fix", "the", "Undo"]);
  assert.deepEqual(parsePr("https://github.com/BloomBooks/BloomDesktop/pull/8551"), { repo: "bloombooks/bloomdesktop", number: "8551" });
  assert.equal(parsePr("https://example.com/x"), null);
});

test("prWorktree finds the repo's worktree on the PR's branch, with or without Orca's prefix, the latest first", () => {
  const w = (path, projectId, branch, extra = {}) => ({ path, projectId, branch: "refs/heads/" + branch, lastActivityAt: 1, ...extra });
  const list = [
    w("a", "github:bloombooks/bloomdesktop", "BL-1-other"),
    w("b", "github:bloombooks/bloom-player", "BL-2-fix"),
    w("c", "github:bloombooks/bloomdesktop", "BL-2-fix", { isArchived: true }),
    w("d", "github:bloombooks/bloomdesktop", "JohnThomson/BL-2-fix", { lastActivityAt: 5 }),
    w("e", "github:bloombooks/bloomdesktop", "BL-2-fix", { lastActivityAt: 3 }),
    w("f", "github:bloombooks/bloomdesktop", "XBL-2-fix", { lastActivityAt: 9 }),
  ];
  assert.equal(prWorktree(list, "BloomBooks/BloomDesktop", "BL-2-fix").path, "d");
  assert.equal(prWorktree(list.slice(0, 3), "bloombooks/bloomdesktop", "BL-2-fix"), null);
});

// A repo on GitHub (a bare repo here) with the PR's branch, and a clone of it on that branch.
function prRepos() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pr-worktree-test-"));
  const git = (cwd, ...a) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe" }).toString().trim();
  const origin = path.join(dir, "origin.git"), author = path.join(dir, "author"), wt = path.join(dir, "wt");
  execFileSync("git", ["init", "--bare", "-b", "fix", origin], { stdio: "pipe" });
  execFileSync("git", ["clone", origin, author], { stdio: "pipe" });
  fs.writeFileSync(path.join(author, "f.txt"), "1");
  git(author, "add", "."); git(author, "commit", "-m", "one"); git(author, "push", "origin", "HEAD:fix");
  execFileSync("git", ["clone", "-b", "fix", origin, wt], { stdio: "pipe" });
  // The author commits `text` on top of their branch and pushes it, by force when `force`.
  const push = (text, force) => { fs.writeFileSync(path.join(author, "f.txt"), text); git(author, "commit", "-am", text); git(author, "push", ...(force ? ["--force"] : []), "origin", "HEAD:fix"); };
  // The developer commits `text` in the worktree, a commit that the PR does not have.
  const commitLocal = text => { fs.writeFileSync(path.join(wt, "g.txt"), text); git(wt, "add", "."); git(wt, "commit", "-m", text); };
  return { dir, git, author, wt, push, commitLocal, head: () => git(wt, "rev-parse", "HEAD"), theirs: () => git(author, "rev-parse", "HEAD") };
}
const inPrRepos = fn => async () => { const r = prRepos(); try { await fn(r); } finally { fs.rmSync(r.dir, { recursive: true, force: true }); } };

test("updateToPr: a worktree with the PR's latest commit stays as it is", inPrRepos(async r => {
  assert.deepEqual(await updateToPr(r.wt, "fix"), { updated: false, fact: null });
}));

test("updateToPr: a worktree behind the PR moves up to its latest commit", inPrRepos(async r => {
  r.push("2");
  assert.deepEqual(await updateToPr(r.wt, "fix"), { updated: true, fact: null });
  assert.equal(r.head(), r.theirs());
}));

test("updateToPr: changed tracked files keep a worktree that is behind where it is, and say so", inPrRepos(async r => {
  r.push("2");
  const before = r.head();
  fs.writeFileSync(path.join(r.wt, "f.txt"), "mine");
  const { updated, fact } = await updateToPr(r.wt, "fix");
  assert.equal(updated, false);
  assert.match(fact, /uncommitted changes/);
  assert.equal(r.head(), before);
  assert.equal(fs.readFileSync(path.join(r.wt, "f.txt"), "utf8"), "mine");
}));

test("updateToPr: a branch that has commits the PR lacks, and lacks some it has, stays as it is, and says so", inPrRepos(async r => {
  r.push("2");
  r.commitLocal("local");
  const before = r.head();
  const { updated, fact } = await updateToPr(r.wt, "fix");
  assert.equal(updated, false);
  assert.match(fact, /has commits that the PR's branch on GitHub does not/);
  assert.equal(r.head(), before);
}));

// The PR's author rewrites the PR's commit and force-pushes it, after the worktree fetched the old one.
const forcePush = r => {
  r.git(r.wt, "fetch", "origin");
  r.push("2");
  r.git(r.wt, "fetch", "origin");
  r.git(r.wt, "merge", "--ff-only", "origin/fix");
  fs.writeFileSync(path.join(r.author, "f.txt"), "2 rewritten");
  r.git(r.author, "commit", "-a", "--amend", "-m", "2 rewritten");
  r.git(r.author, "push", "--force", "origin", "HEAD:fix");
};

test("updateToPr: after the PR's author force-pushes, a worktree on the PR's older commit moves to its latest", inPrRepos(async r => {
  forcePush(r);
  assert.deepEqual(await updateToPr(r.wt, "fix"), { updated: true, fact: null });
  assert.equal(r.head(), r.theirs());
  assert.equal(r.git(r.wt, "rev-parse", "--abbrev-ref", "HEAD"), "fix");
}));

test("updateToPr: after a force-push, a local commit that was never on the PR's branch keeps the worktree where it is", inPrRepos(async r => {
  forcePush(r);
  r.commitLocal("local");
  const before = r.head();
  const { updated, fact } = await updateToPr(r.wt, "fix");
  assert.equal(updated, false);
  assert.match(fact, /has commits that the PR's branch on GitHub does not/);
  assert.equal(r.head(), before);
}));

test("updateToPr: after a force-push, a worktree on a branch with Orca's prefix moves that branch", inPrRepos(async r => {
  forcePush(r);
  r.git(r.wt, "branch", "-m", "fix", "me/fix");
  assert.deepEqual(await updateToPr(r.wt, "fix"), { updated: true, fact: null });
  assert.equal(r.git(r.wt, "rev-parse", "--abbrev-ref", "HEAD"), "me/fix");
  assert.equal(r.head(), r.theirs());
  assert.equal(r.git(r.wt, "branch", "--list", "fix"), "");
}));

test("updateToPr: a commit that the developer pushed, which the author's force-push dropped, keeps the worktree where it is", inPrRepos(async r => {
  r.commitLocal("reviewer's fix");
  r.git(r.wt, "push", "origin", "HEAD:fix");
  const mine = r.head();
  r.push("rebased without the reviewer's fix", true);
  const { updated, fact } = await updateToPr(r.wt, "fix");
  assert.equal(updated, false);
  assert.match(fact, /has commits that the PR's branch on GitHub does not/);
  assert.equal(r.head(), mine);
}));

test("updateToPr: a commit that the developer pushed keeps the worktree where it is, even after a fetch of the author's work on top of it", inPrRepos(async r => {
  r.commitLocal("reviewer's fix");
  r.git(r.wt, "push", "origin", "HEAD:fix");
  const mine = r.head();
  const base = r.theirs();
  r.git(r.author, "pull", "-q", "origin", "fix");
  r.push("author's work on the fix");
  r.git(r.wt, "fetch", "origin");
  r.git(r.author, "reset", "-q", "--hard", base);
  r.push("rebased without the reviewer's fix", true);
  const { updated } = await updateToPr(r.wt, "fix");
  assert.equal(updated, false);
  assert.equal(r.head(), mine);
}));

test("updateToPr: after the PR's author rewinds the PR to an earlier commit, the worktree moves back to it", inPrRepos(async r => {
  const first = r.theirs();
  r.push("2");
  r.git(r.wt, "pull", "-q", "--ff-only", "origin", "fix");
  r.git(r.author, "reset", "-q", "--hard", first);
  r.git(r.author, "push", "-q", "--force", "origin", "HEAD:fix");
  assert.deepEqual(await updateToPr(r.wt, "fix"), { updated: true, fact: null });
  assert.equal(r.head(), first);
}));

test("updateToPr: a worktree ahead of the PR with a commit of the developer's own stays as it is, and says so", inPrRepos(async r => {
  r.commitLocal("local");
  const before = r.head();
  const { updated, fact } = await updateToPr(r.wt, "fix");
  assert.equal(updated, false);
  assert.match(fact, /has commits that the PR's branch on GitHub does not, so it was left/);
  assert.equal(r.head(), before);
}));

test("updateToPr: after the PR's author rewinds the PR past a commit that no fetch recorded, the worktree stays where it is, and says so", inPrRepos(async r => {
  const first = r.theirs();
  r.push("2");
  r.git(r.wt, "pull", "-q", "--ff-only", "origin", "fix");
  r.git(r.wt, "reflog", "expire", "--expire=now", "--all");
  const before = r.head();
  r.git(r.author, "reset", "-q", "--hard", first);
  r.git(r.author, "push", "-q", "--force", "origin", "HEAD:fix");
  const { updated, fact } = await updateToPr(r.wt, "fix");
  assert.equal(updated, false);
  assert.match(fact, /has commits that the PR's branch on GitHub does not/);
  assert.equal(r.head(), before);
}));

test("updateToPr: after a force-push of the commit that the worktree was cloned at, which no fetch recorded, the worktree stays where it is, and says so", inPrRepos(async r => {
  const before = r.head();
  fs.writeFileSync(path.join(r.author, "f.txt"), "1 rewritten");
  r.git(r.author, "commit", "-a", "--amend", "-m", "1 rewritten");
  r.git(r.author, "push", "-q", "--force", "origin", "HEAD:fix");
  const { updated, fact } = await updateToPr(r.wt, "fix");
  assert.equal(updated, false);
  assert.match(fact, /has commits that the PR's branch on GitHub does not/);
  assert.equal(r.head(), before);
}));

test("updateToPr: an untracked file that the PR's new commit would overwrite keeps the worktree where it is, and says so", inPrRepos(async r => {
  fs.writeFileSync(path.join(r.author, "n.txt"), "the PR's");
  r.git(r.author, "add", "."); r.git(r.author, "commit", "-m", "adds n.txt"); r.git(r.author, "push", "origin", "HEAD:fix");
  const before = r.head();
  fs.writeFileSync(path.join(r.wt, "n.txt"), "mine");
  const { updated, fact } = await updateToPr(r.wt, "fix");
  assert.equal(updated, false);
  assert.match(fact, /git refused to move it/);
  assert.equal(r.head(), before);
  assert.equal(fs.readFileSync(path.join(r.wt, "n.txt"), "utf8"), "mine");
}));

test("updateToPr: after a force-push, changed tracked files keep the worktree where it is", inPrRepos(async r => {
  forcePush(r);
  const before = r.head();
  fs.writeFileSync(path.join(r.wt, "f.txt"), "mine");
  const { updated, fact } = await updateToPr(r.wt, "fix");
  assert.equal(updated, false);
  assert.match(fact, /uncommitted changes/);
  assert.equal(r.head(), before);
}));

test("baseTarget and parseBranch: the branch that a PR merges into, as a build target, and back", () => {
  const pr = "https://github.com/BloomBooks/BloomDesktop/pull/9031";
  assert.equal(baseTarget(pr, "master"), "https://github.com/BloomBooks/BloomDesktop/tree/master");
  assert.deepEqual(parseBranch(baseTarget(pr, "Version6.5")), { repo: "bloombooks/bloomdesktop", branch: "Version6.5" });
  assert.equal(baseTarget(pr, ""), null);
  assert.equal(baseTarget(pr, "a b"), null, "a branch name that git could misread");
  assert.equal(baseTarget("https://github.com/BloomBooks/BloomDesktop", "master"), null);
  assert.equal(parseBranch(pr), null);
  assert.equal(branchWorktreeName("master"), "test-build-master");
  assert.match(branchWorktreeName("release/6.5"), /^test-build-release-6\.5-[0-9a-f]{6}$/);
  assert.notEqual(branchWorktreeName("release/6.5"), branchWorktreeName("release-6.5"), "two branches never share a worktree");
  assert.equal(branchWorktreeName("release-6.5"), "test-build-release-6.5");
});

test("updateToBranch: a worktree at the branch's latest commit stays; one behind it moves up", inPrRepos(async r => {
  assert.deepEqual(await updateToBranch(r.wt, "fix"), { updated: false, fact: null });
  r.push("2");
  assert.deepEqual(await updateToBranch(r.wt, "fix"), { updated: true, fact: null });
  assert.equal(r.head(), r.theirs());
}));

test("updateToBranch: uncommitted changes that the move does not touch are kept, staged and unstaged alike", inPrRepos(async r => {
  fs.writeFileSync(path.join(r.wt, "g.txt"), "staged");
  r.git(r.wt, "add", "g.txt");
  fs.writeFileSync(path.join(r.wt, "g.txt"), "later");
  r.push("2");
  assert.deepEqual(await updateToBranch(r.wt, "fix"), { updated: true, fact: null });
  assert.equal(fs.readFileSync(path.join(r.wt, "g.txt"), "utf8"), "later");
  assert.equal(r.git(r.wt, "show", ":g.txt").trim(), "staged", "the staged version stays in the index");
}));

test("updateToBranch: changes that the move would overwrite, or commits of the worktree's own, keep it where it is, and say so", inPrRepos(async r => {
  r.push("2");
  const before = r.head();
  fs.writeFileSync(path.join(r.wt, "f.txt"), "edited");
  const changed = await updateToBranch(r.wt, "fix");
  assert.equal(changed.updated, false);
  assert.match(changed.fact, /not moved to fix's latest commit: git refused/);
  assert.equal(r.head(), before);
  r.git(r.wt, "checkout", "--", "f.txt");
  r.commitLocal("mine");
  const own = await updateToBranch(r.wt, "fix");
  assert.equal(own.updated, false);
  assert.match(own.fact, /commits that origin\/fix does not/);
}));

test("updateToBranch: a worktree with commits of its own says so even when it has all of the branch's", inPrRepos(async r => {
  r.commitLocal("mine");
  const own = await updateToBranch(r.wt, "fix");
  assert.equal(own.updated, false);
  assert.match(own.fact, /commits that origin\/fix does not, so it was left as it is\.$/);
}));
