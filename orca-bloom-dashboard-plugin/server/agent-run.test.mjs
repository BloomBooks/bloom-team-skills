import { test } from "node:test";
import assert from "node:assert/strict";
import { namedWorktree, parseDone } from "./agent-run.mjs";

test("namedWorktree: matches a folder or branch named for the tool, ignoring case, not one that merely contains it", () => {
  const list = [
    { path: "C:/w/BL-1-merge-up-x", branch: "refs/heads/BL-1-merge-up-x" },
    { path: "C:/w/y", branch: "refs/heads/AndrewPolk/merge-up-version6.5-master-20261203" },
  ];
  assert.equal(namedWorktree(list, "merge-up-Version6.5-master").path, "C:/w/y");
  assert.equal(namedWorktree(list, "merge-up-Version6.4-Version6.5"), null);
  assert.equal(namedWorktree([{ path: "C:/w/merge-up-Version6.5-master", isArchived: true }], "merge-up-Version6.5-master"), null);
});

test("parseDone: reads the status line and the report", () => {
  assert.deepEqual(parseDone("\uFEFFDONE\r\nPushed abc to master.\nPicked onto Version6.5."), { status: "done", report: "Pushed abc to master.\nPicked onto Version6.5." });
  assert.equal(parseDone("STOPPED\nl10n_master moved").status, "stopped");
  assert.equal(parseDone("something odd").status, "stopped");
});
