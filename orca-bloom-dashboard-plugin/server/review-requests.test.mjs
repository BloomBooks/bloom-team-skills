import { test } from "node:test";
import assert from "node:assert/strict";
import { assignedFollowUp, requestLines, selfRequested } from "./review-requests.mjs";

const asked = (actor, reviewer) => ({ actor: { login: actor }, requestedReviewer: { login: reviewer } });

test("selfRequested is true only when the latest request for the developer was their own", () => {
  assert.equal(selfRequested([asked("Hatton", "hatton")], "hatton"), true);
  assert.equal(selfRequested([asked("JohnThomson", "hatton")], "hatton"), false);
  // The author asked again after the developer claimed it: the request is now the author's.
  assert.equal(selfRequested([asked("hatton", "hatton"), asked("JohnThomson", "hatton")], "hatton"), false);
  // A request for someone else, or a team, says nothing about the developer's.
  assert.equal(selfRequested([asked("hatton", "hatton"), asked("JohnThomson", "andrew-polk"), { actor: { login: "x" }, requestedReviewer: {} }], "hatton"), true);
  assert.equal(selfRequested([], "hatton"), false);
});

const item = (repo, number, title, created_at, more = {}) => ({
  repository_url: "https://api.github.com/repos/" + repo, number, title, created_at,
  html_url: `https://github.com/${repo}/pull/${number}`, user: { login: "JohnThomson" }, ...more,
});

test("requestLines names the card a title names, or else the PR, oldest request first", () => {
  const items = [
    item("BloomBooks/BloomDesktop", 8600, "Fix the thing (BL-17000)", "2026-11-19T10:00:00Z"),
    item("sillsdev/libpalaso", 1566, "Add a flag", "2026-11-18T10:00:00Z", { draft: false }),
  ];
  assert.equal(items[0].created_at > items[1].created_at, true, "the test's newest item should come first in its input");
  assert.deepEqual(requestLines(items), [
    { id: "libpalaso#1566", url: "https://github.com/sillsdev/libpalaso/pull/1566", summary: "Add a flag",
      pr: "https://github.com/sillsdev/libpalaso/pull/1566", author: "JohnThomson", byWorker: false, workstream: "", openedAt: "2026-11-18T10:00:00Z" },
    { id: "BL-17000", url: "https://issues.bloomlibrary.org/youtrack/issue/BL-17000", summary: "Fix the thing (BL-17000)",
      pr: "https://github.com/BloomBooks/BloomDesktop/pull/8600", author: "JohnThomson", byWorker: false, workstream: "", openedAt: "2026-11-19T10:00:00Z" },
  ]);
  assert.deepEqual(requestLines([]), []);
});

test("requestLines leaves out a draft PR, whose author has taken it back to work on", () => {
  const items = [
    item("BloomBooks/BloomDesktop", 6347, "Allow branding to be preserved in download-for-edit (BL-13110)", "2024-03-06T20:12:24Z", { draft: true }),
    item("BloomBooks/BloomDesktop", 8600, "Fix the thing (BL-17000)", "2026-11-19T10:00:00Z", { draft: false }),
  ];
  assert.deepEqual(requestLines(items).map(l => l.id), ["BL-17000"]);
});

test("requestLines marks a PR that a Greenhouse worker opened, by the bee that starts its title", () => {
  const [line] = requestLines([item("BloomBooks/BloomDesktop", 8700, "🐝 BL-17001 Fix the other thing", "2026-11-20T10:00:00Z")]);
  assert.equal(line.byWorker, true);
  assert.equal(line.author, "JohnThomson");
  const [tractor] = requestLines([item("BloomBooks/BloomDesktop", 8701, "🐝 🚜 BL-17002 Fix a third thing", "2026-11-20T10:00:00Z")]);
  assert.equal(tractor.workstream, "🚜", "the line carries the worker's workstream emoji");
});

test("requestLines shows a worker's PR under its workstream's emoji and without its bee", () => {
  const [line] = requestLines([item("BloomBooks/BloomDesktop", 9091, "🐝 🌙 BL-17385 Close the dialog", "2026-12-01T10:00:00Z")]);
  assert.equal(line.summary, "BL-17385 Close the dialog");
  assert.equal(line.workstream, "🌙");
});

// An open PR as prFacts gives it, with only what assignedFollowUp reads.
const assignedPr = (more = {}) => ({ url: "u", merged: false, closed: false, draft: false, requested: [], mine: [], myVerdict: "", authorAt: "2026-12-16T21:42:15.000Z", ...more });
const ME = "andrew-polk";

test("assignedFollowUp lists an assigned PR only while it is the developer's turn", () => {
  assert.equal(assignedFollowUp(assignedPr(), ME), "new", "never commented on");
  assert.equal(assignedFollowUp(assignedPr({ requested: ["johnthomson"] }), ME), "new", "being assigned makes it yours though it asks someone else");
  const mine = ["2026-12-17T10:00:00.000Z"];
  assert.equal(assignedFollowUp(assignedPr({ mine }), ME), null, "you commented last: it waits on its author");
  assert.equal(assignedFollowUp(assignedPr({ mine, authorAt: "2026-12-18T10:00:00.000Z" }), ME), "responded");
  assert.equal(assignedFollowUp(assignedPr({ mine, myVerdict: "approved" }), ME), "approved");
  assert.equal(assignedFollowUp(assignedPr({ draft: true }), ME), null, "a draft");
  assert.equal(assignedFollowUp(assignedPr({ merged: true, mergedBy: ME, mergedAt: "2026-12-18T10:00:00Z" }), ME), null, "merged");
  assert.equal(assignedFollowUp(assignedPr({ closed: true }), ME), null, "closed");
});
