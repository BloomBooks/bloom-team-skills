// The open PRs on which someone has asked the developer, by name, for a review: the dashboard's
// "Yours to review" list. A request to a team the developer is on does not count, nor does a
// draft PR, nor a PR whose request was taken back or answered (GitHub drops the request once the
// developer submits a review, and adds it again when the author re-requests one).
//
// The list also holds the open PRs that someone else opened and assigned to the developer, while
// the PR is the developer's turn (assignedFollowUp): GitHub never drops an assignment, so the
// rules of "Back with you for review" (cardFollowUps in reviewed.mjs) say whose turn it is.
//
// Run on its own to see the list: node review-requests.mjs

import { ghJson } from "./gh.mjs";
import { bareTitle, cardOf, orgsQuery, workstreamOf } from "./row-facts.mjs";
import { byGreenhouseWorker, cardFollowUps, graphqlBatches, readyToMerge, somePrs } from "./reviewed.mjs";
import { CLAIM_FIELDS, openClaims } from "./claims.mjs";
import { isMain } from "../../is-main.mjs";

/**
 * The "Yours to review" list for `githubLogin`: requestedLines and assignedLines together, the PR
 * that was opened first on top. A PR that both asks for the developer's review and is assigned to
 * them is listed once, as a request. Throws when gh cannot search.
 */
export async function reviewRequests(githubLogin) {
  const requested = await requestedLines(githubLogin);
  const assigned = await assignedLines(githubLogin, new Set(requested.map(l => l.pr)));
  return [...requested, ...assigned].sort((a, b) => a.openedAt.localeCompare(b.openedAt));
}

/**
 * Asks GitHub for the open PRs in the team's organizations that request a review from
 * `githubLogin`, and returns requestLines of them, each with the lines its PR adds and removes
 * (additions and deletions, null when GitHub did not give them), whether the developer added
 * the request themselves (claimed), and, while that claim waits for the developer's review, when
 * they made it (claimedAt, ISO; null otherwise; see claims.mjs). Throws when gh cannot search.
 */
async function requestedLines(githubLogin) {
  const q = `is:pr is:open ${orgsQuery} user-review-requested:${githubLogin}`;
  const lines = requestLines((await ghJson(["api", "-X", "GET", "search/issues", "-f", "q=" + q, "-f", "per_page=100"])).items);
  // GitHub's search gives neither the line counts nor who asked and when, so they come from GraphQL.
  const more = await graphqlBatches(lines.map((l, k) => {
    const [, owner, repo, number] = l.pr.match(/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/) || [];
    return `p${k}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(repo)}) { pullRequest(number: ${number}) { additions deletions
      ${CLAIM_FIELDS} } }`;
  }));
  return lines.map((l, k) => {
    const pr = more[`p${k}`]?.pullRequest;
    const events = pr?.timelineItems?.nodes || [];
    const claim = openClaims({ requested: [githubLogin], events, reviews: pr?.reviews?.nodes || [] })[0];
    return { ...l, additions: pr?.additions ?? null, deletions: pr?.deletions ?? null, claimed: selfRequested(events, githubLogin), claimedAt: claim?.at ?? null };
  });
}

/**
 * Asks GitHub for the open PRs in the team's organizations that are assigned to `githubLogin` and
 * that someone else opened, leaving out the PRs in `skip` (URLs), and returns requestLines of the
 * ones that are the developer's turn, each with `assigned` (assignedFollowUp's answer), its line
 * counts, GitHub's mergeStateStatus (mergeState) and whether that lets the PR merge now
 * (readyToMerge). Throws when gh cannot search.
 */
async function assignedLines(githubLogin, skip) {
  const q = `is:pr is:open ${orgsQuery} assignee:${githubLogin} -author:${githubLogin}`;
  const lines = requestLines((await ghJson(["api", "-X", "GET", "search/issues", "-f", "q=" + q, "-f", "per_page=100"])).items).filter(l => !skip.has(l.pr));
  const prs = await somePrs(lines.map(l => l.pr), githubLogin);
  return lines.flatMap(l => {
    const pr = prs.get(l.pr);
    const assigned = pr ? assignedFollowUp(pr, githubLogin.toLowerCase()) : null;
    return assigned ? [{ ...l, additions: pr.additions, deletions: pr.deletions, claimed: false, claimedAt: null, assigned, mergeState: pr.mergeState, readyToMerge: readyToMerge(pr.mergeState) }] : [];
  });
}

/**
 * Whether an open PR assigned to the developer `me` (a lower-case GitHub login) is their turn, by
 * the rules of "Back with you for review" (cardFollowUps), given the PR as prFacts gives it: "new"
 * when they have not commented on it, "responded" when its author has commented, reviewed or
 * pushed since their last comment, "approved" when their latest review approved it and it waits to
 * be merged; null when it waits on its author, or is a draft, merged or closed. Being assigned
 * makes it the developer's review even when it asks others, by name, to review it.
 */
export function assignedFollowUp(pr, me) {
  if (pr.merged || pr.closed) return null;
  const f = cardFollowUps([{ ...pr, requested: [] }], me)[0];
  return f && f.followUp !== "forgot" ? f.followUp : null;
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
 * longest is on top: [{ id, url, summary, pr, author, openedAt }]. id is the card the title names,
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
  for (const l of await reviewRequests(dev.github)) console.log(`${l.id.padEnd(22)} ${l.author.padEnd(16)} ${l.pr}  ${l.summary}`);
}
