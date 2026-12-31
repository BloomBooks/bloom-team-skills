// Tests for what each answer to "Do you develop Bloom, or only run a Greenhouse Worker?" gives a
// machine, and for switching between them, in a temporary home folder and a made-up clone.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { applySetupChoice, withSkillOverrides, withoutTeamAgentsImport, ensureTeamAgentsImport, attributionNote } from "./setup-choice.mjs";
import { readSetup, writeSetup } from "../machine-setup.mjs";

/** A temporary home folder, a clone with three skills, and an Orca bot named "Greenhouse Worker". */
function machine(t, { worker = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "setup-choice-"));
  const home = path.join(root, "home"), repo = path.join(root, "clone");
  for (const skill of ["preflight", "walkaround", "update-team-skills"]) {
    fs.mkdirSync(path.join(repo, skill), { recursive: true });
    fs.writeFileSync(path.join(repo, skill, "SKILL.md"), `# ${skill}\n`);
  }
  fs.mkdirSync(path.join(repo, "docs"));
  fs.writeFileSync(path.join(repo, "TEAM-AGENTS.md"), "# Team-wide agent guidance\n");
  fs.mkdirSync(path.join(home, ".claude"), { recursive: true });
  const bot = path.join(home, ".orca", "bots", "greenhouse-worker");
  if (worker) {
    fs.mkdirSync(bot, { recursive: true });
    fs.writeFileSync(path.join(bot, "bot.json"), JSON.stringify({ name: "Greenhouse Worker" }));
  }
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  process.env.HOME = process.env.USERPROFILE = home;
  t.after(() => {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });
  const read = file => { try { return fs.readFileSync(file, "utf8"); } catch { return null; } };
  return {
    home, repo, bot,
    claudeMd: () => read(path.join(home, ".claude", "CLAUDE.md")),
    user: () => JSON.parse(read(path.join(home, ".claude", "settings.json")) ?? "{}"),
    writeUser: s => fs.writeFileSync(path.join(home, ".claude", "settings.json"), JSON.stringify(s)),
    inWorker: () => JSON.parse(read(path.join(bot, ".claude", "settings.json")) ?? "{}"),
    rules: () => read(path.join(bot, ".claude", "rules", "bloom-team-agents.md")),
  };
}

test("an override is added only where the person has none, and only the update's own are taken out", () => {
  const first = withSkillOverrides({ model: "x", skillOverrides: { walkaround: "name-only" } }, { want: ["preflight", "walkaround"], value: "off" });
  assert.deepEqual(first.settings, { model: "x", skillOverrides: { walkaround: "name-only", preflight: "off" } });
  assert.deepEqual(first.ours, ["preflight"]);
  // A skill that is gone loses the update's entry; one whose entry the person changed keeps theirs.
  const second = withSkillOverrides({ skillOverrides: { preflight: "off", old: "off", mine: "user-invocable-only" } }, { want: ["preflight"], value: "off", ours: ["preflight", "old", "mine"] });
  assert.deepEqual(second.settings, { skillOverrides: { preflight: "off", mine: "user-invocable-only" } });
  assert.deepEqual(second.ours, ["preflight"]);
  assert.deepEqual(withSkillOverrides(second.settings, { want: [], value: "off", ours: second.ours }).settings, { skillOverrides: { mine: "user-invocable-only" } });
  assert.deepEqual(withSkillOverrides({ skillOverrides: { a: "off" } }, { want: [], value: "off", ours: ["a"] }).settings, {});
});

test("the TEAM-AGENTS.md import that the update added comes out whole, and another one stays", t => {
  const m = machine(t);
  const file = path.join(m.home, ".claude", "CLAUDE.md");
  fs.writeFileSync(file, "My own rules.\n");
  ensureTeamAgentsImport(m.repo);
  const added = fs.readFileSync(file, "utf8");
  assert.match(added, /@.*clone\/TEAM-AGENTS\.md/);
  assert.deepEqual(withoutTeamAgentsImport(added, m.repo), { text: "My own rules.\n", removed: true, others: [] });
  // A line that the person wrote without the heading comes out too, since it points at this clone.
  const bare = `Mine\n@${m.repo.replaceAll("\\", "/")}/TEAM-AGENTS.md\nMore\n`;
  assert.equal(withoutTeamAgentsImport(bare, m.repo).text, "Mine\nMore\n");
  const elsewhere = "@D:/other/TEAM-AGENTS.md\n";
  assert.deepEqual(withoutTeamAgentsImport(elsewhere, m.repo), { text: elsewhere, removed: false, others: ["@D:/other/TEAM-AGENTS.md"] });
});

test("a machine with no answer gets what a Bloom developer's always got", t => {
  const m = machine(t);
  applySetupChoice(m.repo);
  assert.match(m.claudeMd(), /TEAM-AGENTS\.md/);
  assert.deepEqual(m.user(), { attribution: { commit: "", pr: "", sessionUrl: false } });
  assert.equal(m.rules(), null);
  assert.deepEqual(m.inWorker(), {});
  assert.deepEqual(applySetupChoice(m.repo), [], "a second run changes nothing");
});

test("switching to Greenhouse only moves the rules and skills to the worker, and back again, leaving the person's own settings", t => {
  const m = machine(t);
  applySetupChoice(m.repo);
  m.writeUser({ ...m.user(), skillOverrides: { walkaround: "name-only" }, model: "opus" });

  writeSetup({ use: "greenhouse-only" });
  assert.equal(attributionNote(), "", "the update recorded that it set the attribution");
  assert.ok(applySetupChoice(m.repo).some(l => /took out the attribution setting/.test(l)));
  assert.equal(m.claudeMd(), null, "CLAUDE.md held only the update's import");
  assert.match(m.rules(), /# Team-wide agent guidance/);
  assert.deepEqual(m.user(), { skillOverrides: { walkaround: "name-only", preflight: "off" }, model: "opus" });
  assert.deepEqual(m.inWorker(), { skillOverrides: { preflight: "on", walkaround: "on" } });

  // The daily update gives a new skill the same overrides, and drops those of a skill that is gone.
  fs.mkdirSync(path.join(m.repo, "card-sorter"));
  fs.writeFileSync(path.join(m.repo, "card-sorter", "SKILL.md"), "#\n");
  fs.rmSync(path.join(m.repo, "preflight"), { recursive: true });
  applySetupChoice(m.repo);
  assert.deepEqual(m.user().skillOverrides, { walkaround: "name-only", "card-sorter": "off" });
  assert.deepEqual(m.inWorker().skillOverrides, { walkaround: "on", "card-sorter": "on" });

  writeSetup({ use: "bloom-developer" });
  applySetupChoice(m.repo);
  assert.match(m.claudeMd(), /TEAM-AGENTS\.md/);
  assert.equal(m.rules(), null);
  assert.deepEqual(m.user(), { skillOverrides: { walkaround: "name-only" }, model: "opus", attribution: { commit: "", pr: "", sessionUrl: false } });
  assert.deepEqual(m.inWorker(), {});
  assert.equal(readSetup().skillsOff, undefined);
});

test("an attribution setting that the update did not record setting stays, and the output says so", t => {
  const m = machine(t);
  m.writeUser({ attribution: { commit: "", pr: "", sessionUrl: false } });
  writeSetup({ use: "greenhouse-only" });
  assert.match(attributionNote(), /may be your own choice/);
  applySetupChoice(m.repo);
  assert.deepEqual(m.user().attribution, { commit: "", pr: "", sessionUrl: false });
});

test("a Greenhouse-only machine with no worker yet turns the skills off and says that nothing has them", t => {
  const m = machine(t, { worker: false });
  writeSetup({ use: "greenhouse-only" });
  const lines = applySetupChoice(m.repo);
  assert.deepEqual(m.user(), { skillOverrides: { preflight: "off", walkaround: "off" } });
  assert.equal(m.claudeMd(), null);
  assert.match(lines.at(-1), /no Orca bot named "Greenhouse Worker"/);
});

test("an override that someone put in the worker's own settings stays, whichever the answer", t => {
  const m = machine(t);
  fs.mkdirSync(path.join(m.bot, ".claude"), { recursive: true });
  fs.writeFileSync(path.join(m.bot, ".claude", "settings.json"), JSON.stringify({ skillOverrides: { "some-skill": "off", walkaround: "name-only" } }));
  applySetupChoice(m.repo);
  assert.deepEqual(m.inWorker(), { skillOverrides: { "some-skill": "off", walkaround: "name-only" } });
  writeSetup({ use: "greenhouse-only" });
  applySetupChoice(m.repo);
  assert.deepEqual(m.inWorker(), { skillOverrides: { "some-skill": "off", walkaround: "name-only", preflight: "on" } });
  writeSetup({ use: "bloom-developer" });
  applySetupChoice(m.repo);
  assert.deepEqual(m.inWorker(), { skillOverrides: { "some-skill": "off", walkaround: "name-only" } });
});

test("an attribution setting that was already there is not recorded as the update's, even when the update rewrites the file", t => {
  const m = machine(t);
  // The person's own setting, in a file laid out differently from how the update writes it.
  fs.writeFileSync(path.join(m.home, ".claude", "settings.json"), '{"attribution":{"commit":"","pr":"","sessionUrl":false}}');
  applySetupChoice(m.repo);
  assert.equal(readSetup().attributionSet, undefined);
});

test("the update's skill overrides are recorded even when the worker's settings cannot be read, so switching back removes them", t => {
  const m = machine(t);
  fs.mkdirSync(path.join(m.bot, ".claude"), { recursive: true });
  fs.writeFileSync(path.join(m.bot, ".claude", "settings.json"), "{ not json");
  writeSetup({ use: "greenhouse-only" });
  assert.match(applySetupChoice(m.repo).join("\n"), /skill overrides not set/);
  assert.deepEqual(m.user().skillOverrides, { preflight: "off", walkaround: "off" });
  writeSetup({ use: "bloom-developer" });
  applySetupChoice(m.repo);
  assert.equal(m.user().skillOverrides, undefined);
});

test("a Greenhouse-only run that could not take out the update's attribution setting takes it out on a later run", t => {
  const m = machine(t);
  fs.writeFileSync(path.join(m.home, ".claude", "settings.json"), "{ not json");
  writeSetup({ use: "greenhouse-only", attributionSet: true });
  assert.ok(applySetupChoice(m.repo).some(l => /could not read .*attribution stays/.test(l)));
  assert.equal(readSetup().attributionSet, true);
  m.writeUser({ attribution: { commit: "", pr: "", sessionUrl: false }, model: "opus" });
  applySetupChoice(m.repo);
  assert.equal(m.user().attribution, undefined);
  assert.equal(readSetup().attributionSet, undefined);
});

test("an attribution setting that the person changed after the update set it stays, and the update forgets it", t => {
  const m = machine(t);
  m.writeUser({ attribution: { commit: "mine", pr: "", sessionUrl: false } });
  writeSetup({ use: "greenhouse-only", attributionSet: true });
  applySetupChoice(m.repo);
  assert.deepEqual(m.user().attribution, { commit: "mine", pr: "", sessionUrl: false });
  assert.equal(readSetup().attributionSet, undefined);
});
