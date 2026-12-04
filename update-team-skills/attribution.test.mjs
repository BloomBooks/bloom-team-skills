import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_ATTRIBUTION, withoutClaudeAttribution } from "./attribution.mjs";

test("turns Claude's attribution off where the settings do not mention it, keeping everything else", () => {
    const settings = { hooks: { SessionStart: [] }, model: "opus" };
    assert.deepEqual(withoutClaudeAttribution(settings), { ...settings, attribution: NO_ATTRIBUTION });
});

test("changes nothing when it is off already", () => {
    assert.equal(withoutClaudeAttribution({ attribution: { ...NO_ATTRIBUTION } }), null);
});

test("leaves an attribution that the developer set themselves", () => {
    assert.equal(withoutClaudeAttribution({ attribution: { commit: "Made with help from Claude" } }), null);
});
