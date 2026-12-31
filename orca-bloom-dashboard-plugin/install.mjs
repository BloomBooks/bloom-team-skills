#!/usr/bin/env node
// Sets up the dashboard service on this machine, from this checkout. Safe to run again: each step
// replaces what an earlier run made.
//
//   node install.mjs               1. Claude Code hooks that tell the service what each session is
//                                     doing (HOOKS below): in ~/.claude/settings.json, or, on a
//                                     machine set up as Greenhouse only (../machine-setup.mjs),
//                                     only in the Greenhouse Worker's folder
//                                  2. the service itself, started now when Orca runs (replacing
//                                     one that runs from another checkout)
//                                  3. the Bloom plugin loaded into Orca (orca-plugins.mjs),
//                                     which starts the service whenever Orca runs
//   node install.mjs --approve     the same, and approves the access the Orca plugin asks for
//   node install.mjs --no-plugin   steps 1 and 2 only
//   node install.mjs --uninstall   removes the hooks, takes the plugin out of Orca and stops the
//                                  service, and records that it did, so that the automatic runs
//                                  below leave the dashboard out until a developer runs
//                                  install.mjs again without --unless-uninstalled
//   --unless-uninstalled           with any of the above but --uninstall: nothing at all after
//                                  --uninstall. update-team-skills and its daily auto-update pass
//                                  it; orca-plugins.mjs checks the record itself.
//
// update-team-skills and its daily auto-update run this, so a pull that changes any of it takes
// effect without the developer doing anything.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ORIGIN, dataDir, dataFile, serviceKey, readJsonFile } from "./server/env.mjs";
import { isMain } from "../is-main.mjs";
import { readSetup, writeSetup, greenhouseOnly, workerFolder, workerSettingsFile, userSettingsFile, updateSettings } from "../machine-setup.mjs";

const here = path.dirname(fs.realpathSync(fileURLToPath(import.meta.url)));

// The hook events the service listens to. `matcher` narrows the two tool events to the tools that
// matter: the Skill tool (a skill that the model invokes), and the tools that can change files
// (after which the service reads git in that worktree).
export const HOOKS = [
  { event: "SessionStart" },
  { event: "UserPromptSubmit" },
  { event: "UserPromptExpansion" },
  { event: "PreToolUse", matcher: "Skill" },
  { event: "PostToolUse", matcher: "Bash|PowerShell|Edit|Write|MultiEdit|NotebookEdit" },
  { event: "Stop" },
  { event: "StopFailure" },
  { event: "Notification" },
  { event: "SessionEnd" },
];
// Each hook runs server/hook.mjs, which says nothing and exits 0 when the service is not running;
// an HTTP hook would show "hook failed" in every session then. It is exec form (`args`), which
// starts node.exe with no shell: in shell form Claude Code would start Git Bash first on Windows.
// It is `async`, so that no tool call waits for node to start. SessionEnd is not: Claude Code
// may end before an async hook of the session's last moment has sent anything.
const ADDRESS = /^http:\/\/127\.0\.0\.1:\d+\/hook$/;
// A hook of ours, in any form that a version of this installer wrote, so that a later run finds and
// replaces it: an HTTP hook to the service, or a command that runs hook-session.mjs or hook.mjs.
const isOurs = h => (h.type === "http" && ADDRESS.test(h.url || "") && h.headers?.["x-bloom-key"] !== undefined)
  || (h.type === "command" && /[\\/]hook-session\.mjs/.test(h.command || ""))
  || (h.type === "command" && Array.isArray(h.args) && /[\\/]server[\\/]hook\.mjs$/.test(h.args[0] || "") && ADDRESS.test(h.args[1] || ""));

/** `settings` with the service's hooks removed and, unless `remove`, added again as they are now. */
export function withHooks(settings, { key, dir, remove = false }) {
  const out = { ...settings, hooks: { ...(settings.hooks || {}) } };
  for (const [event, groups] of Object.entries(out.hooks)) {
    const kept = (groups || []).map(g => ({ ...g, hooks: (g.hooks || []).filter(h => !isOurs(h)) })).filter(g => g.hooks.length);
    if (kept.length) out.hooks[event] = kept; else delete out.hooks[event];
  }
  if (!remove) {
    for (const { event, matcher } of HOOKS) {
      const hook = { type: "command", command: "node", args: [path.join(dir, "hook.mjs"), ORIGIN + "/hook", key], timeout: 5, ...(event === "SessionEnd" ? {} : { async: true }) };
      (out.hooks[event] ??= []).push({ ...(matcher ? { matcher } : {}), hooks: [hook] });
    }
  }
  if (!Object.keys(out.hooks).length) delete out.hooks;
  return out;
}

/**
 * Writes the hooks where they belong and takes them out of everywhere else: ~/.claude/settings.json
 * on a Bloom developer's machine, the Greenhouse Worker's folder on a Greenhouse-only one, nowhere
 * with `remove`. Returns a line for each place.
 */
export function installHooks(remove) {
  const inWorker = !remove && greenhouseOnly();
  const worker = workerFolder();
  const key = serviceKey(), dir = path.join(here, "server");
  // Writes the hooks into `file`, or takes them out when `gone`, and says which.
  const place = (file, gone, options) => {
    const changed = updateSettings(file, s => withHooks(s, { key, dir, remove: gone }), options);
    return `Claude Code hooks in ${file}: ${changed ? (gone ? "removed" : "written") : "unchanged"}`;
  };
  const lines = [place(userSettingsFile(), remove || inWorker, { backup: dataFile("settings.before-hooks.json") })];
  if (worker) lines.push(place(workerSettingsFile(worker), !inWorker));
  else if (inWorker) lines.push("Claude Code hooks: none yet, since there is no Orca bot named \"Greenhouse Worker\" on this machine; its folder gets them on the first run after it is created");
  return lines;
}

/**
 * What a run with `args` does about an earlier --uninstall: the line to print when it leaves the
 * dashboard out, or "" when it goes on. --uninstall records the time; any run that goes on clears
 * it, so a developer's own run of install.mjs puts the dashboard back.
 */
export function leftOut(args) {
  const remove = args.includes("--uninstall");
  const uninstalled = readSetup().dashboardUninstalled;
  if (!remove && uninstalled && args.includes("--unless-uninstalled")) {
    return `The dashboard: left out, since install.mjs --uninstall took it out (${uninstalled}). To put it back: node "${fileURLToPath(import.meta.url)}"`;
  }
  writeSetup({ dashboardUninstalled: remove ? new Date().toISOString() : undefined });
  return "";
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  const remove = args.includes("--uninstall");
  const skip = leftOut(args);
  if (skip) {
    console.log(skip);
    process.exit(0);
  }
  fs.mkdirSync(dataDir(), { recursive: true });
  for (const line of installHooks(remove)) console.log(line);
  if (remove) {
    const { unloadOrcaPlugins } = await import("./orca-plugins.mjs");
    console.log("Orca: " + (unloadOrcaPlugins().orca ? "the Bloom plugin was removed" : "orca is not installed, so no plugin was removed"));
    const pid = readJsonFile(dataFile("service.json"))?.pid;
    try { if (pid) process.kill(pid); } catch {}
    console.log("The service: stopped");
  } else {
    // A service that runs this checkout's code is left alone: it restarts itself when that code
    // changes. One that runs another checkout's is replaced.
    const running = await fetch(ORIGIN + "/status", { signal: AbortSignal.timeout(1500) }).then(r => r.json(), () => null);
    const same = running?.dashboardService && path.resolve(running.code?.dir || "") === path.resolve(here, "..");
    const started = spawnSync(process.execPath, [path.join(here, "server", "start.mjs"), ...(same ? [] : ["--replace"])], { encoding: "utf8", windowsHide: true });
    console.log("The service: " + (started.stdout || started.stderr || "").trim());
    if (args.includes("--no-plugin")) process.exit(0);
    const { loadOrcaPlugins, describe } = await import("./orca-plugins.mjs");
    const result = loadOrcaPlugins({ approve: args.includes("--approve"), setUp: false });
    for (const line of describe(result)) console.log("Orca: " + line);
    for (const p of result.plugins || []) if (p.state === "needs-approval") { for (const a of p.access || []) console.log("    " + a); process.exitCode = 3; }
    if (process.exitCode === 3) console.log(`To approve that access: node "${fileURLToPath(import.meta.url)}" --approve`);
  }
}
