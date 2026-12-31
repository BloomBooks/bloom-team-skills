// Runs auto-update.mjs --now from a copy of it in a throwaway clone, with a throwaway home folder,
// on a branch that main has moved past.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const identity = { GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.org", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.org" };

function git(dir, ...args) {
  const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8", env: { ...process.env, ...identity } });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

// A clone on branch "topic", of an origin whose main has since changed a.txt to "main". When
// `conflicting`, topic changed a.txt too; otherwise it added b.txt.
function cloneBehindMain({ conflicting }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "auto-update-"));
  const origin = path.join(root, "origin.git"), clone = path.join(root, "clone"), home = path.join(root, "home");
  fs.mkdirSync(home);
  spawnSync("git", ["init", "--bare", "-b", "main", origin]);
  spawnSync("git", ["init", "-b", "main", clone]);
  fs.mkdirSync(path.join(clone, "update-team-skills"));
  for (const f of ["auto-update.mjs", "attribution.mjs", "setup-choice.mjs"]) fs.copyFileSync(path.join(here, f), path.join(clone, "update-team-skills", f));
  fs.copyFileSync(path.join(here, "..", "machine-setup.mjs"), path.join(clone, "machine-setup.mjs"));
  fs.writeFileSync(path.join(clone, "TEAM-AGENTS.md"), "# rules\n");
  fs.writeFileSync(path.join(clone, "a.txt"), "base\n");
  git(clone, "add", ".");
  git(clone, "commit", "-m", "base");
  git(clone, "remote", "add", "origin", origin);
  git(clone, "checkout", "-b", "topic");
  fs.writeFileSync(path.join(clone, conflicting ? "a.txt" : "b.txt"), "topic\n");
  git(clone, "add", ".");
  git(clone, "commit", "-m", "topic");
  git(clone, "checkout", "main");
  fs.writeFileSync(path.join(clone, "a.txt"), "main\n");
  git(clone, "commit", "-am", "main");
  git(clone, "push", "-q", "-u", "origin", "main");
  git(clone, "checkout", "topic");
  return { root, clone, home };
}

function runNow({ clone, home }) {
  const r = spawnSync(process.execPath, [path.join(clone, "update-team-skills", "auto-update.mjs"), "--now"], {
    encoding: "utf8",
    env: { ...process.env, ...identity, HOME: home, USERPROFILE: home },
  });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(fs.readFileSync(path.join(home, ".claude", "bloom-team-skills-update.json"), "utf8"));
}

test("a merge of main that would conflict is never started, and the day is recorded with the conflict and the commit where it happened", t => {
  const c = cloneBehindMain({ conflicting: true });
  t.after(() => fs.rmSync(c.root, { recursive: true, force: true, maxRetries: 5 }));
  const head = git(c.clone, "rev-parse", "HEAD");
  const stamp = runNow(c);
  assert.equal(stamp.day, new Date().toISOString().slice(0, 10));
  assert.match(stamp.problem, /merging main conflicts in a\.txt/);
  assert.equal(stamp.head, head);
  assert.equal(git(c.clone, "rev-parse", "HEAD"), head);
  assert.equal(git(c.clone, "status", "--porcelain", "--untracked-files=no"), "");
  // A real `git merge`, even one later aborted, leaves ORIG_HEAD; the trial merge writes no file.
  assert.equal(fs.existsSync(path.join(c.clone, ".git", "ORIG_HEAD")), false);
});

test("after a conflict, a session on main the same day still pulls", async t => {
  const c = cloneBehindMain({ conflicting: true });
  t.after(() => fs.rmSync(c.root, { recursive: true, force: true, maxRetries: 5 }));
  runNow(c);
  git(c.clone, "checkout", "-q", "main");
  git(c.clone, "reset", "-q", "--hard", "HEAD~1");
  const before = git(c.clone, "rev-parse", "HEAD");
  // The SessionStart hook: with no argument, it starts a detached --now when the day needs one.
  const r = spawnSync(process.execPath, [path.join(c.clone, "update-team-skills", "auto-update.mjs")], {
    encoding: "utf8",
    env: { ...process.env, ...identity, HOME: c.home, USERPROFILE: c.home },
  });
  assert.equal(r.status, 0, r.stderr);
  // The detached run writes the stamp last; wait for it so that the folder can be removed after.
  const stampFile = path.join(c.home, ".claude", "bloom-team-skills-update.json");
  const pulled = () => !JSON.parse(fs.readFileSync(stampFile, "utf8")).problem;
  for (let i = 0; i < 150 && !pulled(); i++) await new Promise(r => setTimeout(r, 200));
  assert.notEqual(git(c.clone, "rev-parse", "HEAD"), before);
  assert.equal(git(c.clone, "rev-parse", "HEAD"), git(c.clone, "rev-parse", "origin/main"));
});

test("a merge of main that goes through records the day with no problem", t => {
  const c = cloneBehindMain({ conflicting: false });
  t.after(() => fs.rmSync(c.root, { recursive: true, force: true, maxRetries: 5 }));
  const stamp = runNow(c);
  assert.deepEqual(stamp, { day: new Date().toISOString().slice(0, 10) });
  assert.equal(fs.readFileSync(path.join(c.clone, "a.txt"), "utf8").replace(/\r/g, ""), "main\n");
});

// A dashboard installer in the throwaway clone that records the arguments of each run, committed on
// main so that the update finds it after its merge.
function withRecordingInstaller(c) {
  const calls = path.join(c.root, "installer-calls.txt");
  const dir = path.join(c.clone, "orca-bloom-dashboard-plugin");
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "install.mjs"), `import fs from "node:fs"; fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify(process.argv.slice(2)) + "\\n"); console.log("recorded");`);
  git(c.clone, "add", ".");
  git(c.clone, "commit", "-q", "-m", "installer");
  return () => fs.readFileSync(calls, "utf8").trim().split("\n").map(l => JSON.parse(l));
}

test("the daily update runs the dashboard's installer with --unless-uninstalled, so that an --uninstall lasts", t => {
  const c = cloneBehindMain({ conflicting: false });
  t.after(() => fs.rmSync(c.root, { recursive: true, force: true, maxRetries: 5 }));
  const calls = withRecordingInstaller(c);
  runNow(c);
  assert.deepEqual(calls(), [["--unless-uninstalled"]]);
});

test("--use records the answer and puts the machine in its state at once; with no value it prints the answer", t => {
  const c = cloneBehindMain({ conflicting: false });
  t.after(() => fs.rmSync(c.root, { recursive: true, force: true, maxRetries: 5 }));
  fs.mkdirSync(path.join(c.clone, "preflight"));
  fs.writeFileSync(path.join(c.clone, "preflight", "SKILL.md"), "#\n");
  git(c.clone, "add", ".");
  git(c.clone, "commit", "-q", "-m", "skill");
  const use = (...args) => spawnSync(process.execPath, [path.join(c.clone, "update-team-skills", "auto-update.mjs"), "--use", ...args], {
    encoding: "utf8",
    env: { ...process.env, ...identity, HOME: c.home, USERPROFILE: c.home },
  });
  assert.equal(use().stdout.trim(), "unset");
  assert.equal(use("something-else").status, 2);
  const r = use("greenhouse-only");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(use().stdout.trim(), "greenhouse-only");
  const settings = JSON.parse(fs.readFileSync(path.join(c.home, ".claude", "settings.json"), "utf8"));
  assert.deepEqual(settings.skillOverrides, { preflight: "off" });
  assert.equal(fs.existsSync(path.join(c.home, ".claude", "CLAUDE.md")), false);
  assert.equal(fs.lstatSync(path.join(c.home, ".claude", "skills", "preflight")).isSymbolicLink() || process.platform === "win32", true, "the skill stays linked");
  assert.equal(use("bloom-developer").status, 0);
  assert.match(fs.readFileSync(path.join(c.home, ".claude", "CLAUDE.md"), "utf8"), /TEAM-AGENTS\.md/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(c.home, ".claude", "settings.json"), "utf8")).skillOverrides, undefined);
});
