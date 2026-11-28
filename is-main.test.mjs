import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const helper = pathToFileURL(path.join(import.meta.dirname, "is-main.mjs")).href;

// A folder holding probe.mjs, which prints whether it is main, and importer.mjs, which imports it;
// plus a link to that folder, as ~/.claude/skills/<skill> links to a skill's folder in the clone.
function makeScripts() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "is-main-"));
  const real = path.join(dir, "real");
  fs.mkdirSync(real);
  fs.writeFileSync(path.join(real, "probe.mjs"), `import { isMain } from ${JSON.stringify(helper)};\nconsole.log(isMain(import.meta.url) ? "main" : "imported");\n`);
  fs.writeFileSync(path.join(real, "importer.mjs"), `import "./probe.mjs";\n`);
  const linked = path.join(dir, "linked");
  fs.symlinkSync(real, linked, "junction"); // the type is used only on Windows
  return { dir, real, linked };
}

const run = (...args) => execFileSync(process.execPath, args, { encoding: "utf8" }).trim();

test("a script is main when run by its own path or through a link to its folder, and not when imported", (t) => {
  const { dir, real, linked } = makeScripts();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.equal(run(path.join(real, "probe.mjs")), "main");
  assert.equal(run(path.join(linked, "probe.mjs")), "main");
  assert.equal(run(path.join(linked, "importer.mjs")), "imported");
});

test("a module imported with no script being run is not main", () => {
  const out = run("--input-type=module", "-e", `import { isMain } from ${JSON.stringify(helper)}; console.log(isMain(${JSON.stringify(helper)}))`);
  assert.equal(out, "false");
});
