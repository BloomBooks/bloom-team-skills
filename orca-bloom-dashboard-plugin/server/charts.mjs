// The Charts tab's data. The page asks for each chart on its own (GET /charts/<name>), and only once
// the developer has opened the tab; nothing here runs on a timer. Each reader returns the points that
// its chart draws, worked out here so that the page only draws them.
//
//   open-prs      BloomBooks' open PRs every 6 hours over the last 14 days, split into people's,
//                 Greenhouse workers' and bots' PRs
//   merged-prs    BloomBooks' PRs merged in each month of the last 5 years
//   user-reports  the YouTrack cards that Bloom's problem reports made (reporter auto_report_creator)
//                 in each quarter of the last 10 years, split into resolved and still open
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

// ---- User bug reports ---------------------------------------------------------------------------

/** The `count` calendar quarters that end with the quarter of `now`, oldest first: [{ quarter:
 * "2024 Q3", from: <ms>, to: <ms> }], `to` being the start of the next quarter. */
export function quartersBack(now, count) {
  const d = new Date(now);
  const current = Math.floor(d.getMonth() / 3);
  const quarters = [];
  for (let k = count - 1; k >= 0; k--) {
    const from = new Date(d.getFullYear(), (current - k) * 3, 1);
    const to = new Date(from.getFullYear(), from.getMonth() + 3, 1);
    quarters.push({ quarter: `${from.getFullYear()} Q${from.getMonth() / 3 + 1}`, from: from.getTime(), to: to.getTime() });
  }
  return quarters;
}

/** How many of `issues` ({ created, resolved } in ms, resolved null while open) were created in each
 * of `quarters`, split by whether they are resolved now: [{ quarter, resolved, open }]. */
export function perQuarter(issues, quarters) {
  const rows = quarters.map(q => ({ quarter: q.quarter, resolved: 0, open: 0 }));
  for (const i of issues) {
    const k = quarters.findIndex(q => q.from <= i.created && i.created < q.to);
    if (k >= 0) rows[k][i.resolved ? "resolved" : "open"]++;
  }
  return rows;
}

export async function userReports(now = Date.now()) {
  const quarters = quartersBack(now, 40);
  // Each year's cards are read at the same time, a page of 500 (YouTrack's most) after another.
  const years = [...new Set(quarters.map(q => new Date(q.from).getFullYear()))];
  const ofYear = async year => {
    const query = `reporter: auto_report_creator created: ${year}-01-01 .. ${year}-12-31`;
    const issues = [];
    for (let skip = 0; ; skip += 500) {
      const page = await (await callService("youtrack", `/issues?${new URLSearchParams({ query, fields: "created,resolved", $top: "500", $skip: String(skip) })}`)).json();
      issues.push(...page);
      if (page.length < 500) return issues;
    }
  };
  return { quarters: perQuarter((await Promise.all(years.map(ofYear))).flat(), quarters) };
}

/** The readers by the name in GET /charts/<name>. */
export const CHARTS = { "open-prs": openPrs, "merged-prs": mergedPrs, "user-reports": userReports };
