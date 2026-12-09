// Tests for the Charts tab: how charts.mjs counts each chart's points, and what page/charts.js works
// out from them. Run: node --test "orca-bloom-dashboard-plugin/**/*.test.mjs"
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { prSource, sampleTimes, openAt, monthsBack, VERSIONS, withReports, byUsers, cardOf, openByCardState, mergedPrs } from "./charts.mjs";

test("PRs merged: a request that GitHub answers with 502 is asked again in halves, and every month gets its count", async () => {
  const sizes = [];
  const ask = async query => {
    const aliases = [...query.matchAll(/(m\d+): search/g)].map(m => m[1]);
    sizes.push(aliases.length);
    if (aliases.length > 5) throw new Error("gh api graphql failed: gh: HTTP 502");
    return { data: Object.fromEntries(aliases.map(a => [a, { issueCount: Number(a.slice(1)) }])) };
  };
  const { months } = await mergedPrs(new Date(2026, 11, 9).getTime(), ask);
  assert.equal(months.length, 60);
  assert.equal(months.at(-1).month, "2026-12");
  assert.deepEqual(months.map(m => m.merged), Array.from({ length: 60 }, (_, k) => k));
  assert.ok(Math.max(...sizes) <= 10);
});

test("the version chart asks about 4.0 to 7.9 and keeps only versions with reports from a release or a beta", () => {
  assert.equal(VERSIONS[0], "4.0");
  assert.ok(VERSIONS.includes("6.6") && VERSIONS.includes("5.7"));
  assert.equal(VERSIONS.at(-1), "7.9");
  // 5.7 had only alphas, which are in neither count; 5.8 and 5.9 were never made.
  assert.deepEqual(withReports(["5.6", "5.7", "5.8", "6.0"], [53, 0, 0, 49], [87, 0, 0, 0]), [
    { version: "5.6", release: 53, beta: 87 },
    { version: "6.0", release: 49, beta: 0 },
  ]);
});

test("prSource tells bots, Greenhouse workers and people apart", () => {
  assert.equal(prSource({ title: "Bump lodash", author: { __typename: "Bot", login: "dependabot" } }), "bot");
  assert.equal(prSource({ title: "Bump lodash", author: { __typename: "User", login: "renovate-bot" } }), "bot");
  assert.equal(prSource({ title: "🐝 Fix the crash", author: { __typename: "User", login: "hatton" } }), "worker");
  assert.equal(prSource({ title: "🐝 Fix the crash", author: { __typename: "Bot", login: "bloom-greenhouse" } }), "worker");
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

test("openAt counts a PR from its creation until it closed, by who it is by, and leaves drafts out", () => {
  const prs = [
    { createdAt: "2026-11-01T00:00:00Z", closedAt: null, isDraft: true, title: "Draft", author: { login: "a" } },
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

// page/charts.js, run with just enough of a browser for its chart definitions.
function pageCharts() {
  const colors = { "--muted": "#8b95a5", "--line": "#232a35", "--fg": "#e6eaf0", "--accent": "#5eb1ff", "--agent": "#7fd1ae", "--done": "#c792ea", "--you": "#ffb454", "--font-body": "Segoe UI" };
  const window = {};
  const context = { window, document: { documentElement: {} }, getComputedStyle: () => ({ getPropertyValue: name => colors[name] }), Chart: { defaults: { font: {} } } };
  vm.runInNewContext(fs.readFileSync(fileURLToPath(new URL("../page/charts.js", import.meta.url)), "utf8"), context);
  return Object.fromEntries(window.dashboardCharts.charts.map(c => [c.name, c]));
}

test("PRs merged: one bar a month, and the line says how the last 12 full months compare", () => {
  const months = Array.from({ length: 26 }, (_, i) => ({ month: `20${24 + Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, "0")}`, merged: i < 13 ? 10 : 20 }));
  months[25].merged = 3;
  const { sub, config } = pageCharts()["merged-prs"].draw({ months });
  assert.deepEqual(Array.from(config.data.datasets, d => d.label), ["Merged that month"]);
  assert.match(sub, /^240 merged in the last 12 full months, against 120 in the 12 before\. 3 so far/);
});

test("Open PRs: people's and workers' PRs are counted, and bots' start hidden", () => {
  const points = [{ at: 0, people: 5, worker: 1, bot: 9 }, { at: 1, people: 7, worker: 3, bot: 12 }];
  const { sub, config } = pageCharts()["open-prs"].draw({ points });
  assert.match(sub, /^10 open now \(7 by people, 3 by Greenhouse workers\), against 6 two weeks ago\. Bots have 12 more open\.$/);
  assert.deepEqual(Array.from(config.data.datasets, d => !!d.hidden), [false, false, true]);
});

test("Bug reports by version (by end users): release and beta bars stack, with no line under the title", () => {
  const versions = [{ version: "6.1", release: 77, beta: 25 }, { version: "6.2", release: 42, beta: 78 }, { version: "6.5", release: 0, beta: 16 }];
  const { sub, config } = pageCharts()["reports-by-version"].draw({ versions });
  assert.equal(sub, "");
  assert.deepEqual(Array.from(config.data.datasets, d => d.label), ["Release", "Beta"]);
  assert.equal(config.options.scales.y.stacked, true);
});

test("byUsers leaves out the team's reports and those of anyone who ran a build made from source, and keeps one with no address", () => {
  const report = email => ({ created: 1, customFields: email == null ? [] : [{ name: "Reporter Email", value: email }] });
  const developers = new Set(["noel_chou@sil.org"]);
  const kept = byUsers([report("Colin_Suggett@sil.org"), report(" bharanidharan.j@ecgroup-intl.com"), report("Noel_Chou@sil.org"), report("someone@example.org"), report(null)], developers);
  assert.deepEqual(kept.map(i => i.customFields[0]?.value ?? null), ["someone@example.org", null]);
});


test("cardOf finds the card that a PR's title or branch names", () => {
  assert.equal(cardOf({ title: "Make resized images exactly the size we asked for (BL-16829)", headRefName: "x" }), "BL-16829");
  assert.equal(cardOf({ title: "Fix it", headRefName: "BL-12890DuplicateThumbnails" }), "BL-12890");
  assert.equal(cardOf({ title: "Fix it", headRefName: "JohnThomson/BL-17153" }), "BL-17153");
  assert.equal(cardOf({ title: "PR Skills", headRefName: "PR-Skills" }), null);
});

test("openByCardState counts the PRs at each card State, Ready For Code Review first, then the busiest states, then unknown cards, then PRs with no card", () => {
  const pr = (number, title) => ({ url: `u${number}`, repository: { name: "BloomDesktop" }, number, title, headRefName: "" });
  const groups = openByCardState(
    [pr(1, "A (BL-10001)"), pr(2, "B (BL-10002)"), pr(3, "C (BL-10003)"), pr(4, "D (BL-10004)"), pr(5, "No card"), pr(6, "E (BL-10006)"), pr(7, "F (BL-10007)")],
    { "BL-10001": "In Progress", "BL-10002": "Ready For Code Review", "BL-10003": "In Progress", "BL-10004": "Open", "BL-10007": "Open" });
  assert.deepEqual(groups, [
    { state: "Ready For Code Review", count: 1 },
    { state: "In Progress", count: 2 },
    { state: "Open", count: 2 },
    { state: "Card not found", count: 1 },
    { state: "Names no card", count: 1 },
  ]);
});
