// What this machine's setup of bloom-team-skills was told, kept in
// ~/.claude/bloom-team-skills-setup.json so that the daily update and every later run respect it:
//
//   use                  "bloom-developer" or "greenhouse-only": the answer to "Do you develop
//                        Bloom, or only run a Greenhouse Worker?". A machine with no answer is a
//                        Bloom developer's.
//   dashboardUninstalled the time `orca-bloom-dashboard-plugin/install.mjs --uninstall` ran. While
//                        it is set, the automatic runs of the installer leave the dashboard out.
//   skillsOff            the team skills that greenhouse-only turned off in ~/.claude/settings.json
//                        (skillOverrides), so that switching back removes those entries and no others
//   skillsOn             the team skills that greenhouse-only turned on in the Greenhouse Worker's
//                        folder, for the same reason
//   attributionSet       true when the update itself turned off Claude's attribution in
//                        ~/.claude/settings.json
//
// Every function works out the home folder when it runs, so that a test can point it elsewhere.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const BLOOM_DEVELOPER = "bloom-developer";
export const GREENHOUSE_ONLY = "greenhouse-only";

export const claudeDir = () => path.join(os.homedir(), ".claude");
export const setupFile = () => path.join(claudeDir(), "bloom-team-skills-setup.json");
export const userSettingsFile = () => path.join(claudeDir(), "settings.json");

export function readSetup() {
  try { return JSON.parse(fs.readFileSync(setupFile(), "utf8")) || {}; } catch { return {}; }
}

/** Merges `changes` into the setup file; a value of undefined takes that key out. */
export function writeSetup(changes) {
  const before = readSetup();
  const next = { ...before, ...changes };
  for (const [k, v] of Object.entries(next)) if (v === undefined) delete next[k];
  // A machine that has nothing to record gets no file.
  if (JSON.stringify(next) === JSON.stringify(before)) return next;
  fs.mkdirSync(claudeDir(), { recursive: true });
  fs.writeFileSync(setupFile(), JSON.stringify(next, null, 2) + "\n");
  return next;
}

export const greenhouseOnly = () => readSetup().use === GREENHOUSE_ONLY;

/** Whether the Orca bot in `folder` (a folder under ~/.orca/bots) is the Greenhouse Worker, by the
 * name that its bot.json gives it. The dashboard service hands the worker its runs at
 * `bot:Greenhouse Worker`, and BloomBooks/greenhouse's bots/install.mjs installs into the bot of
 * that name. */
export function isGreenhouseWorker(folder) {
  try { return /^greenhouse worker$/i.test(JSON.parse(fs.readFileSync(path.join(folder, "bot.json"), "utf8").trimStart()).name ?? ""); } catch { return false; }
}

/** The folder of the Orca bot named "Greenhouse Worker" (~/.orca/bots/<folder>), or null. */
export function workerFolder() {
  const bots = path.join(os.homedir(), ".orca", "bots");
  let folders = [];
  try { folders = fs.readdirSync(bots); } catch {}
  const folder = folders.find(f => isGreenhouseWorker(path.join(bots, f)));
  return folder ? path.join(bots, folder) : null;
}

/** The Claude Code settings in the worker's folder, where this repository puts the hooks and skill overrides. */
export const workerSettingsFile = folder => path.join(folder, ".claude", "settings.json");

/** The parsed JSON settings in `file`: {} when it is missing. Throws when it is not valid JSON. */
export function readSettings(file) {
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch (e) { if (e.code === "ENOENT") return {}; throw e; }
  try { return JSON.parse(text.trimStart() || "{}"); }
  catch (e) { throw new Error(`${file} is not valid JSON, so it was left as it was: ${e.message}`); }
}

/**
 * Writes `change(settings)` to the JSON settings in `file`, whole to a temporary file and renamed.
 * Returns true when that changed the file. A missing file that would be written empty is not made.
 * `backup` gets a copy of the file as it was.
 */
export function updateSettings(file, change, { backup = null } = {}) {
  const exists = fs.existsSync(file);
  const before = exists ? fs.readFileSync(file, "utf8") : "";
  const next = change(readSettings(file));
  const text = JSON.stringify(next, null, 2) + "\n";
  if (text === before || (!exists && !Object.keys(next).length)) return false;
  if (exists && backup) { fs.mkdirSync(path.dirname(backup), { recursive: true }); fs.copyFileSync(file, backup); }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + ".bloom-tmp";
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
  return true;
}
