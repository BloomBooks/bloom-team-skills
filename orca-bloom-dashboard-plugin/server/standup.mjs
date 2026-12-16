// What the developer did on their most recent working days, for the dashboard's History section.
//
// History covers today and the WEEKDAYS - 1 weekdays (Monday to Friday) before it, in this
// machine's time zone, so Monday's standup covers Thursday, Friday, the weekend and Monday. This
// returns the days in that span with any of the activity below; the page adds the weekdays that
// have none, and leaves out a Saturday or Sunday that has none.
//
// Each day has three lists:
// - finished: one of the developer's PRs was marked ready for review that day (or opened ready,
//   not as a draft), or was merged that day, by anyone;
// - worked: any of
//   - commits the developer authored: on their PRs, on a card's worktree branch (pushed or not),
//     or on a repo's default branch without a PR;
//   - files changed but not committed yet, by the day each was last saved, in a card's worktree or
//     a repo's own checkout;
//   - the developer's prompts to Claude Code in a session that ran in a card's worktree or a repo's
//     checkout (from the session transcripts in ~/.claude/projects), which covers work that has
//     not reached a file yet;
//   a card finished that day is listed only as finished;
// - reviewed: the developer commented on, reviewed or merged someone else's PR that day (reviewed.mjs,
//   which also leaves out comments that agents posted for them), one line per PR;
// - card: the developer tested, closed, commented on or edited a YouTrack card that day
//   (cardEvents), one line per card. Agents write on YouTrack as the Bot, so this is the
//   developer's own work in YouTrack.
// A line is a card when its PR's title or branch, its worktree's branch, or its commit's message
// names one; a PR that names no card is the line "<repo>#<number>", and other work in a repo is the
// line "<repo>". Repos are the repos Orca knows in the team's organizations (ORGS). Agents commit under the developer's
// git name, so their commits count.
//
// The team's stand-up meeting is at STANDUP each weekday, on the clock in Denver (8:45 MST in
// winter and 8:45 MDT in summer), whatever this machine's time zone. Work done on a weekday before
// it was reported at that meeting, so a day lists a card once for the work before stand-up
// (beforeStandup: true) and once for the work after it.
//
// The Bloom bot opens PRs on GitHub as Hatton, so a PR authored by the developer can be someone
// else's work. Its ready-for-review and merge count only when its card is or was assigned to the
// developer. The bot also commits as Hatton, on branches named bot/…, so for those PRs commits too
// count only on the developer's own cards. What it learns goes straight to master under the git
// name "John Hatton", so commits count only when their author name is the developer's git name
// exactly.
//
// Run on its own to see the days: node standup.mjs

import { execFileSync } from "node:child_process";
import { ghJson as gh } from "./gh.mjs";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ORGS, bareTitle, orgsQuery, workstreamOf } from "./row-facts.mjs";
import { dayOf, historyStart } from "./history-days.mjs";
import { mayHoldPrompt, promptText, typedPrompt } from "./transcripts.mjs";
import { isMain } from "../../is-main.mjs";

// The stand-up meeting's time of day, Monday to Friday, in its time zone (which follows daylight
// saving time). board.html gets it from /api/state, and has its own copy of standupClock().
export const STANDUP = { zone: "America/Denver", hour: 8, minute: 45 };
// A time's weekday (0 is Sunday) and minutes since midnight on the stand-up's clock.
export function standupClock(t, s = STANDUP) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: s.zone, weekday: "short", hour: "numeric", minute: "numeric", hourCycle: "h23" })
    .formatToParts(new Date(t)).map(x => [x.type, x.value]));
  return { weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday), minutes: Number(p.hour) * 60 + Number(p.minute) };
}
// Whether a time falls on a weekday before that day's stand-up.
export function beforeStandup(t, s = STANDUP) {
  const c = standupClock(t, s);
  return c.weekday % 6 !== 0 && c.minutes < s.hour * 60 + s.minute;
}
const LOOK_BACK_DAYS = 14;
const CARDS = /\bBL-\d+/gi;
const CARD_URL = id => "https://issues.bloomlibrary.org/youtrack/issue/" + id;
// At most this many uncommitted files are looked at per checkout.
const MAX_FILES = 300;
// The first prompt of a session that the dashboard itself starts: opening the dashboard is not work.
// It is matched against promptText(), which reads a slash command as "/dashboard".
const DASHBOARD_PROMPT = /^\s*(open the dashboard\b|\/dashboard\b)/i;
// What a line says for work in a repo that no commit message describes.
const UNCOMMITTED = "Changes not committed yet";
const PROMPTED = "Sessions with Claude Code";

function git(dir, ...args) {
  try { return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 << 20 }).trim(); }
  catch { return ""; }
}

/**
 * Which History line of its day and kind an event ({ kind, id, pr }) joins: one per card or repo,
 * split at stand-up (early: before it). A review line says what the developer did on its own PR,
 * so each reviewed PR is a line of its own.
 */
export function lineKey(e, early) {
  return (early ? e.id + " before stand-up" : e.id) + (e.kind === "reviewed" ? " " + e.pr : "");
}
/**
 * What a History line's actions add up to, for the words the page shows (row.js, historyVerb):
 * { merged, approved, changes, commented, comments, tested, closed, edited }. acts are
 * [{ act, comments }], where act is "merged", "approved", "changes" (asked for changes),
 * "commented", or one of cardEvents' "tested", "closed" and "edited", and comments counts the
 * comments an action posted.
 */
export function didOf(acts = []) {
  const has = a => acts.some(x => x.act === a);
  return {
    merged: has("merged"), approved: has("approved"), changes: has("changes"),
    commented: has("commented"), comments: acts.reduce((n, x) => n + (x.comments || 0), 0),
    tested: has("tested"), closed: has("closed"), edited: has("edited"),
  };
}

// The YouTrack activity categories that cardEvents reads.
export const CARD_CATEGORIES = "CommentsCategory,CommentTextCategory,DescriptionCategory,CustomFieldCategory";
const TICKS = /\[[xX]\]/g;
const ticks = text => (typeof text === "string" ? text.match(TICKS)?.length : 0) || 0;
/**
 * The History events ({ kind: "card", id, pr: "", at, act }) for what the developer did on
 * YouTrack cards, from YouTrack's /activities records of CARD_CATEGORIES with the developer as
 * author. act.act is:
 * - "tested": an edit of a comment or the description that ticks a box ("[ ]" to "[x]"), or a
 *   change of State away from Ready For Testing, except back to Waiting for build, which puts the
 *   testing off;
 * - "closed": any other change of State to Closed;
 * - "commented": a new comment, or an edit of a comment that ticks no box (act.comments counts the
 *   new ones);
 * - "edited": an edit of the description that ticks no box.
 * Other changes of a field make no event.
 */
export function cardEvents(activities = []) {
  const events = [];
  for (const a of activities) {
    const id = a.target?.issue?.idReadable || a.target?.idReadable;
    if (!id) continue;
    const at = new Date(a.timestamp).toISOString();
    const push = (act, comments = 0) => events.push({ kind: "card", id, pr: "", at, act: { act, comments } });
    const category = a.category?.id;
    if (category === "CommentsCategory") {
      const added = [a.added || []].flat().length;
      if (added) push("commented", added);
    } else if (category === "CommentTextCategory" || category === "DescriptionCategory") {
      // Ticking a box in YouTrack's page also records an edit whose text is the same before and after.
      if (a.added === a.removed) continue;
      if (ticks(a.added) > ticks(a.removed)) push("tested");
      else push(category === "DescriptionCategory" ? "edited" : "commented");
    } else if (category === "CustomFieldCategory" && a.field?.name === "State") {
      const from = [a.removed || []].flat()[0]?.name, to = [a.added || []].flat()[0]?.name;
      if (from === "Ready For Testing" && to !== "Waiting for build") push("tested");
      if (to === "Closed") push("closed");
    }
  }
  return events;
}
/**
 * The times a PR was offered for review, from GitHub's { createdAt, isDraft, timelineItems } with
 * its ReadyForReviewEvent and ConvertToDraftEvent nodes: each ReadyForReviewEvent, and its
 * creation when it was opened ready, not as a draft. It was opened ready when the first of those
 * events turned it into a draft, or, with no such event, when it is not a draft now.
 */
export function readyTimes(pr) {
  const marks = [...(pr.timelineItems?.nodes || [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const times = marks.filter(m => m.__typename === "ReadyForReviewEvent").map(m => m.createdAt);
  const openedReady = marks.length ? marks[0].__typename === "ConvertToDraftEvent" : !pr.isDraft;
  if (openedReady) times.unshift(pr.createdAt);
  return times;
}
const cardsIn = (...texts) => {
  for (const t of texts) { const m = String(t || "").match(CARDS); if (m) return [...new Set(m.map(c => c.toUpperCase()))]; }
  return [];
};
const normPath = p => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

/**
 * yt(path, params) calls the YouTrack REST API; githubLogin, youtrackLogin and gitName identify
 * the developer; worktrees are gather.mjs's worktree records ({ card, path, base }); repos are
 * the team's repos Orca knows ({ name, slug: "BloomBooks/x", path }); reviewed is
 * reviewedCards' list. Returns [{ date, finished, worked, reviewed, card }] for the days from
 * historyStart() on that have any activity, newest day first, each list
 * [{ id, url, summary, state, pr, prState, at, beforeStandup, did }] newest first, where at is the
 * latest time that counted, prState is "merged", "draft" or "open" (for a line with a pr),
 * beforeStandup says the line covers only the work before that day's stand-up, and did is what
 * the line's actions add up to (didOf). A reviewed line also has the PR's author, owner, byWorker
 * and mergedByOther, as reviewedCards gives them.
 */
export async function standupDays({ yt, githubLogin, youtrackLogin, gitName, worktrees = [], repos = [], reviewed = [] }) {
  const since = Date.now() - LOOK_BACK_DAYS * 864e5;
  const sinceIso = new Date(since).toISOString();
  const sinceDay = sinceIso.slice(0, 10);
  const me = githubLogin.toLowerCase();
  // { kind, id, pr, at, title, workstream, needsOwnCard, fromCommit }
  const events = [];
  // What a repo line links to.
  const repoUrl = new Map(repos.map(r => [r.name, `https://github.com/${r.slug}/commits?author=${githubLogin}`]));
  // Commits already counted through a PR, so the default branch does not count them again.
  const counted = new Set();
  // Each PR's state, by URL: "merged", "draft" or "open".
  const prState = new Map(reviewed.map(r => [r.pr, r.merged ? "merged" : "open"]));

  // ---- the developer's PRs: ready for review, merged, and their commits
  const found = new Map();
  for (let page = 1; ; page++) {
    const r = await gh(["api", "-X", "GET", "search/issues", "-f", `q=is:pr ${orgsQuery} author:${githubLogin} updated:>=${sinceDay}`, "-f", "per_page=100", "-f", "page=" + page]);
    for (const i of r.items) {
      const [owner, repo] = i.repository_url.split("/").slice(-2);
      found.set(i.html_url, { owner, repo, number: i.number });
    }
    if (r.items.length < 100) break;
  }
  const prs = [...found.entries()];
  const batches = [];
  for (let k = 0; k < prs.length; k += 25) batches.push(prs.slice(k, k + 25));
  // All the batches at once (gh.mjs limits how many run together), then each in order.
  const answers = await Promise.all(batches.map(async batch => {
    const query = "{" + batch.map(([, p], n) => `p${n}: repository(owner: ${JSON.stringify(p.owner)}, name: ${JSON.stringify(p.repo)}) {
      pullRequest(number: ${p.number}) { title headRefName createdAt isDraft mergedAt
        timelineItems(itemTypes: [READY_FOR_REVIEW_EVENT, CONVERT_TO_DRAFT_EVENT], last: 50) { nodes { __typename ... on ReadyForReviewEvent { createdAt } ... on ConvertToDraftEvent { createdAt } } }
        commits(last: 100) { nodes { commit { oid authoredDate author { user { login } } } } } } }`).join("\n") + "}";
    return (await gh(["api", "graphql", "-f", "query=" + query])).data || {};
  }));
  batches.forEach((batch, b) => {
    const data = answers[b];
    batch.forEach(([url, p], n) => {
      const pr = data[`p${n}`]?.pullRequest;
      if (!pr) return;
      const ids = cardsIn(pr.title, pr.headRefName);
      prState.set(url, pr.mergedAt ? "merged" : pr.isDraft ? "draft" : "open");
      const keys = ids.length ? ids : [`${p.repo}#${p.number}`];
      const byBot = pr.headRefName.startsWith("bot/");
      const readyAt = readyTimes(pr);
      const workstream = workstreamOf(pr.title);
      for (const c of pr.commits.nodes) counted.add(c.commit.oid);
      for (const id of keys) {
        for (const at of readyAt) events.push({ kind: "finished", id, pr: url, at, title: pr.title, workstream, needsOwnCard: ids.length > 0 });
        if (pr.mergedAt) events.push({ kind: "finished", id, pr: url, at: pr.mergedAt, title: pr.title, workstream, needsOwnCard: ids.length > 0, act: { act: "merged" } });
        for (const c of pr.commits.nodes) {
          if ((c.commit.author?.user?.login || "").toLowerCase() === me) events.push({ kind: "worked", id, pr: url, at: c.commit.authoredDate, title: pr.title, workstream, needsOwnCard: byBot && ids.length > 0, fromCommit: true });
        }
      }
    });
  });

  // ---- checkouts: a card's worktree, or a repo's own checkout
  const places = [
    ...worktrees.filter(w => w.card).map(w => ({ id: w.card, path: w.path, base: w.base || "origin/master", card: true })),
    ...repos.map(r => ({ id: r.name, path: r.path, card: false })),
  ];
  // The place a folder belongs to: the longest checkout path it is in.
  const byLength = [...places].sort((a, b) => normPath(b.path).length - normPath(a.path).length);
  const placeOf = dir => {
    const d = normPath(dir);
    return byLength.find(p => d === normPath(p.path) || d.startsWith(normPath(p.path) + "/"));
  };

  for (const place of places) {
    if (!existsSync(place.path)) continue;
    // Commits: a worktree's own branch, or a repo's default branch (pushed or only local).
    if (gitName) {
      let range;
      if (place.card) range = [`${place.base}..HEAD`];
      else {
        const main = (git(place.path, "rev-parse", "--abbrev-ref", "origin/HEAD") || "origin/master").replace(/^origin\//, "");
        range = [main, "origin/" + main];
      }
      // The whole author name, not a part of it: the Bloom bot commits what it learns straight to
      // master as "John Hatton", which --author=Hatton would also match.
      const author = "^" + gitName.replace(/[.*[\]^$\\]/g, "\\$&") + " <";
      const log = git(place.path, "log", "--no-merges", `--author=${author}`, `--since=${sinceIso}`, "--format=%H%x09%aI%x09%s", ...range);
      for (const l of log.split("\n").filter(Boolean)) {
        const [sha, at, subject] = l.split("\t");
        if (counted.has(sha)) continue;
        counted.add(sha);
        const id = place.card ? place.id : (cardsIn(subject)[0] || place.id);
        events.push({ kind: "worked", id, pr: "", at, title: place.card ? "" : subject, fromCommit: true });
      }
    }
    // Files changed but not committed, by when each was last saved.
    // An untracked folder that holds a .git entry is another checkout (a repo's worktrees often sit
    // inside its own checkout): its files are that checkout's work, not this one's.
    const files = [];
    for (const e of git(place.path, "status", "--porcelain", "-z").split("\0").filter(Boolean)) {
      if (/^.D|^D/.test(e)) continue;
      const f = e.slice(3);
      if (!e.startsWith("??") || !f.endsWith("/")) { files.push(f); continue; }
      if (existsSync(join(place.path, f, ".git"))) continue;
      files.push(...git(place.path, "ls-files", "--others", "--exclude-standard", "-z", "--", f).split("\0").filter(Boolean));
    }
    files.splice(MAX_FILES);
    // Each file gives the day it was last saved; different files can give different days.
    for (const f of files) {
      let t;
      try { t = statSync(join(place.path, f)).mtimeMs; } catch { continue; }
      if (t >= since) events.push({ kind: "worked", id: place.id, pr: "", at: new Date(t).toISOString(), title: place.card ? "" : UNCOMMITTED });
    }
  }

  // ---- the developer's prompts in Claude Code sessions
  const projects = join(homedir(), ".claude", "projects");
  let folders = [];
  try { folders = readdirSync(projects); } catch {}
  for (const folder of folders) {
    let names = [];
    try { names = readdirSync(join(projects, folder)).filter(n => n.endsWith(".jsonl")); } catch { continue; }
    for (const name of names) {
      const file = join(projects, folder, name);
      try { if (statSync(file).mtimeMs < since) continue; } catch { continue; }
      let text;
      try { text = readFileSync(file, "utf8"); } catch { continue; }
      let first = true, skipSession = false;
      for (const line of text.split("\n")) {
        if (!mayHoldPrompt(line)) continue;
        let o;
        try { o = JSON.parse(line); } catch { continue; }
        const content = typedPrompt(o);
        // Notices that arrive as user turns are not prompts.
        if (!content || content.includes("[SYSTEM NOTIFICATION")) continue;
        if (first) { first = false; skipSession = DASHBOARD_PROMPT.test(promptText(content)); }
        if (skipSession || Date.parse(o.timestamp) < since) continue;
        // A folder whose path names a card is that card's, even once Orca no longer lists its
        // worktree; otherwise the checkout the folder is in.
        const named = cardsIn(o.cwd)[0];
        const place = named ? { id: named, card: true } : placeOf(o.cwd);
        if (place) events.push({ kind: "worked", id: place.id, pr: "", at: o.timestamp, title: place.card ? "" : PROMPTED });
      }
    }
  }

  // ---- comments and reviews on other people's PRs
  for (const r of reviewed) {
    const who = { author: r.author, owner: r.owner, byWorker: r.byWorker, mergedByOther: r.mergedByOther };
    for (const a of r.acts) events.push({ kind: "reviewed", id: r.id, pr: r.pr, at: a.at, title: r.summary, workstream: r.workstream, act: a, who });
  }

  // ---- what the developer did on YouTrack cards: tested, closed, commented on or edited them
  if (youtrackLogin) {
    const activities = await yt("/activities", {
      categories: CARD_CATEGORIES, author: youtrackLogin, start: String(since), $top: "5000",
      fields: "timestamp,target(idReadable,issue(idReadable)),category(id),field(name),added(name,text),removed(name,text)",
    }).catch(() => []);
    events.push(...cardEvents(activities));
  }

  // ---- the cards' titles and States, and whether each is or was the developer's
  const ids = [...new Set(events.map(e => e.id).filter(id => /^BL-\d+$/.test(id)))];
  const issues = new Map(await Promise.all(ids.map(async id =>
    [id, await yt("/issues/" + id, { fields: "summary,customFields(name,value(name,login))" }).catch(() => null)])));
  const ownCache = new Map();
  async function isOwn(id) {
    if (!ownCache.has(id)) ownCache.set(id, (async () => {
      const assignee = issues.get(id)?.customFields?.find(c => c.name === "Assignee")?.value;
      if ([assignee].flat().some(u => u?.login === youtrackLogin)) return true;
      const history = await yt(`/issues/${id}/activities`, { categories: "CustomFieldCategory", fields: "field(name),added(login),removed(login)", $top: "2000" }).catch(() => []);
      return history.some(a => a.field?.name === "Assignee" && [...(a.added || []), ...(a.removed || [])].some(u => u?.login === youtrackLogin));
    })());
    return ownCache.get(id);
  }

  // ---- into days
  const byDay = new Map();
  for (const e of events) {
    if (Date.parse(e.at) < since) continue;
    if (e.needsOwnCard && !(await isOwn(e.id))) continue;
    const date = dayOf(e.at);
    if (!byDay.has(date)) byDay.set(date, { finished: new Map(), worked: new Map(), reviewed: new Map(), card: new Map() });
    const list = byDay.get(date)[e.kind];
    const early = beforeStandup(e.at);
    const key = lineKey(e, early);
    const was = list.get(key);
    if (!was) { list.set(key, { ...e, early, acts: e.act ? [e.act] : [] }); continue; }
    if (e.act) was.acts.push(e.act);
    if (e.at > was.at) was.at = e.at;
    if (!was.pr && e.pr) was.pr = e.pr;
    if (!was.workstream && e.workstream) was.workstream = e.workstream;
    // A repo line says what a commit says, if any commit that day has a message.
    if (e.fromCommit && !was.fromCommit) { was.title = e.title; was.fromCommit = true; }
    else if (e.fromCommit && e.at >= was.at && e.title) was.title = e.title;
  }
  const line = e => {
    const card = /^BL-\d+$/.test(e.id);
    const i = card ? issues.get(e.id) : null;
    return {
      id: e.id, url: card ? CARD_URL(e.id) : (e.pr || repoUrl.get(e.id) || ""),
      summary: i?.summary || bareTitle(e.title) || e.id, workstream: e.workstream || "",
      state: card ? i?.customFields?.find(c => c.name === "State")?.value?.name ?? "" : "",
      pr: e.pr, prState: e.pr ? prState.get(e.pr) || "open" : "", at: new Date(e.at).toISOString(),
      beforeStandup: e.early, did: didOf(e.acts), ...(e.who || {}),
    };
  };
  const newest = (a, b) => b.at.localeCompare(a.at);
  const start = historyStart();
  return [...byDay.keys()].filter(date => date >= start).sort().reverse().map(date => {
    const d = byDay.get(date);
    // A card finished on one side of stand-up is listed only as finished on that side.
    for (const key of d.finished.keys()) d.worked.delete(key);
    return {
      date,
      finished: [...d.finished.values()].map(line).sort(newest),
      worked: [...d.worked.values()].map(line).sort(newest),
      reviewed: [...d.reviewed.values()].map(line).sort(newest),
      card: [...d.card.values()].map(line).sort(newest),
    };
  });
}

/**
 * The repos in the team's organizations (ORGS) among the ones Orca knows (`orca repo list`'s `repos`), as standupDays
 * wants them: { name, slug, path }.
 */
export function teamRepos(repos) {
  return (repos || [])
    .map(r => ({ path: r.path, key: r.gitRemoteIdentity?.canonicalKey || "" }))
    .filter(r => ORGS.some(o => r.key.toLowerCase().startsWith(`github.com/${o.toLowerCase()}/`)))
    .map(r => ({ path: r.path, slug: r.key.slice("github.com/".length), name: r.key.split("/").pop() }));
}

// node standup.mjs: print the developer's days.
if (isMain(import.meta.url)) {
  const { developer } = await import("../../developer.mjs");
  const { reviewedCards } = await import("./reviewed.mjs");
  const token = process.env.YOUTRACK_BOT || execFileSync("powershell.exe", ["-NoProfile", "-Command", "[Environment]::GetEnvironmentVariable('YOUTRACK_BOT','User')"], { encoding: "utf8" }).trim();
  const yt = async (p, params) => {
    const url = new URL("https://issues.bloomlibrary.org/youtrack/api" + p);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const r = await fetch(url, { headers: { Authorization: "Bearer " + token, Accept: "application/json" } });
    if (!r.ok) throw new Error(`YouTrack ${p}: ${r.status} ${await r.text()}`);
    return r.json();
  };
  const { orca } = await import("../../orca-worktrees.mjs");
  const { cardOf } = await import("./row-facts.mjs");
  const worktrees = ((await orca("worktree", "list")).worktrees || []).filter(w => !w.isArchived).map(w => {
    const card = cardOf(w.branch, w.path);
    return card ? { card, path: w.path, base: git(w.path, "rev-parse", "--abbrev-ref", "origin/HEAD") || "origin/master" } : null;
  }).filter(Boolean);
  const dev = await developer();
  const reviewed = await reviewedCards(yt, dev.github, dev.youtrack.login);
  for (const day of await standupDays({ yt, githubLogin: dev.github, youtrackLogin: dev.youtrack.login, gitName: dev.git, worktrees, repos: teamRepos((await orca("repo", "list")).repos), reviewed })) {
    console.log(day.date);
    for (const kind of ["finished", "worked", "reviewed", "card"]) for (const c of day[kind]) console.log(`  ${kind.padEnd(9)} ${c.beforeStandup ? "early " : "      "}${c.id.padEnd(22)} ${c.state.padEnd(21)} ${c.summary}`);
  }
}
