// Tests for the watcher (watcher.mjs): what it does with what the clipboard reports, when it ends,
// and what it tells the dashboard service. Run: node --test decider/watcher.test.mjs
//
// The last test runs clipboard.ps1 against the real clipboard of this machine for a few seconds,
// and puts back the text that was on it. It runs only on Windows with DECIDER_CLIPBOARD_TRIAL=1.
// Run through private-clipboard.ps1, it has a clipboard of its own and leaves the developer's alone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import readline from "node:readline";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { pathToFileURL } from "node:url";
import { watch, serviceClient, parseArgs, eventQueue, sessionThere, sendToChat, SESSION_IDENTITY, clipboardReaderArgs, watcherFiles, takeSettled, logDeath, SENDING, END_TRIES } from "./watcher.mjs";
import { blockStart, BLOCK_END } from "./decider-format.mjs";

const MIN = 60_000, HOUR = 60 * MIN;
const block = id => `${blockStart(id)}\nDecisions from a decider form\n\n1. Which?\nPicked: This one\n\n${BLOCK_END}`;

// Runs `watch` over `steps`: each is an event, with `at` to move the clock first. Returns what
// happened: the result, what was sent, the answers to clipboard.ps1, the service's calls and the log.
async function run(steps, more = {}) {
  let clock = 1_000_000;
  const sent = [], replies = [], calls = [], log = [];
  async function* events() { for (const s of steps) { if (s.at !== undefined) clock = 1_000_000 + s.at; yield s.e; } }
  const result = await watch({
    id: "plan-5d2e", name: "plan", events: events(), now: () => clock, log: l => log.push(l),
    send: async b => { sent.push(b); return "msg_1"; },
    reply: async w => { replies.push(w); },
    sessionAlive: async () => true,
    service: { start: () => calls.push("start"), end: async delivered => { calls.push(delivered ? "end delivered" : "end"); } },
    ...more,
  });
  return { result, sent, replies, calls, log };
}

test("answers of another form are ignored, clipboard.ps1 is told to carry on, and the watcher keeps waiting for its own", async () => {
  const r = await run([{ e: { text: block("other-1") } }, { e: { tick: true }, at: MIN }, { e: { text: block("plan-5d2e") } }]);
  assert.deepEqual(r.sent, [block("plan-5d2e")]);
  assert.deepEqual(r.replies, ["ignore", "restore"]);
  assert.equal(r.result.code, 0);
});

test("the text copied around the answers block is not sent", async () => {
  const r = await run([{ e: { text: "before it\r\n" + block("plan-5d2e").replace(/\n/g, "\r\n") + "\r\nafter it" } }]);
  assert.deepEqual(r.sent, [block("plan-5d2e")]);
});

test("clipboard.ps1 is told to restore the clipboard only after the send worked", async () => {
  const order = [];
  await run([{ e: { text: block("plan-5d2e") } }], { send: async () => { order.push("send"); return "m"; }, reply: async w => { order.push(w); } });
  assert.deepEqual(order, ["send", "restore"]);
});

test("while the answers are being sent, the log's last line is the one that --settled reads as a watcher still sending", async () => {
  const log = [];
  let lastWhileSending;
  await run([{ e: { text: block("plan-5d2e") } }], { log: l => log.push(l), send: async () => { lastWhileSending = log.at(-1); return "m"; } });
  assert.equal(lastWhileSending, SENDING);
});

test("a failed send tells clipboard.ps1 to keep the answers block on the clipboard, and exits non-zero", async () => {
  const r = await run([{ e: { text: "x " + block("plan-5d2e") + " y" } }], { send: async () => { throw new Error("no_active_sender_terminal"); } });
  assert.deepEqual(r.replies, ["keep"]);
  assert.equal(r.result.code, 1);
  assert.ok(r.log.some(l => l.includes("no_active_sender_terminal")));
  assert.deepEqual(r.calls, ["start", "end"]);
});

test("a service that cannot be reached does not stop the answers from being delivered", async () => {
  const down = { start: () => { throw new Error("ECONNREFUSED"); }, end: async () => { throw new Error("ECONNREFUSED"); } };
  const r = await run([{ e: { text: block("plan-5d2e") } }], { service: down });
  assert.equal(r.result.code, 0);
  assert.deepEqual(r.sent, [block("plan-5d2e")]);
});

test("the service is told when the answers were delivered", async () => {
  const r = await run([{ e: { text: block("plan-5d2e") } }]);
  assert.deepEqual(r.calls, ["start", "end delivered"]);
});

test("the watcher ends when two checks in a row find its session gone, and asks no more often than every 5 minutes", async () => {
  let asked = 0;
  const steps = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(m => ({ e: { tick: true }, at: m * MIN }));
  const r = await run(steps, { sessionAlive: async () => { asked++; return false; } });
  assert.equal(r.result.code, 3);
  assert.match(r.result.why, /session is gone/);
  assert.equal(asked, 2, "asked at 5 and 10 minutes");
  assert.deepEqual(r.calls, ["start", "end"]);
});

test("a check that fails counts as the session being there", async () => {
  const steps = [5, 10, 15, 20].map(m => ({ e: { tick: true }, at: m * MIN }));
  const r = await run(steps, { sessionAlive: async () => { throw new Error("Orca is not running"); } });
  assert.match(r.result.why, /clipboard.ps1 stopped/);
});

test("the watcher ends at its age limit", async () => {
  const r = await run([{ e: { tick: true }, at: 71 * HOUR }, { e: { tick: true }, at: 72 * HOUR }, { e: { text: block("plan-5d2e") } }]);
  assert.equal(r.result.code, 3);
  assert.match(r.result.why, /72 hours/);
  assert.deepEqual(r.sent, []);
});

test("a form that the session settled ends the watcher at its next tick: exit 0, the service is told it no longer waits, and clipboard.ps1 gets no answer", async () => {
  let looks = 0;
  const r = await run([{ e: { tick: true }, at: 2000 }, { e: { tick: true }, at: 4000 }, { e: { text: block("plan-5d2e") } }],
    { settled: () => ++looks === 2 });
  assert.deepEqual({ code: r.result.code, replied: r.result.replied }, { code: 0, replied: false });
  assert.deepEqual(r.calls, ["start", "end"]);
  assert.deepEqual(r.replies, []);
  assert.deepEqual(r.sent, []);
  assert.ok(r.log.includes("ended: the session settled the form another way (exit 0)"), r.log.join("\n"));
});

test("the watcher's result says whether clipboard.ps1 was told restore or keep", async () => {
  assert.equal((await run([{ e: { text: block("plan-5d2e") } }])).result.replied, true, "restore");
  assert.equal((await run([{ e: { text: block("plan-5d2e") } }], { send: async () => { throw new Error("x"); } })).result.replied, true, "keep");
  assert.equal((await run([{ e: { text: block("other-1") } }])).result.replied, false, "ignore only");
  assert.equal((await run([{ e: { text: block("plan-5d2e") } }], { reply: async () => { throw new Error("EPIPE"); } })).result.replied, false, "a reply that did not get through");
});

test("a form is settled at the next tick even while Orca has not answered about the session", async () => {
  // The question to Orca never comes back; the tick two seconds later still sees the settling.
  let looks = 0;
  const r = await run([{ e: { tick: true }, at: 5 * MIN }, { e: { tick: true }, at: 5 * MIN + 2000 }],
    { sessionAlive: () => new Promise(() => {}), settled: () => ++looks === 2 });
  assert.equal(r.result.code, 0);
  assert.match(r.result.why, /settled/);
});

test("takeSettled says true once for a settled file and takes it away", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "watcher-test-"));
  try {
    const a = watcherFiles("form-a1", tmp);
    fs.mkdirSync(path.dirname(a.settled), { recursive: true });
    fs.writeFileSync(a.settled, "1");
    assert.equal(takeSettled(a.settled), true);
    assert.equal(fs.existsSync(a.settled), false);
    assert.equal(takeSettled(a.settled), false);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test("the watcher logs no clipboard text", async () => {
  const r = await run([{ e: { text: "hunter2 " + block("other-1") } }, { e: { text: "s3cret " + block("plan-5d2e") } }]);
  assert.ok(!r.log.some(l => /hunter2|s3cret|Picked/.test(l)), r.log.join("\n"));
});

test("eventQueue gives what was pushed, in order, and ends when closed", async () => {
  const q = eventQueue();
  setTimeout(() => { q.push({ tick: true }); q.push({ text: "a" }); q.close(); }, 5);
  const got = [];
  for await (const e of q) got.push(e);
  assert.deepEqual(got, [{ tick: true }, { text: "a" }]);
});

// A fetch that answers from `routes` (a function of method and path), recording each request.
function fakeFetch(routes) {
  const seen = [];
  const fetch = async (url, opts = {}) => {
    const p = new URL(url).pathname, method = opts.method || "GET";
    seen.push(method + " " + p + (opts.body ? " " + opts.body : ""));
    const [status, body] = await routes(method, p, seen.length);
    return { ok: status === 200, status, json: async () => body };
  };
  return { fetch, seen };
}
const decider = { name: "plan", topic: "t", cwd: "D:/w", chat: { orcaSession: "s-1", title: "Chat" } };

test("the service client registers the decider without a page, keeps it alive, and registers again when the service drops it", async () => {
  let waits = 0;
  const { fetch, seen } = fakeFetch(async (m, p) => {
    if (m === "POST" && p === "/decider") return [200, { ok: true, id: "a".repeat(24) }];
    if (p.endsWith("/wait")) { waits++; if (waits === 2) return [404, {}]; if (waits > 3) await new Promise(() => {}); return [200, { answered: false }]; }
    if (p.endsWith("/done")) return [200, { ok: true }];
    return [404, {}];
  });
  const client = serviceClient({ origin: "http://127.0.0.1:1", key: "k", decider, fetch, pause: async () => {} });
  client.start();
  await new Promise(r => setTimeout(r, 20));
  await client.end(true);
  const posts = seen.filter(s => s.startsWith("POST /decider "));
  assert.equal(posts.length, 2, "registered, then again after the 404");
  assert.deepEqual(JSON.parse(posts[0].slice("POST /decider ".length)), decider);
  assert.ok(!("html" in JSON.parse(posts[0].slice("POST /decider ".length))));
  assert.equal(seen.at(-1), `POST /decider/${"a".repeat(24)}/done {"delivered":true}`);
});

test("with no service, the client says so once in the log and keeps trying", async () => {
  const log = [];
  let tries = 0;
  const fetch = async () => { tries++; throw new Error("fetch failed"); };
  const client = serviceClient({ origin: "http://127.0.0.1:1", key: "k", decider, fetch, log: l => log.push(l), pause: async () => { if (tries > 3) await new Promise(() => {}); } });
  client.start();
  await new Promise(r => setTimeout(r, 20));
  await client.end(true);
  assert.equal(tries, 4);
  assert.equal(log.filter(l => l.includes("does not answer")).length, 1);
});

test("a wait that comes back at once with something unexpected is followed by a pause, so the loop never runs flat out", async () => {
  let waits = 0;
  const pauses = [];
  const { fetch } = fakeFetch(async (m, p) => {
    if (m === "POST" && p === "/decider") return [200, { ok: true, id: "b".repeat(24) }];
    if (p.endsWith("/wait")) { waits++; return waits % 2 ? [500, { ok: false }] : [200, { answered: true, answers: "x" }]; }
    return [200, { ok: true }];
  });
  const client = serviceClient({ origin: "http://127.0.0.1:1", key: "k", decider, fetch,
    pause: async ms => { pauses.push(ms); if (pauses.length >= 4) await new Promise(() => {}); } });
  client.start();
  await new Promise(r => setTimeout(r, 20));
  await client.end(false);
  assert.equal(waits, 4, "one wait per pause");
  assert.deepEqual(pauses, [3000, 3000, 3000, 3000]);
});

test("a normal wait, which the service holds open, is followed by the next one with no pause", async () => {
  let clock = 0, waits = 0;
  const pauses = [];
  const { fetch } = fakeFetch(async (m, p) => {
    if (m === "POST" && p === "/decider") return [200, { ok: true, id: "c".repeat(24) }];
    if (p.endsWith("/wait")) { waits++; if (waits > 3) await new Promise(() => {}); clock += 50_000; return [200, { answered: false }]; }
    return [200, { ok: true }];
  });
  const client = serviceClient({ origin: "http://127.0.0.1:1", key: "k", decider, fetch, now: () => clock, pause: async ms => { pauses.push(ms); } });
  client.start();
  await new Promise(r => setTimeout(r, 20));
  await client.end(false);
  assert.deepEqual(pauses, []);
});

test("a service that refuses the decider is logged as a refusal, once, and asked again after a minute", async () => {
  const log = [], pauses = [];
  const { fetch } = fakeFetch(async () => [500, { ok: false }]);
  const client = serviceClient({ origin: "http://127.0.0.1:1", key: "k", decider, fetch, log: l => log.push(l),
    pause: async ms => { pauses.push(ms); if (pauses.length >= 3) await new Promise(() => {}); } });
  client.start();
  await new Promise(r => setTimeout(r, 20));
  await client.end(false);
  assert.deepEqual(log, ["the dashboard service refused the decider (HTTP 500); carrying on without it, and trying again every minute"]);
  assert.deepEqual(pauses, [60_000, 60_000, 60_000]);
});

test("end during a registration waits for it and ends the record that it makes; no registration starts after end", async () => {
  let answerRegistration;
  const { fetch, seen } = fakeFetch(async (m, p) => {
    if (m === "POST" && p === "/decider") return new Promise(r => { answerRegistration = () => r([200, { ok: true, id: "d".repeat(24) }]); });
    if (p.endsWith("/wait")) return new Promise(() => {});
    return [200, { ok: true }];
  });
  const client = serviceClient({ origin: "http://127.0.0.1:1", key: "k", decider, fetch, pause: async () => {} });
  client.start();
  await new Promise(r => setTimeout(r, 5));
  const ending = client.end(false);
  answerRegistration();
  await ending;
  await new Promise(r => setTimeout(r, 5));
  assert.deepEqual(seen.map(s => s.split(" ").slice(0, 2).join(" ")), ["POST /decider", `POST /decider/${"d".repeat(24)}/done`]);

  const later = fakeFetch(async () => [200, { ok: true, id: "e".repeat(24) }]);
  const ended = serviceClient({ origin: "http://127.0.0.1:1", key: "k", decider, fetch: later.fetch, pause: async () => {} });
  await ended.end(false);
  ended.start();
  await new Promise(r => setTimeout(r, 5));
  assert.deepEqual(later.seen, []);
});

// A client that has registered as `sid` and whose waits the service holds open, so that `end` is
// the next thing it sends; `done` answers each POST /decider/<sid>/done in turn.
async function registeredClient(sid, done) {
  const log = [], remembered = [], pauses = [];
  let dones = 0;
  const { fetch, seen } = fakeFetch(async (m, p) => {
    if (m === "POST" && p === "/decider") return [200, { ok: true, id: sid }];
    if (p.endsWith("/wait")) return new Promise(() => {});
    if (p.endsWith("/done")) return done(++dones);
    return [404, {}];
  });
  const client = serviceClient({ origin: "http://127.0.0.1:1", key: "k", decider, fetch, log: l => log.push(l),
    remember: s => remembered.push(s), pause: async ms => { pauses.push(ms); } });
  client.start();
  await new Promise(r => setTimeout(r, 5));
  return { client, log, remembered, pauses, seen };
}

test("end logs that the service ended the record, and forgets the record's id", async () => {
  const sid = "f".repeat(24);
  const c = await registeredClient(sid, () => [200, { ok: true }]);
  await c.client.end(true);
  assert.deepEqual(c.remembered, [sid, null]);
  assert.equal(c.log.at(-1), `told the dashboard service that the decider was answered; it ended its record ${sid}`);
});

test("end asks again when the service answers its done with an error, and stops at the first success", async () => {
  const sid = "1".repeat(24);
  const c = await registeredClient(sid, n => n === 1 ? [500, { ok: false }] : [200, { ok: true }]);
  await c.client.end(false);
  assert.equal(c.seen.filter(s => s.startsWith(`POST /decider/${sid}/done`)).length, 2);
  assert.deepEqual(c.pauses, [2000]);
  assert.deepEqual(c.remembered, [sid, null]);
  assert.match(c.log.at(-1), /no longer waits; it ended its record/);
});

test("end asks again when the service does not answer its done", async () => {
  const sid = "2".repeat(24);
  const c = await registeredClient(sid, n => { if (n === 1) throw new Error("fetch failed"); return [200, { ok: true }]; });
  await c.client.end(true);
  assert.equal(c.seen.filter(s => s.includes("/done")).length, 2);
  assert.deepEqual(c.remembered, [sid, null]);
});

test("end that the service never accepts gives up after END_TRIES, says so, and keeps the record's id for --settled", async () => {
  const sid = "3".repeat(24);
  const c = await registeredClient(sid, () => [500, { ok: false }]);
  await c.client.end(true);
  assert.equal(c.seen.filter(s => s.includes("/done")).length, END_TRIES);
  assert.deepEqual(c.remembered, [sid]);
  assert.equal(c.log.at(-1), `could not end the dashboard service's record ${sid} (HTTP 500), so the dashboard may still show this decider as needing a decision; claude-decider.mjs --settled ends it`);
});

test("end does not ask again when the connection is refused, since no service runs then", async () => {
  const sid = "5".repeat(24);
  const refused = () => { throw Object.assign(new Error("fetch failed"), { cause: { code: "ECONNREFUSED" } }); };
  const c = await registeredClient(sid, refused);
  await c.client.end(true);
  assert.equal(c.seen.filter(s => s.includes("/done")).length, 1);
  assert.deepEqual(c.pauses, []);
  assert.deepEqual(c.remembered, [sid]);
  assert.match(c.log.at(-1), /could not end the dashboard service's record 5+ \(fetch failed\)/);
});

test("end that finds the service has no such record says so, does not ask again, and forgets the id", async () => {
  const sid = "4".repeat(24);
  const c = await registeredClient(sid, () => [404, { ok: false }]);
  await c.client.end(true);
  assert.equal(c.seen.filter(s => s.includes("/done")).length, 1);
  assert.deepEqual(c.remembered, [sid, null]);
  assert.match(c.log.at(-1), /had no record 4+ \(HTTP 404\)/);
});

test("with no service key, the client sends nothing", async () => {
  const { fetch, seen } = fakeFetch(async () => [200, {}]);
  const client = serviceClient({ origin: "http://127.0.0.1:1", key: null, decider, fetch });
  client.start();
  await client.end(true);
  assert.deepEqual(seen, []);
});

test("clipboard.ps1 is given the answers block's first and last lines from decider-format.mjs", () => {
  const args = clipboardReaderArgs("plan-5d2e", 42);
  assert.equal(args[args.indexOf("-Start") + 1], blockStart("plan-5d2e"));
  assert.equal(args[args.indexOf("-End") + 1], BLOCK_END);
  assert.equal(args[args.indexOf("-ParentPid") + 1], "42");
});

test("a session counts as gone when Orca does not know it or shows no place for it; any other failure is thrown", async () => {
  const orcaSays = answer => async (...args) => { assert.deepEqual(args, ["agent", "show", "orca_session_id:s-1"]); return answer(); };
  const fails = code => () => { const e = new Error("orca agent show: " + code); e.code = code; throw e; };
  assert.equal(await sessionThere("s-1", orcaSays(() => ({ places: [{ kind: "chat" }] }))), true);
  assert.equal(await sessionThere("s-1", orcaSays(() => ({ places: [] }))), false, "a closed chat");
  assert.equal(await sessionThere("s-1", orcaSays(fails("agent_unknown"))), false);
  await assert.rejects(sessionThere("s-1", orcaSays(fails("runtime_unavailable"))), /runtime_unavailable/);
});

test("the answers go into the chat with agent send, from an environment that names no calling session", async () => {
  const env = { PATH: "p", ORCA_CLI_COMMAND: "orca.exe", ...Object.fromEntries(SESSION_IDENTITY.map(k => [k, "the chat's own"])) };
  let call;
  const run = async (runEnv, ...args) => { call = { runEnv, args }; return { status: "accepted", receipt: { requestId: "r-1" } }; };
  assert.equal(await sendToChat("s-1", "the block\nof answers", run, env), "r-1");
  assert.deepEqual(call.args, ["agent", "send", "orca_session_id:s-1", "--text", "the block\nof answers"]);
  assert.deepEqual(call.runEnv, { PATH: "p", ORCA_CLI_COMMAND: "orca.exe" });
  assert.equal(env.ORCA_AGENT_SESSION_ID, "the chat's own", "the watcher's own environment is left as it was");
  await assert.rejects(sendToChat("s-1", "b", async () => ({ status: "refused" }), env), /did not accept the message \(refused\)/);
});

test("parseArgs takes the watcher's arguments and refuses what is missing", () => {
  assert.deepEqual(parseArgs(["--id", "plan-5d2e", "--name", "plan", "--topic", "A topic", "--log", "x.log"]), { id: "plan-5d2e", name: "plan", topic: "A topic", log: "x.log", maxHours: 72 });
  assert.match(parseArgs(["--name", "plan", "--log", "x"]), /--id/);
  assert.match(parseArgs(["--id", "Bad id", "--name", "plan", "--log", "x"]), /--id/);
  assert.match(parseArgs(["--id", "a", "--name", "plan"]), /--log/);
});

test("a signal that stops the watcher's process is logged, and it exits with code 3", () => {
  const proc = new EventEmitter(), log = [], exits = [];
  logDeath(proc, l => log.push(l), code => { exits.push(code); proc.emit("exit", code); });
  proc.emit("SIGHUP");
  assert.deepEqual(log, ["stopped by SIGHUP", "the process exited with code 3"]);
  assert.deepEqual(exits, [3]);
});

// Runs `body` in a real Node process whose log is a file, as watcher.mjs's own process logs, and
// returns the process's exit code and the log's lines without their time and pid.
function dieInChild(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "watcher-death-"));
  try {
    const logFile = path.join(dir, "watcher.log");
    const url = pathToFileURL(path.join(import.meta.dirname, "watcher.mjs")).href;
    const code = `import fs from "node:fs"; import { logDeath } from ${JSON.stringify(url)};
      const log = line => fs.appendFileSync(${JSON.stringify(logFile)}, "2026-12-09T21:00:00.000Z [1] " + line + "\\n");
      logDeath(process, log); log("started"); ${body}`;
    let status = 0;
    try { execFileSync(process.execPath, ["--input-type=module", "-e", code], { stdio: "ignore" }); }
    catch (e) { status = e.status; }
    return { status, lines: fs.readFileSync(logFile, "utf8").trim().split("\n").map(l => l.replace(/^\S+ \[\d+\] /, "")) };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test("an uncaught error in the watcher's process is logged with its stack before the process exits with code 1", () => {
  const r = dieInChild(`setTimeout(() => { throw new TypeError("boom"); }, 10);`);
  assert.equal(r.status, 1);
  assert.equal(r.lines[0], "started");
  assert.match(r.lines[1], /^crashed on an uncaught error: TypeError: boom/);
  assert.equal(r.lines.at(-1), "the process exited with code 1");
});

test("an unhandled rejection in the watcher's process is logged before the process exits with code 1", () => {
  const r = dieInChild(`Promise.reject(new Error("no answer"));`);
  assert.equal(r.status, 1);
  assert.match(r.lines[1], /^crashed on an unhandled rejection: Error: no answer/);
  assert.equal(r.lines.at(-1), "the process exited with code 1");
});

test("a watcher's process that exits by itself ends its log with its exit code", () => {
  const r = dieInChild(`process.exit(3);`);
  assert.equal(r.status, 3);
  assert.deepEqual(r.lines, ["started", "the process exited with code 3"]);
});

const trial = process.platform === "win32" && process.env.DECIDER_CLIPBOARD_TRIAL === "1";
test("clipboard.ps1 on the real clipboard: reports only its own form's answers, never reads private content, and restores or keeps as it is told", { skip: !trial && "touches the real clipboard: set DECIDER_CLIPBOARD_TRIAL=1 on Windows", timeout: 180_000 }, async () => {
  // Windows PowerShell 5.1 reads and writes its console in the OEM code page, so text crosses as base64.
  const forms = "Add-Type -AssemblyName System.Windows.Forms; $c = [System.Windows.Forms.Clipboard]; ";
  const ps = (command, input) => execFileSync("powershell.exe", ["-NoProfile", "-Command", forms + command], { encoding: "utf8", windowsHide: true, input });
  const b64 = t => Buffer.from(t, "utf8").toString("base64");
  const getText = () => ps("if ($c::ContainsText()) { [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($c::GetText())) } else { 'NONE' }").trim();
  const text = () => { const t = getText(); return t === "NONE" ? null : Buffer.from(t, "base64").toString("utf8").replace(/\r\n/g, "\n"); };
  const isMarked = () => ps("$c::ContainsData('ExcludeClipboardContentFromMonitorProcessing')").trim() === "True";
  // Puts text on the clipboard; `marked` adds the format that password managers add.
  const setClip = (t, marked = false) => ps("$t = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())); " +
    "$d = New-Object System.Windows.Forms.DataObject; $d.SetText($t); " +
    (marked ? "$d.SetData('ExcludeClipboardContentFromMonitorProcessing', (New-Object IO.MemoryStream (,[byte[]](0,0,0,0)))); " : "") +
    "$c::SetDataObject($d, $true)", b64(t));
  // A picture of `w` by `h` pixels with one red pixel at (5, 7), and what the clipboard's picture
  // reads back as: "<width>x<height> <red>,<green>,<blue> of (5, 7)", or "" when it holds none.
  const setPicture = (w = 37, h = 23) => ps(`Add-Type -AssemblyName System.Drawing; $b = New-Object System.Drawing.Bitmap ${w}, ${h}; $b.SetPixel(5, 7, [System.Drawing.Color]::FromArgb(255, 0, 0)); $c::SetImage($b)`);
  const picture = () => ps("if ($c::ContainsImage()) { $i = $c::GetImage(); $p = $i.GetPixel(5, 7); '' + $i.Width + 'x' + $i.Height + ' ' + $p.R + ',' + $p.G + ',' + $p.B }").trim();
  // A list of files (two that exist), and the list that the clipboard holds.
  const fileList = ["clipboard.ps1", "watcher.mjs"].map(f => path.join(import.meta.dirname, f));
  const setFiles = () => ps("$s = New-Object System.Collections.Specialized.StringCollection; " + fileList.map(f => `[void]$s.Add('${f}'); `).join("") + "$c::SetFileDropList($s)");
  const files = () => ps("if ($c::ContainsFileDropList()) { $c::GetFileDropList() -join '|' }").trim().split("|").filter(Boolean);
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const id = "trial-7f3a";

  // Starts clipboard.ps1 and returns its output lines, `answers()` (resolves with the first ANSWERS
  // text), `reply(word)` and `exited`.
  async function reader(parentPid = process.pid) {
    const child = spawn("powershell.exe", clipboardReaderArgs(id, parentPid), { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    const lines = [];
    let ready;
    const isReady = new Promise(r => { ready = r; });
    readline.createInterface({ input: child.stdout }).on("line", l => { lines.push(l); if (l === "READY") ready(); });
    const exited = new Promise(r => child.on("close", r));
    await isReady;
    const answers = async () => {
      for (let i = 0; i < 40 && !lines.some(l => l.startsWith("ANSWERS ")); i++) await wait(150);
      const line = lines.find(l => l.startsWith("ANSWERS "));
      return line ? Buffer.from(line.slice(8), "base64").toString("utf8").replace(/\r\n/g, "\n") : null;
    };
    return { child, lines, answers, exited, reply: w => child.stdin.write(w + "\n") };
  }

  const original = ps("$c::ContainsText()").trim() === "True" ? Buffer.from(getText(), "base64").toString("utf8") : null;
  const children = [];
  try {
    // restore: the earlier text comes back; another form's block is not reported.
    let r = await reader(); children.push(r.child);
    setClip("text with a block of another form\n" + block("other-9c1b"));
    await wait(1000);
    setClip("the text from before");
    await wait(1000);
    setClip(block("other-9c1b"));   // not kept as what to put back
    await wait(1000);
    const wrapped = "copied before it\n" + block(id) + "\ncopied after it";
    setClip(wrapped);
    assert.equal(await r.answers(), wrapped);
    assert.equal(r.lines.filter(l => l.startsWith("ANSWERS ")).length, 1, r.lines.join("\n"));
    await wait(600);
    assert.equal(text(), wrapped, "the block stays until the watcher answers");
    r.reply("restore");
    assert.equal(await r.exited, 0);
    assert.equal(text(), "the text from before");
    assert.deepEqual(r.lines.filter(l => l.startsWith("ERROR")), []);

    // keep: the block stays.
    r = await reader(); children.push(r.child);
    setClip(block(id));
    assert.equal(await r.answers(), block(id));
    r.reply("keep");
    assert.equal(await r.exited, 0);
    assert.equal(text(), block(id));

    // restore after a newer copy: the newer content stays.
    r = await reader(); children.push(r.child);
    setClip("older text");
    await wait(800);
    setClip(block(id));
    assert.equal(await r.answers(), block(id));
    setClip("a newer copy");
    await wait(400);
    r.reply("restore");
    assert.equal(await r.exited, 0);
    assert.equal(text(), "a newer copy");

    // Marked content: never reported, never put back; restore clears the clipboard.
    r = await reader(); children.push(r.child);
    setClip("hunter2 " + block(id), true);
    await wait(1500);
    assert.deepEqual(r.lines.filter(l => l.startsWith("ANSWERS ")), [], "marked content is not read");
    setClip(block(id));
    assert.equal(await r.answers(), block(id));
    r.reply("restore");
    assert.equal(await r.exited, 0);
    assert.equal(text(), null, "the clipboard is cleared");
    assert.equal(isMarked(), false);
    assert.deepEqual(r.lines.filter(l => l.startsWith("ERROR")), []);

    // A block that is on the clipboard already when the script starts is reported; restore leaves
    // the clipboard empty, since nothing was there before it.
    setClip(block(id));
    r = await reader(); children.push(r.child);
    assert.equal(await r.answers(), block(id));
    r.reply("restore");
    assert.equal(await r.exited, 0);
    assert.equal(text(), null);
    assert.equal(picture(), "");

    // A picture on the clipboard before the block is there again after restore, put back from its
    // device-independent bitmap: Windows Forms reads it back as a picture of the same size, with
    // the red pixel where it was.
    setPicture();
    assert.equal(picture(), "37x23 255,0,0");
    r = await reader(); children.push(r.child);
    setClip(block(id));
    assert.equal(await r.answers(), block(id));
    r.reply("restore");
    assert.equal(await r.exited, 0);
    assert.equal(picture(), "37x23 255,0,0");

    // A picture of more than 16 MB (2600 by 2600 pixels) is not kept: restore empties the clipboard.
    setPicture(2600, 2600);
    r = await reader(); children.push(r.child);
    setClip(block(id));
    assert.equal(await r.answers(), block(id));
    r.reply("restore");
    assert.equal(await r.exited, 0);
    assert.equal(picture(), "");
    assert.equal(text(), null);

    // So is a list of files.
    setFiles();
    r = await reader(); children.push(r.child);
    setClip(block(id));
    assert.equal(await r.answers(), block(id));
    r.reply("restore");
    assert.equal(await r.exited, 0);
    assert.deepEqual(files(), fileList);
    assert.deepEqual(r.lines.filter(l => l.startsWith("ERROR")), []);

    // -ParentPid 0 watches no process and still reports the answers.
    r = await reader(0); children.push(r.child);
    setClip(block(id));
    assert.equal(await r.answers(), block(id));
    r.reply("keep");
    assert.equal(await r.exited, 0);

    // A parent that is gone already: it exits at once, without READY.
    const gone = spawn(process.execPath, ["-e", "0"]);
    await new Promise(res => gone.on("close", res));
    const late = spawn("powershell.exe", clipboardReaderArgs(id, gone.pid), { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
    children.push(late);
    let said = "";
    late.stdout.on("data", d => { said += d; });
    assert.equal(await new Promise(res => late.on("close", res)), 0);
    assert.equal(said, "");
  } finally {
    for (const c of children) c.kill();
    if (original) setClip(original);
    else ps("$c::Clear()");
  }
});
