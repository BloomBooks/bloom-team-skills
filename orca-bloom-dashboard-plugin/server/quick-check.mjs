// The first step of the page's Refresh: in about a second, the facts that a developer who presses
// Refresh usually wants, ahead of the gathers that read everything (gather.mjs).
//
// Two kinds of read run at once:
// - by id, the cards and PRs that the page shows, so that a PR that merged or closed and a card
//   whose State changed or that was resolved change or leave the page;
// - by name, what the page should show and does not yet: the developer's open PRs (GitHub's
//   author:), the PRs that ask for their review (review-requests.mjs), and the unresolved cards
//   assigned to them (YouTrack's Assignee:).
// A PR for the developer's card that someone else opened answers to neither name, so it waits for
// the core gather, which reads the PRs on the branches of the developer's worktrees.
//
// Run on its own to see what it finds: node quick-check.mjs

import { ghGraphql } from "./gh.mjs";
import { FIELDS, cardFrom, forBoard, perCard, prRecord, prRepos, yt } from "./gather.mjs";
import { reviewRequests as requestsFor } from "./review-requests.mjs";
import { isMain } from "../../is-main.mjs";

// The fields of a PR that the dashboard's PR records (gather.mjs, openPrs) are made from.
const PR_FIELDS = `url number title state headRefName baseRefName isDraft mergeable reviewDecision additions deletions changedFiles updatedAt body
  repository { nameWithOwner }
  reviewRequests(first: 20) { nodes { requestedReviewer { ... on User { login } } } }
  commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes { __typename
    ... on CheckRun { name status conclusion } ... on StatusContext { context state } } } } } } }`;

/** GraphQL for the PRs at `urls`, each with PR_FIELDS, by id: one aliased field per PR. */
export function prsById(urls) {
  return urls.map((url, k) => {
    const [, owner, repo, number] = url.match(/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/) || [];
    return owner ? `p${k}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(repo)}) { pullRequest(number: ${number}) { ${PR_FIELDS} } }` : "";
  }).filter(Boolean);
}
/**
 * The GraphQL query that reads the PRs at `urls` by id, and finds the open PRs that `githubLogin`
 * opened in `repos` ("owner/name"). The search asks only for what tells a PR that the page lacks,
 * because the developer has many open PRs on other boards and their full fields take seconds.
 */
export function prQuery(urls, githubLogin, repos) {
  const mine = `is:pr is:open author:${githubLogin} ${repos.map(r => "repo:" + r).join(" ")}`;
  return "{" + [...prsById(urls), `mine: search(query: ${JSON.stringify(mine)}, type: ISSUE, first: 100) { nodes { ... on PullRequest { url title headRefName } } }`].join("\n") + "}";
}

/** The PRs that a prQuery answer's data read by id ([node]), and those its search found ([{ url, title, headRefName }]). */
export function prNodes(data) {
  const entries = Object.entries(data || {});
  return {
    byId: entries.filter(([k]) => k !== "mine").map(([, v]) => v?.pullRequest).filter(n => n?.url),
    found: (data?.mine?.nodes || []).filter(n => n?.url),
  };
}

// The GitHub repos ("owner/name", lower case) whose PRs the gather reads (gather.mjs, prRepos).
export const gatheredRepos = remote => prRepos(remote.worktrees || []).map(r => r.toLowerCase());

/**
 * The YouTrack issues `ids` ([] for none). One search reads them all; YouTrack refuses the whole
 * search when one id no longer exists (a card moved or deleted), so then each is read on its own
 * and a missing one is left out.
 */
export async function issuesById(ids, yt) {
  if (!ids.length) return [];
  try { return await yt("/issues", { query: "issue id: " + ids.join(", "), fields: FIELDS, $top: "500" }); }
  catch { return (await Promise.all(ids.map(id => yt("/issues/" + id, { fields: FIELDS }).catch(() => null)))).filter(Boolean); }
}

/**
 * The URLs of the `found` PRs that are not in `shown` and that the board keeps (gather.mjs,
 * forBoard), given `cards`, the fresh cards that the page shows or may gain.
 */
export function prsToAdd(found, shown, cards, board) {
  const known = new Set(shown);
  const { onBoard } = forBoard(cards, board);
  return found.filter(n => !known.has(n.url) && perCard(n).some(p => onBoard(p.card))).map(n => n.url);
}

/**
 * Reads the facts: { issues: [YouTrack issue] (the shown cards by id, and the unresolved ones
 * assigned to the developer), prs: [GitHub PR node] (the shown PRs by id, and the developer's open
 * PRs that the page lacks and may gain, prsToAdd), reviewRequests
 * (review-requests.mjs's lines) }. Throws when YouTrack or GitHub cannot be read.
 *   remote  the service's last gather, whose cards and PRs are read by id
 *   dev     { github, youtrack: { login } }
 *   yt      (path, params) -> the JSON YouTrack answers
 */
export async function quickRead(remote, dev, yt) {
  const urls = [...new Set((remote.prs || []).map(p => p.url))];
  const [byId, assigned, gh, reviewRequests] = await Promise.all([
    issuesById((remote.cards || []).map(c => c.id), yt),
    yt("/issues", { query: `Assignee: {${dev.youtrack.login}} #Unresolved`, fields: FIELDS, $top: "500" }),
    ghGraphql(prQuery(urls, dev.github, gatheredRepos(remote))),
    requestsFor(dev.github),
  ]);
  const { byId: prs, found } = prNodes(gh.data);
  const cards = [...byId, ...assigned].map(i => cardFrom(i, dev.youtrack.login));
  const added = prsToAdd(found, urls, cards, remote.board);
  if (added.length) prs.push(...prNodes((await ghGraphql("{" + prsById(added).join("\n") + "}")).data).byId);
  return { issues: [...byId, ...assigned], prs, reviewRequests };
}

/** A PR as GitHub's GraphQL gives it (PR_FIELDS), in the shape that `gh pr list --json` gives, for
 * gather.mjs's prRecord. */
export function asGhPr(n) {
  return {
    number: n.number, url: n.url, title: n.title, headRefName: n.headRefName, baseRefName: n.baseRefName, isDraft: n.isDraft, mergeable: n.mergeable,
    reviewDecision: n.reviewDecision || "", additions: n.additions, deletions: n.deletions, changedFiles: n.changedFiles, updatedAt: n.updatedAt,
    reviewRequests: (n.reviewRequests?.nodes || []).map(r => ({ login: r.requestedReviewer?.login })),
    statusCheckRollup: n.commits?.nodes?.[0]?.commit?.statusCheckRollup?.contexts?.nodes, body: n.body,
  };
}

/**
 * The service's gather (remote) with the quick check's facts (quickRead) put in, by the rules
 * that gather.mjs keeps cards and PRs by, and notes of what changed:
 * { next, notes: [string] }.
 * - A card that the page shows takes its fresh facts, and leaves when it is neither assigned to
 *   the developer nor named by one of their worktrees, or when it moved off the page's board. When
 *   the page shows one board, its PRs leave with it (gather.mjs, forBoard). A card assigned to the developer that the page lacks joins
 *   it when it is on the page's board.
 * - A PR that the page shows takes its fresh facts, and leaves once it is merged or closed. An open
 *   PR of the developer's that the page lacks joins it, one record for each card it names, when it
 *   is in a repo that the gather reads (one of the worktrees', or BloomDesktop) and its card is on
 *   the page; it has no preflight report's decisions until the next gather reads them.
 * - "Yours to review" becomes the fresh list.
 */
export function applyQuick(remote, facts, youtrackLogin) {
  const notes = [];
  const fresh = new Map(facts.issues.map(i => [i.idReadable, cardFrom(i, youtrackLogin)]));
  const named = new Set((remote.worktrees || []).map(w => w.card));
  const known = new Set(remote.cards.map(c => c.id));
  // The gather keeps the cards assigned to the developer and the cards that a worktree names, then
  // those on the page's board (gather.mjs, forBoard).
  const wanted = [];
  for (const old of remote.cards) {
    const c = fresh.get(old.id) ?? old;
    if (c.state !== old.state) notes.push(`${c.id}: State ${old.state} -> ${c.state}`);
    if (c.assignedToDeveloper || named.has(c.id)) wanted.push(c);
    else notes.push(`${c.id} left the page: no longer assigned to you`);
  }
  for (const c of fresh.values()) if (!known.has(c.id) && c.assignedToDeveloper) wanted.push(c);
  const { kept: cards, onBoard } = forBoard(wanted, remote.board);
  const onPage = new Set(cards.map(c => c.id));
  for (const c of wanted) {
    if (known.has(c.id) && !onPage.has(c.id)) notes.push(`${c.id} left the page: moved to ${c.board || "no board"}`);
    if (!known.has(c.id) && onPage.has(c.id)) notes.push(`${c.id} joined the page: assigned to you`);
  }

  const nodes = new Map(facts.prs.map(n => [n.url, n]));
  const update = (p, n) => {
    const fields = prRecord(asGhPr(n), p.repo);
    return { ...p, ...fields, reportDecisions: fields.report === p.report ? p.reportDecisions ?? null : null };
  };
  const prs = [];
  const gone = new Set();
  for (const p of remote.prs) {
    if (!onBoard(p.card)) continue;
    const n = nodes.get(p.url);
    if (!n) { prs.push(p); continue; }
    if (n.state !== "OPEN") { gone.add(`PR ${p.number} is ${n.state.toLowerCase()}`); continue; }
    if (n.isDraft !== p.isDraft) notes.push(`${p.card || "PR " + p.number}: PR ${p.number} is ${n.isDraft ? "draft" : "ready"}`);
    prs.push(update(p, n));
  }
  notes.push(...gone);
  const shown = new Set(remote.prs.map(p => p.url));
  const repos = new Set(gatheredRepos(remote));
  for (const n of nodes.values()) {
    const repo = n.repository?.nameWithOwner?.toLowerCase();
    if (shown.has(n.url) || n.state !== "OPEN" || !repos.has(repo)) continue;
    for (const p of perCard(update({ repo, reportDecisions: null }, n))) {
      if (!onBoard(p.card)) continue;
      prs.push(p);
      notes.push(`${p.card || "PR " + n.number}: PR ${n.number} joined the page`);
    }
  }
  return { next: { ...remote, cards, prs, reviewRequests: facts.reviewRequests ?? remote.reviewRequests }, notes };
}

// node quick-check.mjs: what the check finds, against the dashboard's last saved gather.
if (isMain(import.meta.url)) {
  const fs = await import("node:fs");
  const { developer } = await import("../../developer.mjs");
  const { dataFile } = await import("./env.mjs");
  const cache = JSON.parse(fs.readFileSync(process.argv[2] || dataFile("cache.json"), "utf8"));
  const remote = cache.remote ?? cache;
  const dev = await developer();
  const t = Date.now();
  const facts = await quickRead(remote, dev, yt);
  const { next, notes } = applyQuick(remote, facts, dev.youtrack.login);
  console.log(`read in ${Date.now() - t} ms: ${facts.issues.length} cards, ${facts.prs.length} PRs, ${facts.reviewRequests.length} review requests`);
  console.log(`page: ${next.cards.length} cards, ${next.prs.length} PR records, ${next.reviewRequests.length} to review`);
  for (const n of notes) console.log("  " + n);
  process.exit(0);
}
