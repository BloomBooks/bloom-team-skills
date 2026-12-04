import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const helper = pathToFileURL(path.join(import.meta.dirname, "is-main.mjs")).href;

const run = (...args) => execFileSync(process.execPath, args, { encoding: "utf8" }).trim();

// A temporary folder holding a link to `target`, as ~/.claude/skills/<skill> links to a skill's
// folder in the clone. The folder is removed when the test ends.
function linkInTempDir(t, target) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "is-main-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const linked = path.join(dir, "linked");
  fs.symlinkSync(target, linked, "junction"); // the type is used only on Windows
  return { dir, linked };
}

test("a script is main when run by its own path or through a link to its folder, and not when imported", (t) => {
  // probe.mjs prints whether it is main; importer.mjs imports it.
  const real = fs.mkdtempSync(path.join(os.tmpdir(), "is-main-real-"));
  t.after(() => fs.rmSync(real, { recursive: true, force: true }));
  fs.writeFileSync(path.join(real, "probe.mjs"), `import { isMain } from ${JSON.stringify(helper)};\nconsole.log(isMain(import.meta.url) ? "main" : "imported");\n`);
  fs.writeFileSync(path.join(real, "importer.mjs"), `import "./probe.mjs";\n`);
  const { linked } = linkInTempDir(t, real);
  assert.equal(run(path.join(real, "probe.mjs")), "main");
  assert.equal(run(path.join(linked, "probe.mjs")), "main");
  assert.equal(run(path.join(linked, "importer.mjs")), "imported");
});

test("decider's build-form.mjs, run through a link to the decider folder, writes its page", (t) => {
  const { dir, linked } = linkInTempDir(t, path.join(import.meta.dirname, "decider"));
  const form = path.join(dir, "form.json");
  fs.writeFileSync(form, JSON.stringify({ about: "is-main test", questions: [{ question: "Q?", context: "It is as it is.", leaveAsIs: "stays", leaveAsIsRecommended: "Nothing asks for a change." }] }));
  const page = path.join(dir, "page.html");
  run(path.join(linked, "build-form.mjs"), form, page);
  assert.match(fs.readFileSync(page, "utf8"), /is-main test/);
});

test("a module imported with no script being run is not main", () => {
  const out = run("--input-type=module", "-e", `import { isMain } from ${JSON.stringify(helper)}; console.log(isMain(${JSON.stringify(helper)}))`);
  assert.equal(out, "false");
});
