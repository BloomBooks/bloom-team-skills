// Reads the facts that live outside this machine's sessions: the developer's cards from YouTrack,
// their open PRs from GitHub, Orca's worktrees, and (unless `core`) the lists that take longer:
// each worktree's git state, "Back with you for review", History and the worktrees of resolved
// cards. The dashboard service calls gather() while a surface is visible; it also runs on its own:
//
// Usage: node gather.mjs <out.json> [board] [--core]
//        node gather.mjs <out.json> --card <id> <owner/repo>...   one card and its open PRs (gatherCard)
// board: a YouTrack "Kanban Board" value such as "Bloom 6.6" (or just "6.6"); only cards on that
// board are kept, and worktrees and PRs whose card is not on it are dropped. "all" keeps every
// board. With no board, the current version's board is used (see currentVersionBoard).
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { developer } from "../../developer.mjs";
import { callService } from "../../bloom-services/sources.mjs";
import { ghText } from "./gh.mjs";
import { reviewedCards, backForReview as cardsBackForReview } from "./reviewed.mjs";
import { reviewRequests as requestsFor } from "./review-requests.mjs";
import { upForGrabs as grabsOnBoard } from "./up-for-grabs.mjs";
import { readBlocking } from "./blocking.mjs";
import { standupDays, teamRepos } from "./standup.mjs";
import { cardOf, cardsOf, checksState, reportDecisions, reportOf } from "./row-facts.mjs";
import { READY_FOR_WORK } from "./rows.mjs";
import { agentState, orca as orcaCli } from "../../orca-worktrees.mjs";
import { removalWarnings, statusEntries } from "./stale-worktrees.mjs";
import { isMain } from "../../is-main.mjs";
import { sequencePosition } from "./rows.mjs";

// `raw` keeps the output as git wrote it: `git status` starts a line with a space.
function run(cmd, args, { raw = false, ...opts } = {}) {
  try {
    const out = execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20, ...opts });
    return raw ? out : out.trim();
  } catch (e) {
    return null;
  }
}
/**
 * Why a list could not be read, in words for the dashboard's reader: GitHub's limit on how fast
 * this machine may search is named, since it clears by itself within minutes; anything else is
 * the error's first line.
 */
export function unreadableReason(e) {
  const text = String(e?.stderr || e?.message || e);
  return /rate limit/i.test(text) ? "GitHub is limiting how fast this machine may search; that usually clears within a few minutes" : text.split("\n")[0];
}
// The server logs the line that starts "Error:" when a gather fails, so the message says what to check.
async function orca(...args) {
  try {
    return await orcaCli(...args);
  } catch (e) {
    throw new Error(`orca ${args.join(" ")} failed; is Orca running? (${String(e.message).split("\n")[0]})`);
  }
}
// YouTrack, through the team's tool server (bloom-services), as the Bot account.
export async function yt(path, params) {
  return (await callService("youtrack", `${path}?${new URLSearchParams(params)}`)).json();
}
const field = (issue, name) => issue.customFields?.find(c => c.name === name)?.value?.name ?? null;

// The current version's board: of the Kanban Board values named "Bloom <version>" that are not
// archived, the one with the most BL cards (anyone's) updated in the last 14 days; on a tie, the
// lower version. Returns { board, activity } where activity counts the cards per candidate.
async function currentVersionBoard() {
  const fields = await yt("/admin/projects/BL/customFields", { fields: "field(name),bundle(values(name,archived))", $top: "100" });
  const values = fields.find(f => f.field.name === "Kanban Board").bundle.values;
  const candidates = values.filter(v => !v.archived && /^Bloom \d+(\.\d+)*$/.test(v.name)).map(v => v.name);
  if (!candidates.length) throw new Error("no unarchived Kanban Board value is named Bloom <version>");
  const activity = Object.fromEntries(candidates.map(c => [c, 0]));
  for (let skip = 0; ; skip += 500) {
    const page = await yt("/issues", { query: "project: BL updated: {minus 14d} .. Today", fields: "customFields(name,value(name))", $top: "500", $skip: String(skip) });
    for (const i of page) { const b = field(i, "Kanban Board"); if (b in activity) activity[b]++; }
    if (page.length < 500) break;
  }
  const version = name => name.slice(6).split(".").map(Number);
  const lower = (a, b) => { const x = version(a), y = version(b); for (let k = 0; k < Math.max(x.length, y.length); k++) if ((x[k] ?? 0) !== (y[k] ?? 0)) return (x[k] ?? 0) - (y[k] ?? 0); return 0; };
  const board = [...candidates].sort((a, b) => activity[b] - activity[a] || lower(a, b))[0];
  return { board, activity };
}

// The Ready For Work column of each Kanban Board in `names`, in the board's order: the column of
// the Bloom Kanban agile board's sprint of that name, including the rows of cards with subtasks.
// Returns [{ id, url, summary, board, assignee (YouTrack login or null), needsDesign }]. Throws
// when a board has no such sprint, so that the lists made from it say why they are missing.
const AGILE = "89-5"; // Bloom Kanban
export async function readyColumns(names) {
  const sprints = (await yt(`/agiles/${AGILE}`, { fields: "sprints(id,name)" })).sprints;
  const cells = "cells(column(presentation),issues(idReadable,summary,tags(name),customFields(name,value(login))))";
  const out = [];
  for (const name of names) {
    const sprint = sprints.find(s => s.name.toLowerCase() === name.toLowerCase());
    if (!sprint) throw new Error(`the Bloom Kanban board has no sprint named "${name}"`);
    const b = await yt(`/agiles/${AGILE}/sprints/${sprint.id}/board`, { fields: `orphanRow(${cells}),trimmedSwimlanes(${cells})` });
    for (const row of [b.orphanRow, ...(b.trimmedSwimlanes || [])]) {
      for (const i of row.cells.find(c => c.column.presentation === READY_FOR_WORK)?.issues || []) {
        out.push({
          id: i.idReadable, url: "https://issues.bloomlibrary.org/youtrack/issue/" + i.idReadable, summary: i.summary, board: sprint.name,
          assignee: i.customFields?.find(c => c.name === "Assignee")?.value?.login ?? null,
          needsDesign: (i.tags || []).some(t => t.name === "Needs Design"),
        });
      }
    }
  }
  return out;
}

export const FIELDS = "idReadable,summary,updated,resolved,customFields(name,value(name,login)),tags(name)";
// youtrackLogin is the developer's; a card assigned to someone else gets no row (rows.mjs, wantsRow).
export function cardFrom(i, youtrackLogin) {
  const id = i.idReadable;
  const assignee = i.customFields?.find(c => c.name === "Assignee")?.value?.login ?? null;
  return {
    id,
    url: "https://issues.bloomlibrary.org/youtrack/issue/" + id,
    summary: i.summary,
    state: field(i, "State"),
    board: field(i, "Kanban Board"),
    assignedToDeveloper: !i.resolved && assignee === youtrackLogin,
    assignedToOther: !!assignee && assignee !== youtrackLogin,
    // A card tagged "Approved Plan" may be merged without peer review (merge-without-peer-review).
    approvedPlan: (i.tags || []).some(t => t.name === "Approved Plan"),
    updated: new Date(i.updated).toISOString().slice(0, 10),
    // Done, Closed, Won't Fix and the like: its worktrees are offered for removal (staleWorktrees).
    resolved: i.resolved ? new Date(i.resolved).toISOString() : null,
  };
}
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

/** The review requests' `lines` (review-requests.mjs), each with `board`, its card's Kanban Board
 * among the YouTrack `issues`, or null for a PR that names no card or whose card has no board. */
export function withBoards(lines, issues) {
  const boards = new Map(issues.map(i => [i.idReadable, field(i, "Kanban Board")]));
  return lines.map(l => ({ ...l, board: boards.get(l.id) ?? null }));
}
/** The open PRs that ask `githubLogin` for a review (review-requests.mjs), withBoards. Throws when
 * GitHub or YouTrack cannot be read. yt is as for issuesById. */
export async function requestsWithBoards(githubLogin, yt) {
  const lines = await requestsFor(githubLogin);
  return withBoards(lines, await issuesById([...new Set(lines.filter(l => l.url !== l.pr).map(l => l.id))], yt));
}

/**
 * The dashboard's record of a PR in `repo`, from the PR as `gh pr list --json PR_FIELDS` gives it:
 * the reviewers asked as logins, the state of its checks, and the preflight report it links. Its
 * card and reportDecisions are added by the caller.
 */
export function prRecord({ statusCheckRollup, body, ...p }, repo) {
  return { ...p, repo, reviewRequests: p.reviewRequests.map(r => r.login), checks: checksState(statusCheckRollup), report: reportOf(body) };
}

/** One entry of a PR record for each card the PR is for, so that each of those cards' rows shows
 * it. A PR for no card keeps one entry, with none. */
export function perCard(p) {
  const cards = cardsOf(p.headRefName, p.title);
  return (cards.length ? cards : [null]).map(card => ({ ...p, card }));
}

/**
 * What a board keeps of the gathered cards: `kept`, the cards on `board`, and `onBoard(id)`,
 * whether the card `id` is one of them, by which a worktree or PR is kept with its card. With no
 * board, every card, worktree and PR is kept.
 */
export function forBoard(cards, board) {
  const kept = board ? cards.filter(c => c.board?.toLowerCase() === board.toLowerCase()) : cards;
  const ids = new Set(kept.map(c => c.id));
  return { kept, onBoard: id => !board || ids.has(id) };
}

// The unresolved States in which a card waits on a tester or a build, with no work left for the developer.
const DEVELOPER_DONE = ["Ready For Testing", "Waiting for build"];

/**
 * The boards that hold the gathered cards, for the page's board picker, as [{ name, cards }] in
 * the order of their names: `cards` counts the board's cards that are neither resolved nor in a
 * DEVELOPER_DONE State. A board with no such card is listed with 0, so it can still be chosen.
 */
export function boardCounts(cards) {
  const onEach = new Map();
  for (const c of cards) if (c.board) onEach.set(c.board, (onEach.get(c.board) || 0) + (c.resolved || DEVELOPER_DONE.includes(c.state) ? 0 : 1));
  return [...onEach].map(([name, count]) => ({ name, cards: count })).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

/** The GitHub repos ("owner/name") whose open PRs the gather reads: those of the worktrees, and BloomDesktop. */
export function prRepos(worktrees) {
  return [...new Set(["bloombooks/bloomdesktop", ...worktrees.map(w => w.repo).filter(r => r?.startsWith("github:")).map(r => r.slice(7))])];
}

const PR_FIELDS = "number,url,title,headRefName,baseRefName,isDraft,mergeable,reviewDecision,reviewRequests,additions,deletions,changedFiles,updatedAt,statusCheckRollup,body";
// The developer's open PRs in one GitHub repo ("owner/name"), each with the decisions its report
// asks for: those they opened, and those anyone opened from one of `branches`, the branches of the
// developer's worktrees in that repo (a PR they took over from a teammate or a bot).
async function openPrs(repo, branches = []) {
  // A failed list is an error, never an empty one: the server would report every PR in the repo
  // as merged or closed. Failing keeps the last facts, and the server reports the error once.
  const list = async args => {
    const text = await ghText(["pr", "list", "-R", repo, "--state", "open", ...args]).catch(() => null);
    if (text == null) throw new Error(`gh pr list failed for ${repo}; is gh signed in and GitHub reachable?`);
    return JSON.parse(text);
  };
  const wanted = new Set(branches.filter(Boolean));
  // Every open PR, but only the fields that pick the taken-over ones; those few are read in full.
  const [raw, everyone] = await Promise.all([
    list(["--author", "@me", "--limit", "100", "--json", PR_FIELDS]),
    wanted.size ? list(["--limit", "500", "--json", "number,headRefName"]) : [],
  ]);
  const mine = new Set(raw.map(p => p.number));
  raw.push(...await Promise.all(everyone.filter(p => !mine.has(p.number) && wanted.has(p.headRefName)).map(async p => {
    const text = await ghText(["pr", "view", String(p.number), "-R", repo, "--json", PR_FIELDS]).catch(() => null);
    if (text == null) throw new Error(`gh pr view ${p.number} failed for ${repo}; is gh signed in and GitHub reachable?`);
    return JSON.parse(text);
  })));
  const prs = raw.map(p => prRecord(p, repo));
  await Promise.all(prs.filter(p => p.report).map(async p => { p.reportDecisions = await reportDecisions(p.report); }));
  return prs.flatMap(perCard);
}

/**
 * The developer's recently merged PRs in one GitHub repo ("owner/name") that have a place in a
 * one-at-a-time PR sequence (`(<n>/<total>)` in the title, rows.mjs sequencePosition), one entry for
 * each card the PR is for. The rows use them to count the sequence's merged PRs, and to show the
 * sequence while no PR of it is open. Throws when GitHub cannot be read.
 */
async function mergedSequencePrs(repo) {
  const text = await ghText(["pr", "list", "-R", repo, "--state", "merged", "--author", "@me", "--limit", "50", "--json", "number,url,title,headRefName,baseRefName,mergedAt,additions,deletions"]).catch(() => null);
  if (text == null) throw new Error(`gh pr list --state merged failed for ${repo}; is gh signed in and GitHub reachable?`);
  return JSON.parse(text).filter(p => sequencePosition(p.title))
    .flatMap(p => cardsOf(p.headRefName, p.title).map(card => ({ ...p, repo, card })));
}

/**
 * Reads one card again, for a row's own refresh button: { card, prs } with the card from YouTrack
 * and its open PRs in `repos`, with `merged`, its merged PRs that have a place in a one-at-a-time
 * PR sequence (mergedSequencePrs). The PRs come from the same list as gather()'s, so a PR that names
 * the card in its branch or title counts, and so does one on the branch of one of the card's
 * worktrees. Throws when YouTrack, GitHub or Orca cannot be read.
 */
export async function gatherCard(id, repos) {
  const dev = await developer();
  const i = await yt("/issues/" + id, { fields: FIELDS });
  const card = cardFrom(i, dev.youtrack.login);
  const branches = (await orca("worktree", "list")).worktrees
    .filter(w => !w.isArchived)
    .map(w => (w.branch || "").replace("refs/heads/", ""))
    .filter(b => cardOf(b, "") === id);
  const [open, mergedLists] = await Promise.all([Promise.all(repos.map(r => openPrs(r, branches))), Promise.all(repos.map(mergedSequencePrs))]);
  const prs = open.flat().filter(p => p.card === id);
  const merged = mergedLists.flat().filter(p => p.card === id);
  return { card, prs, merged, repos };
}

/**
 * Gathers the facts and returns them: { gatheredAt, core, board, boardActivity, boards, cards, worktrees,
 * prs, mergedPrs (mergedSequencePrs), reviewRequests, readyColumn, standup, backForReview, upForGrabs, blocking, staleWorktrees, unavailable }. `board` as on the command line;
 * `known` the URLs of PRs that the developer has just reviewed or merged, which GitHub's search may not know of yet (reviewedCards);
 * `core` leaves out the last four and each worktree's git state, which makes it one YouTrack
 * query, one read of the agile board's sprints and one of each board's columns (readyColumns), one `orca worktree list`, two `gh pr list` per repo (open, and merged) and one GitHub search. Throws when Orca, YouTrack or GitHub cannot
 * be read: a failed read is an error, never an empty list.
 */
export async function gather({ board: boardArg = null, core = false, known = [] } = {}) {
  // Worktrees and the agents in them.
  const list = (await orca("worktree", "list")).worktrees.filter(w => !w.isArchived);
  const ps = core ? new Map() : new Map((await orca("worktree", "ps")).worktrees.map(w => [w.path, w]));

  const worktrees = [];
  for (const w of list) {
    const branch = (w.branch || "").replace("refs/heads/", "");
    const card = cardOf(branch, w.path);
    if (!card) continue;
    if (core) { worktrees.push({ card, path: w.path, repo: w.projectId, branch, main: !!w.isMainWorktree, name: w.displayName || "" }); continue; }
    const git = (...a) => run("git", ["-C", w.path, ...a]);
    const changes = statusEntries(run("git", ["-C", w.path, "status", "--porcelain", "-z"], { raw: true }));
    const base = git("rev-parse", "--abbrev-ref", "origin/HEAD") || "origin/master";
    const p = ps.get(w.path);
    worktrees.push({
      card,
      path: w.path,
      repo: w.projectId,
      branch,
      // A repo's main checkout, which the page never offers to remove.
      main: !!w.isMainWorktree,
      name: w.displayName || "",
      orcaComment: w.comment || "",
      modified: changes.filter(c => c.status !== "??").map(c => c.file),
      untracked: changes.filter(c => c.status === "??").length,
      changes,
      hasUpstream: git("rev-parse", "--abbrev-ref", "@{u}") != null,
      // The branch's name on origin, which its PRs name, from git's config: it stays there after
      // GitHub deletes a merged PR's branch, when @{u} no longer resolves.
      upstreamBranch: git("config", "--get", `branch.${branch}.merge`)?.replace(/^refs\/heads\//, "") || null,
      // When Orca last saw anything happen in the worktree.
      lastActivity: w.lastActivityAt ? new Date(w.lastActivityAt).toISOString() : null,
      unpushed: Number(git("rev-list", "--count", "@{u}..HEAD") ?? -1),
      unpushedCommits: (git("log", "--oneline", "--no-merges", "@{u}..HEAD") || "").split("\n").filter(Boolean),
      base,
      behindBase: Number(git("rev-list", "--count", `HEAD..${base}`) ?? -1),
      ownCommits: (git("log", "--oneline", "--no-merges", `${base}..HEAD`) || "").split("\n").filter(Boolean),
      lastCommit: git("log", "-1", "--format=%cs"),
      // state is "working", "waiting" (usually an AskUserQuestion for the developer) or "done".
      agents: (p?.agents || []).map(a => ({
        state: a.state,
        tool: a.toolName,
        question: a.programStatus?.kind === "question" ? a.programStatus.message : null,
        lastMessage: (a.lastAssistantMessage || "").slice(0, 600),
      })),
    });
  }

  // Cards: everything unresolved assigned to the developer, plus every card a worktree names.
  const dev = await developer();
  let board = null, boardActivity = null;
  if (!boardArg) ({ board, activity: boardActivity } = await currentVersionBoard());
  else if (boardArg.toLowerCase() !== "all") board = /^\d/.test(boardArg) ? "Bloom " + boardArg : boardArg;
  // Searching by assignee needs the Bot's global "Read User Basic Role".
  const assigned = await yt("/issues", { query: `Assignee: {${dev.youtrack.login}} #Unresolved`, fields: FIELDS, $top: "500" });
  const ids = new Set([...assigned.map(i => i.idReadable), ...worktrees.map(w => w.card)]);
  const cards = [];
  for (const id of ids) {
    const i = assigned.find(a => a.idReadable === id) ?? (await yt("/issues/" + id, { fields: FIELDS }).catch(() => null));
    if (i) cards.push(cardFrom(i, dev.youtrack.login));
  }

  const boards = boardCounts(cards);

  const { kept, onBoard } = forBoard(cards, board);
  if (board && !kept.length) console.warn(`no cards are on the board "${board}"; the values seen were: ${[...new Set(cards.map(c => c.board))].join(", ")}`);

  // The developer's open PRs in every GitHub repo a card's worktree belongs to, including those on
  // a worktree's branch that someone else opened.
  const repos = prRepos(worktrees);
  const branchesIn = repo => worktrees.filter(w => w.repo === "github:" + repo).flatMap(w => [w.branch, w.upstreamBranch]);
  // The reads below don't depend on each other (but for standup, on reviewed), so they run at once;
  // gh.mjs limits how many gh processes run together.
  const prsRead = Promise.all([
    Promise.all(repos.map(r => openPrs(r, branchesIn(r)))),
    Promise.all(repos.map(mergedSequencePrs)),
  ]);

  // unavailable says, for each list that could not be read in full, why, so that the page says so
  // instead of looking empty: { reviewRequests, readyColumn, backForReview, upForGrabs, standup, staleWorktrees }.
  const unavailable = {};
  const cannot = (key, what, e) => { unavailable[key] = unreadableReason(e); console.warn(`could not ${what}: ${unavailable[key]}`); };

  // The open PRs that ask the developer for a review, from every board and repo
  // (requestsWithBoards); the service shows those for the board (rows.mjs, linesOnBoard). null when GitHub would not give them, so the page keeps no stale list.
  let reviewRequests = null;
  const readRequests = async () => {
    try { reviewRequests = await requestsWithBoards(dev.github, yt); }
    catch (e) { cannot("reviewRequests", "list the review requests", e); }
  };

  // The Ready For Work column of the board, or of every board that holds one of the developer's
  // cards, in the board's order (readyColumns); "Yours to start" and "Work up for grabs" come from
  // it. null when YouTrack would not give it.
  let readyColumn = null;
  const readReadyColumn = async () => {
    try { readyColumn = await readyColumns(board ? [board] : boards.map(b => b.name)); }
    catch (e) { cannot("readyColumn", "read the Ready For Work column", e); }
  };

  // board is null when every board was kept; boardActivity is set only when the board was chosen
  // by currentVersionBoard.
  // The cards whose PRs the developer reviewed lately, from every board (reviewed.mjs), and of
  // those, the cards in Ready For Code Review that need the developer, judged from all of each card's
  // PRs: backForReview. null when GitHub or YouTrack would not give them, so the page keeps no stale
  // list and the rest of the gather still counts.
  // What the developer did on their most recent working days, from every board (standup.mjs);
  // null in the same way. History's Reviewed lines come from reviewed, so without it History is not
  // whole either.
  let reviewed = null, backForReview = null, standup = null;
  const readReviewed = async () => {
    try { reviewed = await reviewedCards(yt, dev.github, dev.youtrack.login, known); }
    catch (e) { cannot("backForReview", "list reviewed cards", e); unavailable.standup = unavailable.backForReview; }
    await Promise.all([
      (async () => {
        if (!reviewed) return;
        try { backForReview = await cardsBackForReview(reviewed, dev.github); }
        catch (e) { cannot("backForReview", "judge the reviewed cards' PRs", e); }
      })(),
      (async () => {
        try {
          standup = await standupDays({ yt, githubLogin: dev.github, youtrackLogin: dev.youtrack.login, gitName: dev.git, worktrees, repos: teamRepos((await orca("repo", "list")).repos), reviewed: reviewed || [] });
        } catch (e) { cannot("standup", "list the standup days", e); }
      })(),
    ]);
  };
  // The PRs of cards in Ready For Code Review on the board that nobody reviews yet (up-for-grabs.mjs);
  // null in the same way.
  let upForGrabs = null;
  // The PRs that block something, such as the nightly, from the Greenhouse (blocking.mjs): {} when it
  // cannot be read, so that nothing is marked. "Review up for grabs" sorts by them, and the service
  // marks the other lists' PR lines with them.
  let blocking = {};
  const readUpForGrabs = async () => {
    blocking = await readBlocking();
    try { upForGrabs = await grabsOnBoard(yt, board, dev.github, dev.youtrack.login, blocking); }
    catch (e) { cannot("upForGrabs", "list the cards up for grabs", e); }
  };

  // The worktrees whose card is resolved, from every board, with the signs of work left in each
  // (stale-worktrees.mjs); the page's last section offers to remove them. null when GitHub would not
  // say, so the page offers none on facts it could not check.
  let staleWorktrees = null;
  const readStaleWorktrees = async () => {
    try { staleWorktrees = await listStaleWorktrees(); }
    catch (e) { cannot("staleWorktrees", "list the worktrees of resolved cards", e); }
  };

  // One Promise.all with prsRead in it, so that a failed PR read is handled at once and fails the gather.
  const [[openLists, mergedLists]] = await Promise.all([prsRead, readRequests(), readReadyColumn(), ...(core ? [] : [readReviewed(), readUpForGrabs(), readStaleWorktrees()])]);
  const prs = openLists.flat();
  const mergedPrs = mergedLists.flat();

  async function listStaleWorktrees() {
    const ghJson = async args => JSON.parse(await ghText(args));
    const resolved = new Map(cards.filter(c => c.resolved).map(c => [c.id, c]));
    const stale = worktrees.filter(w => resolved.has(w.card) && !w.main);
    const repoOf = w => w.repo?.startsWith("github:") ? w.repo.slice(7) : null;
    // Every open PR, by anyone, in the repos these worktrees belong to; a card's are those that name it.
    const open = new Map(await Promise.all([...new Set(stale.map(repoOf).filter(Boolean))].map(async repo =>
      [repo, await ghJson(["pr", "list", "-R", repo, "--state", "open", "--limit", "500", "--json", "url,title,headRefName,isDraft,author"])])));
    const list = await Promise.all(stale.map(async w => {
      const repo = repoOf(w), card = resolved.get(w.card);
      const prs = (open.get(repo) || []).filter(p => cardsOf(p.headRefName, p.title).includes(w.card))
        .map(p => ({ url: p.url, title: p.title, headRefName: p.headRefName, isDraft: p.isDraft, author: p.author?.login === dev.github ? "" : p.author?.login || "" }));
      // The newest merged PR from the branch, and the commits the branch has beyond it and its base.
      let branchPr = null, afterMerge = null, afterMergeCommits = [];
      if (repo && w.upstreamBranch) {
        const merged = (await ghJson(["pr", "list", "-R", repo, "--head", w.upstreamBranch, "--state", "merged", "--json", "url,headRefOid,baseRefName,mergedAt"]))
          .sort((a, b) => b.mergedAt.localeCompare(a.mergedAt))[0];
        if (merged) {
          branchPr = { url: merged.url };
          const log = run("git", ["-C", w.path, "log", "--oneline", "--no-merges", "HEAD", "^" + merged.headRefOid, "^origin/" + merged.baseRefName]);
          if (log != null) { afterMergeCommits = log.split("\n").filter(Boolean); afterMerge = afterMergeCommits.length; }
        }
      }
      const agents = (ps.get(w.path)?.agents || []).map(a => ({ state: agentState(a), question: a.programStatus?.kind === "question" ? a.programStatus.message : null }));
      return {
        card: w.card, cardUrl: card.url, title: card.summary, state: card.state,
        path: w.path, name: w.name, branch: w.branch, orcaComment: w.orcaComment, lastCommit: w.lastCommit, pr: branchPr?.url || null,
        warnings: removalWarnings(w, { prs, branchPr, afterMerge, afterMergeCommits, agents, resolvedAt: card.resolved }),
      };
    }));
    // The ones with nothing left in them first.
    return list.sort((a, b) => a.warnings.length - b.warnings.length || a.card.localeCompare(b.card, undefined, { numeric: true }));
  }

return { gatheredAt: new Date().toISOString(), core, board, boardActivity, boards, cards: kept, reviewRequests, readyColumn, standup, backForReview, upForGrabs, blocking, staleWorktrees, unavailable, worktrees: worktrees.filter(w => onBoard(w.card)), prs: prs.filter(p => onBoard(p.card)), mergedPrs: mergedPrs.filter(p => onBoard(p.card)) };
}

if (isMain(import.meta.url)) {
  const card = process.argv.indexOf("--card");
  if (card > 0) {
    const [out, , id, ...repos] = process.argv.slice(2);
    if (!out || !id || !repos.length) throw new Error("usage: node gather.mjs <out.json> --card <id> <owner/repo>...");
    writeFileSync(out, JSON.stringify(await gatherCard(id, repos), null, 2));
  } else {
    const args = process.argv.slice(2).filter(a => a !== "--core" && !a.startsWith("--known="));
    const out = args[0];
    if (!out) throw new Error("usage: node gather.mjs <out.json> [board|all] [--core] [--known=<PR URL>,...]");
    const known = (process.argv.find(a => a.startsWith("--known=")) || "--known=").slice(8).split(",").filter(Boolean);
    const result = await gather({ board: args[1]?.trim() || null, core: process.argv.includes("--core"), known });
    writeFileSync(out, JSON.stringify(result, null, 2));
    if (result.boardActivity) console.log(`chose ${result.board}, the board with the most cards updated in the last 14 days: ${Object.entries(result.boardActivity).map(([b, n]) => `${b} ${n}`).join(", ")}`);
    console.log(`wrote ${out}${result.board ? ` for ${result.board}` : " for every board"}:${result.cards.length} cards, ${result.worktrees.length} worktrees, ${result.prs.length} PRs, ${result.staleWorktrees?.length ?? "?"} worktrees of resolved cards`);
  }
}
