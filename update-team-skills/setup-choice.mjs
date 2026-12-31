// What a machine gets of bloom-team-skills outside the clone, for the two answers to "Do you develop
// Bloom, or only run a Greenhouse Worker?" (../machine-setup.mjs keeps the answer):
//
//                         Bloom developer (and no answer)      Greenhouse only
//   TEAM-AGENTS.md        @-imported in ~/.claude/CLAUDE.md    a copy in the worker's folder, in
//                                                              .claude/rules/bloom-team-agents.md
//   the team skills       linked in ~/.claude/skills           linked there too, but turned off in
//                                                              ~/.claude/settings.json and on in the
//                                                              worker's .claude/settings.json
//                                                              (skillOverrides); update-team-skills
//                                                              stays on everywhere
//   Claude's attribution  turned off in ~/.claude/settings.json  left as the person has it
//   the dashboard hooks   (orca-bloom-dashboard-plugin/install.mjs)
//
// The worker's sessions start in its folder (~/.orca/bots/<folder>), and Claude Code reads a
// session's rules, skills and project settings from the folder that it starts in, so they hold in
// the worker's work in worktrees too. The skills stay linked in ~/.claude/skills because several
// skills run their scripts from there ($HOME/.claude/skills/<skill>/...). A copy of TEAM-AGENTS.md,
// rather than an @-import, because Claude Code loads no @-import of a file outside the project from
// a project's CLAUDE.md until someone approves it in that folder.
//
// Each step adds only what is missing and takes out only what an earlier run of it added, so that
// it can run every day, and switching either way leaves the person's own settings as they were.
import fs from "node:fs";
import path from "node:path";
import { NO_ATTRIBUTION, withoutClaudeAttribution } from "./attribution.mjs";
import { readSetup, writeSetup, greenhouseOnly, workerFolder, workerSettingsFile, userSettingsFile, claudeDir, readSettings, updateSettings } from "../machine-setup.mjs";

// The one team skill that stays on in every session, so that the person can reach the update and
// change their answer.
export const ALWAYS_ON = ["update-team-skills"];

/** The folders of `repo` that hold a SKILL.md. */
export function teamSkills(repo) {
  return fs.readdirSync(repo, { withFileTypes: true })
    .filter(e => e.isDirectory() && !e.name.startsWith(".") && fs.existsSync(path.join(repo, e.name, "SKILL.md")))
    .map(e => e.name)
    .sort();
}

/**
 * `settings` with skillOverrides set to `value` for each skill in `want` that has no entry yet,
 * and the entries in `ours` (the skills that an earlier run set) taken out when their skill is not
 * in `want` any more and they still hold `value`. An entry that the person set is never changed.
 * Returns { settings, ours }, `ours` being the skills whose entry this run leaves as its own.
 */
export function withSkillOverrides(settings, { want, value, ours = [] }) {
  const overrides = { ...(settings.skillOverrides || {}) };
  const kept = [];
  for (const name of ours) {
    if (overrides[name] !== value) continue; // the person changed it, so it is theirs now
    if (want.includes(name)) kept.push(name); else delete overrides[name];
  }
  for (const name of want) {
    if (overrides[name] !== undefined) continue;
    overrides[name] = value;
    kept.push(name);
  }
  const out = { ...settings, skillOverrides: overrides };
  if (!Object.keys(overrides).length) delete out.skillOverrides;
  return { settings: out, ours: kept.sort() };
}

const RULES_HEADING = "# Team-wide agent rules";
const importLine = repo => `@${path.join(repo, "TEAM-AGENTS.md").replaceAll("\\", "/")}`;
const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * `text` (the person's ~/.claude/CLAUDE.md) without the import of `repo`'s TEAM-AGENTS.md, and the
 * heading that the update writes above it. Returns { text, removed, others }: `removed` whether it
 * took the import out, `others` the lines that import a TEAM-AGENTS.md from somewhere else, which
 * are the person's own and stay.
 */
export function withoutTeamAgentsImport(text, repo) {
  const line = escape(importLine(repo));
  const flags = process.platform === "win32" ? "im" : "m";
  // ensureTeamAgentsImport writes a blank line, the heading, a blank line and the import.
  let out = text.replace(new RegExp(`(?:\\r?\\n)?^${escape(RULES_HEADING)}\\r?\\n\\r?\\n${line}[ \\t]*(?:\\r?\\n|$)`, flags), "");
  if (out === text) out = text.replace(new RegExp(`^${line}[ \\t]*(?:\\r?\\n|$)`, flags), "");
  const others = out.split(/\r?\n/).filter(l => /^@\S*TEAM-AGENTS\.md\s*$/.test(l));
  return { text: out, removed: out !== text, others };
}

/** Adds the TEAM-AGENTS.md import to ~/.claude/CLAUDE.md when no line imports one yet. */
export function ensureTeamAgentsImport(repo) {
  const file = path.join(claudeDir(), "CLAUDE.md");
  let text = "";
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (e) {
    if (e.code !== "ENOENT") return `could not read ${file}: ${e.message}`;
  }
  if (/^@\S*TEAM-AGENTS\.md\s*$/m.test(text)) return "";
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const gap = text === "" ? "" : text.endsWith(eol) ? eol : eol + eol;
  fs.mkdirSync(claudeDir(), { recursive: true });
  fs.writeFileSync(file, `${text}${gap}${RULES_HEADING}${eol}${eol}${importLine(repo)}${eol}`);
  return `added ${importLine(repo)} to ${file}`;
}

function removeTeamAgentsImport(repo) {
  const file = path.join(claudeDir(), "CLAUDE.md");
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch { return ""; }
  const { text: out, removed, others } = withoutTeamAgentsImport(text, repo);
  const said = [];
  if (removed) {
    if (out.trim()) fs.writeFileSync(file, out); else fs.rmSync(file);
    said.push(`took ${importLine(repo)} out of ${file}`);
  }
  for (const l of others) said.push(`left ${l} in ${file}, since it is not this clone's and so not the update's`);
  return said.join("; ");
}

const workerRules = folder => path.join(folder, ".claude", "rules", "bloom-team-agents.md");

function writeWorkerRules(repo, folder) {
  const file = workerRules(folder);
  const text = `<!-- A copy of ${path.join(repo, "TEAM-AGENTS.md")}, which bloom-team-skills' update writes for the Greenhouse Worker on a machine set up as Greenhouse only. Each update replaces it. -->\n\n${fs.readFileSync(path.join(repo, "TEAM-AGENTS.md"), "utf8")}`;
  let before = null;
  try { before = fs.readFileSync(file, "utf8"); } catch {}
  if (before === text) return "";
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return before === null ? `copied TEAM-AGENTS.md to ${file}` : "";
}

function removeWorkerRules(folder) {
  const file = workerRules(folder);
  if (!fs.existsSync(file)) return "";
  fs.rmSync(file);
  return `took ${file} out`;
}

/** Turns off Claude's attribution in ~/.claude/settings.json unless the person set it (attribution.mjs). */
export function ensureNoClaudeAttribution() {
  const file = userSettingsFile();
  let changed;
  try {
    changed = updateSettings(file, s => withoutClaudeAttribution(s) ?? s);
  } catch (e) {
    return `could not read ${file}, so Claude's attribution stays: ${e.message}`;
  }
  if (!changed) return "";
  writeSetup({ attributionSet: true });
  return `turned off Claude's co-author line in ${file}`;
}

/**
 * On switching to Greenhouse only: takes out the attribution setting when the update wrote it. One
 * that only an update before this record could have written may as well be the person's choice,
 * so it stays, and the line says so.
 */
export function releaseAttribution() {
  const file = userSettingsFile();
  let settings;
  try { settings = readSettings(file); } catch { return ""; }
  if (JSON.stringify(settings.attribution) !== JSON.stringify(NO_ATTRIBUTION)) return "";
  if (readSetup().attributionSet) {
    updateSettings(file, s => { const { attribution, ...rest } = s; return rest; });
    writeSetup({ attributionSet: undefined });
    return `took out the attribution setting that the update had put in ${file}`;
  }
  return `left "attribution" in ${file} as it is, since it may be your own choice: with it, Claude adds no co-author line to your commits. Remove it there if the update put it in and you want Claude's line`;
}

/**
 * Puts the machine in the state of its answer: the TEAM-AGENTS.md rules, the skill overrides and
 * the attribution. Returns what it changed, as lines for the log; none when nothing changed.
 */
export function applySetupChoice(repo) {
  const gh = greenhouseOnly();
  const worker = workerFolder();
  const lines = [];
  const say = s => { if (s) lines.push(s); };

  if (gh) {
    say(removeTeamAgentsImport(repo));
    if (worker) say(writeWorkerRules(repo, worker));
  } else {
    say(ensureTeamAgentsImport(repo));
    if (worker) say(removeWorkerRules(worker));
    say(ensureNoClaudeAttribution());
  }

  const skills = teamSkills(repo).filter(s => !ALWAYS_ON.includes(s));
  try {
    const overrides = withSkillOverrides(readSettings(userSettingsFile()), { want: gh ? skills : [], value: "off", ours: readSetup().skillsOff || [] });
    const user = updateSettings(userSettingsFile(), () => overrides.settings);
    // The worker's settings.json holds only what this repository writes, so its overrides are
    // exactly the team skills, or none.
    const inWorker = worker ? updateSettings(workerSettingsFile(worker), s => {
      const { skillOverrides, ...rest } = s;
      return gh && skills.length ? { ...rest, skillOverrides: Object.fromEntries(skills.map(name => [name, "on"])) } : rest;
    }) : false;
    writeSetup({ skillsOff: overrides.ours.length ? overrides.ours : undefined });
    if (user) lines.push(gh ? `turned the team skills off in ${userSettingsFile()} (all but ${ALWAYS_ON.join(", ")})` : `took the update's skill overrides out of ${userSettingsFile()}`);
    if (inWorker) lines.push(gh ? `turned the team skills on in ${workerSettingsFile(worker)}` : `took the update's skill overrides out of ${workerSettingsFile(worker)}`);
  } catch (e) {
    lines.push(`skill overrides not set: ${e.message}`);
  }
  if (gh && !worker) lines.push(`there is no Orca bot named "Greenhouse Worker" yet, so the team's rules and skills reach no session until it exists and the next update runs`);
  return lines;
}
