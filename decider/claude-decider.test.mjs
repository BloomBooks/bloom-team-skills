// Tests for claude-decider.mjs: when a decider is shown in a chat, what it writes and prints there,
// and the served page's bar. Run: node --test decider/claude-decider.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { parseArgs, inChat, pageFileName, visualTitle, showInChat, servedPage, settle, spawnOrca, openUrl, showMini } from "./claude-decider.mjs";
import { watcherFiles, takeSettled, TICK_MS, processRunning, SENDING, END_TRIES } from "./watcher.mjs";
import { pendingStore } from "./pending.mjs";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "claude-decider-test-"));
test.after(() => fs.rmSync(scratch, { recursive: true, force: true }));

// Stand-ins for build-form.mjs's prepare and buildPage, which record how they were called.
function stubs(id = "plan-5d2e") {
  const calls = { prepare: [], buildPage: [], watchers: 0 };
  return {
    env: { ORCA_CHAT_SCRATCH_DIR: scratch, ORCA_AGENT_SESSION_ID: "s-1", ORCA_AGENT_SESSION_SPAWN_TOKEN: "secret", ORCA_CLI_COMMAND: "C:/orca.exe" },
    cwd: "D:/repo", tmp: fs.mkdtempSync(path.join(scratch, "pending-")), now: 5,
    calls,
    prepare: (form, opts) => { calls.prepare.push(opts); if (form.bad) throw new Error("A decider shown in a chat carries the reminder"); return { ...form, id }; },
    buildPage: (d, opts) => { calls.buildPage.push(opts); return `<p>${d.id} ${opts.mode} ${opts.watcher}</p>`; },
    startWatcher: () => { calls.watchers++; },
  };
}

test("a decider is shown in a chat when the chat's scratch folder and session are known, unless --browser was given", () => {
  const env = { ORCA_CHAT_SCRATCH_DIR: "C:/s", ORCA_AGENT_SESSION_ID: "a-1" };
  assert.equal(inChat(env, false), true);
  assert.equal(inChat(env, true), false);
  assert.equal(inChat({ ORCA_CHAT_SCRATCH_DIR: "C:/s" }, false), false);
  assert.equal(inChat({ ORCA_AGENT_SESSION_ID: "a-1" }, false), false);
});

test("parseArgs takes --browser, and says what is wrong for each kind of mistake", () => {
  assert.equal(parseArgs(["--name", "plan", "f.json", "--browser"]).browser, true);
  assert.match(parseArgs(["--name", "Plan", "f.json"]), /--name takes lowercase/);
  assert.match(parseArgs(["f.json"]), /--name is missing/);
  assert.match(parseArgs(["--name", "plan"]), /no form given/);
  assert.match(parseArgs(["--name", "plan", "f.json", "--timeout-min", "soon"]), /--timeout-min takes/);
  assert.match(parseArgs(["--name", "plan", "f.json", "g.json"]), /one form at a time/);
  assert.match(parseArgs(["--name", "plan", "f.json", "--wat"]), /unknown option --wat/);
});

test("--settled takes a form's id and nothing else", () => {
  assert.deepEqual(parseArgs(["--settled", "plan-5d2e"]), { settled: "plan-5d2e" });
  assert.match(parseArgs(["--settled"]), /--settled takes the form's id/);
  assert.match(parseArgs(["--settled", "../x"]), /--settled takes the form's id/);
  assert.match(parseArgs(["--settled", "a", "--name", "plan"]), /nothing else/);
});

test("settling one form stops only that form's watcher, and leaves no file behind", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "settle-test-"));
  try {
    const a = watcherFiles("form-a1", tmp), b = watcherFiles("form-b2", tmp);
    const looked = { a: [], b: [] };
    // Stands in for the two watchers' ticks: each takes only its own form's file.
    const pause = async () => { looked.a.push(takeSettled(a.settled)); looked.b.push(takeSettled(b.settled)); };
    assert.equal(await settle("form-a1", { tmp, pause }), "DECIDER_SETTLED form-a1: its watcher stopped listening");
    assert.deepEqual(looked, { a: [true], b: [false] });
    assert.equal(fs.existsSync(a.settled) || fs.existsSync(b.settled), false);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

// The line that --settled adds when the answers that the developer sent reached nobody.
const copyAgain = "\nIf the developer pressed Send on the form and the answers are not in this chat, they reached nobody: ask them to press Copy answers on the form and paste the answers into this chat.";

test("settling a form that no watcher takes within one and a half ticks says that no watcher answered, and removes the file", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "settle-test-"));
  try {
    let waited = 0;
    const said = await settle("form-c3", { tmp, pause: async ms => { waited += ms; } });
    assert.equal(said, "DECIDER_SETTLED form-c3: no watcher answered for this form, because its watcher left no log, so it never started." + copyAgain);
    assert.equal(waited, TICK_MS * 1.5);
    assert.equal(fs.existsSync(watcherFiles("form-c3", tmp).settled), false);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

// Settles form `id` with no watcher listening. When `lines` is given, its watcher's log holds them
// as the watcher's process 4242 wrote them, one a minute from 21:00; `running` says whether a
// process with that id runs, and `now` is the time of the settling. When `sid` is given, the
// watcher left that record for the dashboard service, whose key is `key` (null: no service runs),
// and `answer` answers each POST to the service.
async function settleWith(id, { lines, running = false, now = "2026-12-09T22:00:00.000Z", sid, key = "k", answer = () => ({ status: 200 }) } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "settle-test-"));
  try {
    const files = watcherFiles(id, tmp);
    fs.mkdirSync(path.dirname(files.log), { recursive: true });
    if (lines) fs.writeFileSync(files.log, lines.map((l, i) => `2026-12-09T21:0${i}:00.000Z [4242] ${l}\n`).join(""));
    if (sid) fs.writeFileSync(files.service, sid);
    const posts = [];
    const fetch = async (url, opts) => { posts.push(new URL(url).pathname + " " + opts.headers["x-bloom-key"]); return answer(posts.length); };
    const said = await settle(id, { tmp, pause: async () => {}, service: { origin: "http://127.0.0.1:1", key }, fetch,
      isRunning: pid => pid === 4242 && running, now: () => Date.parse(now) });
    return { said, posts, kept: fs.existsSync(files.service) };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

const silentLog = [
  'started for the decider form-d4 ("preflight-9129")',
  "clipboard.ps1 is watching the clipboard",
  "the dashboard service does not answer (fetch failed); carrying on without it, and trying again every minute",
];

test("settling a form whose watcher was killed without a word says so, gives its last log line, and says to copy the answers again; a process that has its id changes nothing, since a live watcher would have taken the file", async () => {
  for (const running of [false, true]) {
    const { said } = await settleWith("form-d4", { lines: silentLog, running });
    assert.match(said, /^DECIDER_SETTLED form-d4: no watcher answered for this form, because its watcher was killed from outside without a word .*at 2026-12-09T21:02:00\.000Z: "the dashboard service does not answer \(fetch failed\)/);
    assert.ok(said.endsWith(copyAgain), said);
  }
});

const sendingLog = [...silentLog, SENDING];

test("settling a form whose watcher is still sending the answers says to wait for them and not to paste, and leaves its record to the watcher, which ends it once Orca answers", async () => {
  const { said, posts, kept } = await settleWith("form-d4", { lines: sendingLog, running: true, now: "2026-12-09T21:04:00.000Z", sid: "e".repeat(24) });
  assert.deepEqual(posts, []);
  assert.equal(kept, true);
  assert.equal(said, "DECIDER_SETTLED form-d4: no watcher answered for this form, because its watcher (process 4242) is still sending the answers to the chat, which it began at 2026-12-09T21:03:00.000Z.\n" +
    "Wait a few minutes for the answers to arrive in this chat; if none do, run this command again.");
});

test("a line that another part of the watcher logs during the send leaves it still sending, and a send that failed does not", async () => {
  const registered = "registered with the dashboard service as " + "f".repeat(24);
  const { said } = await settleWith("form-d4", { lines: [...sendingLog, registered], running: true, now: "2026-12-09T21:04:30.000Z" });
  assert.ok(said.includes("is still sending the answers to the chat, which it began at 2026-12-09T21:03:00.000Z"), said);
  const failed = await settleWith("form-d4", { lines: [...sendingLog, registered, "could not send the answers to the chat: HTTP 500"], running: true, now: "2026-12-09T21:05:30.000Z" });
  assert.ok(failed.said.includes("was killed from outside without a word") && failed.said.endsWith(copyAgain), failed.said);
});

test("a watcher whose send began longer ago than Orca allows, or whose process is gone, counts as killed, though a process with its id runs", async () => {
  for (const o of [{ running: true, now: "2026-12-09T21:06:00.000Z" }, { running: false, now: "2026-12-09T21:04:00.000Z" }]) {
    const { said } = await settleWith("form-d4", { lines: sendingLog, ...o });
    assert.ok(said.startsWith('DECIDER_SETTLED form-d4: no watcher answered for this form, because its watcher was killed from outside without a word'), said);
    assert.ok(said.endsWith(copyAgain), said);
  }
});

test("processRunning finds this process and not one that has exited", () => {
  assert.equal(processRunning(process.pid), true);
  const child = spawnSync(process.execPath, ["-e", "0"]);
  assert.equal(processRunning(child.pid), false);
});

for (const [how, reason, lines] of [
  ["crashed", "the crash", ['started for the decider form-e5 ("plan")', "crashed on an uncaught error: TypeError: boom", "the process exited with code 1"]],
  ["gave up", "its reason", ['started for the decider form-e5 ("plan")', "ended: its Orca session is gone", "the process exited with code 3"]],
]) {
  test(`settling a form whose watcher ${how} gives ${reason}, and says to copy the answers again`, async () => {
    const { said } = await settleWith("form-e5", { lines });
    const end = lines.at(-2);
    assert.equal(said, `DECIDER_SETTLED form-e5: no watcher answered for this form, because its watcher had ended at 2026-12-09T21:0${lines.length - 2}:00.000Z: "${end}".` + copyAgain);
  });
}

test("settling a form that ended while its watcher went on for others gives the reason, though the watcher logged what the dashboard service said after it", async () => {
  const lines = ['started for the decider form-e5 ("plan")', "could not send the answers to the chat: no such chat", "ended: the send failed", "told the dashboard service that the decider no longer waits; it ended its record " + "a".repeat(24)];
  const { said } = await settleWith("form-e5", { lines, running: true });
  assert.equal(said, 'DECIDER_SETTLED form-e5: no watcher answered for this form, because its watcher had ended at 2026-12-09T21:02:00.000Z: "ended: the send failed".' + copyAgain);
});

test("settling a form whose first watcher crashed and whose next one was killed says that it was killed", async () => {
  const { said } = await settleWith("form-e5", { lines: ['started for the decider form-e5 ("plan")', "crashed on an uncaught error: TypeError: boom", "the process exited with code 1", 'started for the decider form-e5 ("plan")', "clipboard.ps1 is watching the clipboard"] });
  assert.match(said, /was killed from outside without a word .*"clipboard\.ps1 is watching the clipboard"/);
});

test("settling a form whose watcher already delivered the answers says only how it ended", async () => {
  const { said } = await settleWith("form-g7", { lines: [
    'started for the decider form-g7 ("plan")',
    "delivered the answers to the chat (Orca message m1)",
    "ended: the answers were delivered",
    "the process exited with code 0",
  ] });
  assert.equal(said, 'DECIDER_SETTLED form-g7: no watcher answered for this form, because its watcher had ended at 2026-12-09T21:02:00.000Z: "ended: the answers were delivered".');
});

test("settling a form whose gone watcher left a record on the dashboard service ends that record", async () => {
  const sid = "a".repeat(24);
  const r = await settleWith("form-d4", { sid, answer: () => ({ status: 200 }) });
  assert.deepEqual(r.posts, [`/decider/${sid}/done k`]);
  assert.equal(r.said, "DECIDER_SETTLED form-d4: no watcher answered for this form, because its watcher left no log, so it never started.\n" +
    `Ended the record (${sid}) that its watcher left on the dashboard service, so the dashboard no longer shows it.` + copyAgain);
  assert.equal(r.kept, false);
});

test("settling a form whose left record the service no longer has says so and forgets it", async () => {
  const r = await settleWith("form-e5", { sid: "b".repeat(24), answer: () => ({ status: 404 }) });
  assert.match(r.said, /\nThe dashboard service no longer had the record/);
  assert.equal(r.kept, false);
});

test("settling a form whose left record the service will not end says why and keeps the record's id for another try", async () => {
  const r = await settleWith("form-f6", { sid: "c".repeat(24), answer: () => ({ status: 500 }) });
  assert.equal(r.posts.length, END_TRIES);
  assert.match(r.said, /\nCould not end the record \(c+\) that its watcher left on the dashboard service: HTTP 500\.\n/);
  assert.equal(r.kept, true);
});

test("settling a form whose left record has no dashboard service to end it says so and sends nothing", async () => {
  const r = await settleWith("form-g7", { sid: "d".repeat(24), key: null });
  assert.deepEqual(r.posts, []);
  assert.match(r.said, /\nIts watcher left a record \(d+\) for the dashboard service, but no dashboard service runs on this machine\.\n/);
});

test("a form's own id, of any length, names the page and the watcher's log as it is", () => {
  const s = stubs("release-plan-6-5-1a2b3c4d");
  const r = showInChat({ form: { questions: [] }, name: "plan", topic: "t", platform: "win32", ...s });
  assert.equal(r.out[0], "DECIDER_INLINE file=decider-plan-release-plan-6-5-1a2b3c4d.html id=release-plan-6-5-1a2b3c4d watcher=listening");
  assert.ok(fs.existsSync(path.join(scratch, "decider-plan-release-plan-6-5-1a2b3c4d.html")));
  assert.deepEqual(pendingStore(s.tmp).ids(), ["release-plan-6-5-1a2b3c4d"]);
  assert.ok(r.out.at(-1).endsWith(path.join(s.tmp, "bloom-decider", "watcher-release-plan-6-5-1a2b3c4d.log")));
});

test("the page's file name holds only letters, digits, '.', '_' and '-'", () => {
  assert.equal(pageFileName("plan", "plan-5d2e"), "decider-plan-plan-5d2e.html");
  assert.equal(pageFileName("plan", "a b/c"), "decider-plan-a-b-c.html");
});

test("the title in the chat starts with Decisions, has no quote, brace or backslash, and is at most 120 characters", () => {
  assert.equal(visualTitle('BL-1 "fix" {x}\\y'), "Decisions: BL-1 fix xy");
  assert.equal(visualTitle("x".repeat(200)).length, 120);
});

test("in a chat on Windows: the page is written for a watcher, the form is pending, a watcher is started, and the agent is told to end its turn", () => {
  const s = stubs();
  const r = showInChat({ form: { questions: [] }, name: "plan", topic: "BL-1-x", platform: "win32", ...s });
  assert.equal(r.code, 0);
  assert.deepEqual(s.calls.prepare, [{ chat: true }]);
  assert.deepEqual(s.calls.buildPage, [{ mode: "chat", watcher: true }]);
  assert.equal(fs.readFileSync(path.join(scratch, "decider-plan-plan-5d2e.html"), "utf8"), "<p>plan-5d2e chat true</p>");
  assert.equal(s.calls.watchers, 1);
  assert.deepEqual(pendingStore(s.tmp).read("plan-5d2e"), { id: "plan-5d2e", name: "plan", topic: "BL-1-x", cwd: "D:/repo", orcaSession: "s-1", orcaEnv: { ORCA_CLI_COMMAND: "C:/orca.exe" }, createdAt: 5 }, "the session's token is not written to disk");
  assert.equal(r.out[0], "DECIDER_INLINE file=decider-plan-plan-5d2e.html id=plan-5d2e watcher=listening");
  assert.ok(r.out.includes('::orca-visual{file="decider-plan-plan-5d2e.html" title="Decisions: BL-1-x"}'));
  const settleLine = r.out.find(l => l.includes("--settled"));
  assert.match(settleLine, /^If the answers reach you any other way \(typed or pasted in this chat\), or you replace this form with a newer one, run `node ".*claude-decider\.mjs" --settled plan-5d2e` so that the watcher stops listening for it\.$/);
  assert.ok(r.out.some(l => l.includes("a message of theirs that starts '[[bloom-decider plan-5d2e]]'")));
});

test("in a chat with no watcher: no watcher starts, and the agent is told that the developer will paste the answers", () => {
  const s = stubs("q-1");
  const r = showInChat({ form: { questions: [] }, name: "plan", topic: "t", platform: "linux", ...s });
  assert.deepEqual(s.calls.buildPage, [{ mode: "chat", watcher: false }]);
  assert.equal(s.calls.watchers, 0);
  assert.deepEqual(pendingStore(s.tmp).ids(), []);
  assert.match(r.out[0], /watcher=none$/);
  assert.ok(r.out.some(l => /paste/.test(l)));
});

test("a form that prepare refuses in a chat is exit 2 with the refusal, and nothing is written or started", () => {
  const s = stubs("refused-1");
  const r = showInChat({ form: { bad: true }, name: "plan", topic: "t", platform: "win32", ...s });
  assert.deepEqual({ code: r.code, err: r.err }, { code: 2, err: "A decider shown in a chat carries the reminder" });
  assert.equal(fs.existsSync(path.join(scratch, "decider-plan-refused-1.html")), false);
  assert.equal(s.calls.watchers, 0);
  assert.deepEqual(pendingStore(s.tmp).ids(), []);
});

test("a served page gets the bar with the topic, the favicon, the title and the address to post to", () => {
  const html = servedPage("<!doctype html><html><head><title>x</title></head><body><main>form</main></body></html>", "BL-1 <fix>", "/answers/abc");
  assert.match(html, /<title>BL-1 &lt;fix&gt; · Decider<\/title>/);
  assert.match(html, /window\.DECIDER_ENDPOINT="\/answers\/abc"/);
  assert.match(html, /<link rel="icon" href="data:image\/svg\+xml,/);
  assert.match(html, /<body><div role="banner"[^]*BL-1 &lt;fix&gt;[^]*<main>form<\/main>/);
});

test("a chat page too big for Orca is refused, and nothing is written or watched", () => {
  const s = stubs("big-1");
  s.buildPage = () => "x".repeat(600 * 1024);
  const before = fs.readdirSync(scratch).length;
  const r = showInChat({ form: { questions: [] }, name: "big", topic: "t", platform: "win32", ...s });
  assert.equal(r.code, 2);
  assert.match(r.err, /600 KB, and Orca shows a page only under 512 KB/);
  assert.equal(fs.readdirSync(scratch).length, before);
  assert.equal(s.calls.watchers, 0);
  assert.deepEqual(pendingStore(s.tmp).ids(), []);
});

// Collects what a child process wrote, and its exit code or the error that kept it from starting.
const outcome = child => new Promise(resolve => {
  let out = "";
  child.stdout?.on("data", d => { out += d; });
  child.on("error", e => resolve({ error: e.message, out }));
  child.on("close", code => resolve({ code, out }));
});

test("spawnOrca runs a CLI whose path has spaces, an executable directly and a .cmd file through a shell", { skip: process.platform !== "win32" && "the .cmd case is Windows only" }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orca cli "));
  try {
    const exe = path.join(dir, "fake orca.exe");
    fs.copyFileSync(process.execPath, exe);
    assert.deepEqual(await outcome(spawnOrca(exe, ["-p", "40+2"])), { code: 0, out: "42\n" });
    const cmd = path.join(dir, "fake orca.cmd");
    fs.writeFileSync(cmd, "@echo %*\r\n");
    const r = await outcome(spawnOrca(cmd, ["terminal", "switch", "--terminal", "t-1", "--json"]));
    assert.equal(r.out.trim(), "terminal switch --terminal t-1 --json");
    assert.throws(() => spawnOrca(cmd, ["a&b"]), /a character that a shell could act on/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("openUrl with an opener that does not exist says so on stderr, and this process keeps running", async t => {
  const said = [];
  t.mock.method(console, "error", line => said.push(line));
  const child = openUrl("http://localhost:1/x", ["no-such-opener-" + process.pid, []]);
  await new Promise(resolve => child.on("error", () => setImmediate(resolve)));
  assert.equal(said.length, 1);
  assert.match(said[0], /Could not open http:\/\/localhost:1\/x in a browser .*open it by hand/);
});

test("the server that a form runs by itself answers only requests addressed to 127.0.0.1 or localhost", async () => {
  const { spawn } = await import("node:child_process");
  const http = await import("node:http");
  const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
  const env = { ...process.env, BLOOM_DASHBOARD_DATA: fs.mkdtempSync(path.join(scratch, "no-service-")) };
  delete env.ORCA_TERMINAL_HANDLE;
  const child = spawn(process.execPath, [path.join(here, "claude-decider.mjs"), "--name", "host-check", path.join(here, "sample-form.json"), "--topic", "host check", "--no-open", "--browser"], { env });
  let out = "";
  child.stdout.on("data", d => { out += d; });
  const exited = new Promise(resolve => child.on("close", resolve));
  try {
    const port = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("no DECIDER_URL: " + out)), 15000);
      child.stdout.on("data", () => { const m = /DECIDER_URL http:\/\/127\.0\.0\.1:(\d+)\//.exec(out); if (m) { clearTimeout(timer); resolve(Number(m[1])); } });
    });
    const ask = (method, urlPath, host, body = "") => new Promise((resolve, reject) => {
      const req = http.request({ host: "127.0.0.1", port, method, path: urlPath, headers: { host } }, res => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", d => { text += d; });
        res.on("end", () => resolve({ status: res.statusCode, text }));
      });
      req.on("error", reject);
      req.end(body);
    });
    assert.equal((await ask("GET", "/", `rebound.example:${port}`)).status, 403);
    const page = await ask("GET", "/", `localhost:${port}`);
    assert.equal(page.status, 200);
    const endpoint = JSON.parse(/window\.DECIDER_ENDPOINT=("[^"]+")/.exec(page.text)[1]);
    assert.equal((await ask("POST", endpoint, `rebound.example:${port}`, "forged")).status, 403);
    assert.equal((await ask("POST", endpoint, `127.0.0.1:${port}`, "the real answers")).status, 200);
    assert.equal(await exited, 0);
    assert.match(out, /=== DECIDER ANSWERS \(host-check\) ===\nthe real answers\n/);
    assert.doesNotMatch(out, /forged/);
  } finally {
    child.kill();
  }
});

test("--mini takes no other argument", () => {
  assert.deepEqual(parseArgs(["--mini"]), { mini: true });
  assert.match(parseArgs(["--mini", "May I?", "Yes"]), /the questions come on stdin/);
});

// Shows mini-deciders in a chat, and returns what showMini returned, the store and how often the watcher was started.
function miniInChat(lines, { platform = "win32", chat = true } = {}) {
  const tmp = fs.mkdtempSync(path.join(scratch, "mini-")), store = pendingStore(tmp);
  const env = { ...(chat ? { ORCA_CHAT_SCRATCH_DIR: tmp } : {}), ORCA_AGENT_SESSION_ID: "s-1", ORCA_AGENT_SESSION_SPAWN_TOKEN: "secret", ORCA_CLI_COMMAND: "C:/orca.exe" };
  let started = 0;
  const r = showMini({ lines, env, cwd: "D:/repo", startWatcher: () => started++, platform, store, now: 5 });
  return { r, store, tmp, started, files: fs.readdirSync(tmp).filter(f => f.endsWith(".html")) };
}

test("each mini-decider gets a page, a line for the reply and a pending record of its own, and one watcher is started for all", () => {
  const { r, store, tmp, started, files } = miniInChat('May I delete `old "x".json`? | Yes | No\nWhich [branch](https://x.org)? | master | 6.5');
  assert.equal(r.code, 0);
  assert.equal(started, 1);
  const pending = store.ids().map(store.read).sort((a, b) => (a.topic < b.topic ? -1 : 1));
  assert.deepEqual(pending.map(p => p.topic), ['May I delete old "x".json?', "Which branch?"]);
  assert.deepEqual({ ...pending[0], id: "", topic: "" }, { id: "", name: "mini-decider", topic: "", cwd: "D:/repo", orcaSession: "s-1", orcaEnv: { ORCA_CLI_COMMAND: "C:/orca.exe" }, createdAt: 5 });
  assert.deepEqual(files.sort(), pending.map(p => `${p.id}.html`).sort());
  assert.ok(r.out.includes(`::orca-visual{file="${pending[0].id}.html" title="May I delete old x.json?"}`), r.out.join("\n"));
  assert.ok(r.out.at(-1).includes("--settled <id>"));
  assert.equal(fs.readFileSync(path.join(store.dir, pending[0].id + ".json"), "utf8").includes("secret"), false, "the session's token is not written to disk");
  assert.ok(fs.existsSync(tmp));
});

test("outside an Orca chat on Windows, no mini-decider is shown and the agent is told how to ask instead", () => {
  for (const where of [{ platform: "darwin" }, { chat: false }]) {
    const { r, store, started, files } = miniInChat("Sure? | Yes", where);
    assert.equal(r.code, 2);
    assert.match(r.err, /Ask with AskUserQuestion/);
    assert.deepEqual([started, store.ids().length, files.length], [0, 0, 0]);
  }
});

test("when one mini-decider is refused, none is shown", () => {
  const { r, store, started, files } = miniInChat("Sure? | Yes\nWhat name? | ");
  assert.equal(r.code, 2);
  assert.match(r.err, /"What name\? \|" has an empty/);
  assert.deepEqual([started, store.ids().length, files.length], [0, 0, 0]);
});

test("settling a mini-decider that no watcher takes ends its pending record, so that a later watcher does not listen for it, and leaves the others", async () => {
  const tmp = fs.mkdtempSync(path.join(scratch, "settle-mini-")), store = pendingStore(tmp);
  for (const id of ["mini-00000001", "mini-00000002"]) store.add({ id });
  await settle("mini-00000001", { tmp, pause: async () => {} });
  assert.deepEqual(store.ids(), ["mini-00000002"]);
});
