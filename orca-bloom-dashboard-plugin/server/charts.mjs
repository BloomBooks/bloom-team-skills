// The Charts tab's data. The page asks for each chart on its own (GET /charts/<name>), and only once
// the developer has opened the tab; nothing here runs on a timer. Each reader returns the points that
// its chart draws, worked out here so that the page only draws them.
//
//   open-prs      BloomBooks' open PRs every 6 hours over the last 14 days, split into people's,
//                 Greenhouse workers' and bots' PRs
//   merged-prs    BloomBooks' PRs merged in each month of the last 5 years
//   reports-by-version  reports by users (byUsers) by the Bloom version that sent each one, split into
//                 release and beta
import { ghJson } from "./gh.mjs";
import { byGreenhouseWorker } from "./reviewed.mjs";
import { callService } from "../../bloom-services/sources.mjs";

const ORG = "BloomBooks";
const HOUR = 3600_000, DAY = 24 * HOUR;
const isoDay = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// ---- Open PRs over time -------------------------------------------------------------------------

/** Who a PR is by: "bot" for an app (Dependabot, Renovate), "worker" for a Greenhouse worker, whose
 * titles start with its bee, and "people" for the rest. */
export function prSource(pr) {
  const author = pr.author || {};
  if (author.__typename === "Bot" || /\[bot\]$|^dependabot|^renovate/i.test(author.login || "")) return "bot";
  return byGreenhouseWorker(pr.title) ? "worker" : "people";
}

/** The times at which the open-PR chart counts: every `stepHours` from local midnight `days` days
 * before `now`, and then `now` itself. */
export function sampleTimes(now, days = 14, stepHours = 6) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - days);
  const times = [];
  for (let t = new Date(start); t.getTime() < now; t.setHours(t.getHours() + stepHours)) times.push(t.getTime());
  times.push(now);
  return times;
}

/** How many of `prs` ({ createdAt, closedAt, title, author }) were open at each of `times`, by who
 * they are by: [{ at, people, worker, bot }]. A PR is open from its creation until it closed. */
export function openAt(prs, times) {
  const spans = prs.map(pr => ({ from: Date.parse(pr.createdAt), to: pr.closedAt ? Date.parse(pr.closedAt) : Infinity, source: prSource(pr) }));
  return times.map(at => {
    const point = { at, people: 0, worker: 0, bot: 0 };
    for (const s of spans) if (s.from <= at && at < s.to) point[s.source]++;
    return point;
  });
}

/** Every PR that a GitHub search finds (at most the 1000 that a search returns), with what openAt reads. */
async function searchPrs(query) {
  const prs = [];
  for (let after = null; ;) {
    const page = await ghJson(["api", "graphql", "-f", `query=query { search(query: ${JSON.stringify(query)}, type: ISSUE, first: 100${after ? `, after: ${JSON.stringify(after)}` : ""}) {
      pageInfo { hasNextPage endCursor }
      nodes { ... on PullRequest { createdAt closedAt title author { __typename login } } } } }`]);
    const search = page.data.search;
    prs.push(...search.nodes.filter(n => n.createdAt));
    if (!search.pageInfo.hasNextPage) return prs;
    after = search.pageInfo.endCursor;
  }
}

export async function openPrs(now = Date.now()) {
  const times = sampleTimes(now);
  // The PRs open now, and those that closed since the first time counted, are all that were open at any of them.
  const since = isoDay(new Date(times[0]));
  const [open, closed] = await Promise.all([searchPrs(`org:${ORG} is:pr is:open`), searchPrs(`org:${ORG} is:pr closed:>=${since}`)]);
  return { org: ORG, points: openAt([...open, ...closed], times) };
}

// ---- PRs merged ---------------------------------------------------------------------------------

/** The `count` calendar months that end with the month of `now`, oldest first: [{ month: "2024-03",
 * from: "2024-03-01", to: "2024-03-31" }]. */
export function monthsBack(now, count) {
  const months = [];
  const d = new Date(now);
  for (let k = count - 1; k >= 0; k--) {
    const first = new Date(d.getFullYear(), d.getMonth() - k, 1);
    const last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
    months.push({ month: isoDay(first).slice(0, 7), from: isoDay(first), to: isoDay(last) });
  }
  return months;
}

export async function mergedPrs(now = Date.now()) {
  const months = monthsBack(now, 60);
  // One GraphQL request asks GitHub's search for every month's count.
  const searches = months.map((m, k) => `m${k}: search(query: "org:${ORG} is:pr is:merged merged:${m.from}..${m.to}", type: ISSUE) { issueCount }`);
  const answer = await ghJson(["api", "graphql", "-f", `query=query { ${searches.join("\n")} }`]);
  return { org: ORG, months: months.map((m, k) => ({ month: m.month, merged: answer.data[`m${k}`].issueCount })) };
}

// ---- Reports by users per version ----------------------------------------------------------------

// A report by a user is a card that Bloom's problem report dialog made in BL (reporter
// auto_report_creator) for someone outside the team, from a release or a beta of Bloom. The same
// reporter also files the harvester's reports, in BH. The team's own reports come from the addresses
// below, and from any address that has ever sent a report from a build of Bloom made from its source
// code, since only a developer runs one.
const REPORTS = "project: BL reporter: auto_report_creator";
export const TEAM_ADDRESSES = new Set([
  "colin_suggett@sil.org", "heather_sullivan@sil.org", "bharanidharan.j@ecgroup-intl.com", "saibharanidharan76@gmail.com",
  "john_hatton@sil.org", "john_thomson@sil.org", "stephen_mcconnel@sil.org", "andrew_polk@sil.org",
  "suzanne_hatton@sil.org", "len_wallstrom@sil.org", "fraser_bennett@sil-lead.org", "fraser_bennett@sil.org",
]);

// A report's description has a line such as "Version: Version 6.5.1234 Beta", and the next line
// starts "CommandLine:". So the phrase "<channel> CommandLine" finds the reports from one channel,
// and matches nowhere else in a report. Bloom 3 wrote a build date there instead of a channel, so
// the version chart starts at 4.0.
const fromChannel = channel => `"${channel} CommandLine"`;
/** The channels that each bar of the version chart counts. Alpha, Developer/Debug and FAL (a
 * separate build, BloomFAL.exe) are in neither. */
export const CHANNELS = { release: ["Release", "ReleaseInternal"], beta: ["Beta", "BetaInternal"] };

/** The address in a report's Reporter Email field, in lower case; "" when it has none. */
const reporterOf = issue => String(issue.customFields?.find(c => c.name === "Reporter Email")?.value ?? "").trim().toLowerCase();

/** The `issues` that someone outside the team reported: neither one of TEAM_ADDRESSES nor one of
 * `developers`. A report with no Reporter Email is kept. */
export const byUsers = (issues, developers = new Set()) => issues.filter(i => { const e = reporterOf(i); return !TEAM_ADDRESSES.has(e) && !developers.has(e); });

/** Every report that `query` finds among REPORTS, with its id, creation time and Reporter Email. */
async function reportsFound(query) {
  const issues = [];
  for (let skip = 0; ; skip += 500) {
    const page = await (await callService("youtrack", `/issues?${new URLSearchParams({ query: `${REPORTS} ${query}`, fields: "idReadable,created,customFields(name,value)", customFields: "Reporter Email", $top: "500", $skip: String(skip) })}`)).json();
    issues.push(...page);
    if (page.length < 500) return issues;
  }
}

/** The address of everyone who has sent a report from a build of Bloom made from its source code
 * ("Developer/Debug"). */
const developerAddresses = async () => new Set((await reportsFound(fromChannel("Developer/Debug"))).map(reporterOf).filter(Boolean));

/** Every version that the version chart asks about, oldest first: 4.0 to 7.9. */
export const VERSIONS = [4, 5, 6, 7].flatMap(major => Array.from({ length: 10 }, (_, minor) => `${major}.${minor}`));

/** `versions` with their counts from releases and betas ([{ version, release, beta }]), leaving out
 * each version with neither: a number that Bloom skipped, one that only ever had alphas (5.7), or
 * one it has not reached. */
export function withReports(versions, release, beta) {
  return versions.map((version, k) => ({ version, release: release[k], beta: beta[k] })).filter(v => v.release + v.beta > 0);
}

/** Runs the `tasks` (functions that return promises), at most `limit` at a time, and returns their results in order. */
async function atMost(limit, tasks) {
  const results = [];
  let next = 0;
  await Promise.all(Array.from({ length: limit }, async () => {
    while (next < tasks.length) { const k = next++; results[k] = await tasks[k](); }
  }));
  return results;
}

export async function reportsByVersion() {
  const developers = await developerAddresses();
  // One search for each version and channel.
  const count = (version, channels) => async () => {
    const found = await Promise.all(channels.map(c => reportsFound(`"Version: Version ${version}" ${fromChannel(c)}`)));
    return byUsers(found.flat(), developers).length;
  };
  const counts = await atMost(8, VERSIONS.flatMap(v => [count(v, CHANNELS.release), count(v, CHANNELS.beta)]));
  return { versions: withReports(VERSIONS, counts.filter((_, k) => k % 2 === 0), counts.filter((_, k) => k % 2 === 1)) };
}

/** The readers by the name in GET /charts/<name>. */
export const CHARTS = { "open-prs": openPrs, "merged-prs": mergedPrs, "reports-by-version": reportsByVersion };
