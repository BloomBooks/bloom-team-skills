import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { scriptJson } from "./decider/build-form.mjs";

const script = path.join(import.meta.dirname, "patch-report-chip.mjs");

const chip = (state, label) =>
  `<!-- pr-state:begin --><span class="chip" data-pr-state="${state}"><a href="https://github.com/o/r/pull/1">${label}</a></span><!-- pr-state:end -->`;

// The shapes that a report's chip comes in: in the page's HTML; in JSON page data whose quotes are
// escaped, as earlier decider pages held it; and in JSON page data as decider/build-form.mjs
// writes it now, which also escapes every "<".
const SHAPES = {
  html: html => `<html><body><header>${html}</header></body></html>`,
  "JSON with escaped quotes": html => `<script>const FORM = ${JSON.stringify({ context: html }).replace(/<\//g, "<\\/")};</script>`,
  "JSON from build-form.mjs": html => `<script>const FORM = ${scriptJson({ context: html })};</script>`,
};

function reportFile(t, content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "patch-report-chip-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "report.html");
  fs.writeFileSync(file, content);
  return file;
}

const patch = (file, state) => spawnSync(process.execPath, [script, file, state], { encoding: "utf8" });

function expectRun(file, state, status, stdout) {
  const r = patch(file, state);
  assert.equal(r.status, status, r.stderr);
  assert.equal(r.stdout.trim(), stdout);
  return r;
}

for (const [name, wrap] of Object.entries(SHAPES)) {
  test(`sets the chip's data-pr-state and label together, keeping the escaping, when the chip is in ${name}`, (t) => {
    const file = reportFile(t, wrap(chip("draft", "Draft PR")));
    expectRun(file, "ready", 0, "patched");
    assert.equal(fs.readFileSync(file, "utf8"), wrap(chip("ready", "Ready for review")));
    expectRun(file, "merged", 0, "patched");
    assert.equal(fs.readFileSync(file, "utf8"), wrap(chip("merged", "Merged")));
    expectRun(file, "merged", 0, "NO CHANGE");
  });
}

// A marked chip whose attribute has single quotes, which the script does not set.
const singleQuotedChip = `<!-- pr-state:begin --><span class="chip" data-pr-state='draft'>Draft PR</span><!-- pr-state:end -->`;

// Runs the script to ready on a page that it should leave alone, and checks that it did.
function expectUnwritten(t, page, status, stdout, stderr) {
  const file = reportFile(t, page);
  const r = expectRun(file, "ready", status, stdout);
  if (stderr) assert.match(r.stderr, stderr);
  assert.equal(fs.readFileSync(file, "utf8"), page);
}

test("a page with no markers is left alone and exits 2", (t) => {
  expectUnwritten(t, `<span class="chip" data-pr-state="draft">Draft PR</span>`, 2, "NO MARKERS");
});

test("a marked chip whose attribute it cannot set is not written, and exits 3", (t) => {
  expectUnwritten(t, singleQuotedChip, 3, "", /NOT PATCHED: no data-pr-state in /);
});

test("a marked chip with no label that it knows is not written, and exits 3", (t) => {
  expectUnwritten(t, chip("draft", "In draft"), 3, "", /NOT PATCHED: no chip label in /);
});

test("one broken marked chip keeps the whole page from being written, even when another chip could be set", (t) => {
  expectUnwritten(t, `<header>${chip("draft", "Draft PR")}</header><footer>${singleQuotedChip}</footer>`, 3, "", /NOT PATCHED: no data-pr-state in /);
});
