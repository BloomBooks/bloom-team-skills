// Tests for the Charts tab: how charts.mjs counts each chart's points, and what page/charts.js works
// out from them. Run: node --test "orca-bloom-dashboard-plugin/**/*.test.mjs"
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { prSource, sampleTimes, openAt, monthsBack, quartersBack, perQuarter } from "./charts.mjs";

test("prSource tells bots, Greenhouse workers and people apart", () => {
  assert.equal(prSource({ title: "Bump lodash", author: { __typename: "Bot", login: "dependabot" } }), "bot");
  assert.equal(prSource({ title: "Bump lodash", author: { __typename: "User", login: "renovate-bot" } }), "bot");
  assert.equal(prSource({ title: "🐝 Fix the crash", author: { __typename: "User", login: "hatton" } }), "worker");
  assert.equal(prSource({ title: "Fix the crash", author: { __typename: "User", login: "hatton" } }), "people");
  assert.equal(prSource({ title: "Fix the crash", author: null }), "people");
});

test("sampleTimes counts every 6 hours from midnight 14 days back, and ends at now", () => {
  const now = new Date(2026, 11, 8, 13, 30).getTime();
  const times = sampleTimes(now);
  assert.equal(times[0], new Date(2026, 10, 24).getTime());
  assert.equal(times[1] - times[0], 6 * 3600_000);
  assert.equal(times.at(-1), now);
  assert.equal(times.at(-2), new Date(2026, 11, 8, 12).getTime());
  assert.equal(times.length, 14 * 4 + 3 + 1);
});

test("openAt counts a PR from its creation until it closed, by who it is by", () => {
  const prs = [
    { createdAt: "2026-12-01T00:00:00Z", closedAt: null, title: "A", author: { login: "a" } },
    { createdAt: "2026-12-01T00:00:00Z", closedAt: "2026-12-03T00:00:00Z", title: "🐝 B", author: { login: "a" } },
    { createdAt: "2026-12-02T00:00:00Z", closedAt: null, title: "C", author: { __typename: "Bot", login: "x" } },
  ];
  const at = s => Date.parse(s);
  const points = openAt(prs, [at("2026-11-30T00:00:00Z"), at("2026-12-01T00:00:00Z"), at("2026-12-02T12:00:00Z"), at("2026-12-03T00:00:00Z")]);
  assert.deepEqual(points.map(({ people, worker, bot }) => [people, worker, bot]), [[0, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]]);
});

test("monthsBack gives whole calendar months ending with the current one", () => {
  const months = monthsBack(new Date(2026, 1, 10).getTime(), 3);
  assert.deepEqual(months, [
    { month: "2025-12", from: "2025-12-01", to: "2025-12-31" },
    { month: "2026-01", from: "2026-01-01", to: "2026-01-31" },
    { month: "2026-02", from: "2026-02-01", to: "2026-02-28" },
  ]);
});

test("quartersBack and perQuarter count each report in the quarter it was made, resolved or open", () => {
  const quarters = quartersBack(new Date(2026, 11, 8).getTime(), 3);
  assert.deepEqual(quarters.map(q => q.quarter), ["2026 Q2", "2026 Q3", "2026 Q4"]);
  const rows = perQuarter([
    { created: new Date(2026, 3, 1).getTime(), resolved: 1 },
    { created: new Date(2026, 5, 30, 23).getTime(), resolved: null },
    { created: new Date(2026, 6, 1).getTime(), resolved: null },
    { created: new Date(2025, 11, 31).getTime(), resolved: 1 },
  ], quarters);
  assert.deepEqual(rows, [
    { quarter: "2026 Q2", resolved: 1, open: 1 },
    { quarter: "2026 Q3", resolved: 0, open: 1 },
    { quarter: "2026 Q4", resolved: 0, open: 0 },
  ]);
});

// page/charts.js, run with just enough of a browser for its chart definitions.
function pageCharts() {
  const colors = { "--muted": "#8b95a5", "--line": "#232a35", "--fg": "#e6eaf0", "--accent": "#5eb1ff", "--agent": "#7fd1ae", "--done": "#c792ea", "--you": "#ffb454", "--font-body": "Segoe UI" };
  const window = {};
  const context = { window, document: { documentElement: {} }, getComputedStyle: () => ({ getPropertyValue: name => colors[name] }), Chart: { defaults: { font: {} } } };
  vm.runInNewContext(fs.readFileSync(fileURLToPath(new URL("../page/charts.js", import.meta.url)), "utf8"), context);
  return Object.fromEntries(window.dashboardCharts.charts.map(c => [c.name, c]));
}

test("PRs merged: the six-month average leaves out the current month, and the line says how the last 12 full months compare", () => {
  const months = Array.from({ length: 26 }, (_, i) => ({ month: `20${24 + Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, "0")}`, merged: i < 13 ? 10 : 20 }));
  months[25].merged = 3;
  const { sub, config } = pageCharts()["merged-prs"].draw({ months });
  const average = config.data.datasets.find(d => d.type === "line").data;
  assert.equal(average[4], null);
  assert.equal(average[5], 10);
  assert.equal(average[15], Math.round((10 * 3 + 20 * 3) / 6));
  assert.equal(average[25], null, "the current month has no average");
  assert.match(sub, /^240 merged in the last 12 full months, against 120 in the 12 before\. 3 so far/);
});

test("Open PRs: people's and workers' PRs are counted, and bots' start hidden", () => {
  const points = [{ at: 0, people: 5, worker: 1, bot: 9 }, { at: 1, people: 7, worker: 3, bot: 12 }];
  const { sub, config } = pageCharts()["open-prs"].draw({ points });
  assert.match(sub, /^10 open now \(7 by people, 3 by Greenhouse workers\), against 6 two weeks ago\. Bots have 12 more open\.$/);
  assert.deepEqual(Array.from(config.data.datasets, d => !!d.hidden), [false, false, true]);
});

test("User bug reports: the line counts the last four full quarters and every report still open", () => {
  const quarters = Array.from({ length: 10 }, (_, i) => ({ quarter: `20${17 + Math.floor(i / 4)} Q${i % 4 + 1}`, resolved: i, open: 1 }));
  const { sub } = pageCharts()["user-reports"].draw({ quarters });
  // The last full quarters are 5..8: 5+6+7+8 resolved plus 4 open; the four before are 1..4 plus 4.
  assert.match(sub, /^30 reports in the last four full quarters, against 14 in the four before\. 10 of the ten years' reports are still open\.$/);
});
