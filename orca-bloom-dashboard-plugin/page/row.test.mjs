// Tests for the time wording in row.js, a plain browser script that the page loads with a <script>
// tag, so the test runs it in a context of its own. Run: node --test "orca-bloom-dashboard-plugin/**/*.test.mjs"
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const context = vm.createContext({});
vm.runInContext(fs.readFileSync(new URL("./row.js", import.meta.url), "utf8"), context);
const { daysAgo } = context;

test("daysAgo counts calendar days in the viewer's time zone, not 24-hour spans", () => {
  const now = new Date(2026, 11, 3, 9, 0);
  const at = (day, hour) => new Date(2026, 11, day, hour, 0).toISOString();
  assert.equal(daysAgo(at(3, 1), now), "Today");
  assert.equal(daysAgo(at(2, 23), now), "Yesterday", "ten hours ago, but on the day before");
  assert.equal(daysAgo(at(2, 1), now), "Yesterday");
  assert.equal(daysAgo(at(1, 23), now), "2 days ago");
  assert.equal(daysAgo(new Date(2026, 10, 3, 12, 0).toISOString(), now), "30 days ago");
  assert.equal(daysAgo(at(4, 1), now), "Today", "a time later than now");
  assert.equal(daysAgo("", now), "");
});
