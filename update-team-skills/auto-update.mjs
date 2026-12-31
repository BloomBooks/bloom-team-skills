#!/usr/bin/env node
// Keeps the bloom-team-skills clone current without anyone running /update-team-skills.
//
//   node auto-update.mjs            Claude Code's SessionStart hook runs this. If the clone has not
//                                   been updated today, it starts a detached copy with --now and
//                                   exits at once, so the session never waits for the network.
//   node auto-update.mjs --now      Pull and link, in the foreground. Prints what it did.
//   node auto-update.mjs --install  Add the SessionStart hook to ~/.claude/settings.json, and what
//                                   the machine's answer below gives (setup-choice.mjs).
//   node auto-update.mjs --use [bloom-developer|greenhouse-only]
//                                   The answer to "Do you develop Bloom, or only run a Greenhouse
//                                   Worker?", kept in ~/.claude/bloom-team-skills-setup.json
//                                   (../machine-setup.mjs). With no value it prints the answer, or
//                                   "unset". With one it records it and does what --now does.
//   node auto-update.mjs --pull     Only the pull (see pull()), even with uncommitted changes; for
//                                   /update-team-skills. Exit code 1 when it did not happen.
//   node auto-update.mjs --if-behind
//                                   What --now does, but only when the clone is on main with no
//                                   uncommitted changes and origin/main has commits that it lacks;
//                                   otherwise nothing, and nothing is logged. The dashboard service
//                                   runs this every 15 minutes while the Greenhouse worker is not Off.
//
// The pull is `git pull --ff-only` on main, or a merge of origin/main into any other branch, and
// only when the clone has no uncommitted changes to tracked files: people edit skills in their
// clone, and this must never touch that work.
// Any skill folder that has no link in ~/.claude/skills gets one. A running Claude Code session
// notices changed and newly linked skills within a few seconds, so the session that started the
// pull gets the new text too.
// Each run then puts the machine in the state of its answer (setup-choice.mjs): on a Bloom
// developer's machine, or one with no answer, ~/.claude/CLAUDE.md imports this clone's TEAM-AGENTS.md
// and Claude Code adds no co-author line of its own to commits (attribution.mjs); on a Greenhouse-only
// one the team's rules and skills reach only the Greenhouse Worker's sessions.
// The dashboard service is then set up from the clone (orca-bloom-dashboard-plugin/install.mjs): its Claude
// Code hooks, the service itself, and its Orca plugin, which starts the service with Orca. Orca does not run the
// plugin until the developer approves its access, which /update-team-skills asks for. After
// `install.mjs --uninstall` the dashboard is left out, until the developer runs install.mjs again.
// Where /update-team-skills set up the Greenhouse worker, each run also pulls its instructions and
// installs it again.
//
// ~/.claude/bloom-team-skills-update.json records the last day that an update ran to an end, with
// `problem` and the clone's `head` when merging main conflicted (the dashboard shows the problem
// while the clone is still at that commit); each run's result is appended to
// ~/.claude/bloom-team-skills-update.log.

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { applySetupChoice, releaseAttribution, teamSkills } from "./setup-choice.mjs";
import { readSetup, writeSetup, BLOOM_DEVELOPER, GREENHOUSE_ONLY } from "../machine-setup.mjs";

const scriptPath = fileURLToPath(import.meta.url);
const repo = path.dirname(path.dirname(scriptPath));
const claudeDir = path.join(os.homedir(), ".claude");
const skillsDir = path.join(claudeDir, "skills");
const stampFile = path.join(claudeDir, "bloom-team-skills-update.json");
const logFile = path.join(claudeDir, "bloom-team-skills-update.log");
const settingsFile = path.join(claudeDir, "settings.json");

const today = () => new Date().toISOString().slice(0, 10);

// A day whose merge of main conflicted counts as updated only while the clone is still at the
// commit where it conflicted: once the developer checks out main or merges by hand, the next
// session updates again.
function updatedToday() {
    let stamp;
    try {
        stamp = JSON.parse(fs.readFileSync(stampFile, "utf8"));
    } catch {
        return false;
    }
    if (stamp.day !== today()) return false;
    return !stamp.problem || stamp.head === git("rev-parse", "HEAD").out;
}

function log(line) {
    const text = `${new Date().toISOString()} ${line}`;
    console.log(text);
    try {
        fs.appendFileSync(logFile, text + "\n");
    } catch {}
}

function git(...args) {
    const r = spawnSync("git", ["-C", repo, ...args], {
        encoding: "utf8",
        timeout: 60_000,
        windowsHide: true,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    return { ok: r.status === 0, status: r.status, out:`${r.stdout ?? ""}${r.stderr ?? ""}`.trim() || String(r.error ?? "") };
}

// On main, a fast-forward pull. On any other branch, origin/main merged into it, since the skills
// run from whatever this clone has checked out: a developer working on a skill in a branch here
// would otherwise run last week's versions of every other skill. A merge that would conflict is not
// made, leaving the branch as it was, and comes back with `conflict`. With uncommitted changes to
// tracked files, nothing is done unless
// `allowDirty` (a developer running /update-team-skills, whose git then refuses a merge that would
// touch those files); a background run must never touch work in progress.
function pull({ allowDirty = false } = {}) {
    const branch = git("rev-parse", "--abbrev-ref", "HEAD");
    if (!branch.ok) return { ok: false, msg: `not a git clone: ${branch.out}` };
    const dirty = git("status", "--porcelain", "--untracked-files=no");
    if (!dirty.ok) return { ok: false, msg: `git status failed: ${dirty.out}` };
    if (dirty.out && !allowDirty) return { ok: false, msg: "skipped pull: the clone has uncommitted changes" };
    if (branch.out !== "main") return mergeMain(branch.out);
    const before = git("rev-parse", "HEAD").out;
    const r = git("pull", "--ff-only", "--quiet");
    if (!r.ok) return { ok: false, msg: `pull failed: ${r.out.split("\n").slice(-2).join(" ")}` };
    const after = git("rev-parse", "HEAD").out;
    if (before === after) return { ok: true, msg: "already up to date" };
    const n = git("rev-list", "--count", `${before}..${after}`).out;
    return { ok: true, msg: `pulled ${n} commit(s), now ${after.slice(0, 9)}` };
}

// Whether the clone is on main with no uncommitted changes to tracked files, and origin/main has
// commits that it lacks. A clone on another branch keeps the once-a-day merge of main, so that a
// developer working on a skill there is not merged into every 15 minutes.
function behindOnMain() {
    if (git("rev-parse", "--abbrev-ref", "HEAD").out !== "main") return false;
    if (git("status", "--porcelain", "--untracked-files=no").out) return false;
    if (!git("fetch", "--quiet", "origin", "main").ok) return false;
    return git("rev-list", "--count", "HEAD..origin/main").out !== "0";
}

function mergeMain(branch) {
    const fetched = git("fetch", "--quiet", "origin", "main");
    if (!fetched.ok) return { ok: false, msg: `fetch of main failed: ${fetched.out.split("\n").slice(-2).join(" ")}` };
    const n = git("rev-list", "--count", "HEAD..origin/main").out;
    if (n === "0") return { ok: true, msg: `on ${branch}, which already has everything in main` };
    const conflicted = conflicts => ({
        ok: false,
        conflict: true,
        msg: `on ${branch}: merging main conflicts in ${conflicts.join(", ")}, so the branch was left as it was and lacks main's last ${n} commit(s)`,
    });
    // A trial merge in git's object store (git 2.38 and later) finds a conflict without writing
    // conflict markers into the clone's files, which the dashboard service and its pages load.
    // Exit code 1 is a conflict; any other failure (an older git) leaves it to the real merge.
    const trial = git("merge-tree", "--write-tree", "--name-only", "--no-messages", "HEAD", "origin/main");
    if (trial.status === 1) return conflicted(trial.out.split("\n").slice(1).filter(Boolean));
    const r = git("merge", "--no-edit", "--quiet", "origin/main");
    if (r.ok) return { ok: true, msg: `on ${branch}: merged ${n} commit(s) from main, now ${git("rev-parse", "HEAD").out.slice(0, 9)} (not pushed)` };
    const conflicts = git("diff", "--name-only", "--diff-filter=U").out.split("\n").filter(Boolean);
    if (!conflicts.length) return { ok: false, msg: `on ${branch}: merging main failed: ${r.out.split("\n").slice(-2).join(" ")}` };
    git("merge", "--abort");
    return conflicted(conflicts);
}

function linkNewSkills() {
    const linked = [];
    fs.mkdirSync(skillsDir, { recursive: true });
    for (const name of teamSkills(repo)) {
        const target = path.join(repo, name);
        const link = path.join(skillsDir, name);
        let present = true;
        try {
            fs.lstatSync(link);
        } catch {
            present = false;
        }
        if (present) continue;
        try {
            // A junction needs neither Developer Mode nor an elevated shell; other systems ignore the type.
            fs.symlinkSync(target, link, process.platform === "win32" ? "junction" : "dir");
            linked.push(name);
        } catch (e) {
            log(`could not link ${name}: ${e.message}`);
        }
    }
    return linked;
}

// A link into this clone whose folder no longer holds a SKILL.md is left from a skill that a pull
// renamed or removed. Links that lead anywhere else are the developer's own and are left alone.
function unlinkGoneSkills() {
    const removed = [];
    for (const entry of fs.readdirSync(skillsDir, { withFileTypes: true })) {
        const link = path.join(skillsDir, entry.name);
        let target;
        try {
            target = path.resolve(skillsDir, fs.readlinkSync(link));
        } catch {
            continue; // not a link
        }
        const inside = path.relative(repo, target);
        if (!inside || inside.startsWith("..") || path.isAbsolute(inside) || fs.existsSync(path.join(target, "SKILL.md"))) continue;
        try {
            // Removes the link itself, whether a junction or a symlink, and never what it leads to.
            fs.rmSync(link, { recursive: false, force: true });
            removed.push(entry.name);
        } catch (e) {
            log(`could not remove the link ${entry.name}: ${e.message}`);
        }
    }
    return removed;
}

// Run after the pull, so that the day's new version of the installer is the one that runs. Exit
// code 3 means that the Orca plugin waits for the developer's approval, which is not a failure.
function installDashboard() {
    const script = path.join(repo, "orca-bloom-dashboard-plugin", "install.mjs");
    if (!fs.existsSync(script)) return "";
    // After `install.mjs --uninstall`, --unless-uninstalled has it leave the dashboard out.
    const r = spawnSync(process.execPath, [script, "--unless-uninstalled"], { encoding: "utf8", timeout: 120_000, windowsHide: true });
    if (r.error) return `dashboard not set up: ${r.error.message}`;
    const lines = `${r.stdout || ""}${r.stderr || ""}`.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    return r.status === 0 || r.status === 3 ? `dashboard: ${lines.filter((l) => !l.startsWith("To approve")).join("; ")}` : `dashboard not set up: ${lines.at(-1) || "exit " + r.status}`;
}

// A Greenhouse worker does what its SOUL.md and greenhouse-api skill say, and an order may ask for
// what only newer ones describe. So on a machine where /update-team-skills set the worker up (it
// cloned BloomBooks/greenhouse here), this pulls that clone and installs the worker again. The
// installer never asks anything without a terminal: exit code 3 (no bot) and 4 (not authorized) are
// left for /update-team-skills to take up with the developer.
function installGreenhouseWorker() {
    const clone = path.join(claudeDir, "greenhouse-repo");
    if (!fs.existsSync(path.join(clone, ".git"))) return "";
    const pulled = spawnSync("git", ["-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential", "-C", clone, "pull", "--ff-only"], { encoding: "utf8", timeout: 120_000, windowsHide: true });
    if (pulled.error || pulled.status !== 0) return `greenhouse worker not updated: ${(pulled.error?.message || pulled.stderr || "").trim().split(/\r?\n/).at(-1)}`;
    const r = spawnSync(process.execPath, [path.join(clone, "bots", "install.mjs"), "greenhouse-worker"], { encoding: "utf8", timeout: 120_000, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    if (r.error) return `greenhouse worker not updated: ${r.error.message}`;
    const lines = `${r.stdout || ""}${r.stderr || ""}`.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    // The installer says which lines of the worker's memory it took out, or could not take out.
    const memory = lines.filter((l) => /^(Took|Could not take) this line out of the worker's memory/.test(l));
    if (r.status !== 0) return `greenhouse worker not installed (exit ${r.status}): ${lines.at(-1) ?? ""}`;
    return ["greenhouse worker installed", ...memory].join("; ");
}

async function runNow() {
    const result = pull();
    const linked = linkNewSkills();
    const unlinked = unlinkGoneSkills();
    const choice = applySetupChoice(repo);
    const plugins = installDashboard();
    const worker = installGreenhouseWorker();
    log(`${result.msg}${linked.length ? `; linked ${linked.join(", ")}` : ""}${unlinked.length ? `; removed the links of ${unlinked.join(", ")}` : ""}${choice.map((l) => `; ${l}`).join("")}${plugins ? `; ${plugins}` : ""}${worker ? `; ${worker}` : ""}`);
    // A skipped or failed pull leaves the day unrecorded, so the next session tries again. A merge
    // that conflicts would conflict again at every session start, so a conflict records the day
    // too, with the conflict as the problem that the dashboard shows.
    if (result.ok) fs.writeFileSync(stampFile, JSON.stringify({ day: today() }) + "\n");
    else if (result.conflict) fs.writeFileSync(stampFile, JSON.stringify({ day: today(), problem: result.msg, head: git("rev-parse", "HEAD").out }) + "\n");
}

function hookCommand() {
    return `node "${scriptPath.replaceAll("\\", "/")}"`;
}

function install() {
    let settings = {};
    if (fs.existsSync(settingsFile)) {
        try {
            settings = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
        } catch (e) {
            console.error(`${settingsFile} is not valid JSON, so the hook was not added: ${e.message}`);
            process.exit(1);
        }
    }
    settings.hooks ??= {};
    settings.hooks.SessionStart ??= [];
    const existing = settings.hooks.SessionStart.flatMap((g) => g.hooks ?? []).find((h) =>
        String(h.command ?? "").includes("update-team-skills/auto-update.mjs"),
    );
    const command = hookCommand();
    if (existing) {
        if (existing.command === command) {
            console.log("hook already installed");
            return;
        }
        existing.command = command;
        console.log(`hook updated: ${command}`);
    } else {
        settings.hooks.SessionStart.push({ hooks: [{ type: "command", command, timeout: 10 }] });
        console.log(`hook installed: ${command}`);
    }
    fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2) + "\n");
}

const arg = process.argv[2];
if (arg === "--install") {
    install();
    for (const line of applySetupChoice(repo)) console.log(line);
} else if (arg === "--use") {
    const choice = process.argv[3];
    if (!choice) {
        console.log(readSetup().use ?? "unset");
    } else if (![BLOOM_DEVELOPER, GREENHOUSE_ONLY].includes(choice)) {
        console.error(`usage: node auto-update.mjs --use [${BLOOM_DEVELOPER}|${GREENHOUSE_ONLY}]`);
        process.exit(2);
    } else {
        const was = readSetup().use;
        writeSetup({ use: choice });
        console.log(`This machine is set up as ${choice === GREENHOUSE_ONLY ? "Greenhouse only" : "a Bloom developer's"}.`);
        if (choice === GREENHOUSE_ONLY && was !== GREENHOUSE_ONLY) {
            const kept = releaseAttribution();
            if (kept) console.log(kept);
            if (process.platform !== "win32") {
                console.log("Note: the worker's gate reads the keyboard and mouse only on Windows, and on a Greenhouse-only machine it no longer sees the prompts of your own Claude sessions. So on this machine nothing tells the gate that you are working: the worker may run during the hours that you give it on My Worker, even while you use Claude yourself.");
            }
        }
        await runNow();
    }
} else if (arg === "--now") {
    await runNow();
} else if (arg === "--pull") {
    const result = pull({ allowDirty: true });
    console.log(result.msg);
    process.exit(result.ok ? 0 : 1);
} else if (arg === "--if-behind") {
    if (behindOnMain()) await runNow();
} else if (!updatedToday()) {
    spawn(process.execPath, [scriptPath, "--now"], { detached: true, stdio: "ignore", windowsHide: true }).unref();
}
