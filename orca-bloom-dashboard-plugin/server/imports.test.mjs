// The server's modules import each other without a cycle. A module that a cycle runs as a script
// (node standup.mjs) waits on its own top-level await import of a module that is waiting on it,
// and Node exits with code 13. Run: node --test "orca-bloom-dashboard-plugin/**/*.test.mjs"
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));
// Each module's imports of the server's own modules: static ones, and the import() calls that a
// module makes when it runs as a script.
const imports = new Map(fs.readdirSync(dir).filter(f => f.endsWith(".mjs") && !f.endsWith(".test.mjs")).map(f => [f,
  [...fs.readFileSync(path.join(dir, f), "utf8").matchAll(/^import[^;]*?from\s+"\.\/([\w.-]+\.mjs)"|import\("\.\/([\w.-]+\.mjs)"\)/gm)].map(m => m[1] || m[2])]));

test("the server's modules import each other without a cycle", () => {
  const done = new Set();
  const visit = (f, trail) => {
    if (trail.includes(f)) assert.fail("import cycle: " + [...trail.slice(trail.indexOf(f)), f].join(" -> "));
    if (done.has(f)) return;
    for (const next of imports.get(f) || []) visit(next, [...trail, f]);
    done.add(f);
  };
  for (const f of imports.keys()) visit(f, []);
  assert.ok(imports.get("reviewed.mjs").length > 0, "the scan found reviewed.mjs's imports");
});
