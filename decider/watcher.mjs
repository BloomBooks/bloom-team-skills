// The watcher: waits for the developer's answers to a decider shown in a chat, and sends them into
// that chat. claude-decider.mjs starts it, detached, with the session's environment, when it shows a
// decider in an Orca chat.
//
//   node watcher.mjs --id <form id> --name <form-name> --topic "<few words>" --log <file> [--max-hours N]
//
// A page shown inline in an Orca chat can make no network request and cannot message the chat. Its
// Send button puts the answers block (decider-format.mjs, answersBlock) on the clipboard instead.
// clipboard.ps1 watches the clipboard for that block, and this process sends the block to the chat
// with `orca orchestration send`, which only a process with the session's environment
// (ORCA_AGENT_SESSION_ID, ORCA_AGENT_SESSION_SPAWN_TOKEN, ORCA_CLI_COMMAND) may do. The message
// wakes the chat when it is idle. The session's own background commands are stopped after two
// hours, which is why this runs detached from them.
//
// While it runs, it tells the dashboard service that its chat waits for answers, so the card's row
// says "Needs your decision" (orca-bloom-dashboard-plugin/server/deciders.mjs). A machine with no
// service running is normal, and the watcher carries on without it.
//
// clipboard.ps1 leaves the block on the clipboard until the watcher answers it: "restore" after a
// send that worked, so that the clipboard holds again what it held before; "keep" after one that
// failed, so that the developer's paste still works.
//
// It ends by itself when it has sent the answers (exit 0), when the send failed (exit 1, with the
// answers block left on the clipboard), and otherwise with exit 3: when its Orca session is gone,
// after --max-hours (72 by default), or when clipboard.ps1 stops. Its log (--log) records what it
// did and why it ended, and never any clipboard text.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { answersIn, blockStart, BLOCK_END } from "./decider-format.mjs";
import { orca } from "../orca-worktrees.mjs";
import { isMain } from "../is-main.mjs";

const HOUR = 3600e3;
/** How long a watcher waits for answers at most. */
export const MAX_AGE_MS = 72 * HOUR;
/** How often a watcher asks Orca whether its session is still there. */
export const SESSION_CHECK_MS = 5 * 60_000;
/** How often the watcher looks at its age and its session; the session check keeps its own pace. */
const TICK_MS = 30_000;
const CLIPBOARD_SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "clipboard.ps1");

/**
 * Waits for this form's answers and delivers them. Every effect comes in as an argument, so that
 * the decisions can be tested without Windows, PowerShell, Orca or a service.
 *
 * @param {object} o
 * @param {string} o.id The form's id, which its answers block names.
 * @param {string} o.name The form's name, for the log.
 * @param {AsyncIterable<{ text?: string, tick?: true }>} o.events What clipboard.ps1 reported as
 *   holding answers (`text`), and the timer's ticks. The watcher ends when they end.
 * @param {(block: string) => Promise<string>} o.send Sends the answers block to the chat and
 *   resolves with Orca's message id, or rejects with why it could not.
 * @param {(word: "restore" | "keep" | "ignore") => void | Promise<void>} o.reply Answers
 *   clipboard.ps1 about the text it reported (see clipboard.ps1).
 * @param {() => Promise<boolean>} o.sessionAlive Whether the watcher's Orca session is still there.
 * @param {{ start?: () => void, end?: (delivered: boolean) => Promise<void> }} [o.service] The
 *   dashboard service; anything it throws is logged and changes nothing else.
 * @param {() => number} [o.now]
 * @param {number} [o.maxAgeMs]
 * @param {number} [o.sessionCheckMs]
 * @param {(line: string) => void} [o.log]
 * @returns {Promise<{ code: number, why: string }>}
 */
export async function watch({ id, name, events, send, reply, sessionAlive, service = {}, now = Date.now, maxAgeMs = MAX_AGE_MS, sessionCheckMs = SESSION_CHECK_MS, log = () => {} }) {
  const startedAt = now();
  let checkedAt = startedAt;
  // A session counts as gone only when two checks in a row do not find it, since Orca knows a
  // chat again only some moments after it starts up.
  let missing = 0;
  const tell = async (what, ...args) => {
    try { await service[what]?.(...args); }
    catch (e) { log(`could not tell the dashboard service (${what}): ${e.message}`); }
  };
  const answer = async word => {
    try { await reply(word); }
    catch (e) { log(`could not answer clipboard.ps1 (${word}): ${e.message}`); }
  };
  const end = async (code, why) => {
    log(`ended (exit ${code}): ${why}`);
    await tell("end", code === 0);
    return { code, why };
  };

  log(`started for the form ${id} ("${name}")`);
  await tell("start");
  for await (const e of events) {
    if (typeof e.text === "string") {
      const block = answersIn(e.text, id);
      if (!block) { log("the clipboard held no answers block of this form; still waiting"); await answer("ignore"); continue; }
      let messageId;
      try { messageId = await send(block); }
      catch (err) {
        log("could not send the answers to the chat: " + err.message);
        await answer("keep");
        log("left the answers block on the clipboard, so that the developer can paste it");
        return end(1, "the send failed");
      }
      log(`delivered the answers to the chat (Orca message ${messageId})`);
      await answer("restore");
      return end(0, "the answers were delivered");
    }
    if (e.tick) {
      const t = now();
      if (t - startedAt >= maxAgeMs) {
        const [n, unit] = maxAgeMs >= HOUR ? [Math.round(maxAgeMs / HOUR), "hour"] : [Math.max(1, Math.round(maxAgeMs / 60_000)), "minute"];
        return end(3, `no answers came in ${n} ${unit}${n === 1 ? "" : "s"}`);
      }
      if (t - checkedAt < sessionCheckMs) continue;
      checkedAt = t;
      let alive = true;
      try { alive = await sessionAlive(); }
      catch (err) { log("could not ask Orca whether the session is there, so it counts as there: " + err.message); }
      missing = alive ? 0 : missing + 1;
      if (missing === 1) log("Orca does not have the session; it will look once more before ending");
      if (missing >= 2) return end(3, "its Orca session is gone");
    }
  }
  return end(3, "clipboard.ps1 stopped");
}

/** Where the dashboard service listens and its key, as orca-bloom-dashboard-plugin/server/env.mjs finds them. */
export function serviceAddress(env = process.env) {
  const dir = env.BLOOM_DASHBOARD_DATA ? path.resolve(env.BLOOM_DASHBOARD_DATA) : path.join(os.homedir(), ".claude", "bloom-dashboard");
  let key = null;
  try { key = fs.readFileSync(path.join(dir, "service.key"), "utf8").trim() || null; } catch {}
  return { origin: `http://127.0.0.1:${Number(env.BLOOM_DASHBOARD_PORT || 47600)}`, key };
}

/**
 * The dashboard service, for a decider shown in a chat: `start` registers it (POST /decider with
 * no page) and keeps the record alive by long-polling GET /decider/<id>/wait, as claude-decider.mjs
 * does for a served form, registering again when the service no longer has it. `end` tells the
 * service that the watcher is done, so that the record goes at once. When no service answers, or
 * it refuses the decider, it tries again every minute and says so in the log once. A wait that
 * comes back within a few seconds with anything but a 404 (an error, an answered record) is
 * followed by a pause of a few seconds, so that the loop never runs flat out.
 */
export function serviceClient({ origin, key, decider, fetch = globalThis.fetch, log = () => {}, pause = ms => new Promise(r => setTimeout(r, ms).unref?.()), now = Date.now }) {
  const headers = { "content-type": "application/json", "x-bloom-key": key || "" };
  let sid = null, stopped = false, said = "";
  const say = (state, line) => { if (said !== state) { said = state; log(line); } };
  async function register() {
    const r = await fetch(origin + "/decider", { method: "POST", headers, body: JSON.stringify(decider), signal: AbortSignal.timeout(4000) });
    const j = r.ok ? await r.json().catch(() => null) : null;
    if (!j?.ok || !j.id) return say("refused " + r.status, `the dashboard service refused the decider (HTTP ${r.status}); carrying on without it, and trying again every minute`);
    sid = j.id;
    say("registered " + sid, "registered with the dashboard service as " + sid);
  }
  async function keepAlive() {
    while (!stopped) {
      try {
        if (!sid) await register();
        if (!sid) { await pause(60_000); continue; }
        const askedAt = now();
        const r = await fetch(`${origin}/decider/${sid}/wait`, { headers, signal: AbortSignal.timeout(70_000) });
        if (r.status === 404) { sid = null; await pause(2000); continue; }
        const j = await r.json().catch(() => null);
        if (!(r.ok && j?.answered === false) && now() - askedAt < 5000) await pause(3000);
      } catch (e) {
        if (stopped) return;
        say("unreachable", "the dashboard service does not answer (" + e.message + "); carrying on without it, and trying again every minute");
        await pause(60_000);
      }
    }
  }
  return {
    // The loop runs until `end`; it never throws.
    start() {
      if (!key) { log("no dashboard service runs on this machine; carrying on without it"); return; }
      keepAlive();
    },
    async end(delivered) {
      stopped = true;
      if (!sid) return;
      await fetch(`${origin}/decider/${sid}/done`, { method: "POST", headers, body: JSON.stringify({ delivered }), signal: AbortSignal.timeout(4000) });
      log("told the dashboard service that the decider " + (delivered ? "was answered" : "no longer waits"));
    },
  };
}

/**
 * The command line that starts clipboard.ps1 for the form `id`. It passes the answers block's first
 * and last lines from decider-format.mjs, the one place that defines them.
 */
export const clipboardReaderArgs = (id, parentPid = process.pid) =>
  ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", CLIPBOARD_SCRIPT, "-Start", blockStart(id), "-End", BLOCK_END, "-ParentPid", String(parentPid)];

/**
 * Starts clipboard.ps1 for the form `id`. Its answers come out of `onAnswers` as text; its other
 * lines go to `log`. Returns the child process and `reply`, which answers it on its stdin.
 */
export function startClipboardReader(id, { onAnswers, onEnd, log }) {
  const child = spawn("powershell.exe", clipboardReaderArgs(id), { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  child.stdin.on("error", e => log("could not write to clipboard.ps1: " + e.message));
  readline.createInterface({ input: child.stdout }).on("line", line => {
    if (line.startsWith("ANSWERS ")) onAnswers(Buffer.from(line.slice(8).trim(), "base64").toString("utf8"));
    else if (line === "READY") log("clipboard.ps1 is watching the clipboard");
    else if (line.startsWith("ERROR ")) log("clipboard.ps1: " + line.slice(6));
  });
  let err = "";
  child.stderr.on("data", d => { err += d; });
  child.on("error", e => { log("could not start clipboard.ps1: " + e.message); onEnd(); });
  child.on("close", code => { if (code) log(`clipboard.ps1 exited ${code}: ${err.trim().split("\n")[0] || "no message"}`); onEnd(); });
  // Resolves once the word is written, so that the watcher does not exit before clipboard.ps1 has it.
  const reply = word => new Promise((resolve, reject) => child.stdin.write(word + "\n", e => e ? reject(e) : resolve()));
  return { child, reply };
}

/** A queue of events that `watch` reads with `for await`. */
export function eventQueue() {
  const items = [];
  let wake = null, closed = false;
  return {
    push(e) { items.push(e); wake?.(); },
    close() { closed = true; wake?.(); },
    async *[Symbol.asyncIterator]() {
      for (;;) {
        if (items.length) { yield items.shift(); continue; }
        if (closed) return;
        await new Promise(r => { wake = r; });
        wake = null;
      }
    },
  };
}

/** Sends the answers block into the chat of `orcaSession`; resolves with Orca's message id. */
export async function sendToChat(orcaSession, name, block) {
  const dir = path.join(os.tmpdir(), "bloom-decider");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `answers-${crypto.randomBytes(6).toString("hex")}.txt`);
  fs.writeFileSync(file, block, { mode: 0o600 });
  try {
    const r = await orca("orchestration", "send", "--to", "orca_session_id:" + orcaSession, "--type", "handoff",
      "--subject", `Decider answers (${name})`, "--body-file", file);
    if (!r?.messageId) throw new Error("Orca's reply named no message");
    return r.messageId;
  } finally {
    fs.rmSync(file, { force: true });
  }
}

/**
 * Whether Orca still has the chat of `orcaSession`, by `orca agent show`. Orca answers
 * `agent_unknown` for a session it does not have, and shows no place for a chat that was closed;
 * both count as gone. Any other failure is thrown, and the watcher counts it as the session being
 * there.
 */
export async function sessionThere(orcaSession, run = orca) {
  try {
    return ((await run("agent", "show", "orca_session_id:" + orcaSession)).places || []).length > 0;
  } catch (e) {
    if (e.code === "agent_unknown") return false;
    throw e;
  }
}

/** The arguments of the command line, or the reason they are wrong. */
export function parseArgs(argv) {
  const o = { maxHours: 72 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = argv[i + 1];
    if (a === "--id") { o.id = v; i++; }
    else if (a === "--name") { o.name = v; i++; }
    else if (a === "--topic") { o.topic = v; i++; }
    else if (a === "--log") { o.log = v; i++; }
    else if (a === "--max-hours") { o.maxHours = Number(v); i++; }
    else return "unknown argument " + a;
  }
  if (!o.id || !/^[a-z0-9][a-z0-9-]*$/.test(o.id)) return "--id takes the form's id: lowercase letters, digits and hyphens";
  if (!o.name || !/^[a-z0-9][a-z0-9-]*$/.test(o.name)) return "--name takes lowercase letters, digits and hyphens";
  if (!o.log) return "--log takes the file that the watcher writes its events to";
  if (!(o.maxHours > 0)) return "--max-hours takes a number of hours";
  return o;
}

if (isMain(import.meta.url)) {
  const o = parseArgs(process.argv.slice(2));
  if (typeof o === "string") {
    console.error(o + '\nusage: node watcher.mjs --id <form id> --name <form-name> --topic "<few words>" --log <file> [--max-hours N]');
    process.exit(2);
  }
  fs.mkdirSync(path.dirname(o.log), { recursive: true });
  const log = line => { try { fs.appendFileSync(o.log, `${new Date().toISOString()} [${process.pid}] ${line}\n`); } catch {} };
  const orcaSession = process.env.ORCA_AGENT_SESSION_ID;
  if (process.platform !== "win32" || !orcaSession || !process.env.ORCA_AGENT_SESSION_SPAWN_TOKEN) {
    log("cannot run: it needs Windows and the Orca session's environment (ORCA_AGENT_SESSION_ID, ORCA_AGENT_SESSION_SPAWN_TOKEN)");
    process.exit(2);
  }

  // clipboard.ps1 notes what the clipboard holds when it starts, so it starts first: the developer
  // can press Send as soon as the page shows.
  const events = eventQueue();
  const reader = startClipboardReader(o.id, { onAnswers: text => events.push({ text }), onEnd: () => events.close(), log });
  const timer = setInterval(() => events.push({ tick: true }), TICK_MS);

  // The chat's title is only for the dashboard's "In the chat ... of ..." line, so the service
  // hears of the decider once Orca has given it, or has failed to.
  const chat = { orcaSession, title: null };
  const titled = orca("agent", "show", "orca_session_id:" + orcaSession)
    .then(r => { chat.title = r.places?.[0]?.title || null; })
    .catch(e => log("could not read the chat's title from Orca: " + e.message));
  const { origin, key } = serviceAddress();
  const client = serviceClient({ origin, key, log, decider: { name: o.name, topic: o.topic || "", cwd: process.cwd(), chat } });
  const service = { start: () => { titled.then(() => client.start()); }, end: delivered => client.end(delivered) };

  const { code } = await watch({
    id: o.id, name: o.name, events, service, log,
    maxAgeMs: o.maxHours * HOUR,
    send: block => sendToChat(orcaSession, o.name, block),
    reply: reader.reply,
    sessionAlive: () => sessionThere(orcaSession),
  });
  clearInterval(timer);
  // After "restore" or "keep", clipboard.ps1 does its part and exits by itself; it is stopped only
  // when it has not done so within 10 seconds, or when it was never answered.
  if (code <= 1 && reader.child.exitCode === null) await new Promise(r => { reader.child.once("close", r); setTimeout(r, 10_000).unref(); });
  reader.child.kill();
  process.exit(code);
}
