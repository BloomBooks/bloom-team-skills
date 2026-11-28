// Whether a module is the script that node was asked to run, so that a script runs its CLI only then
// and not when another module imports it:
//
//   if (isMain(import.meta.url)) { ... }
//
// Skills are run through ~/.claude/skills/<skill>, a link to this clone. process.argv[1] keeps the
// link's path while Node gives import.meta.url the real one, so both are compared as real paths.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export function isMain(importMetaUrl) {
  try {
    return realpathSync(process.argv[1] || "") === realpathSync(fileURLToPath(importMetaUrl));
  } catch {
    return false;
  }
}
