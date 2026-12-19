// The dashboard's "Review up for grabs" list: the open PRs of cards in Ready For Code Review on the
// chosen board that nobody has taken as reviewer yet, so the developer can pick one up as its first
// reviewer.
//
// It decides PR by PR, with the rule for who reviews that "Back with you for review" (reviewed.mjs)
// applies to a card (cardReviewers): a PR is up for grabs when nobody has taken on its review (took in
// prFacts). Someone who only commented has not, so the PR stays here for everyone else, with a note of
// who commented, and is on the commenter's own "Back with you". A review of one of
// the card's PRs leaves its other PRs up for grabs, so such a PR can also be on that reviewer's
// "Back with you" as a new PR to review. The developer's own cards (is or was assigned) are left
// out, and so is a PR that asks anyone, by name, for a review, the developer included: it is on that
// person's "Yours to review". The two lists are read at different times, so a PR that one of them
// shows must never be held, unseen, by the other: it would appear here as soon as it left "Yours to
// review", such as when the developer merges a PR they claimed.
//
// The exception is a PR whose every request is a claim (claims.mjs): someone took it from this list
// themselves and has not reviewed it yet. Its line carries those claims, and the service shows it
// only once every claim is stale (claimAges), marked with who claimed it, with "Take over" in place
// of Claim. Such a PR never asks the developer: a claim of their own keeps it on their "Yours to
// review" instead.
//
// Run on its own to see the list: node up-for-grabs.mjs [board]

import { execFileSync } from "node:child_process";
import { cardFacts, cardPrs, cardReviewers, isAssignee } from "./reviewed.mjs";
import { greenhouseUrl } from "./greenhouse-worker.mjs";
import { bareTitle } from "./row-facts.mjs";
import { markLines, readBlocking } from "./blocking.mjs";
import { isMain } from "../../is-main.mjs";

/**
 * The open, ready PRs of a card that "Review up for grabs" may show ([] for none), from the card's
 * PRs (prFacts records) and its assignees, for the developer me (a lower-case GitHub login; known
 * maps it to their YouTrack login): each PR whose review nobody has taken on and that the developer
 * has not commented on, with commenters, the logins of those who only commented on it; and each PR whose every
 * requested reviewer claimed it and has not reviewed it since (its claims; the claimers' earlier
 * comments and reviews do not count). [] when the card is the developer's own; a PR that asks the
 * developer is never grabbable.
 */
export function grabbable(prs, assignees, me, known) {
  if (isAssignee(me, "", assignees, known)) return [];
  return prs.flatMap(p => {
    if (p.merged || p.closed || p.draft || p.author === me || p.requested.includes(me)) return [];
    const claimers = new Set((p.claims || []).map(c => c.by.toLowerCase()));
    if (!p.requested.every(r => claimers.has(r))) return [];
    const people = Object.fromEntries(Object.entries(p.people || {}).filter(([who]) => !claimers.has(who)));
    const commenters = cardReviewers([{ ...p, people }], assignees, known);
    return commenters.some(who => who === me || p.took.includes(who)) ? [] : [{ ...p, commenters }];
  });
}

/** The emojis of the Greenhouse's orders in the order of the orders that it lists, from
 * `orders` as GET /api/dashboard answers them: the open orders by priority, highest first, then the
 * done ones. An order with no emoji is left out. */
export const emojisByPriority = orders => (Array.isArray(orders) ? orders : []).map(o => o?.emoji).filter(Boolean);

/** emojisByPriority of the Greenhouse's orders, or [] when the Greenhouse cannot be read, so that
 * the list still shows, with the workers' PRs only by how long their cards have waited. The
 * Greenhouse keeps its dashboard's answer for each change of its data, so this read costs it two
 * rows when nothing changed. */
export async function readOrderEmojis() {
  const url = await greenhouseUrl();
  if (!url) return [];
  try {
    const response = await fetch(url + "/api/dashboard", { signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return emojisByPriority((await response.json())?.orders);
  } catch (error) {
    console.warn(`could not read the Greenhouse's orders, so the workers' PRs are not sorted by priority: ${error.message}`);
    return [];
  }
}

/**
 * Sorts the lines of "Review up for grabs" in place and returns them: the PRs a person opened,
 * then the Greenhouse workers' PRs (byWorker): first those that block something, such as the
 * nightly (blocks, from blocking.mjs), then the rest. Within each of those two, the workers' PRs go by their
 * workstream's emoji in the order of `emojis` (emojisByPriority), then the ones whose emoji `emojis`
 * lacks; and last, the card that has waited longest in Ready For Code Review first.
 */
export function grabOrder(lines, emojis = []) {
  const rank = l => {
    if (!l.byWorker) return 0;
    const k = l.workstream ? emojis.indexOf(l.workstream) : -1;
    return (l.blocks ? 0 : emojis.length + 2) + (k < 0 ? emojis.length + 1 : k + 1);
  };
  return lines.sort((a, b) => (rank(a) - rank(b)) || a.readyAt.localeCompare(b.readyAt));
}

/**
 * yt(path, params) calls the YouTrack REST API; board is a Kanban Board value ("Bloom 6.6"), or
 * null for every board; githubLogin and youtrackLogin are the developer's; blocking is the
 * Greenhouse's PRs that block something (blockingByPr in blocking.mjs). Returns
 * [{ id, url, summary, state, board, pr, author, byWorker, workstream, additions, deletions, readyAt,
 * blocks, commenters, claims }], one line per PR, in grabOrder by the priority of the Greenhouse's orders.
 * claims is the PR's open claims ([{ by, at }]), only on a PR that someone claimed.
 */
export async function upForGrabs(yt, board, githubLogin, youtrackLogin, blocking = {}) {
  const me = githubLogin.toLowerCase();
  const known = { [me]: youtrackLogin };
  const query = "project: BL State: {Ready For Code Review}" + (board ? ` {Kanban Board}: {${board}}` : "");
  const ids = (await yt("/issues", { query, fields: "idReadable", $top: "500" })).map(i => i.idReadable);
  const facts = new Map(await Promise.all(ids.map(async id => [id, await cardFacts(yt, id)])));
  const byCard = await cardPrs(ids, me);
  const out = [];
  for (const id of ids) {
    const f = facts.get(id);
    if (!f) throw new Error(`could not read ${id} from YouTrack`);
    for (const p of grabbable(byCard.get(id), f.assignees, me, known)) {
      // The PR's own title, not the card's, so that a card with several PRs gets a different line
      // for each; a worker's title loses its bee, and its workstream's emoji shows before it.
      out.push({ id, url: "https://issues.bloomlibrary.org/youtrack/issue/" + id, summary: bareTitle(p.title), state: f.state, board: f.board, pr: p.url, author: p.author, byWorker: p.byWorker, commenters: p.commenters, workstream: p.workstream, additions: p.additions, deletions: p.deletions, readyAt: f.readyAt || p.openedAt, ...(p.requested.length ? { claims: p.claims } : {}) });
    }
  }
  return grabOrder(markLines(out, blocking), await readOrderEmojis());
}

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
  for (const l of await upForGrabs(yt, process.argv[2] || null, dev.github, dev.youtrack.login, await readBlocking())) {
    const claimed = l.claims ? `  (claimed by ${l.claims.map(c => `${c.by} at ${c.at}`).join(", ")})` : "";
    console.log(`${l.readyAt.slice(0, 10)}  ${l.blocks ? "🚧" : "  "} ${l.id.padEnd(9)} ${l.author.padEnd(16)} ${l.pr.split("/").slice(-3).join("/")}  ${l.summary}${claimed}`);
  }
}
