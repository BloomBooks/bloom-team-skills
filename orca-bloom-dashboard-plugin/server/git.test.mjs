// Tests for checkoutNow in git.mjs, against a real git checkout. Run: node --test "**/*.test.mjs"
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkoutNow, unchanged } from "./git.mjs";

// A new checkout with one committed file, a.txt.
function checkout() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "checkout-now-"));
  const git = (...a) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8" });
  git("init", "-q");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  fs.writeFileSync(path.join(dir, "a.txt"), "one\n");
  git("add", "a.txt");
  git("commit", "-q", "-m", "first");
  return { dir, git };
}

test("checkoutNow gives the same answer twice for a checkout that nobody touched", async () => {
  const { dir } = checkout();
  assert.deepEqual(await checkoutNow(dir), await checkoutNow(dir));
  fs.rmSync(dir, { recursive: true, force: true });
});

test("checkoutNow's changes differ after an edit to a tracked file, and its head after a commit", async () => {
  const { dir, git } = checkout();
  const clean = await checkoutNow(dir);
  fs.writeFileSync(path.join(dir, "a.txt"), "two\n");
  const edited = await checkoutNow(dir);
  assert.equal(edited.head, clean.head);
  assert.notEqual(edited.changes, clean.changes);
  git("commit", "-q", "-am", "second");
  assert.notEqual((await checkoutNow(dir)).head, clean.head);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("checkoutNow's changes differ after an edit to an untracked file, whose name alone would not show it", async () => {
  const { dir } = checkout();
  const file = path.join(dir, "new.cs");
  fs.writeFileSync(file, "class A {}\n");
  const before = await checkoutNow(dir);
  fs.writeFileSync(file, "class A { int more; }\n");
  assert.notEqual((await checkoutNow(dir)).changes, before.changes);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("checkoutNow passes over a file that git ignores", async () => {
  const { dir, git } = checkout();
  fs.writeFileSync(path.join(dir, ".gitignore"), "output/\n");
  git("add", ".gitignore");
  git("commit", "-q", "-m", "ignore output");
  const before = await checkoutNow(dir);
  fs.mkdirSync(path.join(dir, "output"));
  fs.writeFileSync(path.join(dir, "output", "Bloom.exe"), "built");
  assert.deepEqual(await checkoutNow(dir), before);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("the checkout is unchanged only with the same HEAD and the same uncommitted changes", () => {
  assert.equal(unchanged({ head: "a", changes: "x" }, { head: "a", changes: "x" }), true);
  assert.equal(unchanged({ head: "a", changes: "x" }, { head: "b", changes: "x" }), false);
  assert.equal(unchanged({ head: "a", changes: "x" }, { head: "a", changes: "y" }), false);
  assert.equal(unchanged(null, { head: "a", changes: "x" }), false);
  assert.equal(unchanged({ head: "a", changes: "x" }, null), false);
});
