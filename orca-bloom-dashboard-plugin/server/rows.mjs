// What a card's row says, computed from facts. This is the one place that decides a card's step in
// Bloom's process, which buttons are enabled, and why; the dashboard page and the Worktree panel
// draw what it returns and hold no rule of their own. Every function here is a plain function of
// its arguments, so rows.test.mjs tests it.
//
// A card is in one of these states. The rules in stateOf run in order and the first that matches
// decides:
//
//   peer-review        the card is in Ready For Code Review
//   preflight-running  a preflight run is working or waiting in the worktree
//   comments-running   an agent is processing the PR's comments
//   handoff-running    request-peer-review or merge-without-peer-review is running
//   no-worktree        no worktree and no PR
//   comments           a person's comment waits on the PR
//   code               no PR and no preflight run yet
//   preflight-stopped  the last preflight run paused or ended before it finished
//   preflight-needed   no finished run covers the code as it is, or the PR conflicts or fails CI
//   decision           the finished run's report lists decisions for the developer
//   review             preflight is valid and the developer has files left to review
//   handoff-ready      nothing is left before request-peer-review
import { HAND_OFF, isOpen } from "./runs.mjs";
import { baseTarget } from "../../orca-worktrees.mjs";

export const IN_REVIEW = "Ready For Code Review";
export const ROW_STATES = ["In Progress", "Has Comments"];
export const READY_FOR_WORK = "Ready For Work";

/**
 * The dashboard's "Yours to start" list: the cards (gather.mjs records, already limited to the
 * board) that are assigned to the developer and in Ready For Work, as [{ id, url, summary, state,
 * worktree }]. They come in the order of `column`, the boards' Ready For Work column (gather.mjs,
 * readyColumns); a card the column does not hold, or every card when the column could not be read
 * (null), comes after, the oldest card first. worktree is the path of a worktree that `worktrees`
 * (an iterable of { path, card }) has for the card, or null.
 */
export function readyForWork(cards, column, worktrees) {
  const wts = [...worktrees];
  const place = id => { const n = (column || []).findIndex(c => c.id === id); return n < 0 ? Infinity : n; };
  const age = id => Number(id.split("-")[1]);
  return cards.filter(c => c.state === READY_FOR_WORK && c.assignedToDeveloper)
    .sort((a, b) => place(a.id) - place(b.id) || age(a.id) - age(b.id))
    .map(c => ({ id: c.id, url: c.url, summary: c.summary, state: c.state, worktree: wts.find(w => w.card === c.id)?.path ?? null }));
}

/**
 * The dashboard's "Work up for grabs" list: the cards in the boards' Ready For Work column
 * (gather.mjs, readyColumns, or null when it could not be read) that nobody is assigned to and that
 * are not tagged Needs Design, in the board's order, as [{ id, url, summary, state }].
 */
export function workUpForGrabs(column) {
  return (column || []).filter(c => !c.assignee && !c.needsDesign).map(c => ({ id: c.id, url: c.url, summary: c.summary, state: READY_FOR_WORK }));
}
export const GROUPS = ["near", "nopr", "large", "cleanup"];
// A PR over either of these counts as large.
export const LARGE_FILES = 30;
export const LARGE_LINES = 1500;
// A card with no worktree and no PR that YouTrack has not seen change in this long is cleanup.
export const CLEANUP_DAYS = 180;

export const SKILL_LABEL = { "preflight": "Preflight", "request-peer-review": "Request Peer Review", "merge-without-peer-review": "Merge without Peer Review", "process-pr-comments": "Process PR Comments" };
export const SKILL_RUNNING = { "preflight": "Preflighting", "request-peer-review": "Requesting peer review", "merge-without-peer-review": "Merging", "process-pr-comments": "Processing PR comments" };

const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const clock = t => t ? new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";

/**
 * Whether the code is still what the finished preflight run ended on, and when not, how it
 * differs. A run records its commit and that commit's tree; the tree is compared, so a squash or
 * a rebase that leaves the content as it was changes nothing. Untracked files do not count.
 * Returns { changed, why } with `changed` null when git could not be read.
 */
export function codeSince(run, git) {
  if (!run?.result) return { changed: null, why: "" };
  if (!git) return { changed: null, why: "git could not be read" };
  const parts = [];
  const moved = run.result.tree ? git.tree !== run.result.tree : run.result.head ? git.head !== run.result.head : false;
  if (moved) parts.push(git.commitsSince > 0 ? plural(git.commitsSince, "commit") : "code changed");
  if (git.uncommitted > 0) parts.push("uncommitted changes");
  if (!parts.length) return { changed: false, why: "" };
  return { changed: true, why: parts.join(" and ").replace(/^code changed and /, "") + " since preflight" };
}

/**
 * Whether a card gets a row. The dashboard reads every card assigned to the developer and every
 * card that one of their worktrees names. A card assigned to another person gets no row, whatever
 * PRs or worktrees the developer has on it. A card with no assignee gets a row only while the
 * developer still has work on it: an open PR of theirs, or a worktree with uncommitted changes
 * to tracked files or commits beyond its base. A worktree whose git has not been read yet (null)
 * counts as work, so a slow or failed read never hides a row.
 *   card  { assignedToDeveloper, assignedToOther }
 *   prs   the developer's open PRs for the card
 *   gits  the git state of each of the card's worktrees (see codeSince), or null where unread
 */
export function wantsRow({ card, prs, gits }) {
  if (card.assignedToDeveloper) return true;
  if (card.assignedToOther) return false;
  if (prs.length) return true;
  return gits.some(g => !g || g.uncommitted > 0 || g.ahead > 0);
}

/**
 * The rows that the dashboard lists in a section of their own instead of sorting them into the
 * groups: every stack of PRs (PRs in one repo that each target the one before, whichever cards they
 * are for) and every card with more than one PR. A card with a PR in a stack brings its other PRs
 * into that stack's section, so a card is never in two places.
 *   rows  [{ id, card, pr: { number, repo, headRefName, baseRefName } or null }]
 * Returns [{ ids, cards, stack }] with one entry per section: `ids` lists its rows in order, each
 * stack from the PR on the base branch up and then the other PRs by card and number; `cards` lists
 * the cards in that order; `stack` maps the id of each row in a stack to { at, of }.
 */
export function prSets(rows) {
  const withPr = rows.filter(r => r.pr);
  const headKey = r => r.pr.repo + "\0" + r.pr.headRefName;
  const byHead = new Map(withPr.map(r => [headKey(r), r]));
  const above = new Map();   // id -> the rows whose PRs target its branch
  const below = new Map();   // id -> the row whose branch its PR targets
  for (const r of withPr) {
    const b = byHead.get(r.pr.repo + "\0" + r.pr.baseRefName);
    if (!b || b === r) continue;
    below.set(r.id, b);
    above.set(b.id, [...(above.get(b.id) || []), r]);
  }
  const parent = new Map(withPr.map(r => [r.id, r.id]));
  const find = id => { while (parent.get(id) !== id) id = parent.get(id); return id; };
  const join = (a, b) => parent.set(find(a), find(b));
  for (const [id, b] of below) join(id, b.id);
  const byCard = new Map();
  for (const r of withPr) byCard.set(r.card, [...(byCard.get(r.card) || []), r]);
  for (const list of byCard.values()) for (const r of list.slice(1)) join(r.id, list[0].id);

  const byNumber = (a, b) => a.pr.number - b.pr.number;
  const components = new Map();
  for (const r of withPr) components.set(find(r.id), [...(components.get(find(r.id)) || []), r]);
  const sets = [];
  for (const members of components.values()) {
    if (members.length < 2) continue;
    const ids = [], stack = {};
    // Each stack from the PR on the base branch up; where two PRs target one branch, the lower
    // number comes first.
    for (const root of members.filter(r => !below.has(r.id) && above.has(r.id)).sort(byNumber)) {
      const chain = [];
      const walk = r => { chain.push(r); for (const a of (above.get(r.id) || []).sort(byNumber)) if (!chain.includes(a)) walk(a); };
      walk(root);
      chain.forEach((r, i) => { ids.push(r.id); stack[r.id] = { at: i + 1, of: chain.length }; });
    }
    const rest = members.filter(r => !stack[r.id]).sort((a, b) => a.card.localeCompare(b.card, undefined, { numeric: true }) || byNumber(a, b));
    ids.push(...rest.map(r => r.id));
    const cardOf = new Map(members.map(r => [r.id, r.card]));
    sets.push({ ids, cards: [...new Set(ids.map(id => cardOf.get(id)))], stack });
  }
  return sets;
}

/**
 * A row's title when the card has several PRs: the PR's title without the card id and without a
 * stack position such as "(2/3 in stack)", which the row shows on its own, and without a
 * Greenhouse worker's leading "🐝". The workstream's emoji after the 🐝 stays.
 */
export function prRowTitle(title) {
  return title.replace(/^🐝\s*/u, "").replace(/\bBL-\d+\b:?/g, "").replace(/\(\s*\d+\s*(\/|of)\s*\d+[^)]*\)/, "").replace(/\(\s*\)/g, "").replace(/\s{2,}/g, " ").trim();
}

/**
 * A PR's place in a one-at-a-time PR sequence (the one-at-a-time-pr-sequence skill), from the
 * `(<n>/<total>)` in its title: "BL-17178 (2/4) Paste a table" gives { n: 2, total: 4 }. Null for a
 * title with no such number, and for a stack's "(2/3 in stack)", which has more inside the brackets.
 */
export function sequencePosition(title) {
  const m = String(title || "").match(/\(\s*(\d+)\s*\/\s*(\d+)\s*\)/);
  if (!m) return null;
  const n = Number(m[1]), total = Number(m[2]);
  return n >= 1 && total >= 2 && n <= total ? { n, total } : null;
}

// "3", "3–4", or "2, 4": PR numbers within a sequence, in order.
function numbersText(ns) {
  if (ns.length > 1 && ns.every((n, i) => !i || n === ns[i - 1] + 1)) return `${ns[0]}–${ns[ns.length - 1]}`;
  return ns.join(", ");
}

/**
 * The PRs that a one-at-a-time PR sequence's plan (SEQUENCE-PLAN.md, the one-at-a-time-pr-sequence
 * skill) lists, from its headings of the form `## PR <n>: <what it adds>`, in order of n:
 * [{ n, text }]. A heading of any other form is not a PR of the plan, and of two headings with the
 * same n the first counts. An empty list when the plan has no such heading.
 */
export function parseSequencePlan(markdown) {
  const prs = new Map();
  for (const m of String(markdown || "").matchAll(/^##[ \t]+PR[ \t]+(\d+):[ \t]*(.*?)[ \t]*\r?$/gm)) {
    const n = Number(m[1]);
    if (n >= 1 && !prs.has(n)) prs.set(n, m[2]);
  }
  return [...prs.entries()].sort((a, b) => a[0] - b[0]).map(([n, text]) => ({ n, text }));
}

/**
 * Where a card's one-at-a-time PR sequence stands: each PR is based on master and merges before the
 * next is split off, and the work not yet in a PR stays on the card's original branch. A PR belongs to the
 * sequence when its title has `(<n>/<total>)` (sequencePosition). The PRs before the lowest open one
 * count as merged even when GitHub's list of merged PRs does not reach back to them, because the
 * skill splits off a PR only after the one before it merged.
 *   open      the card's open PRs [{ number, url, title, headRefName, baseRefName, isDraft }]
 *   merged    the card's merged PRs [{ number, url, title, headRefName, mergedAt }]
 *   branches  the branches of the card's worktrees, to name the one that holds the work not yet in a PR
 *   plan      the sequence's plan as a worktree holds it, { path, prs: parseSequencePlan's list }, or null
 *   original  the card's original branch (originalBranch), when known; it names `rest` in place of
 *             the first of `branches` that is the head of no PR
 *   splitting the branch of the worktree in which the next PR is being split off (splittingWorktree),
 *             or null
 * Returns null when neither a PR nor the plan has a place, or when one open PR targets another's
 * branch (a stack, which prSets shows). Otherwise { total, current, prs, merged, notSplitOff, rest,
 * text, plan, planned }:
 *   total    the plan's number of PRs, or the total in the latest PR's title when that says more
 *   prs      one entry per place, { n, state, number, url, title, branch, heading }, with state "merged", "draft",
 *            "review" (open and ready), "next" (the next to split off, when no PR is open), "splitting"
 *            (that next PR, while a worktree on `splitting` holds it and it has no PR yet) or "not-split-off";
 *            `branch` is the PR's head branch (or `splitting`), or null with no PR; `heading` is the text of the plan's heading for that PR, or ""
 *   current  the place of the lowest open PR, or of the next to split off, or null once all have merged
 *   merged, notSplitOff  the places in each, as lists of numbers (notSplitOff includes "next" and "splitting")
 *   rest     the original branch, or else the worktree branch that is the head of none of the sequence's PRs,
 *            while some are not split off yet and at least one has been; null otherwise
 *   plan     the `plan` given, or null
 *   planned  true when no PR has a place yet, so the plan alone shows the sequence
 */
export function sequenceOf({ open = [], merged = [], branches = [], plan = null, original = null, splitting = null }) {
  if (plan && !plan.prs?.length) plan = null;
  const placed = [
    ...open.map(p => ({ ...p, state: p.isDraft ? "draft" : "review" })),
    ...merged.map(p => ({ ...p, state: "merged" })),
  ].map(p => ({ ...p, at: sequencePosition(p.title) })).filter(p => p.at);
  if (!placed.length && !plan) return null;
  const openPlaced = placed.filter(p => p.state !== "merged");
  const heads = new Set(openPlaced.map(p => p.headRefName));
  if (openPlaced.some(p => heads.has(p.baseRefName) && p.baseRefName !== p.headRefName)) return null;
  // The total in the title of the latest PR split off, the open one when one is open: the plan may have
  // grown since the earlier PRs merged.
  const latest = [...placed].sort((a, b) => b.at.n - a.at.n || (a.state === "merged") - (b.state === "merged"))[0];
  const planTotal = plan ? Math.max(...plan.prs.map(p => p.n)) : 0;
  const total = Math.max(planTotal, latest?.at.total ?? 0);
  const headingOf = new Map((plan?.prs || []).map(p => [p.n, p.text]));
  const lowestOpen = openPlaced.length ? Math.min(...openPlaced.map(p => p.at.n)) : null;
  const highestMerged = Math.max(0, ...placed.filter(p => p.state === "merged").map(p => p.at.n));
  const prs = [];
  for (let n = 1; n <= total; n++) {
    const here = placed.filter(p => p.at.n === n)
      .sort((a, b) => (a.state === "merged") - (b.state === "merged") || String(b.mergedAt || "").localeCompare(String(a.mergedAt || "")))[0];
    let state;
    if (here) state = here.state;
    else if (lowestOpen ? n < lowestOpen : n < highestMerged) state = "merged";
    else state = "not-split-off";
    prs.push({ n, state, number: here?.number ?? null, url: here?.url ?? null, title: here?.title ?? "", branch: here?.headRefName ?? null, heading: headingOf.get(n) ?? "" });
  }
  if (lowestOpen === null) {
    const next = prs.find(p => p.state === "not-split-off");
    if (next && splitting) { next.state = "splitting"; next.branch = splitting; }
    else if (next) next.state = "next";
  }
  const current = lowestOpen ?? prs.find(p => p.state === "next" || p.state === "splitting")?.n ?? null;
  const mergedNs = prs.filter(p => p.state === "merged").map(p => p.n);
  const notSplitOff = prs.filter(p => ["not-split-off", "next", "splitting"].includes(p.state)).map(p => p.n);
  const splitOffHeads = new Set([...placed.map(p => p.headRefName), splitting]);
  const rest = placed.length && notSplitOff.length ? original ?? branches.find(b => b && !splitOffHeads.has(b)) ?? null : null;
  const planned = !placed.length;
  const nowText = p => p.state === "splitting" ? `PR ${p.n} of ${total} is being split off (${p.branch})` : `PR ${p.n} of ${total} is next to split off`;

  if (planned) {
    return { total, current, prs, merged: mergedNs, notSplitOff, rest, plan, planned,
      text: `Sequence planned: ${nowText(prs[current - 1])} (${plan.path})` };
  }
  const parts = [];
  if (current === null) parts.push(`All ${total} PRs merged`);
  else {
    const now = prs[current - 1];
    parts.push(["next", "splitting"].includes(now.state) ? nowText(now) : `PR ${current} of ${total} ${now.state === "draft" ? "is a draft" : "in review"}`);
    const alsoOpen = prs.filter(p => p.n !== current && (p.state === "draft" || p.state === "review")).map(p => p.n);
    if (alsoOpen.length) parts.push(`${numbersText(alsoOpen)} also open`);
    if (mergedNs.length) parts.push(`${numbersText(mergedNs)} merged`);
    const later = notSplitOff.filter(n => n !== current);
    if (later.length) parts.push(`${numbersText(later)} not split off yet`);
  }
  const text = parts.join("; ") + (rest ? ` (still on ${rest})` : "");
  return { total, current, prs, merged: mergedNs, notSplitOff, rest, plan, planned, text };
}

/**
 * The card's original branch in a one-at-a-time PR sequence, the one that holds the work not yet in
 * a PR: the branch of the worktree that holds the plan, or else the head of the card's open PR that
 * has no place in the sequence, or null. The PRs split off are based on master and do not carry the
 * plan, so the plan marks the original branch even before any PR is split off.
 *   planBranch  the branch of the worktree whose plan counts, or null
 *   open        the card's open PRs [{ title, headRefName }]
 */
export function originalBranch({ planBranch = null, open = [] }) {
  return planBranch || open.find(p => !sequencePosition(p.title))?.headRefName || null;
}

/**
 * The worktree in which the next PR of a card's one-at-a-time PR sequence is being split off: a
 * worktree of the card on a branch that is not the original branch, is the head of none of the
 * card's PRs (open, or merged with a place in the sequence), and is not a base branch such as
 * master. When several are, the one with the newest commit counts. Null when none is.
 *   worktrees  [{ key, path, branch, headTime }]
 *   original   the original branch (originalBranch)
 *   heads      the head branches of the card's open PRs and of its merged PRs with a place
 */
export function splittingWorktree({ worktrees = [], original = null, heads = [] }) {
  const taken = new Set(heads);
  const found = worktrees.filter(w => w.branch && w.branch !== original && !taken.has(w.branch) && !/^(master|main|Version[\d.]+)$/.test(w.branch));
  return found.sort((a, b) => String(b.headTime || "").localeCompare(String(a.headTime || "")))[0] ?? null;
}

/**
 * The rows of a card: one for each open PR, or one with no PR when it has none. A card in a sequence
 * has one row for the whole sequence instead: its current PR's, or else the original PR's while that
 * is open, or else one with no PR (on the original branch's worktree). Its other open PRs of the
 * sequence show only through the sequence's boxes, and the original PR gets no row of its own while
 * the sequence replaces it. The card's other open PRs keep theirs.
 *   sequence    sequenceOf's answer, or null
 *   open        the card's open PRs
 *   originalPr  the open PR on the original branch, or null
 * Returns { listed, base, seqOpen }: `listed` the PRs that get a row, in order (null for a row with
 * no PR); `base` the one of them that shows the sequence, or undefined when each of them shows it
 * (no row is the sequence's own: the card has other PRs and the sequence none open); `seqOpen` the
 * open PRs with a place.
 */
export function cardRows({ sequence, open = [], originalPr = null }) {
  if (!sequence) return { listed: open.length ? open : [null], base: undefined, seqOpen: [] };
  const seqOpen = sequence.planned ? [] : open.filter(p => sequencePosition(p.title));
  const others = open.filter(p => !seqOpen.includes(p) && p !== originalPr);
  const current = seqOpen.find(p => sequencePosition(p.title).n === sequence.current) ?? seqOpen[0] ?? null;
  const base = current ?? originalPr ?? (others.length ? undefined : null);
  return { listed: base === undefined ? others : [base, ...others], base, seqOpen };
}

/**
 * Whether PR `n` of a sequence may be split off now, as { ok } or { ok: false, reason }: only the
 * next place, once every earlier PR has merged and no PR of the sequence is open, from the worktree on
 * the original branch (`original`, { path, branch } or null).
 */
export function splitOffCheck(sequence, n, original) {
  const place = sequence.prs[n - 1];
  if (!place) return { ok: false, reason: `The sequence has no PR ${n}.` };
  if (place.state === "splitting") return { ok: false, reason: `PR ${n} is already being split off, on ${place.branch}.` };
  if (!["next", "not-split-off"].includes(place.state)) return { ok: false, reason: `PR ${n} is already split off.` };
  const open = sequence.prs.find(p => p.state === "draft" || p.state === "review");
  if (open) return { ok: false, reason: `PR ${open.n} is still open; it merges before PR ${n} is split off.` };
  const waiting = sequence.prs.find(p => p.n < n && p.state !== "merged");
  if (waiting) return { ok: false, reason: `PR ${waiting.n} has not merged yet; the PRs are split off one at a time, in order.` };
  if (!original) return { ok: false, reason: "No worktree is on the card's original branch, which holds the work not yet in a PR." };
  return { ok: true };
}

/**
 * The brief that Split off PR n gives the Claude it starts in the original branch's worktree. For
 * PR 1 there is nothing to rebase onto yet, and opening it retires the original PR.
 */
export function splitOffBrief({ card, n, total, branch, heading = "" }) {
  const what = `PR ${n} of ${total}${heading ? ` (${heading})` : ""}`;
  const steps = n === 1
    ? [`split off PR 1 into its own worktree, named like its branch, with its tests`, `retire the original PR as the skill says`, `then run preflight there`]
    : [`rebase ${branch} onto master (PR ${n - 1} has merged)`, `resolve what review changed`, `update SEQUENCE-PLAN.md`, `split off PR ${n} into its own worktree, named like its branch, with its tests`, `then run preflight there`];
  return `Split off ${what} of ${card} from ${branch}, following the one-at-a-time-pr-sequence skill: ${steps.join(", ")}.`;
}

// What a sequence's box shows of a row computed for one of its PRs or worktrees.
const VIEW_KEYS = ["key", "pr", "prState", "prBase", "prMergeable", "prAdditions", "prDeletions", "worktree", "branch", "state", "steps", "badge", "busy",
  "actions", "run", "stopped", "report", "question", "comments", "prose", "peerComments", "failed", "unknown"];
const pick = row => Object.fromEntries(VIEW_KEYS.map(k => [k, row[k] ?? null]));
// A view of a place that has no row of its own: nothing of the card's row shows through.
const BLANK = { pr: null, prState: null, prBase: null, prMergeable: null, prAdditions: null, prDeletions: null, badge: null, report: null, run: null, stopped: null,
  question: "", comments: null, prose: null, peerComments: null, failed: "", unknown: [] };
const SEQ_STEPS = [["preflight", "Preflight"], ["review", "Your review"], ["request", "Request Peer Review"], ["peer", "Peer review"]];
const seqSteps = (split, rest) => [{ id: "split", label: "Split off", buttons: [], ...split }, ...SEQ_STEPS.map(([id, label]) => ({ id, label, state: rest, buttons: [] }))];
// "today 10:31", or "11-30 10:31" on another day.
function when(t, now) {
  const d = new Date(t);
  if (isNaN(d)) return "";
  const two = x => String(x).padStart(2, "0");
  return `${d.toDateString() === new Date(now).toDateString() ? "today" : `${two(d.getMonth() + 1)}-${two(d.getDate())}`} ${two(d.getHours())}:${two(d.getMinutes())}`;
}
// Whether a branch's commits are on GitHub: its upstream must be origin's branch of the same name.
function pushedText(git, branch) {
  if (git.upstreamRef !== "origin/" + branch) return "not pushed";
  return git.unpushed ? `${git.unpushed} not pushed` : "pushed";
}

/** The text of a failed launch (computeRow's `launch`), or "". */
export function launchFailedText(launch) {
  if (!launch?.failed) return "";
  if (launch.skill === "split-off") return `Started Claude to split off PR ${launch.place} at ${clock(launch.at)}, but Orca did not see it start working.`;
  return `Typed ${SKILL_LABEL[launch.skill] ?? launch.skill} at ${clock(launch.at)}, but the session did not start it.`;
}

/**
 * What "Where it stands" says about the card's original PR while a sequence replaces it, as
 * { number, url, text } with `text` following "PR <number>"; null with no original PR open.
 */
export function originalPrNote(sequence, originalPr) {
  if (!originalPr) return null;
  const started = sequence.prs.some(p => ["merged", "draft", "review"].includes(p.state));
  const text = started
    ? `on ${originalPr.headRefName} is still open, though PR 1 has opened; the one-at-a-time-pr-sequence skill should have closed it when PR 1 opened.`
    : `holds the work not yet split off; it will close when PR ${sequence.current ?? 1} opens.`;
  return { number: originalPr.number, url: originalPr.url, text };
}

/**
 * What the row shows when the box of each place of a card's one-at-a-time PR sequence is selected:
 * { [n]: view }, where a view holds the row's fields that change with the place (VIEW_KEYS, as
 * computeRow names them) and `seqStands`, what "Where it stands" says about the place:
 * { text, heading, at, button }. The page draws the card's row with the selected view over it.
 *   sequence   sequenceOf's answer
 *   card       the card's id
 *   rows       the computed row of each open PR of the sequence, by place: { [n]: row }
 *   merged     the card's merged PRs, as sequenceOf takes them, with additions and deletions
 *   original   { path, branch } of the worktree on the original branch, or null
 *   splitting  the place being split off: { row, git } with `row` computed for its worktree with no PR,
 *              and `git` that worktree's git state (readGit), or null
 *   activity   what the agents in the original branch's worktree are doing ({ working, asking, since, orcaOk })
 *   launch     a Split off launched there and not yet seen working: { skill, place, at, failed }, or null
 * A merged place shows all its steps done and when it merged; an open PR, its own row; the place
 * being split off, its worktree's row, with Split off as the step in hand until preflight runs; the
 * next place, Split off on offer with its button; a later place, what it waits for. The first place
 * not split off while a PR is open also has the button, disabled with the reason.
 */
export function sequenceViews({ sequence, card, rows = {}, merged = [], original = null, splitting = null, activity = {}, launch = null }, now = Date.now()) {
  const views = {};
  const anyOpen = sequence.prs.some(p => p.state === "draft" || p.state === "review");
  const firstLater = anyOpen ? sequence.prs.find(p => p.state === "not-split-off")?.n : undefined;
  const starting = launch && !launch.failed && now - launch.at < 30_000;
  for (const p of sequence.prs) {
    const stands = { heading: p.heading, at: null, button: null };
    if (rows[p.n]) { views[p.n] = { ...pick(rows[p.n]), seqStands: null }; continue; }
    if (p.state === "merged") {
      const m = merged.find(x => x.number === p.number) ?? null;
      views[p.n] = { ...BLANK, pr: m?.url ?? null, prState: m ? "merged" : null, prAdditions: m?.additions ?? null, prDeletions: m?.deletions ?? null,
        steps: seqSteps({ state: "done" }, "done"),
        seqStands: { ...stands, at: m?.mergedAt ?? null, text: `PR ${p.n} of ${sequence.total} merged into ${m?.baseRefName || "master"}` + (m ? "" : "; its PR is older than the merged PRs the dashboard reads") } };
      continue;
    }
    if (p.state === "splitting" && splitting) {
      const r = splitting.row, g = splitting.git;
      const code = r.steps.find(s => s.id === "code");
      // Until a preflight run is recorded there, Split off is the step in hand and the rest wait.
      const preflighted = r.state !== "code";
      const commits = g ? (g.ahead ? plural(g.ahead, "commit") : "no commits yet") + ", " + pushedText(g, p.branch) : "git not read yet";
      const note = g ? `${g.ahead ? plural(g.ahead, "commit") : "No commits yet"} on ${p.branch}, ${pushedText(g, p.branch)}${g.headTime && g.ahead ? "; last commit " + when(g.headTime, now) : ""}${g.uncommitted ? "; " + plural(g.uncommitted, "file") + " uncommitted" : ""}` : "";
      const running = code.state === "running";
      const split = { id: "split", label: "Split off", buttons: [], note, state: running ? "running" : preflighted ? "done" : "now",
        since: code.since, runningNote: running ? (code.runningNote || "Agent working") : "" };
      const steps = r.steps.map(s => s.id === "code" ? split : preflighted ? s : { ...s, state: "later", buttons: [], note: "", commits: null, labelButton: null });
      views[p.n] = { ...pick(r), steps,
        branchLine: { branch: p.branch, added: g?.added ?? null, removed: g?.removed ?? null },
        seqStands: { ...stands, text: `PR ${p.n} of ${sequence.total} is being split off in ${r.worktree} (${p.branch}): ${commits}. ` + (r.state === "preflight-running" ? "Preflight is running there and will open it as a draft PR." : "Next, preflight will open it as a draft PR.") } };
      continue;
    }
    if (p.state === "next" || p.n === firstLater) {
      // The service runs the same rule on fresh facts before it acts.
      const a = allowAction("split-off", { splitOff: splitOffCheck(sequence, p.n, original) },
        { orcaOk: activity.orcaOk !== false, asking: !!activity.asking, working: !!activity.working || !!starting });
      const button = { id: "split-off", label: `Split off PR ${p.n}`, enabled: a.ok, reason: a.reason || "", body: { action: "split-off", card, place: p.n } };
      if (p.state === "next") {
        const split = starting ? { state: "running", label: "Splitting off", since: launch.at, runningNote: "Starting…" }
          : activity.working ? { state: "running", since: activity.since || 0, runningNote: "Agent working" } : { state: "now" };
        views[p.n] = { ...BLANK, failed: launchFailedText(launch), steps: seqSteps(split, "later"),
          seqStands: { ...stands, button, text: `PR ${p.n} of ${sequence.total} is next to split off from ${original?.branch ?? sequence.rest ?? "the card's original branch"}` } };
        continue;
      }
      stands.button = button;
    }
    views[p.n] = { ...BLANK, steps: seqSteps({ state: "later" }, "later"),
      seqStands: { ...stands, text: p.n > 1 ? `Not split off yet. Waits for PR ${p.n - 1} to merge.` : "Not split off yet." } };
  }
  return views;
}

/**
 * The group a row is listed under: "nopr" with no PR, "large" for a PR over LARGE_FILES files or
 * LARGE_LINES changed lines, "cleanup" for a card with no worktree and no PR that has not changed
 * in CLEANUP_DAYS, and otherwise "near".
 */
export function groupOf({ card, pr, worktree }, now = Date.now()) {
  if (!pr && !worktree && card.updated && now - Date.parse(card.updated) > CLEANUP_DAYS * 864e5) return "cleanup";
  if (!pr) return "nopr";
  if ((pr.changedFiles || 0) > LARGE_FILES || (pr.additions || 0) + (pr.deletions || 0) > LARGE_LINES) return "large";
  return "near";
}

/**
 * The state of a card (see the list at the top) and the reasons for it, from:
 *   card      { id, state, approvedPlan }
 *   pr        { url, baseRefName, isDraft, mergeable, checks, reportDecisions } or null
 *   worktree  { path } or null
 *   git       { head, tree, uncommitted, commitsSince, commitsSinceList } or null when it could not be read
 *   preflight the worktree's newest preflight run, or null
 *   open      the worktree's open run of any skill, or null
 *   review    own-review.mjs's answer { files, reviewed, left, reviewable } or null when unread
 *   comments  pr-comments.mjs's answer { total, from } or null when unread
 */
export function stateOf({ card, pr, worktree, git, preflight, open, review, comments }) {
  if (card.state === IN_REVIEW) return { state: "peer-review", reasons: ["The card is in Ready For Code Review."] };
  if (open && open.state !== "paused") {
    if (open.skill === "preflight") return { state: "preflight-running", reasons: [open.state === "waiting" ? "A preflight run is waiting on reviewers and CI." : "A preflight run is working."] };
    if (open.skill === "process-pr-comments") return { state: "comments-running", reasons: ["An agent is processing the PR's comments."] };
    if (HAND_OFF.includes(open.skill)) return { state: "handoff-running", reasons: [`${SKILL_LABEL[open.skill]} is running.`] };
  }
  if (!worktree && !pr) return { state: "no-worktree", reasons: ["The card has no worktree and no PR."] };
  if (comments?.total > 0) return { state: "comments", reasons: [`${plural(comments.total, "comment")} on the PR wait${comments.total === 1 ? "s" : ""} to be processed.`] };
  if (!pr && !preflight) return { state: "code", reasons: ["No PR yet, and preflight has not run in this worktree."] };
  if (preflight && preflight.state !== "finished") {
    const how = preflight.state === "paused" ? "paused" : preflight.state === "ended" ? "stopped before it finished" : preflight.state;
    return { state: "preflight-stopped", reasons: [`The last preflight run ${how}${preflight.cause ? ": " + preflight.cause : ""}.`] };
  }
  const reasons = [];
  if (!preflight) reasons.push("no preflight run is recorded for this worktree");
  else {
    const since = codeSince(preflight, git);
    if (since.changed) reasons.push(since.why);
    else if (since.changed === null) reasons.push("cannot tell whether the code changed since preflight: " + since.why);
    if (Object.values(preflight.phases || {}).some(p => p?.state === "failed")) reasons.push("a step of the last preflight failed");
  }
  if (pr?.mergeable === "CONFLICTING") reasons.push("PR conflicts with its base branch");
  if (pr?.checks === "FAILURE") reasons.push("CI is failing");
  // A report with decisions is what the finished run stopped on, so it comes before the rest
  // while the code is still what that run saw.
  const codeMoved = reasons.some(r => / since preflight$/.test(r) || r.startsWith("no preflight run"));
  if (pr?.reportDecisions > 0 && !codeMoved) return { state: "decision", reasons: [`The preflight report lists ${plural(pr.reportDecisions, "decision")} for you.`] };
  if (reasons.length) return { state: "preflight-needed", reasons };
  if (!review) return { state: "review", reasons: ["Preflight covers the code as it is. Your review of the PR could not be read."], reviewUnknown: true };
  if (review.files - review.reviewed > 0) return { state: "review", reasons: [`Preflight covers the code as it is. ${review.files - review.reviewed} of ${plural(review.files, "file")} left to review.`] };
  return { state: "handoff-ready", reasons: ["Preflight covers the code as it is and you have reviewed every file."] };
}

// The Process column's steps and the first one that each state leaves unfinished.
const STEP_OF_STATE = {
  "no-worktree": "code", "code": "code", "preflight-running": "preflight", "preflight-stopped": "preflight", "preflight-needed": "preflight",
  "decision": "preflight", "review": "review", "handoff-ready": "request", "handoff-running": "request", "peer-review": "peer",
};
const ORDER = ["code", "preflight", "review", "request", "peer"];

/**
 * Whether an action is allowed, as { ok } or { ok: false, reason }. The row's buttons take their
 * enabled state from this, and the service runs it again on fresh facts before it acts, so a
 * button and its action cannot disagree.
 *   action   "open", "create", "vscode", or one of the skills
 *   row      the row's { state, worktree, card, offered } (computeRow gives them)
 *   activity { working, asking, orcaOk }
 */
// The skills that a step's label starts even when the step is not the one on offer (the request
// body says `anyway`). request-peer-review checks the PR itself and sends the developer back to
// preflight when it is not ready.
export const ANYWAY = ["request-peer-review"];
export function allowAction(action, row, activity, anyway = false) {
  // Split off PR n: `row.splitOff` is splitOffCheck's answer for that PR.
  if (action === "split-off") {
    if (!row.splitOff?.ok) return { ok: false, reason: row.splitOff?.reason || "Not a PR that can be split off now." };
    if (!activity.orcaOk) return { ok: false, reason: "Orca is not answering, so nothing can be started there." };
    if (activity.asking) return { ok: false, reason: "Claude is asking a question in that worktree; answer it first." };
    if (activity.working) return { ok: false, reason: "Claude is working in that worktree; wait for it to finish." };
    return { ok: true };
  }
  if (action === "vscode") return row.worktree ? { ok: true } : { ok: false, reason: "This card has no worktree." };
  if (!activity.orcaOk) return { ok: false, reason: "Orca is not answering, so nothing can be opened or started there." };
  if (action === "create") return row.worktree ? { ok: false, reason: "The card already has a worktree." } : /^BL-\d+$/.test(row.card || "") ? { ok: true } : { ok: false, reason: "Only a single card can get a worktree." };
  if (!row.worktree) return { ok: false, reason: "This card has no worktree yet." };
  if (action === "open") return { ok: true };
  if (!SKILL_LABEL[action]) return { ok: false, reason: "Not something the dashboard does: " + action };
  if (activity.asking) return { ok: false, reason: "Claude is asking a question in that worktree; answer it first." };
  if (activity.working) return { ok: false, reason: "Claude is working in that worktree; wait for it to finish." };
  if (!row.offered.includes(action) && !(anyway && ANYWAY.includes(action))) return { ok: false, reason: `${SKILL_LABEL[action]} is not the next step for this card.` };
  return { ok: true };
}

// The lines of "Back with you for review" whose next step is the developer's own work on the PR,
// rather than moving the card (reviewed.mjs, followUp): reviewing it, or merging what they approved.
export const REVIEW_FOLLOW_UPS = ["responded", "new", "approved"];
/**
 * The line that offers the developer a review of `pr`, under "Yours to review", "Review up for
 * grabs", or "Back with you for review" with a REVIEW_FOLLOW_UPS followUp, or null. Its Orca
 * button opens the PR in a worktree (orca-worktrees.mjs, openPrWorktree), and the service acts only
 * on a PR that one of these lists offers.
 *   lists  { reviewRequests, upForGrabs, backForReview }, each a list of lines or null
 */
export function reviewLine(lists, pr) {
  if (!pr) return null;
  return (lists.reviewRequests || []).find(f => f.pr === pr)
    ?? (lists.upForGrabs || []).find(f => f.pr === pr)
    ?? (lists.backForReview || []).find(f => f.pr === pr && REVIEW_FOLLOW_UPS.includes(f.followUp))
    ?? null;
}
/**
 * What a line's Bloom button builds and runs: the PR, or, once the PR has merged, the branch that
 * it merged into (baseTarget in orca-worktrees.mjs), so that a reviewer tests the code as it is now
 * on master. Null when the line gives no branch for a merged PR.
 */
export const runTarget = f => f.merged ? baseTarget(f.pr, f.base) : f.pr;
/**
 * The lines whose PR the developer can run (the Bloom button): every line under "Yours to review",
 * and every line under "Back with you for review", whatever its next step, since a reviewer may
 * want to run a PR they approved or are waiting on, or test what they merged. A PR under "Review up
 * for grabs" gets the button once the developer claims it, which moves it to "Yours to review".
 *   lists  as for reviewLine
 */
export function runnableLines(lists) {
  return [...(lists.reviewRequests || []), ...(lists.backForReview || []).filter(runTarget)];
}
/** The line of runnableLines whose runTarget is `target` (a PR's URL, or a branch's), or null. */
export function testLine(lists, target) {
  return target ? runnableLines(lists).find(f => runTarget(f) === target) ?? null : null;
}
/**
 * What the page shows of test builds: target -> the build's view for each target in `runnable`
 * that has a build, { state: "none" } for the rest of `runnable`, and the view of a build that is
 * still running whatever its target, so that its button can show the build's output. A finished
 * build of a target that the developer can no longer run (a PR that merged, say) is left out, since
 * its button's click would be refused.
 *   runnable  the runTargets of runnableLines that can be built
 *   saved     { pr: view }, each build's status as test-build.mjs's buildView gives it
 */
export function shownBuilds(runnable, saved) {
  const out = Object.fromEntries(runnable.map(pr => [pr, { state: "none" }]));
  for (const [pr, view] of Object.entries(saved)) if (pr in out || view.state === "building") out[pr] = view;
  return out;
}

/**
 * Why the Merge button may not merge `pr`, or "" when it may: the PR must be a line under "Back
 * with you for review" that the developer approved (followUp "approved") and that GitHub says can
 * merge now (readyToMerge).
 *   backForReview  that list's lines, or null when it has not been read
 */
export function mergeRefusal(backForReview, pr) {
  const line = (backForReview || []).find(f => f.pr === pr && f.followUp === "approved");
  if (!line) return `the dashboard does not list ${pr || "that PR"} as one you approved; press Refresh`;
  if (!line.readyToMerge) return `GitHub does not say ${pr} can merge now (${line.mergeState || "no merge state"}); press Refresh`;
  return "";
}

/**
 * Why the Ready For Testing button may not move `card` to Ready For Testing, or "" when it may: a
 * full gather must have judged the card, from all its PRs, as one whose last PR the developer merged
 * (followUp "merged"). A carried line (withCarried) judged one PR only, so it does not count. The
 * card must also still be in Ready For Code Review in YouTrack: a teammate may have moved it since
 * the gather, and the button must not undo that.
 *   backForReview  the gathered lines, or null when they have not been read
 *   carried        the carried lines, [{ line }]
 *   state          the card's State in YouTrack, read just now
 */
export function readyForTestingRefusal(backForReview, carried, card, state) {
  if (!(backForReview || []).some(f => f.id === card && f.followUp === "merged")) {
    if (carried.some(c => c.line.id === card)) return `the dashboard is still reading ${card}'s PRs from GitHub; try again in a minute`;
    return `the dashboard does not list ${card || "that card"} as one whose last PR you merged; press Refresh`;
  }
  return state === "Ready For Code Review" ? "" : `${card} is in ${state || "no State"} in YouTrack now, not Ready For Code Review, so it was left there`;
}

/**
 * "Back with you for review" with the lines that the service carries (`carried`, [{ line }]) for PRs
 * that it learned of before a full gather could judge them: one that left "Yours to review", a
 * claimed one that the developer reviewed before GitHub listed the request (reviewed.mjs,
 * leftLine), or one that the Merge button merged. A carried line takes the place of the gathered
 * line of its PR, or goes first when the gather has none.
 *   backForReview  the gathered lines, or null when they have not been read
 */
export function withCarried(backForReview, carried) {
  if (!carried.length) return backForReview;
  const mine = new Set(carried.map(c => c.line.pr));
  return [...carried.map(c => c.line), ...(backForReview || []).filter(f => !mine.has(f.pr))];
}
/**
 * The carried lines (`carried`, [{ line, at }], `at` being when the service learned of the PR) that
 * a full gather which began at `began` did not judge: the ones carried after it began. The service
 * gives each full gather the PRs it carries (gather.mjs, `known`), so a gather that began later has
 * judged each of them from all of its card's PRs, and its answer replaces the carried line.
 */
export const keptCarried = (carried, began) => carried.filter(c => c.at > began);

/**
 * The review lists with the claims and unclaims that GitHub has taken, ahead of the gathers that
 * will show them. "Yours to review" comes from GitHub's search, which can go on answering with
 * the old request for a minute or more after the change, and "Review up for grabs" is read only by
 * the full gather. A claim takes the PR's line out of "Review up for grabs" and puts it under
 * "Yours to review" as claimed; an unclaim takes it out of "Yours to review", and the full gather
 * puts it back under "Review up for grabs" when the card still belongs there. A claimed line drops
 * the claims of other people that it carried under "Review up for grabs" (a "Take over"), and is
 * the developer's own claim, made at the claim's time.
 *   lists   { reviewRequests, upForGrabs }, each a list of lines or null
 *   claims  [{ pr, claimed, line, at }], one per PR; line is the PR's line when it was claimed, at
 *           the time of the claim (ms)
 */
export function withClaims(lists, claims) {
  let { reviewRequests, upForGrabs } = lists;
  const without = (l, pr) => l && l.filter(f => f.pr !== pr);
  for (const c of claims) {
    if (c.claimed) {
      upForGrabs = without(upForGrabs, c.pr);
      if (reviewRequests && !reviewRequests.some(f => f.pr === c.pr && f.claimed)) {
        const { claims: _others, ...line } = c.line;
        reviewRequests = [...without(reviewRequests, c.pr), { ...line, claimed: true, claimedAt: c.at ? new Date(c.at).toISOString() : null }];
      }
    } else reviewRequests = without(reviewRequests, c.pr);
  }
  return { ...lists, reviewRequests, upForGrabs };
}
/**
 * Whether lists ({ reviewRequests, upForGrabs, backForReview }) already show a claim or unclaim
 * ({ pr, claimed }), so that withClaims no longer needs to apply it. A claim whose PR is back with
 * you is over too: the developer has reviewed or merged the PR, though GitHub may never have listed
 * the request.
 */
export function claimShown(lists, { pr, claimed }) {
  const listed = l => !!l?.some(f => f.pr === pr);
  if (claimed && listed(lists.backForReview)) return true;
  return claimed ? !!lists.reviewRequests?.some(f => f.pr === pr && f.claimed) && !listed(lists.upForGrabs) : !!lists.reviewRequests && !listed(lists.reviewRequests);
}

/**
 * The `lines` of a review list (or null) that show with `board` chosen in the board picker: those
 * whose card is on it, and those with no board, a PR that names no card or whose card has no
 * board, since no choice of one board would show them otherwise. With no board ("every board"), all.
 */
export function linesOnBoard(lines, board) {
  return board && lines ? lines.filter(l => !l.board || l.board.toLowerCase() === board.toLowerCase()) : lines;
}
/**
 * The board picker's `boards` ([{ name, cards }], gather.mjs's boardCounts) with each board that
 * only a line of the review `lists` is on, with 0 cards of the developer's, so that every PR that
 * linesOnBoard leaves out is on a board that can be chosen.
 */
export function boardsWithLines(boards, lists) {
  const names = new Set(boards.map(b => b.name));
  const more = new Set(lists.flatMap(l => l || []).map(l => l.board).filter(b => b && !names.has(b)));
  return [...boards, ...[...more].map(name => ({ name, cards: 0 }))].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

/**
 * The PRs that were under "Yours to review" (`before`, a list of lines or null) and that a newer
 * gather (`after`) no longer lists there. When the developer reviews such a PR, GitHub drops the
 * request, so the PR leaves "Yours to review" at the next quick gather. It then belongs under "Back
 * with you for review", which only the full gather reads, so the service starts a full gather when
 * this returns any PR. A list that was not read (null) yields none.
 */
export function leftReviewRequests(before, after) {
  if (!before || !after) return [];
  return before.filter(b => !after.some(a => a.pr === b.pr)).map(b => b.pr);
}

/**
 * The whole row for one card, ready to draw. Besides stateOf's arguments:
 *   activity  { working, asking, question, since, orcaOk, orcaError } for the worktree
 *   launch    { skill, at, failed } when a button was pressed and its run has not begun yet
 *   prose     { next, at, model } or null
 *   deciders  the decider forms that sessions in the worktree wait on, as deciders.mjs's
 *             waitingDeciders gives them: [{ id, name, topic, url, place }], where a decider
 *             shown in a chat has no `url` and `place` says which chat
 *   ages      { git, github, youtrack, review, comments, orca }: when each was last read (ms), and
 *   failing   { github: "error text", ... } for the sources whose last read failed
 */
export function computeRow(input, now = Date.now()) {
  const { card, pr, worktree, git, preflight, open, review, comments, activity = {}, launch = null, prose = null, ages = {}, failing = {}, deciders = [] } = input;
  const { state, reasons, reviewUnknown = false } = stateOf(input);
  const since = codeSince(preflight, git);
  const act = { working: !!activity.working, asking: !!activity.asking, orcaOk: activity.orcaOk !== false };
  const starting = launch && !launch.failed && now - launch.at < 30_000 && !open;
  const blocked = act.asking || state === "decision" || deciders.length > 0;
  const busy = act.working || !!starting || ["preflight-running", "comments-running", "handoff-running"].includes(state);

  // The skills on offer: the first unfinished step's, and with comments waiting, only theirs.
  const first = state === "comments" ? null : STEP_OF_STATE[state];
  const offered = [];
  if (state === "comments") offered.push("process-pr-comments");
  else if (first === "preflight" && state !== "decision") offered.push("preflight");
  else if (first === "request" || reviewUnknown) { offered.push("request-peer-review"); if (card.approvedPlan) offered.push("merge-without-peer-review"); }
  if (state === "peer-review" && comments?.total > 0) offered.push("process-pr-comments");
  // Nothing says when coding is finished, so Preflight is offered beside Code once the worktree
  // holds work: commits beyond the base branch, or changes to tracked files.
  if (state === "code" && worktree && git && (git.ahead > 0 || git.uncommitted > 0)) offered.push("preflight");
  const ref = { state, worktree: worktree?.path ?? null, card: card.id, offered };
  const button = (id, anyway = false) => {
    const a = allowAction(id, ref, act, anyway);
    // Showing the worktree in Orca or VS Code starts no work, and it is how the developer gets to
    // a session that asks a question, so neither waits for the agent or for an answer.
    const held = !["open", "vscode"].includes(id) && (busy || blocked);
    return { id, label: SKILL_LABEL[id] ?? id, anyway, enabled: a.ok && !held, reason: !a.ok ? a.reason : !held ? "" : busy ? "An agent is working on this card." : "This card waits for your answer first." };
  };

  // Which step shows the spinner: the open run's, or Code for an agent doing anything else.
  const runningSkill = open && open.state !== "paused" ? open.skill : starting ? launch.skill : null;
  const runningStep = runningSkill === "preflight" ? "preflight" : runningSkill === "process-pr-comments" ? "comments" : HAND_OFF.includes(runningSkill) ? "request" : act.working ? "code" : null;
  const runningSince = runningSkill ? (open?.startedAt ?? launch?.at ?? 0) : activity.since || 0;
  const runningNote = starting ? "Starting…" : open?.state === "waiting" ? "Waiting on reviewers and CI" : "";

  // With comments waiting, the steps show as they would without them, and only the review stays offered.
  const base = state === "comments" || state === "comments-running" ? stateOf({ ...input, comments: null, open: null }) : { state, reviewUnknown };
  const firstIndex = ORDER.indexOf(STEP_OF_STATE[base.state] ?? "code");
  const commentsShown = state === "comments" || state === "comments-running";
  const stepState = id => {
    if (runningStep === id) return "running";
    const i = ORDER.indexOf(id);
    if (i < firstIndex) return "done";
    if (id === "preflight" && offered.includes("preflight")) return "now";
    if (commentsShown) return id === "review" && i === firstIndex ? "now" : "later";
    if (i === firstIndex) return id === "peer" ? "later" : "now";
    if (id === "request" && base.reviewUnknown) return "now";
    return "later";
  };
  const left = review ? review.files - review.reviewed : null;
  const preflightNote = stepState("preflight") === "now" && ["preflight-needed", "preflight-stopped"].includes(state) ? reasons.join("; ") : "";
  // The commits that the note counts, which the page lists when that count is pressed.
  const commitsText = since.changed && git?.commitsSince > 0 ? plural(git.commitsSince, "commit") : "";
  const commits = commitsText && preflightNote.includes(commitsText) && git.commitsSinceList ? { text: commitsText, list: git.commitsSinceList } : null;
  const steps = [
    { id: "code", label: act.working && runningStep === "code" ? "Agent working" : worktree ? "Code" : "Start coding", state: stepState("code"),
      buttons: stepState("code") === "now" ? [{ ...button(worktree ? "open" : "create"), label: worktree ? "Code" : "Start coding" }] : [] },
    { id: "preflight", label: runningStep === "preflight" ? SKILL_RUNNING.preflight : "Preflight", state: stepState("preflight"),
      note: preflightNote, commits,
      buttons: stepState("preflight") === "now" && state !== "decision" ? [button("preflight")] : [] },
    { id: "review", label: left ? `Your review (${left} of ${plural(review.files, "file")} left${review.reviewable ? "" : "; couldn't read Reviewable"})` : "Your review", state: stepState("review"),
      link: pr ? pr.url : null, linkEnabled: !busy && !blocked, files: review?.left ?? null, reviewable: review?.reviewable ?? null },
  ];
  if (commentsShown) steps.push({ id: "comments", label: state === "comments-running" ? SKILL_RUNNING["process-pr-comments"] : "Process PR Comments", state: state === "comments-running" ? "running" : "now",
    note: state === "comments" && comments ? commentsText(comments) : "", buttons: state === "comments" ? [button("process-pr-comments")] : [] });
  steps.push({ id: "request", label: runningStep === "request" ? SKILL_RUNNING[runningSkill] : card.approvedPlan ? "Request Peer Review, or Merge" : "Request Peer Review", state: stepState("request"),
    buttons: stepState("request") === "now" ? [button("request-peer-review"), ...(card.approvedPlan ? [button("merge-without-peer-review")] : [])] : [],
    // Not on offer: the label starts the skill anyway.
    labelButton: !["now", "running"].includes(stepState("request")) && worktree && pr ? button("request-peer-review", true) : null });
  steps.push({ id: "peer", label: "Peer review", state: stepState("peer") });
  for (const s of steps) if (s.state === "running") { s.since = runningSince; s.runningNote = runningNote; }

  // A decider form that a session in the worktree is waiting on comes before a report's count:
  // it is the form to answer. A served form's badge links to its page; a decider shown in a chat
  // has none, so its badge names the decider, whose button shows the chat's worktree, and the chat.
  const waiting = deciders[0];
  const badge = act.asking ? { kind: "asking", text: "Claude has a question", question: activity.question || "" }
    : waiting ? { kind: "you", text: "Needs your decision", url: waiting.url || null, decider: waiting.url ? null : { id: waiting.id, place: waiting.place || "" } }
    : state === "decision" ? { kind: "you", text: "Needs your decision", url: pr?.report || null } : null;
  const reportOld = !!pr?.report && ["preflight-needed", "preflight-stopped", "code"].includes(state);
  const failed = launchFailedText(launch);

  // The teammates' comments in unresolved discussions, split by whose turn it is, which "Where it
  // stands" shows first. `parts` is its text in pieces, the comments to answer first.
  const toAnswer = (comments?.peers || []).filter(c => !c.answered), answered = (comments?.peers || []).filter(c => c.answered);
  const parts = [
    ...(toAnswer.length ? [{ text: `${plural(toAnswer.length, "comment")} to answer`, yours: true }] : []),
    ...(answered.length ? [{ text: `${answered.length} answered`, yours: false }] : []),
  ];
  const peerComments = parts.length ? { parts, toAnswer, answered } : null;

  // "Why does this row say that?": the rule that matched, then each fact it read, with the
  // source it came from and when that source was last read (the page turns `at` into an age).
  const fact = (label, text, source = "", at = 0) => ({ label, text, source, at });
  const why = [
    fact("State", `${state}: ${reasons.join(" ")}`),
    fact("Card", (card.state || "State unknown") + (failing.youtrack ? "; the last read failed: " + failing.youtrack : ""), "YouTrack", ages.youtrack),
    fact("PR", pr ? `${pr.isDraft ? "draft" : "ready"}, ${pr.mergeable || "mergeability unknown"}, CI ${pr.checks || "none"}${pr.reportDecisions != null ? ", report lists " + plural(pr.reportDecisions, "decision") : ""}${failing.github ? "; the last read failed: " + failing.github : ""}` : "none found for this card", "GitHub", ages.github),
    fact("Worktree", worktree ? `${worktree.path}${git ? `: HEAD ${String(git.head).slice(0, 7)}, tree ${String(git.tree).slice(0, 7)}, ${plural(git.uncommitted, "tracked file")} changed, ${git.ahead ?? "?"} beyond ${git.base}` : ": git could not be read" + (failing.git ? " (" + failing.git + ")" : "")}` : "none", worktree ? "git" : "", ages.git),
    fact("Preflight", preflight ? `last run ${preflight.state}${preflight.cause ? " (" + preflight.cause + ")" : ""}, began ${clock(preflight.startedAt)}${preflight.result?.tree ? ", ended on tree " + preflight.result.tree.slice(0, 7) : ""}; known from ${preflight.signals.join(", ")}${since.changed ? "; " + since.why : ""}` : "no run recorded on this machine", preflight ? "hooks and progress records" : ""),
    fact("Your review", (review ? `${review.reviewed} of ${review.files} files reviewed${review.reviewable ? "" : " (Reviewable could not be read, so only GitHub's Viewed marks count)"}` : "not read") + (failing.review ? "; the last read failed: " + failing.review : ""), review ? "GitHub and Reviewable" : "", ages.review),
    fact("PR comments", (comments ? `${comments.total} waiting` : "not read") + (failing.comments || failing.reviewable ? "; the last read failed: " + (failing.comments || failing.reviewable) : ""), comments ? "Reviewable" : "", ages.comments),
    fact("Agents", act.orcaOk ? `${act.working ? "working" : act.asking ? "asking a question" : "none working"}${open ? `; ${open.skill} run ${open.state}${open.cause ? " (" + open.cause + ")" : ""}` : ""}` : "Orca is not answering: " + (activity.orcaError || ""), "Orca", ages.orca),
  ];

  return {
    card: card.id, cardUrl: card.url, title: card.summary || "", ytState: card.state, approvedPlan: !!card.approvedPlan,
    pr: pr?.url ?? null, prState: pr ? (pr.isDraft ? "draft" : "open") : null,
    prBase: pr?.baseRefName ?? null, prMergeable: pr?.mergeable ?? null,
    prAdditions: pr?.additions ?? null, prDeletions: pr?.deletions ?? null,
    worktree: worktree?.path ?? null, branch: worktree?.branch ?? null,
    group: groupOf(input, now), state, reasons, offered, steps, badge, busy,
    actions: { open: button("open"), create: button("create"), vscode: button("vscode") },
    run: open?.skill === "preflight" && open.state !== "paused" ? { phases: open.phases || {}, state: open.state, cause: open.cause, startedAt: open.startedAt } : null,
    stopped: state === "preflight-stopped" ? { phases: preflight.phases || {}, state: preflight.state, cause: preflight.cause } : null,
    report: pr?.report ? { url: pr.report, old: reportOld, decisions: reportOld ? 0 : pr.reportDecisions || 0 } : null,
    question: act.asking ? activity.question || "" : "",
    comments: comments ? { total: comments.total, text: comments.total ? commentsText(comments) : "", button: button("process-pr-comments") } : null,
    deciders, prose, peerComments, failed, why,
    unknown: Object.entries(failing).map(([source, error]) => ({ source: { review: "your review", comments: "the PR's comments" }[source] ?? source, error, since: ages[source] || 0 })),
  };
}

// "3 comments from you, 1 from Andrew Polk", from pr-comments.mjs's { total, from }.
export function commentsText(c) {
  return c.from.map((f, i) => (i ? f.count : f.count + (c.total === 1 ? " comment" : " comments")) + " from " + f.who).join(", ");
}

/** How far along a row is, for ordering rows in a group: the nearest to hand-off first. */
export function orderOf(row) {
  const rank = ["handoff-running", "handoff-ready", "review", "decision", "comments-running", "comments", "preflight-running", "preflight-stopped", "preflight-needed", "code", "no-worktree"];
  return rank.indexOf(row.state);
}
