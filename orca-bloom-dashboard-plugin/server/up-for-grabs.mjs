// The dashboard's "Review up for grabs" list: the open PRs of cards in Ready For Code Review on the
// chosen board that nobody has taken as reviewer yet, so the developer can pick one up as its first
// reviewer.
//
// It decides PR by PR, with the rule for who reviews that "Back with you for review" (reviewed.mjs)
// applies to a card (cardReviewers): a PR is up for grabs when nobody reviews it. A review of one of
// the card's PRs leaves its other PRs up for grabs, so such a PR can also be on that reviewer's
// "Back with you" as a new PR to review. The developer's own cards (is or was assigned) are left
// out, and so is a PR that asks anyone, by name, for a review, the developer included: it is on that
// person's "Yours to review". The two lists are read at different times, so a PR that one of them
// shows must never be held, unseen, by the other: it would appear here as soon as it left "Yours to
// review", such as when the developer merges a PR they claimed.
//
// Run on its own to see the list: node up-for-grabs.mjs [board]

import { execFileSync } from "node:child_process";
import { cardFacts, cardPrs, cardReviewers, isAssignee } from "./reviewed.mjs";
import { isMain } from "../../is-main.mjs";

/**
 * The open, ready PRs of a card that "Review up for grabs" shows ([] for none), from the card's PRs
 * (prFacts records) and its assignees, for the developer me (a lower-case GitHub login; known maps
 * it to their YouTrack login): each PR that has no reviewer of its own. [] when the card is the
 * developer's own.
 */
export function grabbable(prs, assignees, me, known) {
  if (isAssignee(me, "", assignees, known)) return [];
  return prs.filter(p => !p.merged && !p.closed && !p.draft && p.author !== me && !p.requested.length
    && !cardReviewers([p], assignees, known).length);
}

// The Greenhouse orders whose workers' PRs come first among the workers' PRs, by their emoji
// (workerEmoji), in this order; the other workers' PRs follow.
const WORKER_ORDERS = ["🚜", "🌙"];

/**
 * Sorts the lines of "Review up for grabs" in place and returns them: the PRs a person opened,
 * then the Greenhouse workers' PRs (byWorker) by their order's emoji as WORKER_ORDERS lists them,
 * then the other workers' PRs; within each, the card that has waited longest in Ready For Code
 * Review first.
 */
export function grabOrder(lines) {
  const rank = l => {
    if (!l.byWorker) return 0;
    const k = WORKER_ORDERS.indexOf(l.emoji);
    return k < 0 ? WORKER_ORDERS.length + 1 : k + 1;
  };
  return lines.sort((a, b) => (rank(a) - rank(b)) || a.readyAt.localeCompare(b.readyAt));
}

/**
 * yt(path, params) calls the YouTrack REST API; board is a Kanban Board value ("Bloom 6.6"), or
 * null for every board; githubLogin and youtrackLogin are the developer's. Returns
 * [{ id, url, summary, state, pr, author, byWorker, emoji, additions, deletions, readyAt }], one
 * line per PR, in grabOrder.
 */
export async function upForGrabs(yt, board, githubLogin, youtrackLogin) {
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
      // The PR's own title, not the card's: a worker's title starts with its order's emoji, which
      // says what the PR is for, and a card with several PRs gets a different line for each.
      out.push({ id, url: "https://issues.bloomlibrary.org/youtrack/issue/" + id, summary: p.title, state: f.state, pr: p.url, author: p.author, byWorker: p.byWorker, emoji: p.emoji, additions: p.additions, deletions: p.deletions, readyAt: f.readyAt || p.openedAt });
    }
  }
  return grabOrder(out);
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
  for (const l of await upForGrabs(yt, process.argv[2] || null, dev.github, dev.youtrack.login)) {
    console.log(`${l.readyAt.slice(0, 10)}  ${l.id.padEnd(9)} ${l.author.padEnd(16)} ${l.pr.split("/").slice(-3).join("/")}  ${l.summary}`);
  }
}
