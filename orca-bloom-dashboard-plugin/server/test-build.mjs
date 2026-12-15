// A reviewer's test build of a BloomDesktop PR, or of the branch that a merged PR went into: the
// repo's setup script, then a Release build of Bloom, in the PR's (or the branch's) Orca worktree. The service starts this file as a script in a terminal tab of
// that worktree (service.mjs, startTestBuild), so the tab shows the output and the build goes on
// when the service restarts. The script keeps what it has reached in a status file, which the
// service reads to draw the PR's Bloom button (buildView).
//
//   node test-build.mjs <status file>
//
// The status file: { pr, worktree, setup, run, state: "building" | "ready" | "failed", step,
// reason, commit, changes, pid, tab, startedAt, endedAt }. The service writes pr, worktree, setup
// (the setup command), run (the arguments that Bloom starts with once it is built, bloomArgs), state "building", step "starting" and startedAt before it starts
// the script. `commit` and `changes` are the worktree's checkoutNow (git.mjs) when the build
// began, and `tab` is the Orca handle of the script's terminal. `pr` is the build's target, a PR's URL
// or a branch's (baseTarget).
import fs from "node:fs";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { isMain } from "../../is-main.mjs";
import { branchKey, parsePr, parseBranch } from "../../orca-worktrees.mjs";
import { checkoutNow, unchanged } from "./git.mjs";
import { writeJsonFile } from "./env.mjs";

// The only repo whose PRs get a test build ("owner/name", lower case, as parsePr gives it).
export const TEST_REPO = "bloombooks/bloomdesktop";
// The Release build of Bloom, from the worktree's root.
export const BLOOM_EXE = "output/Release/AnyCPU/Bloom.exe";
// The setup command when Orca has none for the repo.
export const DEFAULT_SETUP = "bash ./init.sh";
// The title of the terminal tab that the build runs in.
export const TAB_TITLE = "Test build";
// A build whose script has not started within this long of being asked for has failed.
export const START_MS = 2 * 60_000;

/** Whether a target (a PR's GitHub URL, or a branch's from baseTarget) can have a test build: one of TEST_REPO. */
export const canTest = target => (parsePr(target) || parseBranch(target))?.repo === TEST_REPO;

/** The status file of a target's test build (a PR, or a branch from baseTarget) in the folder `dir`. */
export function statusFile(dir, target) {
  const p = parsePr(target), b = parseBranch(target);
  if (!p && !b) throw new Error("not a GitHub PR or branch: " + target);
  return p ? path.join(dir, `${p.repo.replace("/", "-")}-${p.number}.json`)
    : path.join(dir, `${b.repo.replace("/", "-")}-branch-${branchKey(b.branch)}.json`);
}

/**
 * What Bloom's window title says after "Bloom" when a PR's test build runs (Bloom's --label
 * argument): the card that the PR names, when it names one, the PR's number, and the summary that
 * the dashboard shows for the PR, when it has one, as in "BL-17226 PR 9017: Save a page while its
 * Motion preview plays".
 */
export const bloomLabel = (pr, card, summary) => {
  const label = [card, "PR " + parsePr(pr).number].filter(Boolean).join(" ");
  // The dashboard's summary of a PR can start with its card, which the label already names.
  let text = String(summary || "").trim();
  if (card && text.startsWith(card)) text = text.slice(card.length).replace(/^[\s:–-]+/, "");
  return text ? `${label}: ${text}` : label;
};
/**
 * What Bloom's window title says after "Bloom" when the test build of a branch runs (branchArgs):
 * the branch and its commit, as in "master at 1a2b3c4".
 */
export const branchLabel = (branch, commit) => `${branch} at ${String(commit || "").slice(0, 7)}`;
/** The arguments that a branch's test build of Bloom runs with, as bloomArgs gives them for a PR's. */
export const branchArgs = (branch, commit) => ["--label", branchLabel(branch, commit), "--automation"];

/**
 * The arguments that a PR's test build of Bloom runs with: its --label (bloomLabel), and
 * --automation, which lets it start while another Bloom runs. Without --automation, Bloom quits
 * when another Bloom holds its single-instance token. Bloom has had both arguments since March 2026.
 */
export const bloomArgs = (pr, card, summary) => ["--label", bloomLabel(pr, card, summary), "--automation"];

/**
 * What the page shows for a status file's content, or null when there is none:
 * { state, step, reason, commit, changes, worktree, tab, startedAt, endedAt }. A build that the
 * file says is running has failed when its script's process is gone (`alive(pid)` is false), or
 * when no script wrote its pid within START_MS.
 */
export function buildView(status, { now, alive }) {
  if (!status?.pr || !status.worktree) return null;
  const view = { state: status.state, step: status.step || "", reason: status.reason || "", commit: status.commit || "", changes: status.changes || "", worktree: status.worktree, tab: status.tab || "", startedAt: status.startedAt || 0, endedAt: status.endedAt || 0 };
  if (status.state !== "building") return view;
  if (status.pid) return alive(status.pid) ? view : { ...view, state: "failed", reason: `its ${TAB_TITLE} tab closed before the build finished` };
  return now - view.startedAt < START_MS ? view : { ...view, state: "failed", reason: `the build never started in the ${TAB_TITLE} tab` };
}

/**
 * Whether a click on a PR's Bloom button runs the PR's build, where otherwise it starts one: the
 * build is ready, its Bloom.exe is there (`built`), and it is of the code that the worktree holds
 * now, `head` and `changes` being the worktree's checkoutNow (git.mjs).
 */
export const runsBuild = (view, { head, changes, built }) =>
  view?.state === "ready" && !!built && unchanged({ head: view.commit, changes: view.changes }, { head, changes });

/**
 * The environment that a test build of Bloom starts with: `env` (the process's own), with
 * FEEDBACK=off, which keeps a reviewer's test run out of Bloom's analytics, as Bloom's own go.sh
 * does, and without BLOOM_AUTOMATION_MONITOR. A developer sets that variable to keep the windows of
 * e2e runs out of sight ("0" or "headless" puts them off every monitor), and Bloom obeys it in any
 * run with --automation, which bloomArgs passes; but the reviewer means to look at a test build.
 */
export function bloomEnv(env) {
  const out = { ...env, FEEDBACK: "off" };
  // Windows environment names ignore case, so a copy in any case would still reach Bloom.
  for (const name of Object.keys(out)) if (name.toUpperCase() === "BLOOM_AUTOMATION_MONITOR") delete out[name];
  return out;
}

/**
 * Starts BLOOM_EXE of the worktree `wt` with the arguments `args` and the environment bloomEnv
 * gives, apart from the process that starts it, so that Bloom stays open when that process ends.
 * Resolves once Bloom has started.
 */
export function startBloom(wt, args) {
  const exe = path.join(wt, BLOOM_EXE);
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { cwd: path.dirname(exe), detached: true, stdio: "ignore", env: bloomEnv(process.env) });
    child.once("error", e => reject(new Error("could not start Bloom: " + e.message)));
    child.once("spawn", () => { child.unref(); resolve(); });
  });
}

/**
 * Runs the build that `status` describes, recording each step through `write(changes)`, and then,
 * when the build succeeded and the worktree still holds the code it built, starts Bloom with the
 * arguments in `status.run`. Returns the last changes written: state "ready", or state "failed"
 * with the step and the reason. A build ready while the worktree holds other code has `notStarted`,
 * which says so; a Bloom that fails to start leaves the build ready, and `launchError` says why.
 *   run(command, args)  runs a program in the worktree and resolves to its exit code
 *   bloomRunning()      whether the worktree's Release build of Bloom is running, which locks its files
 *   checkout()          resolves to the worktree's checkoutNow, { head, changes }
 *   built()             whether BLOOM_EXE is there
 *   launch(args)        starts the built Bloom with `args` (startBloom)
 */
export async function runBuild(status, { run, write, bloomRunning, checkout, built, launch, now = Date.now }) {
  const fail = (step, reason) => { const c = { state: "failed", step, reason, endedAt: now() }; write(c); return c; };
  if (bloomRunning()) return fail("starting", "the Release build of Bloom from this worktree is running; close it and build again");
  const { head, changes } = await checkout();
  write({ step: "setup", commit: head, changes });
  const setup = await run("bash", ["-c", status.setup]);
  if (setup !== 0) return fail("setup", `the setup script (${status.setup}) exited with code ${setup}`);
  write({ step: "build" });
  const build = await run("dotnet", ["build", "src/BloomExe/BloomExe.csproj", "-c", "Release"]);
  if (build !== 0) return fail("build", `dotnet build exited with code ${build}`);
  if (!built()) return fail("build", `the build left no ${BLOOM_EXE}`);
  const done = { state: "ready", step: "", reason: "", endedAt: now() };
  write(done);
  // The worktree can change during a build of several minutes; then the build is not of its code.
  if (!unchanged({ head, changes }, await checkout())) return { ...done, notStarted: "the worktree's code changed during the build, so Bloom was not started; its Bloom button will build it again" };
  try { await launch(status.run); return done; }
  catch (e) { return { ...done, launchError: e.message }; }
}

if (isMain(import.meta.url)) {
  const file = process.argv[2];
  const status = JSON.parse(fs.readFileSync(file, "utf8"));
  const wt = status.worktree;
  const exe = path.join(wt, BLOOM_EXE);
  const write = changes => writeJsonFile(file, Object.assign(status, changes));
  write({ pid: process.pid, tab: process.env.ORCA_TERMINAL_HANDLE || "", setup: status.setup || DEFAULT_SETUP });
  const say = text => console.log(`\n[test build] ${text}`);
  const result = await runBuild(status, {
    write: changes => { if (changes.step) say(changes.step === "setup" ? `running the setup script: ${status.setup}` : "making the Release build of Bloom"); write(changes); },
    run: (command, args) => new Promise(resolve => {
      const child = spawn(command, args, { cwd: wt, stdio: "inherit" });
      child.on("error", e => { console.error(`could not start ${command}: ${e.message}`); resolve(-1); });
      child.on("exit", code => resolve(code ?? -1));
    }),
    bloomRunning: () => {
      try {
        const out = execFileSync("powershell.exe", ["-NoProfile", "-Command", "(Get-Process Bloom -ErrorAction SilentlyContinue).Path"], { encoding: "utf8", windowsHide: true });
        return out.split(/\r?\n/).some(p => p.trim() && path.resolve(p.trim()).toLowerCase() === path.resolve(exe).toLowerCase());
      } catch { return false; }
    },
    checkout: () => checkoutNow(wt),
    built: () => fs.existsSync(exe),
    launch: args => startBloom(wt, args),
  });
  const runs = `The Bloom button on the dashboard runs ${exe}`;
  say(result.state !== "ready" ? `FAILED at ${result.step}: ${result.reason}`
    : result.notStarted ? `Bloom is built, but ${result.notStarted}.`
    : result.launchError ? `Bloom is built, but ${result.launchError}. ${runs}` : `Bloom is built and started. ${runs}`);
  process.exit(result.state === "ready" ? 0 : 1);
}
