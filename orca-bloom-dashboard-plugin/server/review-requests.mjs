// The open PRs on which someone has asked the developer, by name, for a review: the dashboard's
// "Yours to review" list. A request to a team the developer is on does not count, nor does a
// draft PR, nor a PR whose request was taken back or answered (GitHub drops the request once the
// developer submits a review, and adds it again when the author re-requests one).
//
// Run on its own to see the list: node review-requests.mjs

import { execFileSync } from "node:child_process";
import { bareTitle, cardOf, orgsQuery, workstreamOf } from "./row-facts.mjs";
import { byGreenhouseWorker, graphqlBatches } from "./reviewed.mjs";
import { isMain } from "../../is-main.mjs";

/**
 * Asks GitHub for the open PRs in the team's organizations that request a review from
 * `githubLogin`, and returns requestLines of them, each with the lines its PR adds and removes
 * (additions and deletions, null when GitHub did not give them) and whether the developer added
 * the request themselves (claimed). Throws when gh cannot search.
 */
export function reviewRequests(githubLogin) {
  const q = `is:pr is:open ${orgsQuery} user-review-requested:${githubLogin}`;
  const out = execFileSync("gh", ["api", "-X", "GET", "search/issues", "-f", "q=" + q, "-f", "per_page=100"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 16 << 20, windowsHide: true });
  const lines = requestLines(JSON.parse(out).items);
  // GitHub's search gives neither the line counts nor who asked, so they come from GraphQL.
  const more = graphqlBatches(lines.map((l, k) => {
    const [, owner, repo, number] = l.pr.match(/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/) || [];
    return `p${k}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(repo)}) { pullRequest(number: ${number}) { additions deletions
      timelineItems(itemTypes: [REVIEW_REQUESTED_EVENT], last: 50) { nodes { ... on ReviewRequestedEvent { actor { login } requestedReviewer { ... on User { login } } } } } } }`;
  }));
  return lines.map((l, k) => {
    const pr = more[`p${k}`]?.pullRequest;
    return { ...l, additions: pr?.additions ?? null, deletions: pr?.deletions ?? null, claimed: selfRequested(pr?.timelineItems?.nodes || [], githubLogin) };
  });
}

/**
 * Whether the latest request for a review from `login` was made by `login` themselves, from a
 * PR's ReviewRequestedEvents ([{ actor: { login }, requestedReviewer: { login } }], oldest first).
 */
export function selfRequested(events, login) {
  const me = login.toLowerCase();
  const lc = u => (u?.login || "").toLowerCase();
  const last = events.filter(e => lc(e.requestedReviewer) === me).at(-1);
  return !!last && lc(last.actor) === me;
}

/**
 * The list's lines from GitHub's search results, oldest request first so the PR that has waited
 * longest is on top: [{ id, url, summary, workstream, pr, author, openedAt }], where summary is
 * the PR's title without its leading emoji (bareTitle) and workstream is its workstream's emoji. id is the card the title names,
 * with url its YouTrack page, or "<repo>#<number>" with url the PR's. A draft PR is left out: its
 * author has taken it back to work on, so the request waits until the PR is ready again.
 */
export function requestLines(items) {
  return items.filter(i => !i.draft).map(i => {
    const repo = i.repository_url.split("/").pop();
    const card = cardOf(i.title);
    return {
      id: card || `${repo}#${i.number}`,
      url: card ? "https://issues.bloomlibrary.org/youtrack/issue/" + card : i.html_url,
      summary: bareTitle(i.title), workstream: workstreamOf(i.title), pr: i.html_url, author: i.user?.login || "", byWorker: byGreenhouseWorker(i.title), openedAt: i.created_at,
    };
  }).sort((a, b) => a.openedAt.localeCompare(b.openedAt));
}

if (isMain(import.meta.url)) {
  const { developer } = await import("../../developer.mjs");
  const dev = await developer();
  for (const l of reviewRequests(dev.github)) console.log(`${l.id.padEnd(22)} ${l.author.padEnd(16)} ${l.pr}  ${l.summary}`);
}
