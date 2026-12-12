// Checks the jq filter in SKILL.md step 5 that picks out the review threads this skill posted.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const skill = readFileSync(new URL("./SKILL.md", import.meta.url), "utf8");
const m = skill.match(/select\(\.comments\.nodes\[0\]\.body \| test\("((?:[^"\\]|\\.)*)"\)\)/);
// The pattern is a jq string literal: undo its escaping to get the regular expression.
const filter = m && new RegExp(JSON.parse(`"${m[1]}"`));

test("SKILL.md step 5 selects threads with test(\"...\") on the first comment's body", () => {
  assert.ok(filter);
});

test("finds a thread whose first comment opens with the attribution tag", () => {
  const body =
    "[Claude Opus 5.5 from Hatton's machine during preflight]\n\n[Devin] **Bug**: marks shift\n\nDetails";
  assert.ok(filter?.test(body));
});

test("finds a thread posted with Windows line endings", () => {
  const body =
    "[🐝 Greenhouse Worker for work item 1. John Thomson's machine, Opus 5.5]\r\n\r\n[Devin] **Investigate**: x";
  assert.ok(filter?.test(body));
});

test("finds a thread whose first comment has no attribution tag", () => {
  assert.ok(filter?.test("[Devin] **Bug**: old style\n\nDetails"));
});

test("ignores a person's comment that only mentions [Devin] mid-line", () => {
  assert.ok(filter && !filter.test("I think the [Devin] finding above is wrong"));
});
