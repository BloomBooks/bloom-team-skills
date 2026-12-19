// The PRs the developer reviewed lately, by card: for the standup section's Reviewed lines
// (standup.mjs, from reviewedCards) and for the dashboard's "Back with you for review" list (from
// backForReview).
//
// reviewedCards asks GitHub for PRs in the team's organizations (ORGS) opened by someone else that the developer reviewed,
// commented on or merged, and keeps those where the developer did any of these in the last DAYS days (Reviewable posts its comments as the reviewer's GitHub reviews, so
// they count). Each PR becomes
// one line per card its title names (or, failing that, its branch), with the card's title and
// State from YouTrack; a PR that names no card is one line under its own title. acts lists
// what the developer did on the PR and when, oldest first; commentedAt is the time of the last.
// A line whose card is in Ready For Code Review is kept however old, for backForReview.
//
// Two kinds of activity are not reviewing. A comment an agent posted for the developer (preflight,
// devin-review: it starts with "[Claude ...]") shows them running the PR, so it is ignored. And a
// card the developer is or was assigned to is their own work, even when the PR was opened under
// someone else's GitHub account (the Bloom bot opens PRs as Hatton), so it is left off.
//
// backForReview judges each reviewed card in Ready For Code Review as a whole, from all of the
// card's PRs, not just the ones the developer commented on: a card often has a stack of PRs, merged
// weeks ago, and then a new PR for a bug found in testing. What the card waits for is its open PR
// (see cardFollowUps).
//
// Run on its own to see both lists: node reviewed.mjs

import { execFileSync } from "node:child_process";
import { ghJson as gh } from "./gh.mjs";
import { ORGS, bareTitle, orgsQuery, workstreamOf } from "./row-facts.mjs";
import { historyStart } from "./history-days.mjs";
import { openClaims } from "./claims.mjs";
import { isMain } from "../../is-main.mjs";
import { parsePr } from "../../orca-worktrees.mjs";

const DAYS = 14;
// How far back the search for PRs reaches. Past DAYS, a review stays on the list only when its
// card is still in Ready For Code Review; a PR merged three weeks ago is not updated since, so a
// search limited to DAYS would never find it.
const FOLLOW_UP_DAYS = 60;
const CARDS = /\bBL-\d+/gi;
const READY_FOR_REVIEW = "Ready For Code Review";
// The attribution line an agent puts at the start of what it posts as the developer.
const AGENT_POST = /^\s*\[Claude\b[^\]]*\]/;
const login = u => (u?.login || "").toLowerCase();
/** Whether a Greenhouse worker opened the PR with this title. A worker opens its PRs from its
 * owner's GitHub account, so the PR's author is a person; the bots/greenhouse-worker/SOUL.md of the
 * greenhouse repository has it start every PR title with "🐝 ". */
export const byGreenhouseWorker = title => (title || "").startsWith("🐝");

// The GraphQL fields of a PR that prFacts reads. __typename tells a bot (Devin, Greptile, Copilot)
// from a person; a person's name lets them be matched to a YouTrack user (isAssignee).
const WHO = "author { login __typename ... on User { name } }";
// History counts the comments in each review; the other lists don't, so they leave that out.
const prFields = (reviewComments = "") => `url number title headRefName baseRefName isDraft merged closed mergedAt createdAt additions deletions mergeStateStatus mergedBy { login ... on User { name } } author { login }
  repository { name }
  reviewRequests(first: 20) { nodes { requestedReviewer { ... on User { login } } } }
  timelineItems(itemTypes: [REVIEW_REQUESTED_EVENT], last: 50) { nodes { ... on ReviewRequestedEvent { createdAt actor { login } requestedReviewer { ... on User { login } } } } }
  comments(last: 100) { nodes { ${WHO} createdAt body } }
  reviews(last: 100) { nodes { ${WHO} submittedAt body state ${reviewComments} } }
  commits(last: 1) { nodes { commit { committedDate } } }`;
const PR_FIELDS = prFields();

// What a GitHub review's state says the reviewer did.
const REVIEW_ACT = { APPROVED: "approved", CHANGES_REQUESTED: "changes", COMMENTED: "commented" };
// The first line of every comment a Greenhouse worker posts names the machine it runs on:
// "[🐝 Greenhouse Worker for work item 611. Andrew Polk's machine, Opus 5.5]".
const WORKER_MACHINE = /Greenhouse Worker for work item \d+\.\s*(.+?)'s machine/;
/** The person whose Greenhouse worker posted any of these comments ({ body }), or "". */
export function workerOwner(comments) {
  for (const c of comments || []) { const m = String(c.body || "").match(WORKER_MACHINE); if (m) return m[1]; }
  return "";
}

/**
 * What the rules need from a PR as GraphQL returns it (PR_FIELDS), for the developer's GitHub
 * login me (lower case): the cards it names, its state, who merged it, the people who commented,
 * or reviewed (people: { login: { name, acts } }, where acts is [{ at, act, comments }] oldest
 * first, act is "commented", "approved" or "changes" and comments counts the comments it posted;
 * the PR's author, bots and an agent's posts left out), the times of the developer's own comments
 * and reviews (mine), what the developer did (myActs: their acts, plus "merged" when they merged
 * someone else's PR), the time of the author's latest comment, review or commit (authorAt), the
 * logins asked to review it, the lines it adds and removes (null when GitHub did not give them),
 * the person whose Greenhouse worker opened it (owner, or ""), its workstream's emoji
 * (workstreamOf), the open claims on it (claims: openClaims in claims.mjs, [{ by, at }]), the
 * developer's latest review that approved or asked for changes (myVerdict: "approved", "changes"
 * or ""), the people who took on its review (took: those who approved it or asked for changes, and
 * those who commented or reviewed after they were asked to review it or claimed it; a comment alone
 * takes nothing on), GitHub's mergeStateStatus (mergeState, "" when not given), and the branch that it merges
 * into (base, "" when not given).
 */
export function prFacts(pr, me) {
  const author = login(pr.author);
  const people = {};
  const add = (n, at, act, comments) => {
    const who = login(n.author);
    if (!who || who === author || n.author.__typename === "Bot" || AGENT_POST.test(n.body || "")) return;
    (people[who] ||= { name: n.author.name || "", acts: [] }).acts.push({ at: new Date(at).toISOString(), act, comments });
  };
  for (const c of pr.comments.nodes) add(c, c.createdAt, "commented", 1);
  for (const r of pr.reviews.nodes) {
    if (!r.submittedAt) continue;
    const act = REVIEW_ACT[r.state] || "commented";
    // A review's own text is a comment only when the review says nothing else.
    const inline = r.comments?.totalCount || 0;
    add(r, r.submittedAt, act, inline || (act === "commented" && (r.body || "").trim() ? 1 : 0));
  }
  for (const p of Object.values(people)) p.acts.sort((a, b) => a.at.localeCompare(b.at));
  const mine = (people[me]?.acts || []).map(a => a.at);
  // History counts the developer's merge of someone else's PR as reviewing it, even with no review
  // or comment. The other lists judge reviewers by what they said, so a merge stays out of people.
  const myActs = [...(people[me]?.acts || [])];
  if (pr.merged && pr.mergedAt && login(pr.mergedBy) === me && author !== me) myActs.push({ at: new Date(pr.mergedAt).toISOString(), act: "merged", comments: 0 });
  myActs.sort((a, b) => a.at.localeCompare(b.at));
  const myVerdict = (people[me]?.acts || []).filter(a => a.act === "approved" || a.act === "changes").at(-1)?.act || "";
  const asked = {}; // login -> when their latest review request was made
  for (const e of pr.timelineItems?.nodes || []) {
    const who = login(e.requestedReviewer), at = e.createdAt && new Date(e.createdAt).toISOString();
    if (who && at && !(asked[who] > at)) asked[who] = at;
  }
  const took = Object.keys(people).filter(who => people[who].acts.some(a => a.act !== "commented" || a.at >= asked[who]));
  const byWorker = byGreenhouseWorker(pr.title);
  // Reviewable's replies arrive as reviews, so the author's count too.
  const theirs = [
    ...pr.comments.nodes.filter(c => login(c.author) === author).map(c => c.createdAt),
    ...pr.reviews.nodes.filter(r => login(r.author) === author && r.submittedAt).map(r => r.submittedAt),
    ...pr.commits.nodes.map(c => c.commit.committedDate),
  ].map(t => new Date(t).toISOString()).sort();
  return {
    url: pr.url, repo: pr.repository?.name || "", number: pr.number, title: pr.title, workstream: workstreamOf(pr.title), base: pr.baseRefName || "",
    cards: [...new Set((pr.title.match(CARDS) || pr.headRefName.match(CARDS) || []).map(c => c.toUpperCase()))],
    author, byWorker, draft: !!pr.isDraft, merged: !!pr.merged, closed: !!pr.closed,
    owner: byWorker ? workerOwner(pr.comments.nodes) : "",
    mergedAt: pr.mergedAt || "", mergedBy: login(pr.mergedBy), mergedByName: pr.mergedBy?.name || login(pr.mergedBy), openedAt: pr.createdAt || "",
    requested: (pr.reviewRequests?.nodes || []).map(n => login(n.requestedReviewer)).filter(Boolean),
    claims: openClaims({ requested: (pr.reviewRequests?.nodes || []).map(n => n.requestedReviewer?.login).filter(Boolean), events: pr.timelineItems?.nodes || [], reviews: pr.reviews.nodes }),
    people, took, mine, myActs, myVerdict, mergeState: pr.mergeStateStatus || "", authorAt: theirs.at(-1) || "",
    additions: pr.additions ?? null, deletions: pr.deletions ?? null,
  };
}

/**
 * Whether the GitHub user `who` (a lower-case login; `name` their GitHub display name, or "") is
 * among a card's assignees ([{ login, fullName }] from YouTrack). `known` maps a GitHub login to
 * its YouTrack login when that is known (the developer's own); otherwise the same login, or the
 * same full name, makes the match.
 */
export function isAssignee(who, name, assignees, known = {}) {
  const lc = s => (s || "").toLowerCase();
  return assignees.some(a => lc(a.login) === who || (known[who] && lc(a.login) === lc(known[who])) || (name && lc(a.fullName) === lc(name)));
}

/**
 * A card's reviewers: the GitHub logins (lower case, sorted) of everyone who commented or
 * reviewed on any of its PRs (prFacts records), apart from that PR's author, bots and an agent's
 * posts, and apart from anyone who is or ever was assigned to the card (assignees, as for
 * isAssignee): that is their own work, even on a PR the Bloom bot opened under someone else's
 * account. "Review up for grabs" (up-for-grabs.mjs) tells those who took on a PR's review from those
 * who only commented.
 */
export function cardReviewers(prs, assignees, known = {}) {
  const out = new Set();
  for (const p of prs) for (const [who, x] of Object.entries(p.people)) if (!isAssignee(who, x.name, assignees, known)) out.add(who);
  return [...out].sort();
}

/**
 * What the reviewer rules need from YouTrack about card `id`: { summary, state, board, assignees, readyAt }.
 * board is its Kanban Board, or null.
 * assignees is everyone whose own work it is ([{ login, fullName }]): its assignee now, and everyone
 * assigned to it before it first reached Ready For Code Review. An assignment after that has often
 * only asked a reviewer a question, so once it ends it does not count. readyAt is
 * when it last moved to Ready For Code Review ("" if never). null when the card cannot be read.
 */
export async function cardFacts(yt, id) {
  const i = await yt("/issues/" + id, { fields: "summary,customFields(name,value(name,login,fullName))" }).catch(() => null);
  if (!i) return null;
  const value = name => i.customFields?.find(c => c.name === name)?.value;
  const history = await yt(`/issues/${id}/activities`, { categories: "CustomFieldCategory", fields: "timestamp,field(name),added(name,login,fullName),removed(name,login,fullName)", $top: "2000" });
  const assignees = new Map();
  for (const u of [value("Assignee")].flat()) if (u?.login) assignees.set(u.login, u);
  const readyTimes = history.filter(a => a.field?.name === "State" && (a.added || []).some(v => v.name === READY_FOR_REVIEW)).map(a => a.timestamp);
  const ready = Math.max(0, ...readyTimes), firstReady = Math.min(...readyTimes);
  const changes = history.filter(a => a.field?.name === "Assignee");
  const added = new Set(changes.flatMap(a => a.added || []).map(u => u.login));
  for (const a of changes) {
    if (a.timestamp <= firstReady) for (const u of a.added || []) if (u?.login) assignees.set(u.login, u);
    // Someone removed but never added was assigned when the card was made.
    for (const u of a.removed || []) if (u?.login && !added.has(u.login)) assignees.set(u.login, u);
  }
  return { summary: i.summary, state: value("State")?.name ?? "", board: value("Kanban Board")?.name ?? null, assignees: [...assignees.values()], readyAt: ready ? new Date(ready).toISOString() : "" };
}

/**
 * Every PR in the team's organizations whose title names one of `ids`, as prFacts records for
 * the developer me: Map id -> [records]. GitHub's search matches the id as a word of the title;
 * prFacts checks the branch too, so a record is kept only when its own cards include the id.
 * ask(query) runs a GraphQL query, as for graphqlBatches.
 */
export async function cardPrs(ids, me, ask = undefined) {
  // A card's search with its PRs' comments and reviews takes GitHub about a second, and GitHub gives
  // up on a request after ten, so a dozen to a request often fail and cost those ten seconds.
  const data = await graphqlBatches(ids.map((id, n) => `c${n}: search(query: ${JSON.stringify(`is:pr ${orgsQuery} ${id} in:title`)}, type: ISSUE, first: 50) { nodes { ... on PullRequest { ${PR_FIELDS} } } }`), ask, 8);
  return new Map(ids.map((id, n) => [id, (data[`c${n}`]?.nodes || []).filter(p => p.url).map(p => prFacts(p, me)).filter(p => p.cards.includes(id))]));
}

// Runs GraphQL queries that are each "alias: field { ... }", `size` to a request, all requests at
// once (gh.mjs limits how many run together), and resolves to { alias: result }. GitHub answers 502
// or 504 when a request takes it too long, so such a request is asked again in halves.
export async function graphqlBatches(parts, ask = query => gh(["api", "graphql", "-f", "query=" + query]), size = 25) {
  const data = {};
  const run = async batch => {
    try {
      Object.assign(data, (await ask("{" + batch.join("\n") + "}")).data || {});
    } catch (e) {
      if (batch.length === 1 || !/HTTP 50[24]/.test(e.message)) throw e;
      const half = Math.ceil(batch.length / 2);
      await Promise.all([run(batch.slice(0, half)), run(batch.slice(half))]);
    }
  };
  const batches = [];
  for (let k = 0; k < parts.length; k += size) batches.push(parts.slice(k, k + size));
  await Promise.all(batches.map(run));
  return data;
}

/**
 * Other people's PRs in the team's organizations that the developer (githubLogin) merged from the
 * day before `from` (a "YYYY-MM-DD" date) on: [{ url, owner, repo, number }]. A merge with no
 * review or comment shows only in History, so `from` is where History starts (historyStart), and
 * the day before covers the gap between this machine's time zone and GitHub's UTC dates.
 *
 * GitHub's search has no "merged by", and the developer's own event feed leaves out merges, so
 * this reads every merged PR (well over a hundred a day) with only its merger's login. It asks for
 * each organization's merges one day at a time, two days to a request, then asks again only for the
 * days that have more than a hundred. A day's search of a hundred merged PRs takes GitHub two to
 * three seconds, and GitHub gives up on a request after ten, so four or more to a request often
 * fail and cost those ten seconds before graphqlBatches splits them.
 */
export async function mergedByMe(githubLogin, from = historyStart(), ask = query => gh(["api", "graphql", "-f", "query=" + query])) {
  const me = githubLogin.toLowerCase();
  const days = [];
  for (let t = Date.parse(from) - 864e5; t <= Date.now() + 864e5; t += 864e5) days.push(new Date(t).toISOString().slice(0, 10));
  let pending = ORGS.flatMap(org => days.map(day => ({ q: `is:pr is:merged org:${org} -author:${githubLogin} merged:${day}`, after: null })));
  const out = [];
  while (pending.length) {
    const data = await graphqlBatches(pending.map((p, n) => `s${n}: search(query: ${JSON.stringify(p.q)}, type: ISSUE, first: 100, after: ${JSON.stringify(p.after)}) {
      pageInfo { hasNextPage endCursor } nodes { ... on PullRequest { url number repository { name owner { login } } mergedBy { login } } } }`), ask, 2);
    pending = pending.flatMap((p, n) => {
      const s = data[`s${n}`];
      for (const pr of s.nodes) {
        if (login(pr.mergedBy) === me) out.push({ url: pr.url, owner: pr.repository.owner.login, repo: pr.repository.name, number: pr.number });
      }
      return s.pageInfo.hasNextPage ? [{ q: p.q, after: s.pageInfo.endCursor }] : [];
    });
  }
  return out;
}

/**
 * yt(path, params) calls the YouTrack REST API and returns the parsed JSON; githubLogin and
 * youtrackLogin are the developer's logins, and gh must be signed in. justHandled are the URLs of
 * PRs that the developer has just reviewed or merged, which are read whether the searches list
 * them yet or not. Returns
 * [{ id, url, summary, state, board, pr, merged, commentedAt, acts, said, author, owner, byWorker,
 * mergedByOther }], newest first. id is the card id, or "<repo>#<number>" for a PR that names no
 * card (whose url is then the PR's, and whose state is ""); commentedAt is the time of the
 * developer's latest act; acts and owner are as prFacts gives them (myActs, owner); said is
 * whether the developer commented or reviewed, not only merged; author is the PR's GitHub login; and
 * mergedByOther names whoever else merged the PR, or is "".
 */
export async function reviewedCards(yt, githubLogin, youtrackLogin, justHandled = []) {
  const since = Date.now() - DAYS * 864e5;
  const day = new Date(Date.now() - FOLLOW_UP_DAYS * 864e5).toISOString().slice(0, 10);
  const me = githubLogin.toLowerCase();

  // PRs the developer reviewed or commented on that changed in the last FOLLOW_UP_DAYS, and the
  // ones they merged lately (mergedByMe).
  const search = async who => {
    const items = [];
    for (let page = 1; ; page++) {
      const r = await gh(["api", "-X", "GET", "search/issues", "-f", `q=is:pr ${orgsQuery} ${who}:${githubLogin} -author:${githubLogin} updated:>=${day}`, "-f", "per_page=100", "-f", "page=" + page]);
      items.push(...r.items);
      if (r.items.length < 100) return items;
    }
  };
  const [reviewedBy, commenter, merged, inReview] = await Promise.all([search("reviewed-by"), search("commenter"), mergedByMe(githubLogin), handledInReview(yt, me)]);
  const found = new Map(); // url -> { owner, repo, number }
  for (const i of [...reviewedBy, ...commenter]) {
    const [owner, repo] = i.repository_url.split("/").slice(-2);
    found.set(i.html_url, { owner, repo, number: i.number });
  }
  for (const { url, ...pr } of merged) found.set(url, pr);
  addJustHandled(found, [...justHandled, ...inReview]);

  const prs = [...found.values()];
  const data = await graphqlBatches(prs.map((p, n) => `p${n}: repository(owner: ${JSON.stringify(p.owner)}, name: ${JSON.stringify(p.repo)}) { pullRequest(number: ${p.number}) { ${prFields("comments { totalCount }")} } }`));
  const lines = prs.map((p, n) => data[`p${n}`]?.pullRequest).filter(Boolean).map(pr => prFacts(pr, me))
    .filter(l => l.author !== me && l.myActs.length);

  // One line per card, with the card's own title and State, unless the developer is or was
  // assigned to the card (isAssignee): then the PR is their own work.
  const ids = [...new Set(lines.flatMap(l => l.cards))];
  const facts = new Map(await Promise.all(ids.map(async id => [id, await cardFacts(yt, id)])));
  const known = { [me]: youtrackLogin };
  const out = [];
  const last = l => l.myActs.at(-1).at;
  const recent = l => Date.parse(last(l)) >= since;
  const line = (l, more) => ({
    pr: l.url, merged: l.merged, mergedByMe: l.merged && l.mergedBy === me, commentedAt: last(l), acts: l.myActs, said: l.mine.length > 0, author: l.author, owner: l.owner, byWorker: l.byWorker, workstream: l.workstream,
    mergedByOther: l.merged && l.mergedBy !== me ? l.mergedByName : "", ...more,
  });
  for (const l of lines) {
    if (!l.cards.length) { if (recent(l)) out.push(line(l, { id: `${l.repo}#${l.number}`, url: l.url, summary: bareTitle(l.title), state: "", board: null })); continue; }
    for (const id of l.cards) {
      const f = facts.get(id);
      if (isAssignee(me, l.people[me]?.name || (l.mergedBy === me ? l.mergedByName : ""), f?.assignees || [], known)) continue;
      const state = f?.state ?? "";
      if (!recent(l) && state !== READY_FOR_REVIEW) continue;
      out.push(line(l, { id, url: "https://issues.bloomlibrary.org/youtrack/issue/" + id, summary: f?.summary || bareTitle(l.title), state, board: f?.board ?? null }));
    }
  }
  return out.sort((a, b) => b.commentedAt.localeCompare(a.commentedAt));
}

/**
 * The URLs of the PRs of every card in Ready For Code Review that the developer me (a lower-case
 * GitHub login) commented on, reviewed or merged, read card by card: GitHub's search by commenter
 * can leave out a PR that the developer did comment on, and mergedByMe reaches back only as far as
 * History. A merged or closed PR counts for FOLLOW_UP_DAYS after the developer's last act on it.
 * yt is as for reviewedCards, and ask as for graphqlBatches.
 */
export async function handledInReview(yt, me, ask = undefined) {
  const since = new Date(Date.now() - FOLLOW_UP_DAYS * 864e5).toISOString();
  const ids = (await yt("/issues", { query: `project: BL State: {${READY_FOR_REVIEW}}`, fields: "idReadable", $top: "500" })).map(i => i.idReadable);
  const prs = [...(await cardPrs(ids, me, ask)).values()].flat();
  return [...new Set(prs.filter(p => p.myActs.length && ((!p.merged && !p.closed) || p.myActs.at(-1).at >= since)).map(p => p.url))];
}

/**
 * Adds to `found` (Map url -> { owner, repo, number }, the PRs that reviewedCards reads) the PRs
 * whose URLs are `urls`, which the developer reviewed or merged and GitHub's search may not list.
 * A URL that is no PR's, or that `found` has, is left out.
 */
export function addJustHandled(found, urls) {
  for (const url of urls) {
    const p = parsePr(url);
    if (p && !found.has(url)) { const [owner, repo] = p.repo.split("/"); found.set(url, { owner, repo, number: Number(p.number) }); }
  }
  return found;
}

/**
 * The cards in Ready For Code Review whose PRs the developer commented on, reviewed (said) or
 * merged, from reviewedCards' lines: Map id -> the first line that said something, else the first
 * merge. Merging one of a card's PRs alone does not make the developer its reviewer, so
 * backForReview shows such a card only as "Merged by you".
 */
export function cardsUnderReview(reviewed) {
  const cards = new Map();
  for (const r of reviewed) {
    if (r.state !== READY_FOR_REVIEW || !(r.said || r.mergedByMe)) continue;
    if (!cards.has(r.id) || (r.said && !cards.get(r.id).said)) cards.set(r.id, r);
  }
  return cards;
}

/**
 * What the card of cardsUnderReview's line `card` needs from the developer `me`, judged by
 * cardFollowUps from all its PRs `prs`: everything, when the developer commented or reviewed;
 * otherwise (they only merged) only "merged", for the testing hand-off.
 */
export function backFollowUps(card, prs, me) {
  return cardFollowUps(prs, me).filter(f => card.said || f.followUp === "merged");
}

/**
 * reviewedCards' lines for card `id` whose PRs the search by title (cardPrs) did not find (`known`,
 * their URLs): PRs that name the card only in their branch, which the developer commented on,
 * reviewed or merged.
 */
export function foundByBranch(reviewed, id, known) {
  return reviewed.filter(r => r.id === id && (r.said || r.mergedByMe) && !known.has(r.pr));
}

/**
 * The "Back with you for review" list, from reviewedCards' lines: for each reviewed card in Ready
 * For Code Review, every PR whose title or branch names the card is fetched from GitHub, and
 * cardFollowUps says what, if anything, the card needs from the developer. Returns
 * [{ id, url, summary, state, board, pr, base, author, additions, deletions, merged, mergeState, readyToMerge,
 * commentedAt, followUp }] (backLine), the ones needing the developer most first; base is the
 * branch that the PR merges into, author is the PR's GitHub login, additions and deletions the lines it adds and removes, mergeState GitHub's
 * mergeStateStatus and readyToMerge whether that lets the PR merge now, and commentedAt is the developer's latest comment on
 * any of the card's PRs.
 */
export async function backForReview(reviewed, githubLogin) {
  const me = githubLogin.toLowerCase();
  const cards = cardsUnderReview(reviewed);
  const ids = [...cards.keys()];
  const byCard = await cardPrs(ids, me);
  const perCard = await Promise.all(ids.map(async id => {
    const card = cards.get(id);
    const found = byCard.get(id);
    const missing = foundByBranch(reviewed, id, new Set(found.map(p => p.url)));
    if (missing.length) {
      const more = await graphqlBatches(missing.map((r, k) => prQuery("m" + k, r.pr)).filter(Boolean));
      for (const k of Object.keys(more)) if (more[k]?.pullRequest) found.push(prFacts(more[k].pullRequest, me));
    }
    const prs = found.filter(p => p.cards.includes(id));
    const commentedAt = prs.flatMap(p => p.mine).sort().at(-1) || card.commentedAt;
    return backFollowUps(card, prs, me).map(f => backLine(card, f, commentedAt));
  }));
  const out = perCard.flat();
  const rank = { approved: 0, responded: 0, new: 1, forgot: 2, merged: 2 };
  return out.sort((a, b) => (rank[a.followUp] ?? 3) - (rank[b.followUp] ?? 3) || b.commentedAt.localeCompare(a.commentedAt));
}

/**
 * A line of "Back with you for review", as backForReview gives it, for the card `card`
 * ({ id, url, summary, state, board }) and one of cardFollowUps' answers `f` ({ pr, followUp }).
 * commentedAt is the developer's latest comment on any of the card's PRs; base is the branch that
 * the PR merges into.
 */
export function backLine(card, f, commentedAt) {
  return { id: card.id, url: card.url, summary: card.summary, state: card.state, board: card.board ?? null, pr: f.pr.url, base: f.pr.base, author: f.pr.author, byWorker: f.pr.byWorker,
    workstream: f.pr.workstream, additions: f.pr.additions, deletions: f.pr.deletions, merged: f.pr.merged, mergeState: f.pr.mergeState,
    readyToMerge: readyToMerge(f.pr.mergeState), commentedAt, followUp: f.followUp };
}

/**
 * The line of "Back with you for review" for a PR that has just left "Yours to review", until the
 * full gather that reads it (gather.mjs, `known`) shows the card judged from all its PRs. `pr` is
 * the PR as prFacts gives it for the developer `me`, and `card` ({ id, url, summary, state, board }) the
 * line under "Yours to review" that it left. Judged from this PR alone, as cardFollowUps judges a
 * card's PRs; null when it needs nothing of the developer, or the developer has neither reviewed
 * nor merged it.
 */
export function leftLine(card, pr, me) {
  if (!pr.merged && !pr.mine.length) return null;
  const f = cardFollowUps([pr], me)[0];
  return f ? backLine(card, f, pr.mine.at(-1) || pr.mergedAt) : null;
}

/** The PRs whose GitHub URLs are `urls`, as prFacts gives them for the developer me, in one request: Map url -> record, leaving out a URL that is no PR's. */
export async function somePrs(urls, me, ask = undefined) {
  const queries = urls.map((u, k) => prQuery("p" + k, u));
  const data = queries.some(Boolean) ? await graphqlBatches(queries.filter(Boolean), ask) : {};
  return new Map(urls.flatMap((u, k) => data["p" + k]?.pullRequest ? [[u, prFacts(data["p" + k].pullRequest, me.toLowerCase())]] : []));
}
// The GraphQL query, under `alias`, for the PR_FIELDS of the PR whose GitHub URL is `url`, or null for no PR's URL.
function prQuery(alias, url) {
  const p = parsePr(url);
  if (!p) return null;
  const [owner, repo] = p.repo.split("/");
  return `${alias}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(repo)}) { pullRequest(number: ${p.number}) { ${PR_FIELDS} } }`;
}

/**
 * What a card in Ready For Code Review needs from the developer (me, a lower-case GitHub login),
 * given all its PRs (prFacts records): [{ pr, followUp }], empty when nothing.
 *
 * The card waits for its open PRs (drafts aside, since nobody reviews those yet). For each:
 * "responded" when the developer has commented on it and the author has commented, reviewed or
 * committed since, so it is back with the reviewer; "approved" when the author hasn't and the
 * developer's latest review approved it, so it waits to be merged; "forgot" when the author hasn't
 * otherwise, which usually means the developer asked for changes but did not move the card to Has
 * Comments; "new" when the
 * developer has not commented on it, unless it asks others, and not the developer, to review it.
 *
 * With no open PR (draft or not), the card waits for nobody's review. "merged" when its PRs are
 * all merged or closed and the developer merged the last one to merge, so the card should be in
 * Ready For Testing; someone else's merge is theirs to follow through.
 */
export function cardFollowUps(prs, me) {
  const open = prs.filter(p => !p.merged && !p.closed);
  if (open.length) {
    return open.filter(p => !p.draft).flatMap(p => {
      if (!p.mine.length) return p.requested.length && !p.requested.includes(me) ? [] : [{ pr: p, followUp: "new" }];
      if (p.authorAt > p.mine.at(-1)) return [{ pr: p, followUp: "responded" }];
      return [{ pr: p, followUp: p.myVerdict === "approved" ? "approved" : "forgot" }];
    });
  }
  const last = prs.filter(p => p.merged).sort((a, b) => a.mergedAt.localeCompare(b.mergedAt)).at(-1);
  return last && last.mergedBy === me ? [{ pr: last, followUp: "merged" }] : [];
}

/**
 * Whether GitHub's mergeStateStatus for a PR says that it can merge now: no conflicts, its base
 * not ahead in a way that blocks it, its required reviews given and its checks passed.
 */
export const readyToMerge = mergeState => mergeState === "CLEAN" || mergeState === "HAS_HOOKS";

// node reviewed.mjs: print the developer's lists.
if (isMain(import.meta.url)) {
  const { developer } = await import("../../developer.mjs");
  const token = process.env.YOUTRACK_BOT || execFileSync("powershell.exe", ["-NoProfile", "-Command", "[Environment]::GetEnvironmentVariable('YOUTRACK_BOT','User')"], { encoding: "utf8" }).trim();
  const yt = async (p, params) => {
    const url = new URL("https://issues.bloomlibrary.org/youtrack/api" + p);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const r = await fetch(url, { headers: { Authorization: "Bearer " + token, Accept: "application/json" } });
    if (!r.ok) throw new Error(`YouTrack ${p}: ${r.status} ${await r.text()}`);
    return r.json();
  };
  const dev = await developer();
  const reviewed = await reviewedCards(yt, dev.github, dev.youtrack.login);
  const show = c => `${c.commentedAt}  ${(c.followUp || "").padEnd(9)} ${c.id.padEnd(9)} ${c.state.padEnd(21)} ${c.pr.split("/").slice(-3).join("/")}  ${c.summary}`;
  console.log("Reviewed:");
  for (const c of reviewed) console.log("  " + show(c));
  console.log("Back with you for review:");
  for (const c of await backForReview(reviewed, dev.github)) console.log("  " + show(c));
}
