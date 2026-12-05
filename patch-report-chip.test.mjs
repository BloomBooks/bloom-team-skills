import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const script = path.join(import.meta.dirname, "patch-report-chip.mjs");

const chip = (state, label) =>
  `<!-- pr-state:begin --><span class="chip" data-pr-state="${state}"><a href="https://github.com/o/r/pull/1">${label}</a></span><!-- pr-state:end -->`;

// The shapes that a report's chip comes in: in the page's HTML; in JSON page data whose quotes are
// escaped, as earlier decider pages held it; and in JSON page data that also escapes every "<", as
// decider/build-form.mjs writes it now.
const SHAPES = {
  html: html => `<html><body><header>${html}</header></body></html>`,
  "JSON with escaped quotes": html => `<script>const FORM = ${JSON.stringify({ context: [html] }).replace(/<\//g, "<\\/")};</script>`,
  "JSON with escaped quotes and <": html => `<script>const FORM = ${JSON.stringify({ context: html }).replace(/</g, "\\u003c")};</script>`,
};

function reportFile(t, content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "patch-report-chip-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "report.html");
  fs.writeFileSync(file, content);
  return file;
}

const patch = (file, state) => spawnSync(process.execPath, [script, file, state], { encoding: "utf8" });

for (const [name, wrap] of Object.entries(SHAPES)) {
  test(`sets the chip's data-pr-state and label together, keeping the escaping, when the chip is in ${name}`, (t) => {
    const file = reportFile(t, wrap(chip("draft", "Draft PR")));
    const first = patch(file, "ready");
    assert.equal(first.status, 0, first.stderr);
    assert.equal(first.stdout.trim(), "patched");
    assert.equal(fs.readFileSync(file, "utf8"), wrap(chip("ready", "Ready for review")));

    const merged = patch(file, "merged");
    assert.equal(merged.stdout.trim(), "patched");
    assert.equal(fs.readFileSync(file, "utf8"), wrap(chip("merged", "Merged")));

    const again = patch(file, "merged");
    assert.equal(again.status, 0, again.stderr);
    assert.equal(again.stdout.trim(), "NO CHANGE");
  });
}

test("a page with no markers is left alone and exits 2", (t) => {
  const page = `<span class="chip" data-pr-state="draft">Draft PR</span>`;
  const file = reportFile(t, page);
  const r = patch(file, "ready");
  assert.equal(r.status, 2);
  assert.equal(r.stdout.trim(), "NO MARKERS");
  assert.equal(fs.readFileSync(file, "utf8"), page);
});

test("a marked chip that it cannot set fully is not written, and exits 3", (t) => {
  // The attribute's quotes are single, so the attribute cannot be set though the label can.
  const page = `<!-- pr-state:begin --><span class="chip" data-pr-state='draft'>Draft PR</span><!-- pr-state:end -->`;
  const file = reportFile(t, page);
  const r = patch(file, "ready");
  assert.equal(r.status, 3);
  assert.match(r.stderr, /NOT PATCHED: no data-pr-state set to "ready"/);
  assert.equal(fs.readFileSync(file, "utf8"), page);
});
