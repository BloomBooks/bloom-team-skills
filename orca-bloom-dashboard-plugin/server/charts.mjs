// The Charts tab's data. The page asks for each chart on its own (GET /charts/<name>), and only once
// the developer has opened the tab; nothing here runs on a timer. Each reader returns the points that
// its chart draws, worked out here so that the page only draws them.
//
//   open-prs      BloomBooks' open PRs that are not drafts, every 6 hours over the last 14 days, split into people's,
//                 Greenhouse workers' and bots' PRs
//   merged-prs    BloomBooks' PRs merged in each month of the last 5 years
//   reports-by-version  bug reports by end users (byUsers) by the Bloom version that sent each one, split into
//                 release and beta
import { ghJson } from "./gh.mjs";
import { byGreenhouseWorker, graphqlBatches } from "./reviewed.mjs";
import { callService } from "../../bloom-services/sources.mjs";

const ORG = "BloomBooks";
const HOUR = 3600_000, DAY = 24 * HOUR;
const isoDay = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// ---- Open PRs over time -------------------------------------------------------------------------

/** Who a PR is by: "worker" for a Greenhouse worker, whose titles start with its bee (it opens PRs
 * as the bloom-greenhouse app, or under its owner's account); "bot" for any other app (Dependabot,
 * Renovate); and "people" for the rest. */
export function prSource(pr) {
  if (byGreenhouseWorker(pr.title)) return "worker";
  const author = pr.author || {};
  return author.__typename === "Bot" || /\[bot\]$|^dependabot|^renovate/i.test(author.login || "") ? "bot" : "people";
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

/** How many of `prs` ({ createdAt, closedAt, isDraft, title, author }) were open at each of `times`,
 * by who they are by: [{ at, people, worker, bot }]. A PR is open from its creation until it closed.
 * A draft is left out: GitHub says only whether a PR is a draft now, so a PR that is ready for
 * review now counts for all the time it was open. */
export function openAt(prs, times) {
  const spans = prs.filter(pr => !pr.isDraft).map(pr => ({ from: Date.parse(pr.createdAt), to: pr.closedAt ? Date.parse(pr.closedAt) : Infinity, source: prSource(pr) }));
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
      nodes { ... on PullRequest { createdAt closedAt isDraft title url number headRefName repository { name } author { __typename login } } } } }`]);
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
  const shown = open.filter(pr => !pr.isDraft && prSource(pr) !== "bot");
  return { org: ORG, points: openAt([...open, ...closed], times), openNow: openByCardState(shown, await cardStates(shown.map(cardOf).filter(Boolean))) };
}

/** The card that a PR names in its title or branch, such as "BL-16829"; null when it names none. */
export const cardOf = pr => {
  const m = /\bBL-?(\d{4,5})(?!\d)/i.exec(`${pr.title} ${pr.headRefName || ""}`);
  return m ? `BL-${m[1]}` : null;
};

/** The State of each of `cards` in YouTrack: { "BL-16829": "Open" }. A card YouTrack does not find is left out. */
async function cardStates(cards) {
  if (!cards.length) return {};
  const page = await (await callService("youtrack", `/issues?${new URLSearchParams({ query: `issue id: ${[...new Set(cards)].join(", ")}`, fields: "idReadable,customFields(name,value(name))", customFields: "State", $top: "500" })}`)).json();
  return Object.fromEntries(page.map(i => [i.idReadable, i.customFields?.find(c => c.name === "State")?.value?.name ?? "No state"]));
}

const REVIEW_STATE = "Ready For Code Review";
/** How many of the `prs` open now are at each place their card is: [{ state, count }]. Ready For
 * Code Review comes first, then the other states with the most PRs first, then the PRs whose card
 * YouTrack does not know, and last those that name no card. */
export function openByCardState(prs, states) {
  const counts = new Map();
  for (const pr of prs) {
    const card = cardOf(pr);
    const state = !card ? "Names no card" : states[card] ?? "Card not found";
    counts.set(state, (counts.get(state) || 0) + 1);
  }
  const rank = state => (state === REVIEW_STATE ? 0 : state === "Card not found" ? 2 : state === "Names no card" ? 3 : 1);
  return [...counts.entries()].map(([state, count]) => ({ state, count }))
    .sort((a, b) => rank(a.state) - rank(b.state) || b.count - a.count);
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

/** BloomBooks' merged PRs in each of the last 60 months. ask(query) runs a GraphQL query, as for
 * graphqlBatches. GitHub answers 502 when sixty month searches share one request, so they go ten
 * to a request, and graphqlBatches splits any request that GitHub still gives up on. */
export async function mergedPrs(now = Date.now(), ask = query => ghJson(["api", "graphql", "-f", "query=" + query])) {
  const months = monthsBack(now, 60);
  const searches = months.map((m, k) => `m${k}: search(query: "org:${ORG} is:pr is:merged merged:${m.from}..${m.to}", type: ISSUE) { issueCount }`);
  const data = await graphqlBatches(searches, ask, 10);
  return { org: ORG, months: months.map((m, k) => ({ month: m.month, merged: data[`m${k}`].issueCount })) };
}

// ---- Bug reports by version (by end users) -------------------------------------------------------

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
