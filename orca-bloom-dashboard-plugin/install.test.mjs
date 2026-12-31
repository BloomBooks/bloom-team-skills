// Tests for the hooks that install.mjs writes, the hook script that they run, and how an
// --uninstall lasts. Each test that touches settings runs in a temporary home folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { HOOKS, withHooks, installHooks, leftOut } from "./install.mjs";
import { loadOrcaPlugins } from "./orca-plugins.mjs";
import { readSetup, writeSetup } from "../machine-setup.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const hookScript = path.join(here, "server", "hook.mjs");
const dir = path.join(here, "server");

/** Runs `fn` with the home folder pointed at a new temporary one, which it returns. */
function inTempHome(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "dashboard-install-"));
  const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, BLOOM_DASHBOARD_DATA: process.env.BLOOM_DASHBOARD_DATA };
  process.env.HOME = process.env.USERPROFILE = home;
  delete process.env.BLOOM_DASHBOARD_DATA;
  t.after(() => {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  });
  return home;
}
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
const ourHooks = settings => Object.values(settings.hooks || {}).flatMap(groups => groups.flatMap(g => g.hooks)).filter(h => (h.args || [])[0]?.endsWith("hook.mjs") && /\/hook$/.test(h.args[1] || ""));

// A developer's own hooks, which no run of the installer may touch, beside every form of the
// service's hooks that earlier versions wrote.
const OWN = {
  SessionStart: [{ hooks: [{ type: "command", command: "node \"C:/me/my-start.mjs\"" }] }],
  Stop: [{ hooks: [{ type: "http", url: "http://127.0.0.1:9999/mine" }, { type: "command", command: "node", args: ["/me/hook.mjs"] }] }],
};
const OLD = {
  SessionStart: [...OWN.SessionStart, { hooks: [{ type: "command", command: "node \"C:/clone/orca-bloom-dashboard-plugin/server/hook-session.mjs\"", timeout: 5 }] }],
  Stop: [...OWN.Stop, { hooks: [{ type: "http", url: "http://127.0.0.1:47600/hook", headers: { "x-bloom-key": "k" }, timeout: 2 }] }],
  PostToolUse: [{ matcher: "Bash|PowerShell|Edit|Write|MultiEdit|NotebookEdit", hooks: [{ type: "http", url: "http://127.0.0.1:47600/hook", headers: { "x-bloom-key": "k" }, timeout: 2 }] }],
};

test("the old HTTP hooks and the old SessionStart command give way to one command hook per event, and the developer's own hooks stay", () => {
  const out = withHooks({ model: "opus", hooks: OLD }, { key: "k2", dir });
  assert.equal(out.model, "opus");
  assert.deepEqual(out.hooks.SessionStart[0], OWN.SessionStart[0]);
  assert.deepEqual(out.hooks.Stop[0], OWN.Stop[0]);
  const ours = ourHooks(out);
  assert.equal(ours.length, HOOKS.length);
  assert.ok(!JSON.stringify(out).includes("hook-session"));
  assert.ok(!Object.values(out.hooks).flat().some(g => g.hooks.some(h => h.type === "http" && h.url.endsWith("/hook"))));
  for (const h of ours) {
    // Exec form: node itself, with no shell, and the address and key as arguments.
    assert.equal(h.command, "node");
    assert.deepEqual(h.args.slice(1), [`http://127.0.0.1:${Number(process.env.BLOOM_DASHBOARD_PORT || 47600)}/hook`, "k2"]);
  }
  assert.equal(out.hooks.PostToolUse[0].matcher, "Bash|PowerShell|Edit|Write|MultiEdit|NotebookEdit");
  assert.equal(out.hooks.PostToolUse[0].hooks[0].async, true);
  // Claude Code may end before an async hook at its last moment has sent anything.
  assert.equal(out.hooks.SessionEnd[0].hooks[0].async, undefined);
});

test("writing the hooks again changes nothing, and removing them leaves only the developer's own", () => {
  const once = withHooks({ hooks: OLD }, { key: "k", dir });
  assert.deepEqual(withHooks(once, { key: "k", dir }), once);
  assert.deepEqual(withHooks(once, { key: "k", dir, remove: true }), { hooks: OWN });
  assert.deepEqual(withHooks(withHooks({}, { key: "k", dir }), { key: "k", dir, remove: true }), {});
});

function runHook(port, payload, env = {}) {
  return new Promise(resolve => {
    const started = Date.now();
    const p = spawn(process.execPath, [hookScript, `http://127.0.0.1:${port}/hook`, "the-key"], { env: { ...process.env, ...env } });
    let out = "";
    p.stdout.on("data", c => { out += c; });
    p.stderr.on("data", c => { out += c; });
    p.on("close", code => resolve({ code, out, ms: Date.now() - started }));
    p.stdin.end(JSON.stringify(payload));
  });
}

test("with no service listening, the hook says nothing and exits 0 at once", async () => {
  const free = await new Promise(resolve => { const s = http.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
  const r = await runHook(free, { session_id: "s", hook_event_name: "Stop" });
  assert.deepEqual({ code: r.code, out: r.out }, { code: 0, out: "" });
  assert.ok(r.ms < 1500, `took ${r.ms} ms`);
});

test("with the service listening, the hook sends it the payload, the key and the session's process id", async t => {
  const got = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", c => { body += c; });
    req.on("end", () => { got.push({ url: req.url, key: req.headers["x-bloom-key"], body: JSON.parse(body) }); res.end("{}"); });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const payload = { session_id: "s", hook_event_name: "PostToolUse", tool_name: "Bash", cwd: "/w" };
  const r = await runHook(server.address().port, payload, { CLAUDE_PID: "4242" });
  assert.deepEqual({ code: r.code, out: r.out }, { code: 0, out: "" });
  assert.deepEqual(got, [{ url: "/hook", key: "the-key", body: { payload, pid: 4242 } }]);
});

test("on a Bloom developer's machine the hooks go into ~/.claude/settings.json, keeping a backup, and out of the worker's folder", t => {
  const home = inTempHome(t);
  const user = path.join(home, ".claude", "settings.json");
  fs.mkdirSync(path.dirname(user), { recursive: true });
  fs.writeFileSync(user, JSON.stringify({ hooks: OLD }));
  const worker = path.join(home, ".orca", "bots", "w1");
  fs.mkdirSync(path.join(worker, ".claude"), { recursive: true });
  fs.writeFileSync(path.join(worker, "bot.json"), JSON.stringify({ name: "Greenhouse Worker" }));
  fs.writeFileSync(path.join(worker, ".claude", "settings.json"), JSON.stringify(withHooks({}, { key: "k", dir })));
  installHooks(false);
  assert.equal(ourHooks(readJson(user)).length, HOOKS.length);
  assert.deepEqual(readJson(path.join(home, ".claude", "bloom-dashboard", "settings.before-hooks.json")), { hooks: OLD });
  assert.deepEqual(readJson(path.join(worker, ".claude", "settings.json")), {});
  installHooks(true);
  assert.deepEqual(readJson(user), { hooks: OWN });
});

test("on a Greenhouse-only machine the hooks go only into the worker's folder, and switching back moves them again", t => {
  const home = inTempHome(t);
  const user = path.join(home, ".claude", "settings.json");
  fs.mkdirSync(path.dirname(user), { recursive: true });
  fs.writeFileSync(user, JSON.stringify(withHooks({ hooks: OWN }, { key: "k", dir })));
  const worker = path.join(home, ".orca", "bots", "w1");
  fs.mkdirSync(worker, { recursive: true });
  fs.writeFileSync(path.join(worker, "bot.json"), JSON.stringify({ name: "Greenhouse Worker" }));
  const inWorker = path.join(worker, ".claude", "settings.json");

  writeSetup({ use: "greenhouse-only" });
  const lines = installHooks(false);
  assert.deepEqual(readJson(user), { hooks: OWN });
  assert.equal(ourHooks(readJson(inWorker)).length, HOOKS.length);
  assert.equal(lines.length, 2);

  writeSetup({ use: "bloom-developer" });
  installHooks(false);
  assert.equal(ourHooks(readJson(user)).length, HOOKS.length);
  assert.deepEqual(readJson(inWorker), {});
});

test("on a Greenhouse-only machine with no worker yet, no session gets the hooks", t => {
  const home = inTempHome(t);
  writeSetup({ use: "greenhouse-only" });
  const lines = installHooks(false);
  assert.ok(!fs.existsSync(path.join(home, ".claude", "settings.json")));
  assert.match(lines.at(-1), /no Orca bot named "Greenhouse Worker"/);
});

test("after --uninstall the automatic runs leave the dashboard out, until a run without --unless-uninstalled", t => {
  inTempHome(t);
  assert.equal(leftOut(["--unless-uninstalled"]), "", "a machine that never uninstalled is set up as before");
  assert.equal(readSetup().dashboardUninstalled, undefined);
  assert.equal(leftOut(["--uninstall"]), "");
  assert.ok(readSetup().dashboardUninstalled);
  assert.match(leftOut(["--unless-uninstalled"]), /left out/);
  assert.match(leftOut(["--no-plugin", "--unless-uninstalled"]), /left out/);
  assert.equal(leftOut([]), "", "the developer's own run");
  assert.equal(readSetup().dashboardUninstalled, undefined);
  assert.equal(leftOut(["--unless-uninstalled"]), "");
});

test("after --uninstall, loading the Orca plugin neither sets up the service nor asks Orca anything", t => {
  const home = inTempHome(t);
  // An orca that records each call.
  const calls = path.join(home, "orca-calls.txt");
  const fake = path.join(home, "fake-orca.mjs");
  fs.writeFileSync(fake, `import fs from "node:fs"; fs.appendFileSync(${JSON.stringify(calls)}, process.argv.slice(2).join(" ") + "\\n"); console.log("{}");`);
  writeSetup({ dashboardUninstalled: "2026-12-31T00:00:00.000Z" });
  const saved = process.env.ORCA_CLI_COMMAND;
  process.env.ORCA_CLI_COMMAND = fake;
  t.after(() => { if (saved === undefined) delete process.env.ORCA_CLI_COMMAND; else process.env.ORCA_CLI_COMMAND = saved; });
  const result = loadOrcaPlugins();
  assert.equal(result.uninstalled, "2026-12-31T00:00:00.000Z");
  assert.deepEqual(result.plugins, []);
  assert.ok(!fs.existsSync(calls));
  assert.ok(!fs.existsSync(path.join(home, ".claude", "settings.json")));
});

test("install.mjs --uninstall removes the hooks and records it; --unless-uninstalled then writes nothing", t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "dashboard-install-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 }));
  const user = path.join(home, ".claude", "settings.json");
  fs.mkdirSync(path.dirname(user), { recursive: true });
  fs.writeFileSync(user, JSON.stringify(withHooks({ hooks: OWN }, { key: "k", dir })));
  // No orca, and a port that nothing uses, so that nothing on this machine is touched.
  const env = { ...process.env, HOME: home, USERPROFILE: home, ORCA_CLI_COMMAND: path.join(home, "no-such-orca"), BLOOM_DASHBOARD_PORT: "47691" };
  delete env.BLOOM_DASHBOARD_DATA;
  const run = (...args) => spawnSync(process.execPath, [path.join(here, "install.mjs"), ...args], { encoding: "utf8", env });
  let r = run("--uninstall");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(readJson(user), { hooks: OWN });
  assert.ok(readJson(path.join(home, ".claude", "bloom-team-skills-setup.json")).dashboardUninstalled);
  r = run("--unless-uninstalled");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /left out/);
  assert.deepEqual(readJson(user), { hooks: OWN });
});
