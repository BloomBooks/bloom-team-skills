import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const tools = fileURLToPath(new URL("./tools.mjs", import.meta.url));

test("tools.mjs prints a failed command's error and exits with code 1", () => {
    const result = spawnSync(process.execPath, [tools, "youtrack-upload", "BL-1"], { encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /usage: youtrack-upload <issue id> <file>/);
});
