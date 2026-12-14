import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { mergeUnderWay, makeSettler, readUpdateProblem, updateProblemNow } from "./merge-hold.mjs";

const tempDir = t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "merge-hold-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test("a merge or rebase is under way while git keeps its marker in the git folder", t => {
  const gitDir = tempDir(t);
  assert.equal(mergeUnderWay(gitDir), false);
  assert.equal(mergeUnderWay(""), false);
  fs.writeFileSync(path.join(gitDir, "MERGE_HEAD"), "abc\n");
  assert.equal(mergeUnderWay(gitDir), true);
  fs.rmSync(path.join(gitDir, "MERGE_HEAD"));
  fs.mkdirSync(path.join(gitDir, "rebase-merge"));
  assert.equal(mergeUnderWay(gitDir), true);
});

// Timeouts that fire only when the test calls tick(), all that are due at once.
function fakeTimers() {
  let next = 1;
  const due = new Map();
  return {
    setTimeout: (fn, ms) => { due.set(next, { fn, ms }); return next++; },
    clearTimeout: id => due.delete(id),
    tick: () => { const now = [...due.values()]; due.clear(); now.forEach(t => t.fn()); },
    get count() { return due.size; },
    get delays() { return [...due.values()].map(t => t.ms); },
  };
}

test("a function runs once, after the files have stopped changing for the delay", () => {
  const timers = fakeTimers();
  const whenSettled = makeSettler({ underWay: () => false, timers });
  let ran = 0;
  const restart = () => ran++;
  whenSettled(restart);
  whenSettled(restart);
  assert.equal(ran, 0);
  assert.deepEqual(timers.delays, [1500]);
  timers.tick();
  assert.equal(ran, 1);
  assert.equal(timers.count, 0);
});

test("during a merge, each function waits and runs once after the merge ends", () => {
  const timers = fakeTimers();
  let merging = true;
  const said = [];
  const whenSettled = makeSettler({ underWay: () => merging, timers, onWait: () => said.push("wait"), onEnd: () => said.push("end") });
  const ran = [];
  const restart = () => ran.push("restart"), reload = () => ran.push("reload");
  whenSettled(restart);
  whenSettled(reload);
  timers.tick();
  timers.tick();
  whenSettled(restart);
  assert.deepEqual(ran, []);
  assert.equal(timers.count, 2);
  merging = false;
  timers.tick();
  assert.deepEqual(ran, ["reload", "restart"]);
  assert.deepEqual(said, ["wait", "end"]);
  assert.equal(timers.count, 0);
});

test("the update's problem shows only while the clone is at the commit where main conflicted", t => {
  const file = path.join(tempDir(t), "bloom-team-skills-update.json");
  assert.equal(readUpdateProblem(file, "abc1234"), null);
  fs.writeFileSync(file, JSON.stringify({ day: "2026-12-14" }));
  assert.equal(readUpdateProblem(file, "abc1234"), null);
  fs.writeFileSync(file, JSON.stringify({ day: "2026-12-14", problem: "on topic: merging main conflicts in a.txt", head: "abc1234def" }));
  assert.deepEqual(readUpdateProblem(file, "abc1234"), { day: "2026-12-14", problem: "on topic: merging main conflicts in a.txt" });
  assert.equal(readUpdateProblem(file, "fff9999"), null);
  assert.equal(readUpdateProblem(file, ""), null);
});

test("the update's problem follows the clone's HEAD as it is now, not as it was when the service started", async t => {
  const dir = tempDir(t);
  const repo = path.join(dir, "clone"), file = path.join(dir, "stamp.json");
  const env = { ...process.env, GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@example.org", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@example.org" };
  const git = (...a) => spawnSync("git", ["-C", repo, ...a], { encoding: "utf8", env }).stdout.trim();
  spawnSync("git", ["init", "-q", repo]);
  git("commit", "-q", "--allow-empty", "-m", "one");
  git("commit", "-q", "--allow-empty", "-m", "two");
  fs.writeFileSync(file, JSON.stringify({ day: "2026-12-14", problem: "conflicts in a.txt", head: git("rev-parse", "HEAD") }));
  assert.deepEqual(await updateProblemNow(file, repo), { day: "2026-12-14", problem: "conflicts in a.txt" });
  git("commit", "-q", "--allow-empty", "-m", "three");
  assert.equal(await updateProblemNow(file, repo), null);
});
