// The dashboard service: one process on each developer's machine that holds every fact the
// dashboard page and Orca's Worktree panel show, computes each card's row (rows.mjs), and does
// what their buttons ask. Orca's Bloom plugin starts it (plugin/worker.ts), and it exits once Orca
// has quit (exitWhenOrcaIsGone), whether or not any Claude session is open. Nothing here needs an
// LLM except the prose in prose.mjs.
//
// Usage: node service.mjs [--wait <ms>] [--no-window] [--check-only] [--orca <pid>]
//   --orca        Orca's process, which a restart hands to its new process
//   --wait        when the port is taken, keep trying for this long (a restart's new process
//                 waits for the old one to go); without it a second start exits at once
//   --check-only  load every module and exit, which is how a running service tests new code
//                 before it restarts onto it
//
// Where each fact comes from:
//   pushed   Claude Code hooks (POST /hook): a session's prompts, the skill it began, the end of
//            its turn with what is still in flight, its end.
//            The skills' progress.mjs (a file in progress/, then POST /tell): preflight's phases
//            and its end.
//            The Orca plugin's worker (POST /orca): an agent's status changed, a worktree came or
//            went. The service then reads `orca worktree ps` once for the detail.
//            A file watch on each row's worktree git folder.
//   polled   only while a page or panel is visible (`visible()`): cards, PRs and worktrees
//            (gather.mjs, CORE_MS), the slower lists (FULL_MS), the developer's review marks and
//            the comments waiting on each PR (Reviewable, one request at a time), git for
//            uncommitted edits (GIT_MS). A surface becoming visible, the window gaining focus,
//            Refresh and a skill's /tell each bring the next read forward.
//   checked  every LIVENESS_MS, in this process: whether each session with an open run still has
//            its process, and whether Orca still has its own.
//
// HTTP, all on 127.0.0.1:
//   GET  /                 the dashboard page          GET /events    its stream of states
//   POST /action           a button (x-dashboard-token, from the page)
//   POST /hook /tell /orca from local programs (x-bloom-key, from service.key)
//   GET  /state            the same state, for the Orca plugin (x-bloom-key); with ?since=<v> it
//                          answers when the state is newer than v, or after 25 s
//   GET  /worktree?path=   the row and checkout of one worktree, for the panel (x-bloom-key)
//   POST /decider, GET /decide/<id>, POST /decide/<id>/answers, GET /decider/<id>/wait,
//                          POST /decider/<id>/done (a chat's watcher ends its decider; x-bloom-key)
//   GET  /status           what the page's service indicator shows; no key
//   GET  /charts/<name>    the points of one chart on the Charts tab (charts.mjs; x-dashboard-token)
//   GET  /hooks            the newest hook payloads, for checking what sessions send (x-bloom-key)
//   GET  /greenhouse       the Bloom Greenhouse page; GET /greenhouse-worker/state and
//                          POST /greenhouse-worker/settings and POST /greenhouse-worker/developer-settings
//                          ({ useRest?, useRestAt?, restKept? }, saved on the Greenhouse) are its own
//                          (x-dashboard-token);
//                          GET /greenhouse-worker/gate: whether the Greenhouse worker may claim an
//                          item now (x-bloom-key; greenhouse.mjs's `gate` asks it)
//   GET  /greenhouse-needs  { count, working, greenhouseUrl, workerLeft }: how many work items wait for a
//                          person's help on the Greenhouse and the summaries of the work items that
//                          its workers hold now, read when the page asks, and the share of
//                          the plan's week that the worker may still use, from what the service last
//                          read (x-dashboard-token)
//   POST /greenhouse-needs/change  { path, body }: a change that the Greenhouse's framed needs page
//                          asks to send, under /api/help/ only, with the developer's GitHub token
//                          (x-dashboard-token)
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { PORT, ORIGIN, serviceDir, dashboardDir, repoDir, dataDir, dataFile, serviceKey, readJsonFile, writeJsonFile, ownEnvironment, orcaRunning, log, TRIAL, trialRefusal } from "./env.mjs";
import { emptyState, applyHook, applyProgress, applyInterrupt, checkLiveness, openRun, latestRun, sessionsIn, prune, isOpen, SKILLS } from "./runs.mjs";
import { linesOnBoard, boardsWithLines, computeRow, allowAction, orderOf, wantsRow, prSets, prRowTitle, sequenceOf, sequencePosition, sequenceViews, originalBranch, splittingWorktree, cardRows, splitOffCheck, splitOffBrief, originalPrNote, reviewLine, testLine, runnableLines, runTarget, shownBuilds, mergeRefusal, readyForTestingRefusal, withCarried, keptCarried, withClaims, claimShown, leftReviewRequests, readyForWork, workUpForGrabs, GROUPS, ROW_STATES, IN_REVIEW } from "./rows.mjs";
import { readGit, gitWatcher, checkoutNow, unchanged } from "./git.mjs";
import { commentRunSteps, WORKING } from "./comment-runs.mjs";
import { callService } from "../../bloom-services/sources.mjs";
import { quickRead, applyQuick } from "./quick-check.mjs";
import { yt } from "./gather.mjs";
import { writeProse, writeStanding, writeReleaseNotes, digestOf, proseUsage, config, llmDir, SETTLE_MS } from "./prose.mjs";
import { addDecider, getDecider, deciderPage, answerDecider, waitForAnswers, waitingDeciders, dropDecider, endDecider, isAbandoned } from "./deciders.mjs";
import { ensureWatcher } from "../../decider/pending.mjs";
import { cardOf, questionOf, agentState, readProgress, progressDir } from "./row-facts.mjs";
import { ownReview, pool } from "./own-review.mjs";
import { prComments } from "./pr-comments.mjs";
import { STANDUP } from "./standup.mjs";
import { changeTask, readTasks, TASK_ACTIONS } from "./tasks.mjs";
import { unconfirmed } from "./stale-worktrees.mjs";
import { withoutOrcaSession } from "./orca-call.mjs";
import { orca, norm, setLog, bringOrcaToFront, openWorktree, createWorktree, runSkill, sendPrompt, openInVsCode, launchClaude, openPrWorktree, ensurePrWorktree, ensureBranchWorktree, parseBranch, orcaRepoId, agentTerminal } from "../../orca-worktrees.mjs";
import { developer } from "../../developer.mjs";
import { openChange, openCommit } from "./open-change.mjs";
import { workerState, workerGateNow, saveSettings, saveDeveloperSettings, recordHook, startRecording, workerLeftNow } from "./greenhouse-worker.mjs";
import { readNeeds, passChange } from "./greenhouse-needs.mjs";
import { markLines, markRow } from "./blocking.mjs";
import { CHARTS } from "./charts.mjs";
import { readNightly, nightlySummary, keepLastGood } from "./nightly.mjs";
import { claimAges, nightlyClaimAges } from "./claims.mjs";
import { READINESS_TARGETS, readinessTarget, mergeOffer, followOffer, followEntryOf, isMergeConflict, conflictOf, conflictStill, conflictRunName, conflictWorktree, conflictOffer, conflictBrief, CONFLICT_MODEL, CONFLICT_DONE_FILE } from "./readiness.mjs";
import { HARVESTER_REPO, HARVESTER_TARGETS, harvesterTarget, lastSource, harvesterMergeOffer } from "./harvester.mjs";
import { CROWDIN_NAME, DONE_FILE, CROWDIN_MODEL, CROWDIN_SYNC_PAGE, crowdinWorktree, languagesOf, strayFiles, strayCommits, crowdinStartOffer, crowdinBrief } from "./crowdin.mjs";
import { parseDone } from "./agent-run.mjs";
import { canTest, statusFile, bloomArgs, branchArgs, buildView, runsBuild, startBloom, BLOOM_EXE, DEFAULT_SETUP, TAB_TITLE, TEST_REPO } from "./test-build.mjs";
import { CHAIN_REPO, CHAIN_MODEL, MERGE_UP_DONE_FILE, liveVersions, chainSteps, mergeUpName, mergeUpWorktree, mergeUpOffer, mergeUpBrief } from "./version-chain.mjs";
import { VIEWER_REPO, FIX_MODEL, FIX_DONE_FILE, FIX_RUN_NAME, nextPatch, versionsOf, withBump, checkScripts, fixWorktree, releaseView, viewerBehind, draftPublishedAt, fixBrief } from "./bloompub-release.mjs";
import os from "node:os";
import { mergeUnderWay, makeSettler, updateProblemNow } from "./merge-hold.mjs";
import { headScript } from "./page-guard.mjs";
import { leftLine, somePrs } from "./reviewed.mjs";

const execFileP = promisify(execFile);
const args = process.argv.slice(2);
const arg = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
if (args.includes("--check-only")) process.exit(0);

ownEnvironment();
setLog(log);
const KEY = serviceKey();
const TOKEN = crypto.randomBytes(16).toString("hex");
const startedAt = Date.now();

const CORE_MS = 60_000;          // cards, PRs and worktrees, while visible
const FULL_MS = 15 * 60_000;     // History, "Back with you for review", worktrees of resolved cards
const REVIEW_MS = 60_000;        // Reviewable, for a PR whose step depends on it
const REVIEW_SLOW_MS = 5 * 60_000;
const GIT_MS = 60_000;           // uncommitted edits made outside any session
const PANEL_GIT_MS = 10_000;     // git in a worktree that has no row, when the panel asks about it
const PS_CHECK_MS = 5 * 60_000;  // `orca worktree ps` as a check on what the plugin pushed
const PS_POLL_MS = 5_000;        // the same, while visible, when no plugin worker is pushing
const LIVENESS_MS = 15_000;
const ORCA_LIST_MS = 60_000;     // the least time between two reads of the process list for Orca
const WORKER_FRESH_MS = 45_000;
const LAUNCH_MS = 30_000;        // how long a pressed skill button waits for its run to begin
const SKILL_ACTIONS = SKILLS;

// ---- what the service knows -------------------------------------------------------------------
const cache = readJsonFile(dataFile("cache.json"), {}) || {};
const runs = readJsonFile(dataFile("runs.json"), null) || emptyState();
let remote = cache.remote || null;                 // gather.mjs's last good answer
let extras = cache.extras || {};                   // { standup, backForReview, upForGrabs, blocking, staleWorktrees, unavailable, at } of the last full one
let ps = [];                                       // `orca worktree ps`, the worktrees with their agents
const gits = new Map(Object.entries(cache.gits || {}));          // norm(worktree) -> { value, at, error }
const reviews = new Map(Object.entries(cache.reviews || {}));    // PR URL -> { value, at, error }
const comments = new Map(Object.entries(cache.comments || {}));  // PR URL -> { value, at, error }
const proses = new Map(Object.entries(cache.proses || {}));      // card -> { next, at, model, digest }
const launches = new Map();                        // norm(worktree) -> { skill, at, failed }
const workingSeen = new Map();                     // norm(worktree) -> when its agent was first seen working
const removedWorktrees = new Set();
// The Tools tab's release readiness checks: target key -> { at, report, fromSha, error, merged,
// running, conflict } (readiness.mjs), kept only while the service runs. A merge that GitHub refused
// because the branches conflict is done by Claude in a worktree of its own; the report of each
// target's last such run (target key -> { at, worktree, status, report, removeError? }) is kept in
// release-merge-reports.json, because a run's worktree is gone once it ends.
const readiness = new Map();
const releaseMergeReports = readJsonFile(dataFile("release-merge-reports.json"), null) || {};
// The BloomPUB Viewer release under way or the last one (bloompub-release.mjs): { phase, version,
// player, fromVersion, fromPlayer, step, error, logFile, tag, runUrl, releaseId, releaseUrl, notes,
// fixReport, at }, or null. It is kept in bloompub-release.json, so a release that waits on GitHub
// outlasts a restart.
let bloompub = readJsonFile(dataFile("bloompub-release.json"), null);
function setReleaseMergeReport(key, report) {
  releaseMergeReports[key] = report;
  writeJsonFile(dataFile("release-merge-reports.json"), releaseMergeReports);
}
// The Tools tab's harvester checks: harvester key -> { at, source, sourceSha, ahead, commits, error,
// merged, running } (harvester.mjs), kept only while the service runs.
const harvesters = new Map();
// The Tools tab's Crowdin merge (crowdin.mjs): the last Check and whether one is running, kept only
// while the service runs, and the report of the last run that ended ({ at, worktree, status,
// report, removeError?, resumed }), kept in crowdin-report.json, because a run's worktree is gone
// once it ends and the reminder to resume Crowdin's sync must outlast a restart.
const crowdin = { check: null, checking: false, report: readJsonFile(dataFile("crowdin-report.json"), null) };
function setCrowdinReport(report) {
  crowdin.report = report;
  writeJsonFile(dataFile("crowdin-report.json"), report);
}
// The Tools tab's version chain (version-chain.mjs): the last read of its steps ({ at, error, steps:
// [{ key, lower, upper, ahead, oldest, commits, error }] }) and whether one is running, kept only
// while the service runs, and each step's last run report (step key -> { at, worktree, status,
// report, removeError? }), kept in merge-up-reports.json, because a run's worktree is gone once it ends.
const chain = { read: null, reading: false, reports: readJsonFile(dataFile("merge-up-reports.json"), null) || {} };
// The Nightly tab (nightly.mjs): the last read of the repos' nightlies and what holds them up, and
// whether a read is running, kept only while the service runs.
const nightly = { read: null, reading: false };
function setMergeUpReport(key, report) {
  chain.reports[key] = report;
  writeJsonFile(dataFile("merge-up-reports.json"), chain.reports);
}
// Each outside source: when it was last read, and the error when that read failed.
const sources = {
  orca: { at: 0, error: "" }, github: { at: 0, error: "" }, youtrack: { at: 0, error: "" }, reviewable: { at: 0, error: "" },
  hooks: { at: 0, count: 0 }, worker: { at: 0 }, gather: { at: remote ? Date.parse(remote.gatheredAt) || 0 : 0, running: false },
};
let dev = { name: "", github: "", youtrack: { login: "" } };
// Without the developer's GitHub and YouTrack logins nothing of theirs can be found, so the page's
// Service indicator names the problem and how to settle it.
sources.developer = { at: 0, error: "" };
developer().then(d => { dev = d; sources.developer.at = Date.now(); recompute(); }, e => {
  sources.developer.error = "could not work out your GitHub and YouTrack logins; run `node developer.mjs` in the bloom-team-skills clone (" + String(e.message).split("\n")[0].slice(0, 120) + ")";
  log(sources.developer.error);
  recompute();
});
let codeError = "";
let assets = Date.now();   // changes when a page file changes, which reloads open pages

// ---- the event log ----------------------------------------------------------------------------
const events = [];   // the newest 600: { at, worktree, text }
function note(worktree, texts) {
  for (const text of [].concat(texts)) {
    const e = { at: Date.now(), worktree: worktree || null, text };
    events.push(e);
    try { fs.appendFileSync(dataFile("service-events.jsonl"), JSON.stringify(e) + "\n"); } catch {}
  }
  if (events.length > 600) events.splice(0, events.length - 600);
}
const eventsOf = key => events.filter(e => e.worktree === key || (key && e.text.includes(key))).slice(-20);

let saveRunsTimer = null;
function saveRunsSoon() {
  clearTimeout(saveRunsTimer);
  saveRunsTimer = setTimeout(() => { prune(runs); writeJsonFile(dataFile("runs.json"), runs); }, 1000);
}
function runsChanged(worktree, changes) {
  if (!changes.length) return;
  note(worktree, changes);
  saveRunsSoon();
  recompute();
}
let cacheDirty = false;
function saveCache() {
  if (!cacheDirty) return;
  cacheDirty = false;
  const obj = m => Object.fromEntries(m);
  try { writeJsonFile(dataFile("cache.json"), { remote, extras, gits: obj(gits), reviews: obj(reviews), comments: obj(comments), proses: obj(proses) }); }
  catch (e) { log("could not save the cache: " + e.message); }
}

// ---- who is looking ---------------------------------------------------------------------------
const streams = new Map();     // client id -> { res, visible, at }
let panelSeenAt = 0;           // when the plugin's worker last said a panel was open
const visible = () => [...streams.values()].some(c => c.visible) || Date.now() - panelSeenAt < WORKER_FRESH_MS;
const workerConnected = () => Date.now() - sources.worker.at < WORKER_FRESH_MS;
let wasVisible = false;

// ---- Orca: worktrees and what their agents are doing ------------------------------------------
let psRunning = null, psWanted = false;
function readPs() {
  if (psRunning) { psWanted = true; return psRunning; }
  psRunning = (async () => {
    try {
      ps = (await orca("worktree", "ps")).worktrees.filter(w => !w.isArchived);
      sources.orca = { at: Date.now(), error: "" };
      const withAgents = new Set(ps.filter(w => (w.agents || []).length).map(w => norm(w.path)));
      for (const w of ps) {
        const key = norm(w.path);
        const working = (w.agents || []).find(a => agentState(a) === "working");
        if (!working) workingSeen.delete(key);
        else if (workingSeen.get(key)?.id !== working.paneKey + "|" + working.prompt) workingSeen.set(key, { id: working.paneKey + "|" + working.prompt, since: Date.now() });
        // Claude Code runs no Stop hook on an interrupt, so Orca's word is the only one.
        if ((w.agents || []).some(a => !a.parentPaneKey && (a.interrupted || a.mainAgent?.outcome === "interruption") && a.state !== "working")) runsChanged(key, applyInterrupt(runs, key));
      }
      runsChanged(null, checkLiveness(runs, alive, { agentWorktrees: withAgents }));
    } catch (e) {
      const error = String(e.message).split("\n")[0].slice(0, 200);
      if (sources.orca.error !== error) log("orca: " + error);
      sources.orca = { ...sources.orca, error };
    }
    recompute();
  })().finally(() => { psRunning = null; if (psWanted) { psWanted = false; readPs(); } });
  return psRunning;
}
let psTimer = null;
const readPsSoon = () => { clearTimeout(psTimer); psTimer = setTimeout(readPs, 300); };
function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; }
}

// The service runs only while Orca does. The plugin's worker names Orca's process with each
// request for the state, and while that process lives nothing more is asked. Without it (no
// worker has asked yet, or the plugin is not approved), or once it is gone, the process list
// decides, read at most every ORCA_LIST_MS, except that a process found gone is looked up at once.
let orcaPid = Number(arg("--orca")) || 0, orcaListedAt = 0, stopping = false;
async function exitWhenOrcaIsGone() {
  if (stopping || restarting) return;
  if (orcaPid && alive(orcaPid)) return;
  const now = Date.now();
  if (!orcaPid && now - orcaListedAt < ORCA_LIST_MS) return;
  orcaPid = 0;
  orcaListedAt = now;
  if (await orcaRunning()) return;
  stopping = true;
  log("Orca is not running, so the service stops");
  // The open pages close their windows; the wait lets the message leave before the process does.
  for (const c of streams.values()) c.res.write("event: close\ndata: {}\n\n");
  setTimeout(stop, 500);
}
function stop() {
  saveCache();
  try { writeJsonFile(dataFile("runs.json"), runs); } catch {}
  process.exit(0);
}

// Every worktree the service knows of, from Orca's live list and the last gather: norm(path) ->
// { path, branch, card }.
function worktrees() {
  const out = new Map();
  for (const w of remote?.worktrees || []) out.set(norm(w.path), { path: w.path, branch: w.branch, card: w.card });
  for (const w of ps) {
    const branch = (w.branch || "").replace("refs/heads/", "");
    out.set(norm(w.path), { path: w.path, branch, card: cardOf(branch, w.path), repo: w.repo || "" });
  }
  for (const key of removedWorktrees) out.delete(key);
  return out;
}
// The worktree that a folder is in: the longest known worktree path that it starts with.
function worktreeOf(cwd) {
  const p = norm(cwd);
  let best = null;
  for (const key of worktrees().keys()) if ((p === key || p.startsWith(key + "/")) && (!best || key.length > best.length)) best = key;
  return best;
}
// What the agents in a worktree are doing, from Orca, or from the hooks when Orca does not answer.
function activityOf(key) {
  const orcaOk = !sources.orca.error && sources.orca.at > 0;
  const sessions = sessionsIn(runs, key);
  const prompted = Math.max(0, ...sessions.filter(s => s.turn === "working").map(s => s.promptAt || 0));
  const asked = sessions.find(s => s.asking);
  if (!orcaOk) return { orcaOk, orcaError: sources.orca.error || "not read yet", working: prompted > 0, asking: !!asked, question: asked?.asking.message || "", since: prompted };
  const agents = ps.find(w => norm(w.path) === key)?.agents || [];
  const q = agents.find(a => questionOf(a));
  const asking = agents.some(a => a.state === "waiting" || a.state === "blocked");
  return { orcaOk, working: agents.some(a => agentState(a) === "working"), asking, question: q ? questionOf(q) : asking ? asked?.asking.message || "" : "", since: prompted || workingSeen.get(key)?.since || 0 };
}

// ---- git ---------------------------------------------------------------------------------------
const gitReading = new Set();
async function refreshGit(key) {
  const wt = worktrees().get(key);
  if (!wt || gitReading.has(key)) return;
  gitReading.add(key);
  try {
    const since = latestRun(runs, key, "preflight")?.result?.head || null;
    const value = await readGit(wt.path, since);
    const before = JSON.stringify(gits.get(key)?.value);
    gits.set(key, { value, at: Date.now(), error: "" });
    if (before !== JSON.stringify(value)) { cacheDirty = true; if (before && JSON.parse(before).head !== value.head) note(key, `HEAD moved to ${value.head.slice(0, 7)}`); }
  } catch (e) {
    gits.set(key, { value: null, at: Date.now(), error: String(e.message).split("\n")[0].slice(0, 200) });
  } finally { gitReading.delete(key); }
  recompute();
}
const watcher = gitWatcher(wtPath => refreshGit(norm(wtPath)));

// ---- cards, PRs and the slower lists -----------------------------------------------------------
const boardWanted = () => readJsonFile(dataFile("board.json"), null)?.board ?? null;
let boards = remote?.boards || [];   // the boards with the developer's cards, kept while a new board is gathered
let gathering = null;
// What the running gather reads ({ full, board }), and a gather asked for while it ran that it
// does not cover ({ full }): a full one during a core one, any after the board changed, or one
// asked for with `after` because what it reads changed after the running one began. That one runs
// as soon as the running one ends, so a change of board is never lost.
let gatheringFor = null, gatherAgain = null;
// The claims and unclaims made from the dashboard that the gathered lists may not show yet:
// pr -> { pr, claimed, line, at }. Each is dropped once a gather shows it, or after CLAIM_MS.
const claims = new Map();
const CLAIM_MS = 10 * 60_000;
// The lines of "Back with you for review" that the service learned of before the full gather could
// show them (rows.mjs, withCarried): [{ line, at }]. keptCarried drops each after a full gather.
let carried = [];
const backLines = () => withCarried(extras.backForReview ?? null, carried);
// The PRs that the developer reviewed or merged lately, as far as the service knows: pr -> when.
// Each full gather reads them by URL (gather.mjs, `known`), since GitHub's search, which it finds
// the developer's reviews through, can take minutes to learn of one.
const handled = new Map();
const HANDLED_MS = 30 * 60_000;
const knownPrs = () => [...handled].filter(([, at]) => Date.now() - at < HANDLED_MS).map(([pr]) => pr);
// The review lists as the page shows them now: with those claims, and with each claim's age, so that
// a stale claim of the developer's goes to the top of "Yours to review" and a PR that others claimed
// shows under "Review up for grabs" only once their claims are stale (claims.mjs, claimAges).
const reviewLists = () => claimAges(withClaims({ reviewRequests: remote?.reviewRequests ?? null, upForGrabs: extras.upForGrabs ?? null }, [...claims.values()]), Date.now());
function gather(full, after = false) {
  if (gathering) {
    if (after || (full && !gatheringFor.full) || boardWanted() !== gatheringFor.board) gatherAgain = { full: !!full || !!gatherAgain?.full };
    return gathering;
  }
  sources.gather.running = true;
  recompute();
  // board.json: no file means "pick the current version's board", "" means every board.
  const board = boardWanted();
  gatheringFor = { full: !!full, board };
  const startedAt = Date.now();
  gathering = (async () => {
    const tmp = dataFile(`gather-${process.pid}.json`);
    const began = Date.now();
    try {
      // In a process of its own: gather.mjs runs gh and git synchronously, which would hold up
      // the hooks. A full gather takes about a minute, mostly GitHub's searches; the limit leaves
      // room for the days when GitHub answers slowly.
      const known = full ? knownPrs() : [];
      const a = [path.join(serviceDir, "gather.mjs"), tmp, ...(board === null ? [] : [board || "all"]), ...(full ? [] : ["--core"]), ...(known.length ? ["--known=" + known.join(",")] : [])];
      await execFileP(process.execPath, a, { windowsHide: true, maxBuffer: 16 << 20, timeout: 10 * 60_000 });
      const next = readJsonFile(tmp);
      if (!next) throw new Error("gather wrote nothing");
      const now = Date.now();
      const left = carryLeaving(remote?.reviewRequests, next.reviewRequests, next.cards);
      if (!full && left.length) gatherAgain = { full: true };
      for (const c of next.cards) { const was = remote?.cards.find(x => x.id === c.id); if (was && was.state !== c.state) note(null, `${c.id}: State ${was.state} -> ${c.state}`); }
      // A PR for several cards has an entry for each (gather.mjs, openPrs); note each change once.
      for (const p of new Map(next.prs.map(p => [p.url, p])).values()) { const was = remote?.prs.find(x => x.url === p.url); if (was && (was.isDraft !== p.isDraft || was.checks !== p.checks || was.mergeable !== p.mergeable)) note(null, `${p.card || "PR " + p.number}: PR ${p.number} is ${p.isDraft ? "draft" : "ready"}, ${p.mergeable}, CI ${p.checks || "none"}`); }
      // A quick check that ended while this gather ran read newer facts than this gather began with.
      remote = lastQuick && lastQuick.at > startedAt ? applyQuick(next, lastQuick.facts, dev.youtrack.login).next : next;
      boards = next.boards || boards;
      if (full) carried = keptCarried(carried, began);
      if (full) { extras = { standup: next.standup, backForReview: next.backForReview, upForGrabs: next.upForGrabs, blocking: next.blocking, staleWorktrees: next.staleWorktrees, unavailable: next.unavailable, at: now }; removedWorktrees.clear(); }
      for (const c of claims.values()) if (claimShown({ reviewRequests: remote.reviewRequests, upForGrabs: extras.upForGrabs, backForReview: backLines() }, c) || now - c.at > CLAIM_MS) claims.delete(c.pr);
      if (board === null && next.board) writeJsonFile(dataFile("board.json"), { board: next.board });
      sources.github = { at: now, error: "" }; sources.youtrack = { at: now, error: "" };
      sources.gather.at = now;
      if (full) sources.gather.fullAt = now;
      cacheDirty = true;
    } catch (e) {
      const lines = String(e.stderr || e.message).split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      const error = (lines.find(l => /^\w*Error\b/.test(l)) ?? lines[0] ?? "no output").slice(0, 240);
      // The gather stops at the first source that fails, and its message names it.
      const which = /\borca\b/i.test(error) ? "orca" : /\bgh\b|github/i.test(error) ? "github" : "youtrack";
      if (sources[which].error !== error) log(`gather: ${error}`);
      sources[which] = { ...sources[which], error };
    } finally {
      fs.rmSync(tmp, { force: true });
      sources.gather.running = false;
      gathering = null;
    }
    recompute();
    if (gatherAgain) { const again = gatherAgain; gatherAgain = null; gather(again.full); }
  })();
  return gathering;
}

// The PRs under "Yours to review" in `before` that `after` no longer lists, which carryLeft puts
// under "Back with you for review"; `cards` are the cards read with `after`. Returns their URLs.
function carryLeaving(before, after, cards) {
  const left = leftReviewRequests(before, after);
  if (left.length) note(null, `left Yours to review: ${left.join(", ")}`);
  // A PR claimed from the dashboard shows under "Yours to review" before GitHub's search lists the
  // request, and the developer can review or merge it before it ever does, so it never leaves.
  const back = new Set((backLines() || []).map(f => f.pr));
  const unlisted = [...claims.values()].filter(c => c.claimed && !left.includes(c.pr) && !after?.some(f => f.pr === c.pr) && !back.has(c.pr));
  const leaving = [...left.map(pr => before.find(f => f.pr === pr)), ...unlisted.map(c => c.line)];
  if (leaving.length) carryLeft(leaving, cards);
  return left;
}
// A PR that left "Yours to review" because the developer reviewed or merged it has its line under
// "Back with you for review" at once (reviewed.mjs, leftLine), read from GitHub for these PRs alone,
// and a full gather follows that reads them by URL (`handled`) and judges their cards from all
// their PRs. `lines` are the PRs' lines under "Yours to review", and `cards` the gathered cards: a
// card that they hold in a State other than Ready For Code Review is not back with you. A card that
// they do not hold, usually someone else's, counts as in Ready For Code Review until the full
// gather reads it.
async function carryLeft(lines, cards) {
  lines = lines.filter(l => /^BL-\d+$/.test(l?.id || ""));
  if (!lines.length) return;
  let prs;
  try { prs = await somePrs(lines.map(l => l.pr), dev.github || ""); }
  catch (e) { log(`could not read ${lines.map(l => l.pr).join(", ")} from GitHub: ${e.message}`); return; }
  let any = false;
  for (const l of lines) {
    const state = cards.find(c => c.id === l.id)?.state ?? IN_REVIEW;
    const line = prs.has(l.pr) && state === IN_REVIEW ? leftLine({ id: l.id, url: l.url, summary: l.summary, state, board: l.board }, prs.get(l.pr), (dev.github || "").toLowerCase()) : null;
    if (!line) continue;
    const now = Date.now();
    carried = [...carried.filter(c => c.line.pr !== line.pr), { line, at: now }];
    handled.set(line.pr, now);
    // The PR is back with you, so it is no longer yours to review, nor up for grabs.
    claims.delete(line.pr);
    if (extras.upForGrabs) extras = { ...extras, upForGrabs: extras.upForGrabs.filter(f => f.pr !== line.pr) };
    note(null, `${l.id}: ${line.pr} is back with you (${line.followUp})`);
    any = true;
  }
  if (!any) return;
  recompute();
  gather(true, true);
}

// ---- Reviewable: the developer's review marks, and the comments that wait ----------------------
const reviewQueue = [];   // { kind: "review" | "comments", pr }
let reviewBusy = false;
function wantReview(kind, pr) {
  if (!reviewQueue.some(j => j.kind === kind && j.pr === pr)) reviewQueue.push({ kind, pr });
  drainReviews();
}
async function drainReviews() {
  if (reviewBusy || !dev.github) return;
  reviewBusy = true;
  while (reviewQueue.length) {
    const { kind, pr } = reviewQueue.shift();
    await readReview(kind, pr);
  }
  reviewBusy = false;
}
async function readReview(kind, pr) {
  const kept = kind === "review" ? reviews : comments;
  try {
    const value = kind === "review" ? await ownReview(pr, dev.github) : await prComments(pr, dev.github);
    // Both answer null when the source could not be read: the last good value stays with the
    // time it was read, and the error shows on the row.
    if (value) { kept.set(pr, { value, at: Date.now(), error: "" }); if (kind === "comments" || value.reviewable) sources.reviewable = { at: Date.now(), error: "" }; }
    else kept.set(pr, { at: 0, value: null, ...kept.get(pr), error: kind === "review" ? "GitHub could not be read" : "Reviewable could not be read" });
    if (!value && kind === "comments") sources.reviewable = { ...sources.reviewable, error: "could not read discussions" };
    cacheDirty = true;
  } catch (e) {
    kept.set(pr, { at: 0, value: null, ...kept.get(pr), error: String(e.message).split("\n")[0].slice(0, 200) });
  }
  recompute();
}

// ---- everything ------------------------------------------------------------------------------
// The top bar's Refresh, in three steps that each show on the page as they end: the quick check (about a
// second), a core gather (about 6 s), then a full gather (about half a minute) with the rows' review
// marks, the sequence chain and the nightly. The page's button waits only for the quick check.
async function refreshAll() {
  const prs = [...new Set([...rowsNow, ...inReviewNow].map(r => r.pr).filter(Boolean))];
  const local = Promise.all([readPs(), ...[...rowsNow, ...inReviewNow].map(r => r.key && refreshGit(r.key))]);
  try { await quickCheck(); }
  catch (e) { log("quick check failed: " + e.message); }
  (async () => {
    if (gathering) await gathering;
    await gather(false);
    const reads = pool(prs.flatMap(pr => [["comments", pr], ["review", pr]]), 4, ([kind, pr]) => readReview(kind, pr));
    await Promise.all([gather(true), local, reads, readChain(), readNightlyNow()]);
    // All of it was just read, so the timer starts over from now.
    const now = Date.now();
    due.git = now;
    for (const pr of prs) { reviewDue.set("comments " + pr, now); reviewDue.set("review " + pr, now); }
  })().catch(e => log("refresh failed: " + e.message));
}

// The quick check (quick-check.mjs): the cards and PRs that the page shows, read by id, and the
// developer's open PRs, review requests and assigned cards, read by name, put into the last gather.
// lastQuick keeps its facts, so that a gather that began before it does not undo it.
let lastQuick = null;
async function quickCheck() {
  if (!remote || !dev.github || !dev.youtrack?.login) { log("quick check skipped: " + (!remote ? "no gather yet" : "the developer's logins are not known yet")); return; }
  const startedAt = Date.now();
  const facts = await quickRead(remote, dev, yt);
  // A gather may have ended during the read; the facts go into whatever it left.
  const { next, notes } = applyQuick(remote, facts, dev.youtrack.login);
  for (const n of notes) note(null, "quick check: " + n);
  carryLeaving(remote.reviewRequests, next.reviewRequests, next.cards);
  const now = Date.now();
  log(`quick check read ${facts.issues.length} cards, ${facts.prs.length} PRs and ${facts.reviewRequests.length} review requests in ${now - startedAt} ms`);
  lastQuick = { facts, at: now };
  remote = next;
  for (const c of claims.values()) if (claimShown({ reviewRequests: remote.reviewRequests, upForGrabs: extras.upForGrabs }, c)) claims.delete(c.pr);
  sources.github = { at: now, error: "" }; sources.youtrack = { at: now, error: "" };
  sources.gather.at = now;
  cacheDirty = true;
  recompute();
}

// ---- one card ----------------------------------------------------------------------------------
// A row's own refresh button: the card from YouTrack, its open PRs from GitHub, its worktree's git
// and agents, and its PR's review marks and comments, in a few seconds where a whole gather takes
// half a minute. The rest of the last gather stays as it was.
const cardReading = new Map();   // card id -> the read under way
function refreshCard(id) {
  if (!cardReading.has(id)) cardReading.set(id, readCard(id).finally(() => cardReading.delete(id)));
  return cardReading.get(id);
}
async function readCard(id) {
  const row = [...rowsNow, ...inReviewNow].find(r => r.card === id);
  if (!row || !remote) throw new Error(`the dashboard shows no row for ${id}; press Refresh`);
  const repoOf = r => r?.startsWith("github:") ? r.slice(7) : null;
  const repos = new Set([
    ...remote.prs.filter(p => p.card === id).map(p => p.repo),
    ...remote.worktrees.filter(w => w.card === id).map(w => repoOf(w.repo)).filter(Boolean),
  ]);
  if (!repos.size) repos.add("bloombooks/bloomdesktop");
  const tmp = dataFile(`gather-card-${process.pid}-${id}.json`);
  const cardRows = [...rowsNow, ...inReviewNow].filter(r => r.card === id);
  const git = Promise.all(cardRows.filter(r => r.key).map(r => refreshGit(r.key)));
  const orcaNow = readPs();
  try {
    try {
      await execFileP(process.execPath, [path.join(serviceDir, "gather.mjs"), tmp, "--card", id, ...repos], { windowsHide: true, maxBuffer: 16 << 20, timeout: 60_000 });
    } catch (e) {
      const lines = String(e.stderr || e.message).split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      throw new Error(`could not read ${id}: ` + (lines.find(l => /^\w*Error\b/.test(l)) ?? lines[0] ?? "no output").slice(0, 240));
    }
    const next = readJsonFile(tmp);
    if (!next) throw new Error(`could not read ${id}: gather wrote nothing`);
    const was = remote.cards.find(c => c.id === id);
    if (was && was.state !== next.card.state) note(null, `${id}: State ${was.state} -> ${next.card.state}`);
    remote = {
      ...remote,
      cards: remote.cards.map(c => c.id === id ? next.card : c),
      prs: [...remote.prs.filter(p => !(p.card === id && next.repos.includes(p.repo))), ...next.prs],
      mergedPrs: [...(remote.mergedPrs || []).filter(p => !(p.card === id && next.repos.includes(p.repo))), ...next.merged],
    };
    cacheDirty = true;
    await Promise.all([git, orcaNow, ...next.prs.flatMap(p => [readReview("comments", p.url), readReview("review", p.url)])]);
  } finally {
    fs.rmSync(tmp, { force: true });
    recompute();
  }
}

// ---- a card's State, while an agent processes its PR's comments (comment-runs.mjs) ------------
// Sets a card's State in YouTrack, as the Bot, and shows it at once without waiting for a gather.
async function setCardState(id, state) {
  const body = JSON.stringify({ customFields: [{ name: "State", $type: "StateIssueCustomField", value: { name: state } }] });
  const answer = await (await callService("youtrack", `/issues/${id}?fields=customFields(name,value(name))`, { method: "POST", body })).json();
  const now = answer.customFields?.find(f => f.name === "State")?.value?.name;
  if (now !== state) throw new Error(`YouTrack left ${id} in ${now ?? "no State"}`);
  const was = remote?.cards.find(c => c.id === id);
  if (was) {
    note(null, `${id}: State ${was.state} -> ${state} (the dashboard set it)`);
    remote = { ...remote, cards: remote.cards.map(c => c.id === id ? { ...c, state } : c) };
    cacheDirty = true;
  }
  recompute();
}
const cardOfWorktree = key => { const r = [...rowsNow, ...inReviewNow].find(x => x.key === key); return r ? { card: r.card, state: r.ytState } : null; };
const pathOf = key => worktrees().get(key)?.path ?? key;
function followCommentRuns() {
  for (const { run, step, card, from } of commentRunSteps(runs, cardOfWorktree)) {
    if (step === "start") startCommentRun(run, card, from);
    else if (step === "finish") finishCommentRun(run);
    else {
      run.cardMove.settled = true;
      note(run.worktree, `${run.cardMove.card}: Process PR Comments ended before it finished, so the card stays ${WORKING}`);
      saveRunsSoon();
    }
  }
}
async function startCommentRun(run, card, from) {
  const m = run.cardMove = { card, from, pending: true };
  try {
    m.before = await checkoutNow(pathOf(run.worktree)).catch(() => null);
    await setCardState(card, WORKING);
  } catch (e) {
    m.settled = true;
    m.error = String(e.message).split("\n")[0].slice(0, 200);
    note(run.worktree, `${card}: could not move the card to ${WORKING} for Process PR Comments: ${m.error}`);
  } finally {
    m.pending = false;
    saveRunsSoon();
    recompute();
  }
}
async function finishCommentRun(run) {
  const m = run.cardMove;
  m.pending = true;
  try {
    const after = await checkoutNow(pathOf(run.worktree)).catch(() => null);
    const now = cardOfWorktree(run.worktree)?.state;
    if (!unchanged(m.before, after)) note(run.worktree, `${m.card}: Process PR Comments ${after ? "changed the code" : "left a checkout that git could not read"}, so the card stays ${WORKING} until Request Peer Review`);
    else if (now !== WORKING) note(run.worktree, `${m.card}: Process PR Comments changed no code, but the card is in ${now ?? "an unknown State"} now, so it stays there`);
    else await setCardState(m.card, IN_REVIEW);
  } catch (e) {
    m.error = String(e.message).split("\n")[0].slice(0, 200);
    note(run.worktree, `${m.card}: could not move the card back to ${IN_REVIEW}: ${m.error}`);
  } finally {
    m.pending = false;
    m.settled = true;
    saveRunsSoon();
    recompute();
  }
}

// ---- rows --------------------------------------------------------------------------------------
let rowsNow = [], inReviewNow = [];
// The worktrees that a row shows only through its sequence's boxes (rows.mjs, sequenceViews),
// whose git is kept current like a row's own.
let viewKeys = new Set();
// What names a row: the card id, and the PR's number too when the card has a row for each PR.
const rowId = (card, pr) => pr ? card + "#" + pr.number : card;
function buildRows(now = Date.now()) {
  const known = worktrees();
  viewKeys = new Set();
  // A decider can never be answered to anyone once its session has ended, or once nothing waits
  // on it any more (deciders.mjs, isAbandoned): it is dropped before it marks a row.
  const deciders = waitingDeciders(now).filter(d => {
    const why = d.session && runs.sessions[d.session]?.endedAt ? "its session ended"
      : isAbandoned(d, now) ? "nothing has waited for its answers for 3 minutes" : null;
    if (!why) return true;
    dropDecider(d.id);
    note(d.worktree, `dropped the decider "${d.name}": ${why}`);
    return false;
  });
  const rows = [];
  let inReview = [];
  const prOf = new Map();   // row id -> its PR, for prSets
  for (const card of remote?.cards || []) {
    const review = card.state === IN_REVIEW && card.assignedToDeveloper;
    if (!ROW_STATES.includes(card.state) && !review) continue;
    const mine = (remote.prs || []).filter(p => p.card === card.id);
    const wts = [...known.entries()].filter(([, w]) => w.card === card.id || mine.some(p => p.headRefName === w.branch));
    if (!card.assignedToDeveloper) for (const [k] of wts) if (!gits.has(k)) refreshGit(k);
    if (!wantsRow({ card, prs: mine, gits: wts.map(([k]) => gits.get(k)?.value ?? null) })) continue;
    // A one-at-a-time PR sequence (rows.mjs, sequenceOf), from the titles of the card's PRs and
    // the plan in the first of its worktrees that holds one (git.mjs, readSequencePlan). The worktree
    // that holds the plan is on the original branch; another worktree of the card on a branch with no
    // PR is the next PR being split off (splittingWorktree).
    const merged = (remote.mergedPrs || []).filter(p => p.card === card.id);
    const [planKey, planWt] = wts.find(([k]) => gits.get(k)?.value?.plan) ?? [null, null];
    const plan = planKey ? gits.get(planKey).value.plan : null;
    let sequence = null, original = null, originalPr = null, splitting = null;
    if (sequenceOf({ open: mine, merged, plan })) {
      const originalName = originalBranch({ planBranch: planWt?.branch ?? null, open: mine });
      const heads = [...mine, ...merged.filter(p => sequencePosition(p.title))].map(p => p.headRefName);
      const found = splittingWorktree({ worktrees: wts.map(([k, w]) => ({ key: k, path: w.path, branch: w.branch, headTime: gits.get(k)?.value?.headTime })), original: originalName, heads });
      sequence = sequenceOf({ open: mine, merged, branches: wts.map(([, w]) => w.branch), plan, original: originalName, splitting: found?.branch ?? null });
      splitting = found && sequence.prs.some(p => p.state === "splitting") ? found : null;
      const ow = originalName ? wts.find(([, w]) => w.branch === originalName) : null;
      original = ow ? { key: ow[0], path: ow[1].path, branch: ow[1].branch } : null;
      originalPr = originalName ? mine.find(p => !sequencePosition(p.title) && p.headRefName === originalName) ?? null : null;
    }
    // Each PR has a row of its own, with the worktree on its branch. A card with one PR or none
    // keeps the card's own worktree on its one row. A card in a sequence has one row for the whole
    // sequence (rows.mjs, cardRows), which the original branch's worktree backs when it has no PR;
    // the worktree in which the next PR is being split off shows only through the sequence's boxes
    // (rows.mjs, sequenceViews).
    const { listed, base: seqBase, seqOpen } = cardRows({ sequence, open: mine, originalPr });
    const wtOf = pr => wts.find(([, w]) => pr && w.branch === pr.headRefName)
      ?? (sequence && pr === seqBase && original ? wts.find(([k]) => k === original.key) : null)
      ?? (listed.length === 1 ? wts[0] : null) ?? [null, null];
    const rowFor = (pr, [key, wt], id) => {
      // A worktree seen for the first time is read at once; after that its file watch and the
      // timer keep it current.
      if (key && !gits.has(key)) refreshGit(key);
      const git = key ? gits.get(key) : null;
      const rv = pr ? reviews.get(pr.url) : null, cm = pr ? comments.get(pr.url) : null;
      const launch = key ? launches.get(key) : null;
      const failing = {};
      for (const s of ["github", "youtrack", "reviewable"]) if (sources[s].error) failing[s] = sources[s].error;
      if (git?.error) failing.git = git.error;
      if (rv?.error) failing.review = rv.error;
      if (cm?.error) failing.comments = cm.error;
      const row = computeRow({
        card, pr, worktree: wt, git: git?.value ?? null,
        preflight: key ? latestRun(runs, key, "preflight") : null, open: key ? openRun(runs, key) : null,
        review: rv?.value ?? null, comments: cm?.value ?? null,
        activity: key ? activityOf(key) : { orcaOk: !sources.orca.error && sources.orca.at > 0, orcaError: sources.orca.error },
        launch, prose: proseFor(id), deciders: key ? deciders.filter(d => d.worktree === key) : [],
        ages: { git: git?.at || 0, github: sources.github.at, youtrack: sources.youtrack.at, review: rv?.at || 0, comments: cm?.at || 0, orca: sources.orca.at },
        failing,
      }, now);
      row.key = key;
      row.id = id;
      row.events = key ? eventsOf(key) : [];
      row.git = git?.value ?? null;
      return row;
    };
    for (const pr of listed) {
      const row = rowFor(pr, wtOf(pr), rowId(card.id, listed.length > 1 ? pr : null));
      if (listed.length > 1) { row.title = prRowTitle(pr.title) || row.title; row.cardTitle = card.summary || ""; }
      row.stack = null;
      row.set = null;
      row.sequence = null;
      if (sequence && (seqBase === undefined || pr === seqBase)) {
        // The rows that the boxes switch to: each open PR of the sequence, and the worktree in which
        // the next PR is being split off.
        const byPlace = {};
        for (const p of seqOpen) byPlace[sequencePosition(p.title).n] = p === pr ? row : rowFor(p, wtOf(p), rowId(card.id, p));
        const splitRow = splitting ? rowFor(null, wts.find(([k]) => k === splitting.key), card.id + "~split-off") : null;
        for (const r of [...Object.values(byPlace), splitRow]) if (r && r !== row && r.key) viewKeys.add(r.key);
        const views = sequenceViews({ sequence, card: card.id, rows: byPlace, merged, original,
          splitting: splitRow ? { row: splitRow, git: splitRow.git } : null,
          activity: original ? activityOf(original.key) : {}, launch: original ? launches.get(original.key) ?? null : null }, now);
        row.sequence = { ...sequence, original, originalPr: originalPrNote(sequence, originalPr), views };
        const facts = [];
        facts.push(sequence.planned
          ? { label: "Sequence", text: `${sequence.text}. A one-at-a-time PR sequence, from its plan alone: no PR's title has a place as (n/${sequence.total}) yet`, source: "git", at: gits.get(planKey)?.at || 0 }
          : { label: "Sequence", text: `${sequence.text}. A one-at-a-time PR sequence: each PR's title has its place as (n/${sequence.total}); the PRs before the open one count as merged${plan ? "; the total is the plan's unless a title says more" : ""}`, source: "GitHub", at: sources.github.at });
        if (plan) facts.push({ label: "Sequence plan", text: `${plan.path} in ${planWt.path}: ${plan.prs.map(p => `PR ${p.n}: ${p.text}`).join("; ")}`, source: "git", at: gits.get(planKey)?.at || 0 });
        facts.push({ label: "Original branch", text: original ? `${original.branch} in ${original.path}, which holds the work not yet in a PR${originalPr ? `; its PR ${originalPr.number} is still open` : ""}` : "no worktree of the card is on it", source: "git" });
        if (splitting) facts.push({ label: "Being split off", text: `${splitting.path} on ${splitting.branch}: a worktree of the card on a branch that is neither the original branch nor the head of any of the card's PRs`, source: "git", at: gits.get(splitting.key)?.at || 0 });
        row.why.splice(3, 0, ...facts);
      }
      if (pr) prOf.set(row.id, pr);
      (review ? inReview : rows).push(row);
    }
  }
  // A stack of PRs and a card with several PRs each get a section of their own (prSets), listed
  // before the groups, the section with the row nearest to hand-off first.
  const rank = r => GROUPS.indexOf(r.group) * 100 + orderOf(r);
  const summaries = new Map((remote?.cards || []).map(c => [c.id, c.summary || ""]));
  // A row in Ready For Code Review whose PR is in a stack with a row above joins that stack's
  // section, so the stack shows whole and which of its PRs waits on a reviewer.
  const sets = prSets([...rows, ...inReview].map(r => ({ id: r.id, card: r.card, pr: prOf.get(r.id) ?? null })));
  const inRows = new Set(rows.map(r => r.id));
  const joining = new Set(sets.filter(s => s.ids.some(id => inRows.has(id))).flatMap(s => s.ids).filter(id => !inRows.has(id)));
  rows.push(...inReview.filter(r => joining.has(r.id)));
  inReview = inReview.filter(r => !joining.has(r.id));
  const inSet = new Map();   // row id -> { set, at }
  for (const s of sets.filter(s => s.ids.some(id => inRows.has(id)))) {
    const set = { key: s.ids[0], title: `${s.cards.join(", ")}: ${summaries.get(s.cards[0]) || ""}` };
    s.ids.forEach((id, at) => inSet.set(id, { set, at, stack: s.stack[id] ?? null }));
  }
  const setRank = new Map();
  for (const r of rows) {
    const s = inSet.get(r.id);
    if (!s) continue;
    setRank.set(s.set.key, Math.min(setRank.get(s.set.key) ?? Infinity, rank(r)));
    r.set = s.set; r.stack = s.stack; r.group = "set";
  }
  const sortKey = r => { const s = inSet.get(r.id); return s ? [0, setRank.get(s.set.key), s.set.key, s.at] : [1, rank(r), r.card, 0]; };
  rows.sort((a, b) => {
    const [x, y] = [sortKey(a), sortKey(b)];
    for (let i = 0; i < x.length; i++) {
      if (x[i] === y[i]) continue;
      return typeof x[i] === "string" ? x[i].localeCompare(y[i], undefined, { numeric: true }) : x[i] - y[i];
    }
    return 0;
  });
  rowsNow = rows; inReviewNow = inReview;
  watcher.set([...[...rows, ...inReview].map(r => r.worktree).filter(Boolean), ...[...viewKeys].map(k => known.get(k)?.path).filter(Boolean)]);
  return { rows, inReview, deciders };
}

// The day's update of this clone, which update-team-skills/auto-update.mjs records, read at most
// once a minute with the clone's HEAD as it is then (a commit since the service started moves it).
const updateStampFile = path.join(os.homedir(), ".claude", "bloom-team-skills-update.json");
let updateProblem = null, updateReadAt = 0;
function teamSkillsUpdateProblem() {
  if (Date.now() - updateReadAt > 60_000) {
    updateReadAt = Date.now();
    updateProblemNow(updateStampFile, repoDir).then(problem => {
      if (JSON.stringify(problem) !== JSON.stringify(updateProblem)) { updateProblem = problem; recompute(); }
    });
  }
  return updateProblem;
}
function status() {
  const p = proseUsage();
  return {
    pid: process.pid, startedAt, port: PORT, code, title: windowTitle(), codeError, assets, visible: visible(), workerConnected: workerConnected(), orcaPid,
    mergeWaiting: mergeUnderWay(code.gitDir), updateProblem: teamSkillsUpdateProblem(),
    sources: { ...sources, llm: p }, openRuns: runs.runs.filter(isOpen).length, sessions: Object.values(runs.sessions).filter(s => !s.endedAt).length,
  };
}

let version = 0, stateJson = "", stateNow = null;
const waitingForState = new Set();   // functions to call when the state changes
function buildState() {
  const { rows, inReview, deciders } = buildRows();
  // Each PR line, and each row's PR, that blocks something, such as the nightly, is marked
  // (blocking.mjs), with what the last full gather read from the Greenhouse.
  const blocking = extras.blocking || {};
  const { reviewRequests, upForGrabs } = reviewLists();
  const back = backLines();
  const board = remote?.board ?? boardWanted() ?? "";
  // The review lists are kept for every board, and only the chosen board's lines go to the page.
  const shown = lines => markLines(linesOnBoard(lines, board), blocking);
  return {
    service: status(), board, boards: boardsWithLines(boards, [reviewRequests, back, upForGrabs]), developer: (dev.name || "").split(" ")[0],
    rows: rows.map(r => markRow(r, blocking)), inReview: inReview.map(r => markRow(r, blocking)), deciders,
    reviewRequests: shown(reviewRequests), upForGrabs: shown(upForGrabs), ...workLists(), testBuilds: testBuilds(),
    backForReview: shown(back)?.map(f => ({ ...f, run: runTarget(f) })) ?? null, standup: extras.standup ?? null, standupAt: STANDUP,
    staleWorktrees: extras.staleWorktrees?.filter(w => !removedWorktrees.has(norm(w.path))) ?? null,
    tasks: readTasks(dataFile("tasks.json")), checkedAt: sources.gather.at, gathering: sources.gather.running,
    // Why a list could not be read in full (gather.mjs); the review requests and the Ready For
    // Work column come with every gather, the rest with the full one.
    unavailable: { ...extras.unavailable, reviewRequests: remote?.unavailable?.reviewRequests, readyColumn: remote?.unavailable?.readyColumn },
    readiness: READINESS_TARGETS.map(readinessState),
    bloompub: bloompubState(),
    harvesters: HARVESTER_TARGETS.map(t => ({ ...t, ...harvesters.get(t.key), merge: harvesterMergeOffer(t, harvesters.get(t.key)) })),
    crowdin: crowdinState(),
    chain: chainState(),
    nightly: nightly.read ? { ...nightly.read, lines: nightlyClaimAges(nightly.read.lines, Date.now()), summary: nightlySummary(nightly.read), reading: nightly.reading } : { reading: nightly.reading },
  };
}
let recomputeTimer = null;
function recompute() {
  if (recomputeTimer) return;
  recomputeTimer = setTimeout(() => {
    recomputeTimer = null;
    const state = buildState();
    followCommentRuns();
    const json = JSON.stringify(state);
    if (json === stateJson) return;
    stateJson = json; stateNow = state; version++;
    const frame = `event: state\ndata: ${JSON.stringify({ version, ...state })}\n\n`;
    for (const c of streams.values()) c.res.write(frame);
    for (const give of [...waitingForState]) give();
    scheduleProse();
  }, 120);
}

// ---- prose -------------------------------------------------------------------------------------
const proseFacts = new Map();   // card -> { digest, facts, since }
let proseBusy = false;
const proseFor = card => proses.get(card) ?? null;
function scheduleProse() {
  if (!config().prose) return;
  const now = Date.now();
  for (const r of [...rowsNow, ...inReviewNow]) {
    const key = r.key;
    const session = key ? sessionsIn(runs, key).sort((a, b) => (b.seenAt || 0) - (a.seenAt || 0))[0] : null;
    const pr = remote?.prs.find(p => p.url === r.pr);
    const facts = {
      card: r.card, title: r.title, cardState: r.ytState, state: r.state, reasons: r.reasons,
      pr: pr ? { title: pr.title, draft: pr.isDraft, mergeable: pr.mergeable, ci: pr.checks || "none", files: pr.changedFiles, additions: pr.additions, deletions: pr.deletions, reviewDecision: pr.reviewDecision || "", reportDecisions: pr.reportDecisions ?? null } : null,
      checkout: r.git ? { commitsBeyondBase: r.git.ahead, commitsBehindBase: r.git.behind, uncommittedFiles: r.git.uncommitted } : null,
      commentsWaiting: comments.get(r.pr)?.value?.texts || [],
      lastAgentMessage: session?.lastMessage || "",
    };
    const digest = digestOf(facts);
    const was = proseFacts.get(r.id);
    if (was?.digest !== digest) proseFacts.set(r.id, { digest, facts, since: now });
  }
  if (proseBusy || !visible()) return;
  const due = [...proseFacts.entries()].find(([card, f]) => proses.get(card)?.digest !== f.digest && now - f.since >= SETTLE_MS && !f.failedAt);
  if (!due) return;
  const [card, f] = due;
  proseBusy = true;
  writeProse(f.facts).then(p => { proses.set(card, p); cacheDirty = true; }, () => { f.failedAt = Date.now(); })
    .finally(() => { proseBusy = false; recompute(); });
}

// ---- progress records --------------------------------------------------------------------------
function readProgressRecords() {
  for (const [key, file] of readProgress()) runsChanged(key, applyProgress(runs, { ...file, worktree: key }));
}
// Calls onChange a moment after anything in the data folder `dir` (made when missing) changes.
function watchFolder(dir, onChange) {
  fs.mkdirSync(dir, { recursive: true });
  let timer = null;
  try { fs.watch(dir, { persistent: false }, () => { clearTimeout(timer); timer = setTimeout(onChange, 200); }); }
  catch (e) { log(`could not watch ${dir}: ` + e.message); }
}
const watchProgress = () => watchFolder(progressDir(), readProgressRecords);

// ---- the code this process runs ----------------------------------------------------------------
// The branch and commit of the checkout, and when any of its files last changed, for the page's
// service indicator. A change to a module restarts the service onto the new code once that code
// loads (--check-only); a change to a page file reloads the open pages; a change to the plugin
// has Orca reload it. Each of these waits until a merge or rebase that is under way in the
// checkout has ended (merge-hold.mjs), since its files hold conflict markers until then.
const code = { branch: "", commit: "", changedAt: 0, dir: repoDir, gitDir: "" };
async function readCode() {
  const g = (...a) => execFileP("git", ["-C", repoDir, ...a], { windowsHide: true }).then(r => r.stdout.trim(), () => "");
  [code.branch, code.commit, code.gitDir] = await Promise.all([g("rev-parse", "--abbrev-ref", "HEAD"), g("rev-parse", "--short", "HEAD"), g("rev-parse", "--absolute-git-dir")]);
  recompute();
}
const whenSettled = makeSettler({
  underWay: () => mergeUnderWay(code.gitDir),
  onWait: () => { log("a merge or rebase is under way in the code folder, so the service takes up its changed files once it ends"); recompute(); },
  onEnd: () => { log("the merge or rebase in the code folder ended"); readCode(); },
});
let restarting = false;
function reloadPages() { assets = Date.now(); recompute(); }
function watchCode() {
  const onChange = (dir, file) => {
    const name = String(file || "").replace(/\\/g, "/");
    if (!name || /(^|\/)(node_modules|\.git)\//.test(name) || /\.test\.mjs$/.test(name) || /~$|\.tmp$/.test(name)) return;
    code.changedAt = Date.now();
    if (/\.(html|css|js|png)$/.test(name)) whenSettled(reloadPages);
    // What Orca itself loads: the manifest, the worker with what it imports, and the panel.
    if (dir === dashboardDir && /^(orca-plugin\.json|worker\.ts|worker-env\.mjs|panel[^/]*|page\/(row\.js|dashboard\.css))$/.test(name)) whenSettled(reloadPlugin);
    else if (/\.mjs$/.test(name)) whenSettled(restartOntoNewCode);
  };
  for (const [dir, recursive] of [[dashboardDir, true], [repoDir, false], [path.join(repoDir, "bloom-services"), true]]) {
    try { fs.watch(dir, { recursive, persistent: false }, (e, f) => onChange(dir, f)); } catch (e) { log(`could not watch ${dir}: ${e.message}`); }
  }
}
function reloadPlugin() {
  // Orca's development plugins include the one that the developer's own service serves.
  if (TRIAL) return;
  orca("plugin", "dev", "reload").then(() => log("asked Orca to reload its development plugins"), e => log("plugin reload: " + String(e.message).split("\n")[0]));
}
async function restartOntoNewCode() {
  try {
    await execFileP(process.execPath, [path.join(serviceDir, "service.mjs"), "--check-only"], { windowsHide: true, timeout: 30_000 });
  } catch (e) {
    codeError = String(e.stderr || e.message).split(/\r?\n/).filter(l => l.trim() && !/^\s+at /.test(l)).slice(0, 4).join(" ").slice(0, 400);
    log("the changed code does not load, so the service keeps running the old code: " + codeError);
    recompute();
    return;
  }
  restart("its code changed");
}
function restart(why) {
  if (restarting) return;
  restarting = true;
  log(`restarting: ${why}`);
  saveCache();
  writeJsonFile(dataFile("runs.json"), runs);
  spawn(process.execPath, [path.join(serviceDir, "service.mjs"), "--wait", "20000", "--no-window", ...(orcaPid ? ["--orca", String(orcaPid)] : [])], { detached: true, stdio: "ignore", windowsHide: true, env: withoutOrcaSession(process.env) }).unref();
  for (const c of streams.values()) c.res.end();
  server.close();
  setTimeout(() => process.exit(0), 300);
}

// ---- the dashboard window ----------------------------------------------------------------------
// The window's title, which is also how it is found to bring it to the front. Code from a branch
// other than main says so, as the status bar button does, so that its window can be told from
// one that another checkout's dashboard opened.
const windowTitle = () => "Bloom Dashboard" + (code.branch && !["main", "master"].includes(code.branch) ? ` [${code.branch}]` : "");
async function showWindow({ address = "/", title = windowTitle(), size = "1280,900", mayBeOpen = [...streams.values()].length > 0 } = {}) {
  if (mayBeOpen && process.platform === "win32") {
    try {
      await execFileP("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(serviceDir, "raise-window.ps1"), "-Title", title], { windowsHide: true });
      return "raised";
    } catch {}   // exit 1: no window with that title, so open one
  }
  const dirs = process.platform === "win32"
    ? [process.env.ProgramFiles, process.env["ProgramFiles(x86)"] || "C:/Program Files (x86)", process.env.LOCALAPPDATA].map(d => path.join(d, "Google", "Chrome", "Application", "chrome.exe"))
    : ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"];
  const chrome = dirs.find(p => fs.existsSync(p));
  if (!chrome) throw new Error("Chrome was not found in " + dirs.join(", "));
  // The developer's own Chrome profile is named, so that the page's links open where they are
  // signed in to GitHub and Reviewable.
  const a = [`--app=${ORIGIN}${address}`, `--window-size=${size}`];
  if (process.platform === "win32") a.unshift(`--user-data-dir=${path.join(process.env.LOCALAPPDATA, "Google", "Chrome", "User Data")}`);
  spawn(chrome, a, { detached: true, stdio: "ignore" }).unref();
  return "opened";
}

// ---- actions -----------------------------------------------------------------------------------
const rowOfPath = p => [...rowsNow, ...inReviewNow].find(r => r.key === norm(p)) ?? null;
async function act(b) {
  const action = String(b.action || "");
  if (TASK_ACTIONS.map(a => "task-" + a).includes(action)) return { tasks: changeTask(dataFile("tasks.json"), action.slice(5), b) };
  if (action === "refresh-card") { await refreshCard(String(b.card || "")); return {}; }
  if (action === "refresh") { await refreshAll(); return {}; }
  if (action === "restart") { setTimeout(() => restart("the developer asked"), 200); return { message: "Restarting." }; }
  if (action === "show") return { message: await showWindow() };
  if (action === "remove-worktree") return removeStaleWorktree(b);
  if (action === "open-change") return { message: await openChange(staleAt(b.path).path, b.file) };
  if (action === "open-commit") return { message: await openCommit(staleAt(b.path).path, b.commit) };
  if (action === "claim" || action === "unclaim") return claimReview(action, String(b.pr || ""));
  if (action === "merge-pr") return mergeApprovedPr(String(b.pr || ""));
  if (action === "ready-for-testing") return moveToTesting(String(b.card || ""));
  if (action === "set-board") {
    writeJsonFile(dataFile("board.json"), { board: String(b.board || "") });
    remote = null;
    // "Review up for grabs" is read for one board only, so the page says that it is being read.
    extras = { ...extras, upForGrabs: null };
    gather(true);
    return {};
  }
  if (action === "split-off") return splitOff(String(b.card || ""), Number(b.place), b.front === true);
  if (action === "review-pr") return openReviewPr(String(b.pr || ""), b.front === true);
  if (action === "test-pr") return testPr(String(b.pr || ""), b.front === true);
  if (action === "work-on-card") return workOnCard(String(b.card || ""));
  if (action === "show-decider") return showDeciderChat(String(b.id || ""), b.front === true);
  if (action === "readiness") return checkReadiness(readinessTarget(String(b.target || "")));
  if (action === "release-merge") return releaseMerge(readinessTarget(String(b.target || "")));
  if (action === "release-follow-merge") return followMerge(readinessTarget(String(b.target || "")));
  if (action === "release-conflict-start") return startReleaseConflict(readinessTarget(String(b.target || "")));
  if (action === "bloompub-release-start") return startBloompubRelease();
  if (action === "bloompub-release-fix") return startBloompubFix();
  if (action === "bloompub-release-publish") return publishBloompub();
  if (action === "bloompub-release-dismiss") return dismissBloompub();
  if (action === "harvester-check") return checkHarvester(harvesterTarget(String(b.target || "")));
  if (action === "harvester-merge") return mergeHarvester(harvesterTarget(String(b.target || "")));
  if (action === "crowdin-check") return checkCrowdin();
  if (action === "merge-up-start") return startMergeUp(String(b.step || ""));
  if (action === "crowdin-start") return startCrowdin(b.paused === true);
  if (action === "crowdin-resumed") {
    if (!crowdin.report) throw new Error("no Crowdin merge has ended");
    setCrowdinReport({ ...crowdin.report, resumed: true });
    recompute();
    return { message: "Noted that Crowdin's sync is resumed." };
  }
  // Everything else acts on a card's worktree, by the rule that set the button's enabled state,
  // run again on what Orca says now.
  await readPs();
  const p = String(b.path || "");
  const row = action === "create" ? [...rowsNow, ...inReviewNow].find(r => r.card === String(b.card || "") && (!b.pr || r.pr === b.pr)) : rowOfPath(p);
  // The panel also acts on worktrees that belong to no card: only opening and typing a prompt.
  const ref = row ? { state: row.state, worktree: row.worktree, card: row.card, offered: row.offered } : { state: "", worktree: p || null, card: "", offered: [] };
  const key = norm(ref.worktree);
  const activity = key ? activityOf(key) : { orcaOk: !sources.orca.error };
  const paneKey = b.paneKey ? String(b.paneKey) : null;
  let message;
  if (action === "prompt") {
    const text = { commit: "commit", "commit-push": "commit and push" }[b.prompt];
    if (!text) throw new Error("not a prompt the panel sends: " + b.prompt);
    if (activity.asking) throw new Error("Claude is asking a question in that worktree; answer it first.");
    if (activity.working) throw new Error("Claude is working in that worktree; wait for it to finish.");
    message = await sendPrompt(ref.worktree, text, paneKey);
  } else {
    const allowed = allowAction(action, ref, activity, b.anyway === true);
    if (!allowed.ok) throw new Error(allowed.reason);
    if (action === "open") message = await openWorktree(ref.worktree, paneKey);
    else if (action === "vscode") message = await openInVsCode(ref.worktree);
    else if (action === "create") {
      const pr = row?.pr || "";
      const made = await createWorktree({ card: row.card, title: row.title, pr });
      note(norm(made.path), `${row.card}: worktree created from the dashboard at ${made.path}`);
      message = "Created " + made.path;
      gather(false);
    } else if (SKILL_ACTIONS.includes(action)) {
      message = await runSkill(ref.worktree, action, paneKey);
      const at = Date.now();
      launches.set(key, { skill: action, at, failed: false });
      note(key, `${action}: typed into the session (${message})`);
      // The button counts as done when the hook reports that the run began. One that never does
      // is shown as failed, for ten minutes.
      setTimeout(() => {
        const l = launches.get(key);
        if (l?.at !== at) return;
        const began = runs.runs.some(r => r.worktree === key && r.skill === action && r.startedAt >= at - 5000);
        if (began) launches.delete(key);
        else { l.failed = true; note(key, `${action}: typed, but no run began within ${LAUNCH_MS / 1000} s`); setTimeout(() => { if (launches.get(key)?.at === at) { launches.delete(key); recompute(); } }, 10 * 60_000); }
        recompute();
      }, LAUNCH_MS);
    }
  }
  if (b.front && ["open", "create", ...SKILL_ACTIONS].includes(action)) await bringOrcaToFront().catch(e => log("front: " + e.message));
  readPsSoon();
  recompute();
  return { message };
}
// Shows where a decider shown in a chat waits. Orca has no command that shows one chat (`terminal
// switch` takes only a terminal's handle, and a chat has none), so this brings the chat's worktree
// forward with `worktree activate`, which starts nothing, and the message names the chat to open.
// openWorktree is not used here: in a worktree that has only a chat it starts a Claude terminal.
async function showDeciderChat(id, front) {
  const d = getDecider(id);
  if (!d?.chat) throw new Error("that decider is no longer waiting");
  let place = null;
  try { place = (await orca("agent", "show", "orca_session_id:" + d.chat.orcaSession)).places?.[0] ?? null; }
  catch (e) { log("show-decider: " + String(e.message).split("\n")[0]); }
  const chat = place?.title || d.chat.title;
  const look = chat ? `The decider is in the chat '${chat}'.` : "The decider is in a chat there.";
  // A worktree's id is "<repo id>::<path>"; a folder workspace's ("folder:<id>") cannot be activated from the CLI.
  const wt = String(place?.worktreeId || "").split("::")[1];
  if (!wt) return { message: place ? `${look} Orca cannot bring its workspace '${place.workspace}' forward; open it from the sidebar.` : `Orca shows no such chat any more. ${look}` };
  await orca("worktree", "activate", "--worktree", "path:" + wt);
  if (front) await bringOrcaToFront().catch(e => log("front: " + e.message));
  return { message: `Showing ${place.workspace || wt} in Orca. ${look}` };
}
// Split off PR n of a card's one-at-a-time PR sequence: starts Claude in the worktree on the card's
// original branch with splitOffBrief's brief as its first message (orca-worktrees.mjs, launchClaude,
// the way work-on-youtrack hands a brief to a new session), by the rule that set the button's
// enabled state, run again on what Orca says now. The launch is recorded like a skill button's, and
// counts as begun once Orca sees an agent working or asking there.
async function splitOff(card, n, front) {
  await readPs();
  const row = [...rowsNow, ...inReviewNow].find(r => r.card === card && r.sequence);
  if (!row) throw new Error(`the dashboard shows no one-at-a-time PR sequence for ${card}; press Refresh`);
  const q = row.sequence, original = q.original;
  const key = original ? original.key : null;
  const allowed = allowAction("split-off", { splitOff: splitOffCheck(q, n, original) }, key ? activityOf(key) : { orcaOk: !sources.orca.error });
  if (!allowed.ok) throw new Error(allowed.reason);
  const brief = splitOffBrief({ card, n, total: q.total, branch: original.branch, heading: q.prs[n - 1].heading });
  const launched = await launchClaude(original.path, brief);
  const at = Date.now();
  launches.set(key, { skill: "split-off", place: n, at, failed: false });
  note(key, `split-off: started Claude to split off PR ${n} of ${card} (${launched.kind || "kind unknown"}${launched.delivered ? ", brief " + launched.delivered : ""})`);
  setTimeout(() => {
    const l = launches.get(key);
    if (l?.at !== at) return;
    const a = activityOf(key);
    if (a.working || a.asking) launches.delete(key);
    else { l.failed = true; note(key, `split-off: Claude started, but Orca saw no agent at work within ${LAUNCH_MS / 1000} s`); setTimeout(() => { if (launches.get(key)?.at === at) { launches.delete(key); recompute(); } }, 10 * 60_000); }
    recompute();
  }, LAUNCH_MS);
  if (front) await bringOrcaToFront().catch(e => log("front: " + e.message));
  readPsSoon();
  recompute();
  return { message: `Started Claude to split off PR ${n}.` };
}
// The Orca button of a line that offers the developer a review (rows.mjs, reviewLine): opens the
// PR in an Orca worktree with a new Claude in it, making the worktree on the PR's branch when there
// is none, otherwise bringing it up to the PR's latest commit (orca-worktrees.mjs, openPrWorktree).
// The review lists as rows.mjs's reviewLine and testLine take them.
const prLists = () => ({ ...reviewLists(), backForReview: backLines() });
// The line that a lookup found for `pr` and the card that it names: { line, card }. An error when
// no line was found (the PR is not one for the developer to `what`), or when Orca is not answering.
function prTarget(pr, line, what) {
  if (!line) throw new Error(`the dashboard does not list ${pr} as a PR for you to ${what}; press Refresh`);
  if (sources.orca.error) throw new Error("Orca is not answering, so nothing can be opened or started there.");
  return { line, card: /^BL-\d+$/.test(line.id || "") ? line.id : null };
}
const reviewTarget = pr => prTarget(pr, reviewLine(prLists(), pr), "review");
async function openReviewPr(pr, front) {
  const { line, card } = reviewTarget(pr);
  const opened = await openPrWorktree({ pr, card, title: line.summary });
  note(norm(opened.path), `review of ${pr}: ${opened.message}`);
  if (front) await bringOrcaToFront().catch(e => log("front: " + e.message));
  readPsSoon();
  if (opened.created) gather(false);
  return { message: opened.message };
}
// "Yours to start" and "Work up for grabs" (rows.mjs, readyForWork and workUpForGrabs), from the
// last gather's cards and Ready For Work column.
function workLists() {
  return {
    readyForWork: readyForWork(remote?.cards || [], remote?.readyColumn ?? null, worktrees().values()),
    workUpForGrabs: remote?.readyColumn ? workUpForGrabs(remote.readyColumn) : null,
  };
}
// The "Work on it" button of a line under "Yours to start" or "Work up for grabs": runs
// work-on-youtrack on the card, which assigns an unassigned card to the developer, moves the card to
// In Progress, opens or creates its Orca worktree with Claude in it, brings Orca to the front and
// asks this service to gather again. Only a card that one of the lists shows can be started this way.
async function workOnCard(card) {
  const lists = workLists();
  if (![...lists.readyForWork, ...(lists.workUpForGrabs || [])].some(c => c.id === card)) throw new Error(`the dashboard does not list ${card} under "Yours to start" or "Work up for grabs"; press Refresh`);
  const script = path.join(repoDir, "work-on-youtrack", "work-on-youtrack.mjs");
  let out;
  // The script exits 1 on failure, with the reason in the JSON it prints.
  try { out = (await execFileP(process.execPath, [script, card, "--json"], { windowsHide: true, timeout: 2 * 60_000, maxBuffer: 4 << 20 })).stdout; }
  catch (e) { out = e.stdout; if (!out) throw e; }
  const r = JSON.parse(out);
  if (!r.ok) throw new Error(r.error);
  const message = `${r.action === "create" ? "Created" : "Opened"} ${r.worktree} for ${card}`;
  note(norm(r.worktree), `${card}: work-on-youtrack from the dashboard: ${message}`);
  gather(false);
  return { message };
}
// The Run button of a target on the Tools tab: runs release-readiness/readiness.mjs for it and keeps
// its JSON. For a target that publishes by a merge, the head of `from` is read first: that commit is
// what the Merge button merges, so nothing newer than the check goes out.
async function checkReadiness(target) {
  if (readiness.get(target.key)?.running) throw new Error(`${target.name}'s check is already running`);
  readiness.set(target.key, { ...readiness.get(target.key), running: true });
  recompute();
  const result = { at: Date.now(), report: null, fromSha: null, error: "", merged: null, running: false };
  try {
    if (target.repo) result.fromSha = (await execFileP("gh", ["api", `repos/${target.repo}/commits/${target.from}`, "--jq", ".sha"], { windowsHide: true, timeout: 60_000 })).stdout.trim();
    const script = path.join(repoDir, "release-readiness", "readiness.mjs");
    const out = (await execFileP(process.execPath, [script, ...(target.arg ? [target.arg] : [])], { windowsHide: true, timeout: 10 * 60_000, maxBuffer: 16 << 20 })).stdout;
    result.report = JSON.parse(out);
    if (target.key === "b-p") await settleBloompubDraft();
  } catch (e) {
    result.error = String(e.stderr || e.message).trim().split("\n").filter(Boolean).pop() || "the check failed";
  }
  result.at = Date.now();
  result.conflict = conflictStill(readiness.get(target.key)?.conflict, result);
  readiness.set(target.key, result);
  note(null, `release readiness of ${target.name}: ${result.error || "checked"}`);
  recompute();
  if (result.error) throw new Error(result.error);
  summarizeStandings(target.key, result);
  return { message: `Checked ${target.name}.` };
}
// Where each "Not in yet" card of a check stands, in one sentence from its latest comments
// (prose.mjs, writeStanding), one card at a time. A card shows "standing" when its sentence came,
// "standingPending" while it waits, and neither when the call failed or prose is off. A newer check
// of the same target stops the old one's calls.
async function summarizeStandings(key, result) {
  if (!config().prose) return;
  const cards = result.report.flatMap(e => e.versionCardsNotWaiting || []);
  for (const c of cards) c.standingPending = true;
  recompute();
  for (const c of cards) {
    if (readiness.get(key) !== result) return;
    try { c.standing = await writeStanding(c); } catch (e) { log(`standing of ${c.id}: ${e.message}`); }
    c.standingPending = false;
    recompute();
  }
}
// The Merge button of a target on the Tools tab: merges the commit of `from` that the last check
// read into `to` on GitHub, by the rule that set the button's enabled state (readiness.mjs,
// mergeOffer), then checks the target again.
async function releaseMerge(target) {
  const result = readiness.get(target.key);
  const offer = mergeOffer(target, result);
  if (!offer?.enabled) throw new Error(offer?.reason ?? `the dashboard offers no merge for ${target.name}; run the check`);
  let merge;
  try {
    merge = await execFileP("gh", ["api", "-X", "POST", `repos/${target.repo}/merges`, "-f", `base=${target.to}`, "-f", `head=${result.fromSha}`, "-f", `commit_message=Merge ${target.from} into ${target.to}`], { windowsHide: true, timeout: 60_000 });
  } catch (e) {
    if (isMergeConflict(e)) mergeConflicted(target, result, false, result.fromSha);
    throw new Error("GitHub did not merge it: " + String(e.stderr || e.message).trim().split("\n")[0]);
  }
  result.merged = { at: Date.now(), sha: result.fromSha };
  note(null, `merged ${target.from} (${result.fromSha.slice(0, 10)}) into ${target.to} of ${target.repo} from the dashboard`);
  recompute();
  checkReadiness(target).catch(() => {});
  if (!target.then) return { message: `Merged ${target.from} into ${target.to}.` };
  // `to` as it is now, just after the merge above, goes on into `then`. GitHub answers a merge with
  // the merge commit, and with nothing when `to` already had the commit.
  const toSha = (merge.stdout.trim() && JSON.parse(merge.stdout).sha) || result.fromSha;
  try {
    await execFileP("gh", ["api", "-X", "POST", `repos/${target.repo}/merges`, "-f", `base=${target.then}`, "-f", `head=${target.to}`, "-f", `commit_message=Merge ${target.to} into ${target.then}`], { windowsHide: true, timeout: 60_000 });
  } catch (e) {
    if (isMergeConflict(e)) mergeConflicted(target, readiness.get(target.key), true, toSha);
    throw new Error(`${target.from} is merged into ${target.to}, but GitHub did not merge ${target.to} into ${target.then}: ` + String(e.stderr || e.message).trim().split("\n")[0]);
  }
  note(null, `merged ${target.to} into ${target.then} of ${target.repo} from the dashboard`);
  return { message: `Merged ${target.from} into ${target.to}, then ${target.to} into ${target.then}.` };
}
// The button that merges `to` into `then` (Bloom Library's release into embed) when the last check
// found commits of `to` that `then` lacks: merges the head of `to` that the check read, by the rule
// that set the button's enabled state (readiness.mjs, followOffer), then checks the target again.
async function followMerge(target) {
  const result = readiness.get(target.key);
  const offer = result && followOffer(target, result);
  if (!offer?.enabled) throw new Error(offer?.reason ?? `${target.name} has nothing of ${target.to} to merge into ${target.then ?? "another branch"}; run the check`);
  const sha = followEntryOf(result).headSha;
  try {
    await execFileP("gh", ["api", "-X", "POST", `repos/${target.repo}/merges`, "-f", `base=${target.then}`, "-f", `head=${sha}`, "-f", `commit_message=Merge ${target.to} into ${target.then}`], { windowsHide: true, timeout: 60_000 });
  } catch (e) {
    if (isMergeConflict(e)) mergeConflicted(target, result, true, sha);
    throw new Error("GitHub did not merge it: " + String(e.stderr || e.message).trim().split("\n")[0]);
  }
  result.followMerged = { at: Date.now(), sha };
  note(null, `merged ${target.to} (${sha.slice(0, 10)}) into ${target.then} of ${target.repo} from the dashboard`);
  recompute();
  checkReadiness(target).catch(() => {});
  return { message: `Merged ${target.to} into ${target.then}.` };
}
// Records on `result` (the check whose merge GitHub refused because the branches conflict) what the
// Merge in Orca button merges (readiness.mjs, conflictOf). A later check keeps it while that merge
// still has commits waiting (conflictStill), so the button stays until the merge goes through.
function mergeConflicted(target, result, follow, head) {
  result.conflict = conflictOf(target, follow, head);
  note(null, `GitHub could not merge ${result.conflict.lower} into ${result.conflict.upper} of ${target.repo}: they conflict`);
  recompute();
}
// The Tools tab's state of a release readiness target: its last check, its Merge buttons, and its
// Merge in Orca button with the run under way or the last run's report.
function readinessState(t) {
  const r = readiness.get(t.key);
  const w = conflictWorktree(ps, t);
  const run = w ? { path: w.path, ...activityOf(norm(w.path)) } : null;
  return { key: t.key, name: t.name, ...r, merge: mergeOffer(t, r), follow: r ? followOffer(t, r) : null,
    conflict: conflictOffer(t, r, run), run, conflictReport: run ? null : releaseMergeReports[t.key] ?? null };
}
/** The clone of a GitHub repo ("BloomBooks/BloomLibrary2") as Orca knows it. */
async function orcaClone(repo) {
  const repoId = await orcaRepoId(repo.toLowerCase());
  const p = (await orca("repo", "list")).repos.find(r => r.id === repoId)?.path;
  if (!p) throw new Error(`Orca has no clone of ${repo}`);
  return { repoId, path: p };
}
// The Merge in Orca button of a target whose merge GitHub refused: in the run's worktree when one is
// there (starting Claude in it when no agent is), otherwise in a new <key>-release-merge-<date>
// worktree made from the branch that would not take the merge, Claude starts on Opus with
// conflictBrief. While a run is under way, the button shows its Claude session instead.
async function startReleaseConflict(target) {
  await readPs();
  const state = readinessState(target);
  if (!state.conflict?.enabled) throw new Error(`GitHub has refused no merge of ${target.name}; press Merge first`);
  if (sources.orca.error) throw new Error("Orca is not answering, so nothing can be started there.");
  const existing = conflictWorktree((await orca("worktree", "list")).worktrees, target);
  const c = readiness.get(target.key)?.conflict;
  let message;
  if (existing && (await agentTerminal(existing.path))) message = await openWorktree(existing.path);
  else if (!c) throw new Error(`the ${target.name} merge's worktree has no Claude, and the dashboard no longer knows what to merge; run the check and press Merge again`);
  else if (existing) {
    await launchClaude(existing.path, conflictBrief(target, c), CONFLICT_MODEL);
    message = "Started Claude on the merge in " + existing.path;
  } else {
    const { repoId, path: clone } = await orcaClone(target.repo);
    await execFileP("git", ["-C", clone, "fetch", "-q", "origin", c.upper, c.lower], { windowsHide: true, timeout: 5 * 60_000 });
    const name = `${conflictRunName(target)}-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}`;
    const r = await orca("worktree", "create", "--repo", "id:" + repoId, "--name", name, "--base-branch", "origin/" + c.upper, "--no-parent", "--activate",
      "--agent", "claude", "--model", CONFLICT_MODEL, "--prompt", conflictBrief(target, c));
    message = "Made " + (r.worktree?.path || name) + ` and started Claude (Opus) on merging ${c.lower} into ${c.upper}`;
  }
  note(null, `${target.name} merge: ${message}`);
  await bringOrcaToFront().catch(e => log("front: " + e.message));
  readPsSoon();
  return { message };
}
// ---- Tools: BloomPUB Viewer release --------------------------------------------------------------
function setBloompub(next, at = Date.now()) {
  bloompub = next ? { ...next, at } : null;
  writeJsonFile(dataFile("bloompub-release.json"), bloompub);
  recompute();
}
function bloompubState() {
  const w = fixWorktree(ps);
  const run = w ? { path: w.path, ...activityOf(norm(w.path)) } : null;
  return { ...releaseView(bloompub, run, viewerBehind(readiness.get("b-p")?.report)), run, fixReport: run ? null : bloompub?.fixReport ?? null };
}
const lastLineOf = e => String(e.stderr || e.stdout || e.message).trim().split("\n").filter(Boolean).pop() || "it failed";
// The Release button: reads master's version and bloom-player, and npm's latest bloom-player, then
// prepares the release in the background (prepareBloompub). Refuses when a release is under way.
async function startBloompubRelease() {
  if (bloompub && !["failed", "published"].includes(bloompub.phase)) throw new Error(`a BloomPUB Viewer release is already ${bloompub.phase}`);
  await readPs();
  if (fixWorktree(ps)) throw new Error("a fix of the release is under way in Orca");
  const { path: clone } = await orcaClone(VIEWER_REPO);
  await execFileP("git", ["-C", clone, "fetch", "-q", "--tags", "origin", "master"], { windowsHide: true, timeout: 5 * 60_000 });
  const { version: fromVersion, player: fromPlayer } = versionsOf((await execFileP("git", ["-C", clone, "show", "origin/master:package.json"], { windowsHide: true })).stdout);
  const res = await fetch("https://registry.npmjs.org/bloom-player", { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`npm answered ${res.status} for bloom-player`);
  const player = (await res.json())["dist-tags"].latest;
  if (player === fromPlayer) throw new Error(`master already has bloom-player ${player}, npm's latest`);
  const version = nextPatch(fromVersion);
  if ((await execFileP("git", ["-C", clone, "ls-remote", "--tags", "origin", `v${version}`], { windowsHide: true, timeout: 60_000 })).stdout.trim()) throw new Error(`the tag v${version} is already on GitHub`);
  setBloompub({ phase: "preparing", version, player, fromVersion, fromPlayer, step: "", error: "", logFile: dataFile("bloompub-release.log") });
  note(null, `BloomPUB Viewer release: preparing v${version} with bloom-player ${player}`);
  prepareBloompub(clone);
  return { message: `Preparing BloomPUB Viewer v${version} with bloom-player ${player}.` };
}
// The preparing step, in a temporary worktree of the clone made from origin/master: the bump, install,
// typecheck and build, then one commit pushed to master and the tag pushed. Every command's output
// goes to the release's log. Any failure leaves the release "failed", which offers Fix in Orca; the
// worktree is removed either way.
async function prepareBloompub(clone) {
  const { version, player, logFile } = bloompub;
  const dir = path.join(os.tmpdir(), `bpv-release-${version}`);
  fs.writeFileSync(logFile, `BloomPUB Viewer v${version} with bloom-player ${player}, ${new Date().toISOString()}\n`);
  // With NoDefaultCurrentDirectoryInExePath set (Claude Code sets it, and a service started from a
  // Claude session inherits it), vp cannot start the pnpm that it installs.
  const env = { ...process.env };
  delete env.NoDefaultCurrentDirectoryInExePath;
  const step = async (name, cmd, args, cwd) => {
    setBloompub({ ...bloompub, step: name });
    fs.appendFileSync(logFile, `\n$ ${cmd} ${args.join(" ")}\n`);
    try {
      const r = await execFileP(cmd, args, { cwd, env, windowsHide: true, timeout: 20 * 60_000, maxBuffer: 64 << 20 });
      fs.appendFileSync(logFile, r.stdout + r.stderr);
    } catch (e) {
      fs.appendFileSync(logFile, `${e.stdout || ""}${e.stderr || ""}\n${e.message}\n`);
      throw new Error(`${name}: ${lastLineOf(e)}`);
    }
  };
  try {
    fs.rmSync(dir, { recursive: true, force: true });
    await step("making a worktree", "git", ["-C", clone, "worktree", "prune"]);
    await step("making a worktree", "git", ["-C", clone, "worktree", "add", "--detach", dir, "origin/master"]);
    const pj = path.join(dir, "package.json");
    fs.writeFileSync(pj, withBump(fs.readFileSync(pj, "utf8"), version, player));
    await step("installing", "vp", ["install"], dir);
    for (const script of checkScripts(fs.readFileSync(pj, "utf8"))) await step(script === "build" ? "building" : "typechecking", "vp", ["run", script], dir);
    await step("committing", "git", ["-C", dir, "add", "package.json", "pnpm-lock.yaml"]);
    await step("committing", "git", ["-C", dir, "commit", "-q", "-m", `Release v${version}: bloom-player ${player}`]);
    await step("pushing master", "git", ["-C", dir, "push", "origin", "HEAD:master"]);
    await step("pushing the tag", "git", ["-C", dir, "tag", `v${version}`]);
    await step("pushing the tag", "git", ["-C", dir, "push", "origin", `v${version}`]);
    setBloompub({ ...bloompub, phase: "building", step: "", tag: `v${version}` });
    note(null, `BloomPUB Viewer release: pushed v${version}; GitHub is building it`);
    watchBloompubBuild();
  } catch (e) {
    setBloompub({ ...bloompub, phase: "failed", error: String(e.message).split("\n")[0] });
    note(null, `BloomPUB Viewer release: preparing v${version} failed: ${bloompub.error}`);
  } finally {
    // git's remove leaves pnpm's node_modules behind ("Directory not empty"), so the folder goes by
    // rmSync and git forgets the worktree by prune.
    try { await execFileP("git", ["-C", clone, "worktree", "remove", "--force", dir], { windowsHide: true, timeout: 120_000 }); } catch {}
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
      await execFileP("git", ["-C", clone, "worktree", "prune"], { windowsHide: true, timeout: 60_000 });
    } catch (e) { log("BloomPUB Viewer release worktree: " + lastLineOf(e)); }
  }
}
// Waits for the tag's GitHub Action, every 30 seconds, and then for its draft release, whose notes it
// writes. A failed read tries again a minute later; a build that fails or takes over 90 minutes
// leaves the release "build-failed".
let watchingBloompub = false;
async function watchBloompubBuild() {
  if (watchingBloompub) return;
  watchingBloompub = true;
  try {
    const until = Date.now() + 90 * 60_000;
    while (bloompub?.phase === "building") {
      if (Date.now() > until) { setBloompub({ ...bloompub, phase: "build-failed", error: "no finished build after 90 minutes" }); break; }
      const run = (await githubGet(`repos/${VIEWER_REPO}/actions/runs?event=push&branch=${encodeURIComponent(bloompub.tag)}&per_page=5`)).workflow_runs?.[0];
      if (run && bloompub.runUrl !== run.html_url) setBloompub({ ...bloompub, runUrl: run.html_url });
      if (run?.status === "completed") {
        if (run.conclusion !== "success") { setBloompub({ ...bloompub, phase: "build-failed", error: `the build ended "${run.conclusion}"` }); break; }
        const release = (await githubGet(`repos/${VIEWER_REPO}/releases?per_page=30`)).find(r => r.tag_name === bloompub.tag);
        if (!release) { setBloompub({ ...bloompub, phase: "build-failed", error: `the build passed but made no release for ${bloompub.tag}` }); break; }
        setBloompub({ ...bloompub, phase: "drafting", releaseId: release.id, releaseUrl: release.html_url });
        await draftBloompubNotes();
        break;
      }
      await new Promise(r => setTimeout(r, 30_000));
    }
  } catch (e) {
    log("BloomPUB Viewer release build watch: " + lastLineOf(e));
    setTimeout(() => watchBloompubBuild(), 60_000);
  } finally {
    watchingBloompub = false;
  }
}
// Writes the draft's notes: a model's summary (prose.mjs, writeReleaseNotes) of the bloom-player commits
// the release takes and the app's own commits since its last release, or, when that fails, a line
// naming the bloom-player version, with the failure shown beside Publish.
async function draftBloompubNotes() {
  const { version, player, fromPlayer, fromVersion, tag } = bloompub;
  const titles = c => c.commits.map(x => x.commit.message.split("\n")[0]).filter(t => !/^Merge (pull request|branch|remote)/.test(t));
  let notes = `- Updated to bloom-player ${player}`, error = "";
  try {
    const playerCommits = titles(await githubGet(`repos/BloomBooks/bloom-player/compare/v${fromPlayer}...v${player}?per_page=250`));
    const appCommits = titles(await githubGet(`repos/${VIEWER_REPO}/compare/v${fromVersion}...${tag}?per_page=250`)).filter(t => !t.startsWith(`Release ${tag}`));
    const lastNotes = (await githubGet(`repos/${VIEWER_REPO}/releases/latest`)).body ?? "";
    notes = await writeReleaseNotes({ version, playerFrom: fromPlayer, playerTo: player, playerCommits, appCommits, lastNotes });
  } catch (e) {
    error = "The notes are only the bloom-player line, because writing them failed: " + lastLineOf(e);
  }
  await execFileP("gh", ["api", "-X", "PATCH", `repos/${VIEWER_REPO}/releases/${bloompub.releaseId}`, "-f", `tag_name=${tag}`, "-f", `body=${notes}`], { windowsHide: true, timeout: 60_000 });
  setBloompub({ ...bloompub, phase: "draft", notes, error });
  note(null, `BloomPUB Viewer release: the ${tag} draft is ready`);
}
// Publish: makes the draft GitHub's latest release, with the notes it has on GitHub now, then checks
// bloom-player again, which reads the Viewer's latest release. The PATCH names the tag, because a
// draft's tag_name can read "untagged-…", and publishing that would make a new tag of that name.
async function publishBloompub() {
  if (bloompub?.phase !== "draft") throw new Error("no BloomPUB Viewer draft is waiting to be published");
  try {
    await execFileP("gh", ["api", "-X", "PATCH", `repos/${VIEWER_REPO}/releases/${bloompub.releaseId}`, "-f", `tag_name=${bloompub.tag}`, "-F", "draft=false", "-f", "make_latest=true"], { windowsHide: true, timeout: 60_000 });
  } catch (e) { throw new Error("GitHub did not publish it: " + lastLineOf(e)); }
  setBloompub({ ...bloompub, phase: "published", error: "" });
  note(null, `BloomPUB Viewer release: published ${bloompub.tag}`);
  checkReadiness(readinessTarget("b-p")).catch(() => {});
  return { message: `Published BloomPUB Viewer ${bloompub.tag}.` };
}
// Marks the waiting draft published when someone has published it on GitHub. Read when the service
// starts and at each bloom-player check.
async function settleBloompubDraft() {
  if (bloompub?.phase !== "draft") return;
  try {
    const release = await githubGet(`repos/${VIEWER_REPO}/releases/${bloompub.releaseId}`);
    const at = draftPublishedAt(bloompub, release);
    if (at === null) return;
    setBloompub({ ...bloompub, phase: "published", error: "" }, at);
    note(null, `BloomPUB Viewer release: ${bloompub.tag} was published on GitHub`);
  } catch (e) { log("BloomPUB Viewer draft: " + lastLineOf(e)); }
}
function dismissBloompub() {
  if (!["failed", "build-failed"].includes(bloompub?.phase)) throw new Error("only a failed release can be dismissed");
  setBloompub(null);
  return { message: "Dismissed the BloomPUB Viewer release." };
}
// Fix in Orca: in the run's worktree when one is there (starting Claude in it when no agent is),
// otherwise in a new bloompub-viewer-release-<date> worktree made from origin/master, Claude starts on
// Opus with fixBrief. While a run is under way, the button shows its Claude session instead.
async function startBloompubFix() {
  await readPs();
  if (sources.orca.error) throw new Error("Orca is not answering, so nothing can be started there.");
  const existing = fixWorktree((await orca("worktree", "list")).worktrees);
  let message;
  if (existing && (await agentTerminal(existing.path))) message = await openWorktree(existing.path);
  else if (bloompub?.phase !== "failed") throw new Error("Fix in Orca is for a release whose preparing failed");
  else if (existing) {
    await launchClaude(existing.path, fixBrief(bloompub), FIX_MODEL);
    message = "Started Claude on the release in " + existing.path;
  } else {
    const { repoId, path: clone } = await orcaClone(VIEWER_REPO);
    await execFileP("git", ["-C", clone, "fetch", "-q", "origin", "master"], { windowsHide: true, timeout: 5 * 60_000 });
    const name = `${FIX_RUN_NAME}-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}`;
    const r = await orca("worktree", "create", "--repo", "id:" + repoId, "--name", name, "--base-branch", "origin/master", "--no-parent", "--activate",
      "--agent", "claude", "--model", FIX_MODEL, "--prompt", fixBrief(bloompub));
    message = "Made " + (r.worktree?.path || name) + ` and started Claude (Opus) on releasing v${bloompub.version}`;
  }
  note(null, "BloomPUB Viewer release: " + message);
  await bringOrcaToFront().catch(e => log("front: " + e.message));
  readPsSoon();
  return { message };
}
// A Fix in Orca run that ends goes on to the build when its tag is on GitHub; otherwise the release
// stays failed, with the run's report.
function finishBloompubFixRun() {
  finishRun(fixWorktree(ps), FIX_DONE_FILE, bloompub?.fixReport, r => { if (bloompub) setBloompub({ ...bloompub, fixReport: r }); }, "BloomPUB Viewer release fix")
    .then(async ended => {
      if (!ended || !bloompub) return;
      const tag = `v${bloompub.version}`;
      const pushed = (await execFileP("git", ["ls-remote", "--tags", `https://github.com/${VIEWER_REPO}.git`, tag], { windowsHide: true, timeout: 60_000 })).stdout.trim();
      if (pushed) { setBloompub({ ...bloompub, phase: "building", tag, error: "" }); watchBloompubBuild(); }
      else setBloompub({ ...bloompub, phase: "failed", error: `the fix in Orca ended without pushing ${tag}; see its report` });
    })
    .catch(e => log("BloomPUB Viewer release fix: " + lastLineOf(e)));
}
// At startup: a release that waits on GitHub goes on waiting; one that was preparing died with the
// old service, at a step its state names, so it is failed and Fix in Orca can finish it.
function resumeBloompub() {
  if (bloompub?.phase === "preparing") setBloompub({ ...bloompub, phase: "failed", error: `the dashboard restarted while ${bloompub.step || "preparing"}; check master and the tag on GitHub` });
  if (bloompub?.phase === "drafting") setBloompub({ ...bloompub, phase: "building" });
  if (bloompub?.phase === "building") watchBloompubBuild();
  settleBloompubDraft();
}
// A conflicted-merge run that ends changes what waits, so the target is checked again.
function finishReleaseMergeRuns() {
  for (const t of READINESS_TARGETS.filter(x => x.repo)) {
    finishRun(conflictWorktree(ps, t), CONFLICT_DONE_FILE, releaseMergeReports[t.key], r => setReleaseMergeReport(t.key, r), `${t.name} merge`)
      .then(ended => { if (ended) checkReadiness(t).catch(() => {}); });
  }
}
/** GETs a GitHub REST path through `gh` and returns its JSON. */
const githubGet = async p => JSON.parse((await execFileP("gh", ["api", p], { windowsHide: true, timeout: 60_000, maxBuffer: 32 << 20 })).stdout);
// The Check button of a harvester on the Tools tab: finds the master or VersionX.Y branch that the
// harvester's branch last took (harvester.mjs, lastSource), reads that branch's head, and lists the
// commits it has that the harvester's branch lacks.
async function checkHarvester(target) {
  if (harvesters.get(target.key)?.running) throw new Error(`the ${target.name} check is already running`);
  harvesters.set(target.key, { ...harvesters.get(target.key), running: true });
  recompute();
  const result = { at: 0, source: null, sourceSha: null, ahead: 0, commits: [], error: "", merged: null, running: false };
  try {
    const history = await githubGet(`repos/${HARVESTER_REPO}/commits?sha=${target.branch}&per_page=100`);
    result.source = lastSource(history.map(c => c.commit.message));
    if (!result.source) throw new Error(`none of the last 100 commits on ${target.branch} merges master or a VersionX.Y branch into a harvester branch, so the branch to merge is unknown`);
    result.sourceSha = (await githubGet(`repos/${HARVESTER_REPO}/commits/${encodeURIComponent(result.source)}`)).sha;
    const compare = await githubGet(`repos/${HARVESTER_REPO}/compare/${target.branch}...${result.sourceSha}?per_page=250`);
    result.ahead = compare.ahead_by;
    result.commits = compare.commits.reverse().map(c => ({ sha: c.sha.slice(0, 10), title: c.commit.message.split("\n")[0], author: c.author?.login ?? c.commit.author.name, date: c.commit.committer.date }));
  } catch (e) {
    result.error = String(e.stderr || e.message).trim().split("\n").filter(Boolean).pop() || "the check failed";
  }
  result.at = Date.now();
  harvesters.set(target.key, result);
  note(null, `harvester check of ${target.branch}: ${result.error || `${result.ahead} commits of ${result.source} wait`}`);
  recompute();
  if (result.error) throw new Error(result.error);
  return { message: `Checked ${target.name}.` };
}
// The Merge button of a harvester on the Tools tab: merges the commit that the last check read into
// the harvester's branch on GitHub, by the rule that set the button's enabled state
// (harvester.mjs, harvesterMergeOffer), then checks again.
async function mergeHarvester(target) {
  const result = harvesters.get(target.key);
  const offer = harvesterMergeOffer(target, result);
  if (!offer?.enabled) throw new Error(offer?.reason ?? `nothing to merge into ${target.branch}; press Check`);
  try {
    await execFileP("gh", ["api", "-X", "POST", `repos/${HARVESTER_REPO}/merges`, "-f", `base=${target.branch}`, "-f", `head=${result.sourceSha}`, "-f", `commit_message=Merge ${result.source} into ${target.branch}`], { windowsHide: true, timeout: 60_000 });
  } catch (e) { throw new Error("GitHub did not merge it: " + String(e.stderr || e.message).trim().split("\n")[0]); }
  result.merged = { at: Date.now(), sha: result.sourceSha };
  note(null, `merged ${result.source} (${result.sourceSha.slice(0, 10)}) into ${target.branch} from the dashboard`);
  recompute();
  checkHarvester(target).catch(() => {});
  return { message: `Merged ${result.source} into ${target.branch}.` };
}
// ---- Tools: Crowdin merge ------------------------------------------------------------------------
// What the Crowdin merge row shows: the last check, the run under way (its worktree and what its
// agent is doing), the report of the last run that ended, and the Start button.
function crowdinState() {
  const w = crowdinWorktree(ps);
  const run = w ? { path: w.path, ...activityOf(norm(w.path)) } : null;
  return { check: crowdin.check, checking: crowdin.checking, run, report: crowdin.report, syncPage: CROWDIN_SYNC_PAGE, start: crowdinStartOffer(crowdin.check, run) };
}
/** BloomDesktop's clone as Orca knows it. */
async function bloomDesktopClone() {
  const repoId = await orcaRepoId("bloombooks/bloomdesktop");
  const p = (await orca("repo", "list")).repos.find(r => r.id === repoId)?.path;
  if (!p) throw new Error("Orca has no clone of BloomBooks/BloomDesktop");
  return { repoId, path: p };
}
// The Check button: the merge-crowdin-translations skill's step 2, read in BloomDesktop's clone
// after fetching master, l10n_master and the two newest VersionX.Y branches, plus Crowdin's pull
// request and when each of those branches last took a batch of translations.
async function checkCrowdin() {
  if (crowdin.checking) throw new Error("the Crowdin check is already running");
  if (crowdinWorktree(ps)) throw new Error("a Crowdin merge is under way; its agent reads l10n_master itself");
  crowdin.checking = true;
  recompute();
  const check = { at: 0, error: "", pr: null, commits: 0, oldest: null, languages: [], strays: { commits: [], files: [] }, lastMerges: [] };
  try {
    const { path: clone } = await bloomDesktopClone();
    const git = async (...a) => (await execFileP("git", ["-C", clone, ...a], { windowsHide: true, timeout: 5 * 60_000, maxBuffer: 64 << 20 })).stdout.trim();
    const heads = (await git("ls-remote", "--heads", "origin", "l10n_master", "Version*")).split("\n").map(l => l.split("refs/heads/")[1]).filter(Boolean);
    const versions = heads.filter(h => /^Version\d+\.\d+$/.test(h)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).slice(-2).reverse();
    const hasL10n = heads.includes("l10n_master");
    await git("fetch", "-q", "origin", "master", ...versions, ...(hasL10n ? ["l10n_master"] : []));
    for (const b of ["master", ...versions]) {
      const date = await git("log", "-1", "--format=%cs", "--grep=Merge all the new translations from Crowdin", "origin/" + b);
      check.lastMerges.push({ branch: b, date: date || null });
    }
    if (hasL10n) {
      const mb = await git("merge-base", "origin/master", "origin/l10n_master");
      check.commits = Number(await git("rev-list", "--count", `${mb}..origin/l10n_master`));
      check.oldest = (await git("log", "--reverse", "--format=%cI", `${mb}..origin/l10n_master`)).split("\n")[0] || null;
      const files = (await git("diff", "--name-only", mb, "origin/l10n_master")).split("\n").filter(Boolean);
      check.languages = languagesOf(files);
      check.strays = { commits: strayCommits((await git("log", "--format=%an | %s", `${mb}..origin/l10n_master`)).split("\n")).slice(0, 20), files: strayFiles(files) };
      const prs = JSON.parse((await execFileP("gh", ["pr", "list", "-R", "BloomBooks/BloomDesktop", "--head", "l10n_master", "--json", "number,url,createdAt"], { windowsHide: true, timeout: 60_000 })).stdout);
      check.pr = prs[0] ?? null;
    }
  } catch (e) {
    check.error = String(e.stderr || e.message).trim().split("\n").filter(Boolean).pop() || "the check failed";
  }
  check.at = Date.now();
  crowdin.check = check;
  crowdin.checking = false;
  note(null, `Crowdin check: ${check.error || `${check.commits} commits on l10n_master`}`);
  recompute();
  if (check.error) throw new Error(check.error);
  return { message: "Checked Crowdin's translations." };
}
// The Start merge button: in the run's worktree when one is there (starting Claude in it when no
// agent is), otherwise in a new CROWDIN_NAME-<date> worktree made from origin/master, Claude starts
// on Opus with the skill's brief (crowdin.mjs, crowdinBrief). While a run is under way, the button
// shows its Claude session instead. A new run needs `paused`: the developer's word that Crowdin's
// sync is paused (the skill's step 1), which the brief passes on.
async function startCrowdin(paused) {
  await readPs();
  const state = crowdinState();
  if (!state.start.enabled) throw new Error(state.start.reason);
  if (!state.run && !paused) throw new Error("pause the sync on Crowdin and tick \"I paused the sync\" first");
  if (sources.orca.error) throw new Error("Orca is not answering, so nothing can be started there.");
  const existing = crowdinWorktree((await orca("worktree", "list")).worktrees);
  let message;
  if (existing && (await agentTerminal(existing.path))) message = await openWorktree(existing.path);
  else if (existing) {
    await launchClaude(existing.path, crowdinBrief(), CROWDIN_MODEL);
    message = "Started Claude on the merge in " + existing.path;
  } else {
    const { repoId, path: clone } = await bloomDesktopClone();
    await execFileP("git", ["-C", clone, "fetch", "-q", "origin", "master"], { windowsHide: true, timeout: 5 * 60_000 });
    const name = `${CROWDIN_NAME}-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}`;
    const r = await orca("worktree", "create", "--repo", "id:" + repoId, "--name", name, "--base-branch", "origin/master", "--no-parent", "--activate",
      "--agent", "claude", "--model", CROWDIN_MODEL, "--prompt", crowdinBrief());
    message = "Made " + (r.worktree?.path || name) + " and started Claude (Opus) on the merge";
  }
  note(null, "Crowdin merge: " + message);
  await bringOrcaToFront().catch(e => log("front: " + e.message));
  readPsSoon();
  return { message };
}
// A Tools run ends when its agent has written its done file (agent-run.mjs) and is no longer
// working: the service keeps the report through `save` and removes the worktree with its branch.
// `prior` is the last report kept; a worktree that Orca would not remove stays until the developer
// removes it, with no retrying. Called from tick().
const finishing = new Set();
async function finishRun(w, doneFile, prior, save, what) {
  if (!w || finishing.has(w.path)) return false;
  if (prior?.worktree === w.path && prior.removeError) return false;
  const file = path.join(w.path, doneFile);
  if (!fs.existsSync(file) || activityOf(norm(w.path)).working) return false;
  finishing.add(w.path);
  let report = null;
  try {
    report = { at: Date.now(), worktree: w.path, ...parseDone(fs.readFileSync(file, "utf8")) };
    save(report);
    note(null, `${what} ${report.status}; removing ${w.path}`);
    await orca("worktree", "rm", "--worktree", "path:" + w.path, "--force", "--delete-branch");
    removedWorktrees.add(norm(w.path));
  } catch (e) {
    if (report) save({ ...report, removeError: String(e.message).split("\n")[0] });
    log(`${what} cleanup: ` + e.message);
  } finally {
    finishing.delete(w.path);
    readPsSoon();
    recompute();
  }
  return true;
}
const finishCrowdinRun = () => finishRun(crowdinWorktree(ps), DONE_FILE, crowdin.report, r => setCrowdinReport({ ...r, resumed: false }), "Crowdin merge");
// A merge-up run that ends changes what waits, so the chain is read again.
function finishMergeUpRuns() {
  for (const step of chain.read?.steps ?? []) {
    finishRun(mergeUpWorktree(ps, step), MERGE_UP_DONE_FILE, chain.reports[step.key], r => setMergeUpReport(step.key, r), `merge of ${step.lower} into ${step.upper}`)
      .then(ended => { if (ended) readChain(); });
  }
}

// ---- Tools: version chain ----------------------------------------------------------------------
// What the version chain section shows: each step's last read, its run under way, its last report,
// and its Merge up button (version-chain.mjs, mergeUpOffer).
function chainState() {
  const steps = chain.read?.steps ?? [];
  return {
    repo: CHAIN_REPO, at: chain.read?.at ?? 0, error: chain.read?.error ?? "", reading: chain.reading,
    steps: steps.map((s, i) => {
      const w = mergeUpWorktree(ps, s);
      const run = w ? { path: w.path, ...activityOf(norm(w.path)) } : null;
      return { ...s, run, report: chain.reports[s.key] ?? null, merge: mergeUpOffer(steps, i, run) };
    }),
  };
}
// Reads the Nightly tab's facts (nightly.mjs). Runs every FULL_MS while a page shows, and on
// Refresh. What could not be read keeps its last good read (keepLastGood).
async function readNightlyNow() {
  if (nightly.reading) return;
  nightly.reading = true;
  recompute();
  let read;
  try { read = await readNightly(); }
  catch (e) { read = { at: Date.now(), errors: [String(e.message).split("\n")[0]], nightlies: [], lines: [] }; }
  nightly.read = keepLastGood(nightly.read, read);
  nightly.reading = false;
  note(null, `nightly read: ${read.errors.length ? read.errors.join("; ") : `${read.lines.length} cards, ${nightlySummary(read).failing.length} of ${read.nightlies.length} nightlies failing`}`);
  recompute();
}
// Reads the chain: the live versions from TeamCity's unpaused Publish configs, then one GitHub
// compare per step for the commits on the lower branch that the upper one lacks. Runs every FULL_MS
// while the page is visible, on Refresh, and after a run ends. It never throws; a failure is the
// read's error.
async function readChain() {
  if (chain.reading) return;
  chain.reading = true;
  const read = { at: 0, error: "", steps: [] };
  try {
    const res = await fetch("https://build.palaso.org/guestAuth/app/rest/buildTypes?locator=affectedProject:(id:Bloom_Publish),paused:false&fields=buildType(id,name,projectId)", { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`TeamCity answered ${res.status}`);
    const versions = liveVersions((await res.json()).buildType ?? []);
    if (!versions.length) throw new Error("TeamCity has no unpaused Beta or Release Publish config, so the live versions are unknown");
    read.steps = await Promise.all(chainSteps(versions).map(async step => {
      try {
        const c = await githubGet(`repos/${CHAIN_REPO}/compare/${step.upper}...${step.lower}?per_page=100`);
        const commits = c.commits.reverse().map(x => ({ sha: x.sha.slice(0, 10), title: x.commit.message.split("\n")[0], author: x.author?.login ?? x.commit.author.name, date: x.commit.committer.date }));
        return { ...step, ahead: c.ahead_by, oldest: commits.at(-1)?.date ?? null, commits, error: "" };
      } catch (e) {
        return { ...step, ahead: 0, oldest: null, commits: [], error: String(e.stderr || e.message).trim().split("\n").filter(Boolean).pop() || "the read failed" };
      }
    }));
  } catch (e) {
    read.error = String(e.message).split("\n")[0];
  }
  read.at = Date.now();
  // A failed read keeps the steps of the last good one, so a run under way stays visible.
  chain.read = read.error && chain.read ? { ...chain.read, at: read.at, error: read.error } : read;
  chain.reading = false;
  note(null, `version chain read: ${read.error || read.steps.map(s => `${s.lower}>${s.upper} ${s.error ? "failed" : s.ahead}`).join(", ")}`);
  recompute();
}
// The Merge up button of a step: in the step's worktree when one is there (starting Claude in it
// when no agent is), otherwise in a new merge-up-<lower>-<upper>-<date> worktree made from
// origin/<upper>, Claude starts on Opus with mergeUpBrief. While a run is under way, the button shows
// its Claude session instead.
async function startMergeUp(key) {
  await readPs();
  const step = chainState().steps.find(s => s.key === key);
  if (!step) throw new Error(`the dashboard does not list the step ${key}; press Refresh`);
  if (!step.merge?.enabled) throw new Error(step.merge?.reason ?? `nothing waits on ${step.lower} for ${step.upper}`);
  if (sources.orca.error) throw new Error("Orca is not answering, so nothing can be started there.");
  const existing = mergeUpWorktree((await orca("worktree", "list")).worktrees, step);
  let message;
  if (existing && (await agentTerminal(existing.path))) message = await openWorktree(existing.path);
  else if (existing) {
    await launchClaude(existing.path, mergeUpBrief(step), CHAIN_MODEL);
    message = "Started Claude on the merge in " + existing.path;
  } else {
    const { repoId, path: clone } = await bloomDesktopClone();
    await execFileP("git", ["-C", clone, "fetch", "-q", "origin", step.upper, step.lower], { windowsHide: true, timeout: 5 * 60_000 });
    const name = `${mergeUpName(step)}-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}`;
    const r = await orca("worktree", "create", "--repo", "id:" + repoId, "--name", name, "--base-branch", "origin/" + step.upper, "--no-parent", "--activate",
      "--agent", "claude", "--model", CHAIN_MODEL, "--prompt", mergeUpBrief(step));
    message = "Made " + (r.worktree?.path || name) + ` and started Claude (Opus) on merging ${step.lower} into ${step.upper}`;
  }
  note(null, "Merge up: " + message);
  await bringOrcaToFront().catch(e => log("front: " + e.message));
  readPsSoon();
  return { message };
}
// Claim: asks GitHub for the developer's own review of a PR that "Review up for grabs" lists, so
// that it leaves everyone else's list and joins the developer's "Yours to review". Unclaim takes
// back a request that the developer made themselves. Either way the lists show the change at once
// (rows.mjs, withClaims), and a full gather follows to read them again.
async function claimReview(action, pr) {
  const claim = action === "claim";
  const lists = reviewLists();
  const line = claim ? lists.upForGrabs?.find(g => g.pr === pr) : lists.reviewRequests?.find(r => r.pr === pr && r.claimed);
  if (!line) throw new Error(`the dashboard does not list ${pr} ${claim ? "under Review up for grabs" : "as a review you claimed"}; press Refresh`);
  if (!dev.github) throw new Error("the developer's GitHub login is not known yet");
  try { await execFileP("gh", ["pr", "edit", pr, claim ? "--add-reviewer" : "--remove-reviewer", dev.github], { windowsHide: true, timeout: 60_000 }); }
  catch (e) { throw new Error("GitHub did not take it: " + String(e.stderr || e.message).trim().split("\n")[0]); }
  note(null, `${claim ? "claimed" : "unclaimed"} the review of ${pr}`);
  claims.set(pr, { pr, claimed: claim, line, at: Date.now() });
  recompute();
  // A gather already running began before GitHub changed, so another one follows it.
  gather(true, true);
  return { message: claim ? "Claimed" : "Unclaimed" };
}

// Merge: merges, with a merge commit as the team lands its PRs, a PR that the developer approved
// and GitHub says can merge now, from its line under "Back with you for review". The line shows
// it merged at once, and a full gather follows to read the card again.
async function mergeApprovedPr(pr) {
  const refusal = mergeRefusal(backLines(), pr);
  if (refusal) throw new Error(refusal);
  const line = backLines().find(f => f.pr === pr);
  try { await execFileP("gh", ["pr", "merge", pr, "--merge"], { windowsHide: true, timeout: 120_000 }); }
  catch (e) { throw new Error("GitHub did not merge it: " + String(e.stderr || e.message).trim().split("\n")[0]); }
  note(null, `merged ${pr}`);
  const now = Date.now();
  carried = [...carried.filter(c => c.line.pr !== pr), { line: { ...line, merged: true, followUp: "merged", readyToMerge: false }, at: now }];
  handled.set(pr, now);
  recompute();
  gather(true, true);
  return { message: "Merged" };
}

// Ready For Testing: moves a card whose last PR the developer merged, from its line under "Merged
// by you", to Ready For Testing, for the testers. The card's lines leave the list at once, and a full gather follows.
async function moveToTesting(card) {
  const answer = await (await callService("youtrack", `/issues/${encodeURIComponent(card)}?fields=customFields(name,value(name))`)).json();
  const state = answer.customFields?.find(f => f.name === "State")?.value?.name ?? "";
  const refusal = readyForTestingRefusal(extras.backForReview, carried, card, state);
  if (refusal) throw new Error(refusal);
  await setCardState(card, "Ready For Testing");
  carried = carried.filter(c => c.line.id !== card);
  if (extras.backForReview) extras = { ...extras, backForReview: extras.backForReview.filter(f => f.id !== card) };
  recompute();
  gather(true, true);
  return { message: `Moved ${card} to Ready For Testing.` };
}

// ---- test builds -------------------------------------------------------------------------------
// A reviewer's test build of a BloomDesktop PR (test-build.mjs): the repo's setup script, then a
// Release build of Bloom, in a terminal tab of the PR's Orca worktree. Each build keeps a status
// file in the data folder's test-builds, which the build's script writes as it goes.
const testBuildDir = dataFile("test-builds");
const viewOf = s => buildView(s, { now: Date.now(), alive });
const testBuildOf = pr => viewOf(readJsonFile(statusFile(testBuildDir, pr), null));
// The page's test builds (rows.mjs, shownBuilds), from runnableLines and the builds' status files.
// The status file of a worktree that is gone is deleted.
let buildingNow = false;
function testBuilds() {
  const runnable = runnableLines(prLists()).map(runTarget).filter(canTest);
  const saved = {};
  let names = [];
  try { names = fs.readdirSync(testBuildDir); } catch {}
  for (const name of names.filter(n => n.endsWith(".json"))) {
    const file = path.join(testBuildDir, name);
    const s = readJsonFile(file, null);
    if (!s?.pr || !s.worktree) continue;
    if (!fs.existsSync(s.worktree)) { try { fs.rmSync(file); } catch {} continue; }
    saved[s.pr] = viewOf(s);
  }
  const out = shownBuilds(runnable, saved);
  buildingNow = Object.values(out).some(b => b.state === "building");
  return out;
}
// The page hears of each step that a build's script records, and of a build whose script has gone.
function watchTestBuilds() {
  watchFolder(testBuildDir, recompute);
  setInterval(() => { if (buildingNow) recompute(); }, 20_000);
}
// The setup command that Orca runs in a new worktree of TEST_REPO, or DEFAULT_SETUP when it has none.
async function setupCommand() {
  const repo = (await orca("repo", "show", "--repo", "id:" + (await orcaRepoId(TEST_REPO)))).repo;
  return String(repo?.hookSettings?.scripts?.setup || "").trim() || DEFAULT_SETUP;
}
// A Bloom button, whose target is a PR or the branch that a merged PR went into (rows.mjs,
// runTarget). While the target's test build runs, it shows the build's terminal tab in Orca.
// Otherwise it brings the target's worktree up to its latest commit on GitHub, making the worktree
// when there is none (prCheckout, branchCheckout), and then runs the build when that is of the code
// that the worktree holds (runsBuild), or starts a build, which runs Bloom once it succeeds. A new
// worktree skips Orca's own run of the setup script, because the build runs that script itself, as
// it must again for each later build. Whenever the worktree could not move up to the latest commit,
// the answer's message says why, and the page shows the message.
async function runOrBuild(target, front) {
  const view = testBuildOf(target);
  if (view?.state === "building") return showTestBuild(view, front);
  const { wt, args, what } = parseBranch(target) ? await branchCheckout(target) : await prCheckout(target, view);
  const exe = path.join(wt.path, BLOOM_EXE);
  const now = view?.state === "ready" && norm(view.worktree) === norm(wt.path) ? await checkoutNow(wt.path).catch(() => ({})) : {};
  if (!runsBuild(view, { ...now, built: fs.existsSync(exe) })) return startTestBuild(target, wt, args, what);
  await startBloom(wt.path, args);
  note(norm(wt.path), `ran the test build of ${target}`);
  return { message: wt.fact ? `Started Bloom, though perhaps not on ${what} latest code. ` + wt.fact : "Started Bloom." };
}
// runOrBuild's worktree for a PR, and the arguments that Bloom runs with: { wt, args, what }, `what`
// naming whose code the worktree holds. When GitHub or Orca cannot be asked about the PR, a build
// that is ready counts as it stands.
async function prCheckout(pr, view) {
  const { line, card } = prTarget(pr, testLine(prLists(), pr), "run");
  let wt;
  try { wt = await ensurePrWorktree({ pr, card, title: line.summary, setup: "skip" }); }
  catch (e) {
    if (view?.state !== "ready") throw e;
    wt = { path: view.worktree, created: false, updated: false, fact: `The PR's latest commit could not be read (${String(e.message).split("\n")[0]}).` };
  }
  // The label in Bloom's arguments goes into Bloom's window title, which tells one PR's Bloom from another's.
  return { wt, args: bloomArgs(pr, card, line.summary), what: "the PR's" };
}
// runOrBuild's worktree for the branch `target` (baseTarget) that a merged PR went into, such as
// master (orca-worktrees.mjs, ensureBranchWorktree), at origin's latest commit, as prCheckout gives it.
async function branchCheckout(target) {
  const { repo, branch } = parseBranch(target);
  prTarget(target, testLine(prLists(), target), "run");
  const wt = await ensureBranchWorktree({ repo, branch, setup: "skip" });
  const { head } = await checkoutNow(wt.path).catch(() => ({}));
  return { wt, args: branchArgs(branch, head), what: branch + "'s" };
}
// The test-pr action: runOrBuild, one click per PR at a time, so that a second click on a PR (from
// another window, say) cannot start a second build in the same worktree before the first has
// written its status file.
const testing = new Set();
async function testPr(pr, front) {
  if (!canTest(pr)) throw new Error("only a PR or branch of BloomDesktop can be built for testing");
  if (testing.has(pr)) throw new Error("an earlier click on this Bloom button is still being handled");
  testing.add(pr);
  try { return await runOrBuild(pr, front); } finally { testing.delete(pr); }
}
// Starts a test build of a PR, or of a branch (baseTarget), in its worktree `wt` (ensurePrWorktree's
// or ensureBranchWorktree's): runs test-build.mjs in a new terminal tab of the worktree, which
// starts Bloom with the arguments `args` once it is built.
// `what` names whose code the worktree holds, as prCheckout gives it.
async function startTestBuild(pr, wt, args, what) {
  const file = statusFile(testBuildDir, pr);
  writeJsonFile(file, { pr, worktree: wt.path, setup: await setupCommand(), run: args, state: "building", step: "starting", startedAt: Date.now() });
  // A path goes into the command bare when it needs no quotes: an Orca CLI that is a .cmd file
  // refuses an argument that has a quote in it (orca-worktrees.mjs, orca). quote is not used here,
  // because it also refuses characters that only such a CLI cannot take.
  const inCommand = p => { const slashed = p.replace(/\\/g, "/"); return /^[\w.:\/@-]+$/.test(slashed) ? slashed : `"${slashed}"`; };
  try {
    // Git Bash, because the setup script is a bash command.
    await orca("terminal", "create", "--worktree", "path:" + wt.path, "--title", TAB_TITLE, "--shell", "git-bash",
      "--command", `node ${inCommand(path.join(serviceDir, "test-build.mjs"))} ${inCommand(file)}`);
  } catch (e) {
    try { fs.rmSync(file); } catch {}
    throw new Error(`could not start the build in a terminal of ${wt.path}: ${e.message}`);
  }
  const before = wt.created ? `Made a worktree for ${parseBranch(pr)?.branch || "the PR"}.` : wt.fact ? `The build is of the worktree as it stands, perhaps not ${what} latest code. ` + wt.fact
    : wt.updated ? `Pulled ${what} latest commits.` : `The worktree already had ${what} latest commit.`;
  note(norm(wt.path), `test build of ${pr} started (${before})`);
  readPsSoon();
  if (wt.created) gather(false);
  recompute();
  return { message: `${before} Started a Release build in its ${TAB_TITLE} tab; Bloom will start when the build succeeds.` };
}
// Shows the terminal tab of a test build that is under way.
async function showTestBuild(view, front) {
  const where = `the ${TAB_TITLE} tab of ${view.worktree}`;
  if (!view.tab) throw new Error(`the build is under way in ${where}, but its script has not said yet which tab that is; try again in a moment`);
  try { await orca("terminal", "switch", "--terminal", view.tab); }
  catch (e) { throw new Error(`the build is under way in ${where}, but Orca could not show that tab: ${String(e.message).split("\n")[0]}`); }
  if (front) await bringOrcaToFront().catch(e => log("front: " + e.message));
  return { message: `Showing the build's output in ${where}.` };
}
// The worktree of a resolved card that the page lists at `p`, or an error.
function staleAt(p) {
  const w = extras.staleWorktrees?.find(s => norm(s.path) === norm(String(p || "")));
  if (!w) throw new Error("the dashboard does not list " + p + " as the worktree of a resolved card; press Refresh");
  return w;
}
async function removeStaleWorktree({ path: p, confirmed = [] }) {
  const w = staleAt(p);
  let dirty;
  try { dirty = (await execFileP("git", ["-C", w.path, "status", "--porcelain"], { windowsHide: true })).stdout.split("\n").filter(Boolean).length; }
  catch (e) { throw new Error("could not read git status in " + w.path + ": " + String(e.message).split("\n")[0]); }
  await readPs();
  const { working, asking } = activityOf(norm(w.path));
  const fresh = unconfirmed({ dirty, agents: { working, waiting: asking } }, Array.isArray(confirmed) ? confirmed.map(String) : []);
  if (fresh.length) {
    const what = { uncommitted: `${dirty} uncommitted file${dirty === 1 ? "" : "s"}`, agent: "a Claude session at work" };
    throw new Error(`${w.path} now has ${fresh.map(k => what[k]).join(" and ")}; nothing was removed. Press Refresh and look again`);
  }
  await orca("worktree", "rm", "--worktree", "path:" + w.path, "--delete-branch", ...(dirty ? ["--force"] : []));
  removedWorktrees.add(norm(w.path));
  log(`removed ${w.path} (${w.card}, resolved)`);
  recompute();
  return {};
}

// ---- the timer ---------------------------------------------------------------------------------
// One in-process timer decides what is due. It starts a process only for a read that is due.
const due = { core: 0, full: 0, git: 0, ps: 0, liveness: 0 };
const reviewDue = new Map();   // "kind pr" -> when it was last asked for
function dueAll() { reviewDue.clear(); due.git = 0; }
function tick() {
  const now = Date.now();
  if (now - due.liveness >= LIVENESS_MS) { due.liveness = now; runsChanged(null, checkLiveness(runs, alive)); exitWhenOrcaIsGone(); }
  const looking = visible();
  if (looking && !wasVisible) { due.ps = 0; due.git = 0; reviewDue.clear(); }
  wasVisible = looking;
  finishCrowdinRun();
  finishMergeUpRuns();
  finishReleaseMergeRuns();
  finishBloompubFixRun();
  // Launches and open runs need Orca's word even when nobody looks, but only as a slow check.
  const psEvery = workerConnected() ? PS_CHECK_MS : looking ? PS_POLL_MS : PS_CHECK_MS;
  if ((looking || runs.runs.some(isOpen)) && now - due.ps >= psEvery) { due.ps = now; readPs(); }
  if (!looking) return;
  if (now - (chain.read?.at || 0) >= FULL_MS) readChain();
  if (now - (nightly.read?.at || 0) >= FULL_MS) readNightlyNow();
  if (now - (sources.gather.fullAt || extras.at || 0) >= FULL_MS && !gathering) gather(true);
  else if (now - sources.gather.at >= CORE_MS && !gathering) gather(false);
  if (now - due.git >= GIT_MS) { due.git = now; for (const r of [...rowsNow, ...inReviewNow]) if (r.key) refreshGit(r.key); for (const k of viewKeys) refreshGit(k); }
  for (const r of [...rowsNow, ...inReviewNow]) {
    if (!r.pr) continue;
    const ask = (kind, every) => { const k = kind + " " + r.pr; if (now - (reviewDue.get(k) || 0) >= every) { reviewDue.set(k, now); wantReview(kind, r.pr); } };
    const near = ["review", "handoff-ready", "comments", "comments-running", "peer-review"].includes(r.state) || r.ytState === "Has Comments";
    ask("comments", near ? REVIEW_MS : REVIEW_SLOW_MS);
    // The marks are read for every row with a PR, since the review step shows their count in every state.
    ask("review", ["review", "handoff-ready"].includes(r.state) ? REVIEW_MS : REVIEW_SLOW_MS);
  }
  scheduleProse();
}

// ---- HTTP --------------------------------------------------------------------------------------
function send(res, codeNumber, body, type = "application/json") {
  res.writeHead(codeNumber, { "content-type": type + "; charset=utf-8", "cache-control": "no-store" });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}
function readBody(req, limit = 4 << 20) {
  return new Promise(resolve => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", c => { body += c; if (body.length > limit) req.destroy(); });
    req.on("end", () => resolve(body));
    req.on("error", () => resolve(""));
  });
}
const json = text => { try { return JSON.parse(text || "{}"); } catch { return {}; } };
function page(file = "board.html") {
  const html = fs.readFileSync(path.join(dashboardDir, "page", file), "utf8");
  return html.replace(/<head[^>]*>/i, m => m + headScript(TOKEN, assets));
}
// A request from one of the service's own pages carries the token that the page was served with.
// What the rail shows of the plan's week beside My Worker. A service that has not read the plan's
// usage yet (it just started, or it is a trial copy, which reads nothing by itself) reads the worker's
// state once, as the My Worker page does when it opens.
async function weekSoFar() {
  if (!workerLeftNow()) await workerState().catch(() => {});
  return workerLeftNow();
}
const fromPage = req => req.headers["x-dashboard-token"] === TOKEN && (!req.headers.origin || req.headers.origin === ORIGIN);
const STATIC = { ".css": "text/css", ".js": "text/javascript", ".png": "image/png", ".svg": "image/svg+xml" };

// The newest hook payloads, cut short, for GET /hooks: what a session really sent.
const hookTrace = [];
function onHook(p, pid) {
  // The service's own headless calls (prose.mjs) are sessions too; they are not the developer's work.
  if (p.cwd && norm(p.cwd).startsWith(norm(llmDir()))) return;
  recordHook(p);
  sources.hooks = { at: Date.now(), count: sources.hooks.count + 1 };
  const worktree = worktreeOf(p.cwd || "");
  hookTrace.push({ at: Date.now(), pid, worktree, ...Object.fromEntries(Object.entries(p).map(([k, v]) => [k, typeof v === "string" ? v.slice(0, 160) : k === "tool_response" ? "…" : v])) });
  if (hookTrace.length > 80) hookTrace.shift();
  runsChanged(worktree, applyHook(runs, p, { worktree, pid }));
  saveRunsSoon();
  const e = p.hook_event_name;
  if (worktree && (e === "Stop" || e === "PostToolUse" || e === "SessionEnd")) refreshGit(worktree);
  // Orca's plugin pushes agent changes; with no plugin connected, a hook is the next best prompt to look.
  if (!workerConnected() && ["UserPromptSubmit", "Stop", "Notification", "SessionEnd", "SessionStart"].includes(e)) readPsSoon();
  if (e === "Stop" && worktree) { const r = rowOfPath(worktree); if (r?.pr) { reviewDue.delete("comments " + r.pr); } }
  recompute();
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, ORIGIN);
  const pathname = url.pathname;
  const keyed = req.headers["x-bloom-key"] === KEY;
  try {
    if (req.method === "GET") {
      if (pathname === "/" || pathname === "/index.html") return send(res, 200, page(), "text/html");
      if (pathname === "/status") return send(res, 200, { dashboardService: true, ...status() });
      if (pathname === "/events") {
        const id = url.searchParams.get("id") || crypto.randomUUID();
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
        streams.set(id, { res, visible: url.searchParams.get("visible") !== "0", at: Date.now() });
        req.on("close", () => { streams.delete(id); });
        res.write(`event: state\ndata: ${JSON.stringify({ version, ...(stateNow ?? buildState()) })}\n\n`);
        tick();
        return;
      }
      if (pathname === "/hooks") return keyed ? send(res, 200, hookTrace) : send(res, 403, { ok: false });
      if (pathname === "/greenhouse") return send(res, 200, page("greenhouse.html"), "text/html");
      if (pathname === "/greenhouse-worker/gate") return keyed ? send(res, 200, await workerGateNow()) : send(res, 403, { ok: false });
      if (pathname === "/greenhouse-needs") return fromPage(req) ? send(res, 200, { ...(await readNeeds()), workerLeft: await weekSoFar() }) : send(res, 403, { ok: false, error: "forbidden" });
      if (pathname === "/greenhouse-worker/state") return keyed || fromPage(req) ? send(res, 200, await workerState()) : send(res, 403, { ok: false, error: "forbidden" });
      if (pathname === "/state" || pathname === "/worktree") {
        if (!keyed) return send(res, 403, { ok: false, error: "forbidden" });
        sources.worker.at = Date.now();
        orcaPid = Number(url.searchParams.get("orca")) || orcaPid;
        if (url.searchParams.get("panel") === "1") panelSeenAt = Date.now();
        const since = Number(url.searchParams.get("since") ?? -1);
        if (pathname === "/state" && since === version) {
          await new Promise(resolve => { const give = () => { clearTimeout(t); waitingForState.delete(give); resolve(); }; const t = setTimeout(give, 25_000); waitingForState.add(give); req.on("close", give); });
          sources.worker.at = Date.now();
        }
        const state = stateNow ?? buildState();
        if (pathname === "/state") return send(res, 200, { version, ...state });
        const key = worktreeOf(url.searchParams.get("path") || "") ?? norm(url.searchParams.get("path") || "");
        // A worktree that a sequence's row shows through its boxes, or the original branch's, shows that row.
        const all = [...state.rows, ...state.inReview];
        const row = all.find(r => r.key === key)
          ?? all.find(r => r.sequence && (r.sequence.original?.key === key || Object.values(r.sequence.views).some(v => v.key === key))) ?? null;
        // A row's worktree is kept current by its file watch and the timer. Any other worktree is
        // read here, when the panel asks and the last read is older than PANEL_GIT_MS.
        if (!gits.has(key) || (!row && Date.now() - gits.get(key).at >= PANEL_GIT_MS)) await refreshGit(key);
        return send(res, 200, { version, service: state.service, row, git: gits.get(key)?.value ?? null, gitError: gits.get(key)?.error || "", activity: activityOf(key), deciders: state.deciders.filter(d => d.worktree === key) });
      }
      // A chart on the Charts tab reads its data when the tab first shows, and again on "Refresh Charts".
      const chart = pathname.match(/^\/charts\/([a-z-]+)$/);
      if (chart && Object.hasOwn(CHARTS, chart[1])) {
        if (!fromPage(req)) return send(res, 403, { ok: false, error: "forbidden" });
        try { return send(res, 200, await CHARTS[chart[1]]()); }
        catch (e) { return send(res, 502, { ok: false, error: String(e.message).split("\n")[0] }); }
      }
      const decide = pathname.match(/^\/decide\/([a-f0-9]+)$/);
      if (decide) { const html = deciderPage(decide[1]); return html ? send(res, 200, html, "text/html") : send(res, 404, "This decider is gone: it was answered, or its session ended.", "text/plain"); }
      const wait = pathname.match(/^\/decider\/([a-f0-9]+)\/wait$/);
      if (wait) {
        if (!keyed) return send(res, 403, { ok: false });
        try { const answers = await waitForAnswers(wait[1], 50_000); if (answers != null) recompute(); return send(res, 200, { answered: answers != null, answers }); }
        catch (e) { return send(res, 404, { ok: false, error: e.message }); }
      }
      const ext = path.extname(pathname);
      const file = path.join(dashboardDir, "page", pathname.slice(1));
      if (STATIC[ext] && !pathname.includes("..") && /^\/(row\.js|charts\.js|vendor\/chart\.umd\.min\.js|dashboard\.css|icons\/icon-\d+\.png|icons\/greenhouse-status\.(png|svg)|icons\/greenhouse-worker\.svg)$/.test(pathname) && fs.existsSync(file)) {
        res.writeHead(200, { "content-type": STATIC[ext], "cache-control": "no-store" });
        return res.end(fs.readFileSync(file));
      }
      return send(res, 404, { ok: false });
    }
    if (req.method !== "POST") return send(res, 404, { ok: false });

    // A form's Send: the id in its address is its own secret.
    const answers = pathname.match(/^\/decide\/([a-f0-9]+)\/answers$/);
    if (answers) {
      const body = await readBody(req, 1 << 20);
      const outcome = answerDecider(answers[1], body);
      if (outcome === "answered") { note(null, "a decider was answered"); recompute(); }
      // 409 tells the page that the session has the form's first answers, and these went nowhere.
      return send(res, { answered: 200, "already answered": 409 }[outcome] ?? 404, { ok: outcome === "answered", outcome });
    }
    // A chat's watcher delivered the answers of its decider, or stopped waiting for them.
    const done = pathname.match(/^\/decider\/([a-f0-9]+)\/done$/);
    if (done) {
      if (!keyed) return send(res, 403, { ok: false, error: "forbidden" });
      const b = json(await readBody(req, 1000));
      const d = getDecider(done[1]);
      const ok = endDecider(done[1]);
      if (ok) { note(d.worktree, `decider "${d.name}" ${b.delivered ? "was answered in its chat" : "no longer waits: its watcher ended"}`); recompute(); }
      return send(res, ok ? 200 : 404, { ok });
    }

    // From local programs, which can read service.key; a web page cannot send the header.
    if (["/hook", "/tell", "/orca", "/decider"].includes(pathname)) {
      if (!keyed) return send(res, 403, { ok: false, error: "forbidden" });
      const b = json(await readBody(req));
      if (pathname === "/hook") { send(res, 200, {}); onHook(b.payload ?? b, b.pid ?? null); return; }
      if (pathname === "/orca") {
        sources.worker.at = Date.now();
        if (b.panelOpen) panelSeenAt = Date.now();
        if (b.event) readPsSoon();
        return send(res, 200, { ok: true });
      }
      if (pathname === "/decider") {
        const worktree = worktreeOf(b.cwd || "");
        let d;
        try { d = addDecider({ name: b.name, topic: b.topic, html: b.html, session: b.session || null, worktree, chat: b.chat || null }); }
        catch (e) { return send(res, 400, { ok: false, error: e.message }); }
        note(worktree, `decider "${b.name}" is waiting for answers${d.path ? "" : " in a chat"}`);
        recompute();
        return send(res, 200, { ok: true, id: d.id, url: d.path ? ORIGIN + d.path : null });
      }
      // /tell: a skill's script says that something changed.
      if (b.kind === "progress") readProgressRecords();
      else if (b.kind === "card-changed" || b.kind === "pr-changed" || b.kind === "refresh") { sources.gather.at = 0; if (visible()) gather(false); }
      else if (b.kind === "show") return send(res, 200, { ok: true, how: await showWindow() });
      else if (b.kind === "board") { remote = null; extras = {}; cacheDirty = true; gather(true); }
      return send(res, 200, { ok: true });
    }

    if (pathname === "/presence") {
      const b = json(await readBody(req, 1000));
      const c = streams.get(String(b.id || ""));
      if (c) { c.visible = !!b.visible; c.at = Date.now(); }
      // The developer came back to the window, perhaps from reviewing in the browser.
      if (b.focus) dueAll();
      tick();
      return send(res, 200, { ok: true });
    }
    if (pathname === "/greenhouse-worker/settings") {
      if (!keyed && !fromPage(req)) return send(res, 403, { ok: false, error: "forbidden" });
      await saveSettings(json(await readBody(req, 1e5)));
      return send(res, 200, { ok: true, ...(await workerState({ read: false })) });
    }
    if (pathname === "/greenhouse-worker/developer-settings") {
      if (!keyed && !fromPage(req)) return send(res, 403, { ok: false, error: "forbidden" });
      try { await saveDeveloperSettings(json(await readBody(req, 1000))); }
      catch (e) { return send(res, 200, { ok: false, error: String(e.message).split("\n")[0], ...(await workerState({ read: false })) }); }
      return send(res, 200, { ok: true, ...(await workerState({ read: false })) });
    }
    if (pathname === "/greenhouse-needs/change") {
      if (!fromPage(req)) return send(res, 403, { ok: false, error: "forbidden" });
      return send(res, 200, await passChange(json(await readBody(req, 1e6))));
    }
    if (pathname === "/action") {
      // The page's own token, or the key when the Orca plugin relays a panel's button.
      if (!keyed && !fromPage(req)) return send(res, 403, { ok: false, error: "forbidden" });
      const body = await readBody(req, 1e5);
      log("action " + body.slice(0, 300));
      const refusal = trialRefusal(String(json(body).action || ""));
      if (refusal) return send(res, 200, { ok: false, error: refusal });
      try { return send(res, 200, { ok: true, ...((await act(json(body))) || {}) }); }
      catch (e) { log("action failed: " + e.message); return send(res, 200, { ok: false, error: String(e.message).split("\n")[0] }); }
    }
    return send(res, 404, { ok: false });
  } catch (e) {
    log(`error on ${pathname}: ${e.stack || e.message}`);
    if (!res.headersSent) send(res, 500, { ok: false, error: e.message });
  }
});

// ---- starting and stopping ---------------------------------------------------------------------
// The port is the lock: a second service finds it taken and exits, unless it was told to wait for
// the one it replaces.
const waitUntil = Date.now() + Number(arg("--wait") ?? 0);
server.on("error", e => {
  if (e.code === "EADDRINUSE" && Date.now() < waitUntil) return void setTimeout(() => server.listen(PORT, "127.0.0.1"), 300);
  if (e.code === "EADDRINUSE") { console.log(`ALREADY_RUNNING on ${ORIGIN}`); process.exit(0); }
  console.log("SERVICE_ERROR " + e.message);
  log("could not listen: " + e.message);
  process.exit(1);
});
server.on("listening", () => {
  writeJsonFile(dataFile("service.json"), { pid: process.pid, port: PORT, startedAt, dir: repoDir });
  log(`listening on ${ORIGIN}, pid ${process.pid}, code in ${repoDir}${TRIAL ? ", a trial copy" : ""}`);
  console.log(`DASHBOARD_SERVICE ${ORIGIN}/`);
  readCode();
  watchCode();
  watchProgress();
  watchTestBuilds();
  readProgressRecords();
  readPs();
  startRecording();
  for (const key of new Set(runs.runs.filter(r => r.skill === "preflight").map(r => r.worktree))) if (key) refreshGit(key);
  resumeBloompub();
  setInterval(tick, 5000);
  // Windows kills the watcher of the chats' deciders when it shuts down, while questions wait.
  if (!TRIAL) setInterval(() => ensureWatcher(), 5000);
  setInterval(saveCache, 30_000);
  if (!args.includes("--no-window") && args.includes("--show")) showWindow().catch(e => log("window: " + e.message));
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, stop);
process.on("uncaughtException", e => { log("uncaught: " + (e.stack || e.message)); });
process.on("unhandledRejection", e => { log("unhandled rejection: " + (e?.stack || e)); });
server.listen(PORT, "127.0.0.1");
