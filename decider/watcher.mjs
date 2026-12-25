// The watcher: waits for the developer's answers to a decider shown in a chat, and sends them into
// that chat. claude-decider.mjs starts it, detached, with the session's environment, when it shows a
// decider in an Orca chat.
//
//   node watcher.mjs --id <form id> --name <form-name> --topic "<few words>" --log <file> [--max-hours N]
//
// A page shown inline in an Orca chat can make no network request and cannot message the chat. Its
// Send button puts the answers block (decider-format.mjs, answersBlock) on the clipboard instead.
// clipboard.ps1 watches the clipboard for that block, and this process posts the block into the chat
// (ORCA_AGENT_SESSION_ID names it) with `orca agent send`, as a message of the developer's, which
// wakes the chat when it is idle and waits behind a turn that is running. The session's own background commands are stopped after two
// hours, which is why this runs detached from them.
//
// While it runs, it tells the dashboard service that its chat waits for answers, so the card's row
// says "Needs your decision" (orca-bloom-dashboard-plugin/server/deciders.mjs). A machine with no
// service running is normal, and the watcher carries on without it. When it ends, it asks the
// service to end that record, and logs the answer. A record that it could not end stays on the
// dashboard until `claude-decider.mjs --settled <id>` ends it.
//
// clipboard.ps1 leaves the block on the clipboard until the watcher answers it: "restore" after a
// send that worked, so that the clipboard holds again what it held before; "keep" after one that
// failed, so that the developer's paste still works.
//
// The developer can also answer some other way, by typing or pasting in the chat, which the
// watcher cannot see. Then the session runs `claude-decider.mjs --settled <id>`, which writes the
// file watcherFiles(id).settled; the watcher looks for it every few seconds, takes it away, and
// ends with exit 0 without touching the clipboard. A file that goes away therefore means that a
// watcher took it, and one that stays means that nothing listens for the form. Each form has its
// own file, so settling one form never stops the watcher of another.
//
// It ends by itself when it has sent the answers (exit 0), when the session settled the form
// another way (exit 0), when the send failed (exit 1, with the answers block left on the
// clipboard), and otherwise with exit 3: when its Orca session is gone, after --max-hours (72 by
// default), or when clipboard.ps1 stops. Its log (--log) records what it did and why it ended, and
// never any clipboard text; logDeath adds crashes, signals and the exit code, and describeWatcherLog
// reads the log for `claude-decider.mjs --settled`.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { answersIn, blockStart, BLOCK_END, FORM_ID } from "./decider-format.mjs";
import { orca, orcaWithEnv, ORCA_TIMEOUT_MS } from "../orca-worktrees.mjs";
import { isMain } from "../is-main.mjs";

const HOUR = 3600e3;
/** How long a watcher waits for answers at most. */
export const MAX_AGE_MS = 72 * HOUR;
/** How often a watcher asks Orca whether its session is still there. */
export const SESSION_CHECK_MS = 5 * 60_000;
/**
 * How often the watcher looks whether the session settled its form, and at its age; the session
 * check keeps its own pace (SESSION_CHECK_MS).
 */
export const TICK_MS = 2000;
const CLIPBOARD_SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "clipboard.ps1");

/** The folder in the OS temp folder that holds the watchers' files and the answers they send. */
export const deciderTemp = (tmp = os.tmpdir()) => path.join(tmp, "bloom-decider");

/**
 * The files of the watcher of the form `id`, in the OS temp folder: its log, the file by which the
 * session settles the form (see the top of this file), and the file that holds the dashboard
 * service's id for the form while the service has a record of it that the watcher has not ended.
 * The service's id differs from the form's id, and `claude-decider.mjs --settled` reads it from
 * that file to end a record that the watcher left behind.
 */
export function watcherFiles(id, tmp = os.tmpdir()) {
  const base = path.join(deciderTemp(tmp), "watcher-" + id);
  return { log: base + ".log", settled: base + ".settled", service: base + ".service" };
}

/** How the last line starts that the watcher's process writes to its log as it exits through Node. */
const EXITED = "the process exited with code ";

/**
 * Makes the watcher's process log why it dies, whatever the cause: an uncaught error or rejection
 * (exit 1), a signal such as SIGHUP when Windows closes its console (exit 3), and, last, its exit
 * code. A process killed from outside (TerminateProcess) runs none of these, so its log ends on
 * some other line.
 */
export function logDeath(proc, log, exit = code => proc.exit(code)) {
  const crash = what => e => { log(`crashed on ${what}: ${e?.stack || e}`); exit(1); };
  proc.on("uncaughtException", crash("an uncaught error"));
  proc.on("unhandledRejection", crash("an unhandled rejection"));
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"]) {
    proc.on(signal, () => { log(`stopped by ${signal}`); exit(3); });
  }
  proc.on("exit", code => log(EXITED + code));
}

/** Whether a process with the id `pid` is running on this machine. */
export function processRunning(pid) {
  try { process.kill(pid, 0); return true; }
  catch (e) { return e.code === "EPERM"; }
}

/**
 * The line that the watcher logs as it hands the answers to Orca. It does not look at the settled
 * file again until Orca answers, which takes at most SENDING_MS: the orca call's own time limit,
 * with a margin.
 */
export const SENDING = "sending the answers to the chat";
const SENDING_MS = ORCA_TIMEOUT_MS + 30_000;

/**
 * What the session is told about a watcher that did not take its form's settled file in time,
 * from the watcher's log (`logText`, or null when there is none): `how`, a sentence about the
 * watcher, `then`, what to do about the answers, or "" when the watcher delivered them, and
 * `sending`, whether the watcher is still sending them. It counts as still sending only while no
 * line after its last SENDING line says how the send or the watcher ended (other parts of the
 * watcher, such as its dashboard client, may log meanwhile), that SENDING line is less than
 * SENDING_MS old, and its process runs, so that another process that Windows gave the same id
 * later is not taken for it.
 */
export function describeWatcherLog(logText, { isRunning = processRunning, now = Date.now } = {}) {
  const lines = (logText ?? "").split(/\r?\n/).filter(Boolean).map(l => {
    const m = /^(\S+) \[(\d+)\] (.*)$/.exec(l);
    return m ? { at: m[1], pid: Number(m[2]), text: m[3] } : { at: "an unknown time", pid: null, text: l };
  });
  const last = lines.at(-1);
  const isEnd = l => /^(ended: |crashed on |stopped by )/.test(l.text);
  const sendAt = lines.findLastIndex(l => l.text === SENDING);
  const send = lines[sendAt];
  const sendEnded = lines.slice(sendAt + 1).some(l => isEnd(l) || /^(delivered the answers to the chat|could not send the answers to the chat|the process exited with code )/.test(l.text));
  if (send && !sendEnded && now() - Date.parse(send.at) < SENDING_MS && isRunning(send.pid)) {
    return { sending: true, how: `its watcher (process ${send.pid}) is still sending the answers to the chat, which it began at ${send.at}`,
      then: "Wait a few minutes for the answers to arrive in this chat; if none do, run this command again." };
  }
  const exited = last?.text.startsWith(EXITED);
  const then = lines.some(l => l.text.startsWith("delivered the answers to the chat")) ? ""
    : "If the developer pressed Send on the form, its answers reached nobody: ask them to press Copy answers on the form and paste the answers into this chat.";
  if (!last) return { how: "its watcher left no log, so it never started", then };
  if (!exited && !isEnd(last)) {
    return { how: `its watcher was killed from outside without a word (by Task Manager, or by Windows ending the process tree that it ran in); its log's last line, at ${last.at}: "${last.text}"`, then };
  }
  // An exit that came with no end line of its own (the watcher could not run) is explained by
  // the line before it.
  const end = lines.findLast(isEnd) || (exited && lines.at(-2)) || last;
  return { how: `its watcher had ended at ${end.at}: "${end.text}"`, then };
}

/** Whether the session settled the form: the file `settledFile` is there. It takes the file away. */
export function takeSettled(settledFile) {
  if (!fs.existsSync(settledFile)) return false;
  fs.rmSync(settledFile, { force: true });
  return true;
}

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
 * @param {() => boolean} [o.settled] Whether the session settled the form another way (takeSettled).
 * @param {{ start?: () => void, end?: (delivered: boolean) => Promise<void> }} [o.service] The
 *   dashboard service; anything it throws is logged and changes nothing else.
 * @param {() => number} [o.now]
 * @param {number} [o.maxAgeMs]
 * @param {number} [o.sessionCheckMs]
 * @param {(line: string) => void} [o.log]
 * @returns {Promise<{ code: number, why: string, replied: boolean }>} `replied`: whether
 *   clipboard.ps1 was told "restore" or "keep", after which it does its part and exits by itself.
 */
export async function watch({ id, name, events, send, reply, sessionAlive, settled = () => false, service = {}, now = Date.now, maxAgeMs = MAX_AGE_MS, sessionCheckMs = SESSION_CHECK_MS, log = () => {} }) {
  const startedAt = now();
  let checkedAt = startedAt;
  // A session counts as gone only when two checks in a row do not find it, since Orca knows a
  // chat again only some moments after it starts up.
  let missing = 0;
  let checking = null;
  const tell = async (what, ...args) => {
    try { await service[what]?.(...args); }
    catch (e) { log(`could not tell the dashboard service (${what}): ${e.message}`); }
  };
  let replied = false;
  const answer = async word => {
    try { await reply(word); if (word === "restore" || word === "keep") replied = true; }
    catch (e) { log(`could not answer clipboard.ps1 (${word}): ${e.message}`); }
  };
  const end = async (code, why, delivered = code === 0) => {
    log(`ended: ${why} (exit ${code})`);
    await tell("end", delivered);
    return { code, why, replied };
  };

  log(`started for the form ${id} ("${name}")`);
  await tell("start");
  for await (const e of events) {
    if (typeof e.text === "string") {
      const block = answersIn(e.text, id);
      if (!block) { log("the clipboard held no answers block of this form; still waiting"); await answer("ignore"); continue; }
      let requestId;
      log(SENDING);
      try { requestId = await send(block); }
      catch (err) {
        log("could not send the answers to the chat: " + err.message);
        await answer("keep");
        log("left the answers block on the clipboard, so that the developer can paste it");
        return end(1, "the send failed");
      }
      log(`delivered the answers to the chat (Orca request ${requestId})`);
      await answer("restore");
      return end(0, "the answers were delivered");
    }
    if (e.tick) {
      let isSettled = false;
      try { isSettled = settled(); }
      catch (err) { log("could not look whether the session settled the form: " + err.message); }
      if (isSettled) return end(0, "the session settled the form another way", false);
      const t = now();
      if (t - startedAt >= maxAgeMs) {
        const [n, unit] = maxAgeMs >= HOUR ? [Math.round(maxAgeMs / HOUR), "hour"] : [Math.max(1, Math.round(maxAgeMs / 60_000)), "minute"];
        return end(3, `no answers came in ${n} ${unit}${n === 1 ? "" : "s"}`);
      }
      if (missing >= 2) return end(3, "its Orca session is gone");
      // The question to Orca is not awaited here: it can take long, and a tick that waited for it
      // would miss the session settling the form meanwhile. Its answer is acted on at a later tick.
      if (t - checkedAt >= sessionCheckMs && !checking) {
        checkedAt = t;
        checking = (async () => {
          let alive = true;
          try { alive = await sessionAlive(); }
          catch (err) { log("could not ask Orca whether the session is there, so it counts as there: " + err.message); }
          missing = alive ? 0 : missing + 1;
          if (missing === 1) log("Orca does not have the session; it will look once more before ending");
          checking = null;
        })();
      }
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

/** The headers of a request from a local program to the dashboard service. */
export const serviceHeaders = key => ({ "content-type": "application/json", "x-bloom-key": key || "" });

/** How many times a watcher asks the dashboard service to end its record before it gives up. */
export const END_TRIES = 3;

/**
 * Asks the dashboard service to end its record `sid` of a decider shown in a chat (POST
 * /decider/<sid>/done). It asks up to END_TRIES times, a few seconds apart, while the service
 * answers with an error or does not answer in time; a refused connection means that no service
 * runs, so it stops there. Resolves with `{ status, error }` and never throws: `status` 200 means
 * that the service ended the record, 404 that it had no such record, and anything else (`error`
 * says what) that the record may still show "Needs your decision".
 */
export async function endServiceRecord({ origin, key, sid, delivered, fetch = globalThis.fetch, pause }) {
  let last;
  for (let i = 1; i <= END_TRIES; i++) {
    try {
      const r = await fetch(`${origin}/decider/${sid}/done`, { method: "POST", headers: serviceHeaders(key), body: JSON.stringify({ delivered }), signal: AbortSignal.timeout(4000) });
      if (r.status === 200 || r.status === 404) return { status: r.status };
      last = { status: r.status, error: "HTTP " + r.status };
    } catch (e) {
      last = { status: null, error: e.message };
      if (e.cause?.code === "ECONNREFUSED") break;
    }
    if (i < END_TRIES) await pause(2000);
  }
  return last;
}

/** Whether endServiceRecord's result means that the service shows the record no more. */
export const recordGone = r => r.status === 200 || r.status === 404;

/**
 * The dashboard service, for a decider shown in a chat: `start` registers it (POST /decider with
 * no page) and keeps the record alive by long-polling GET /decider/<id>/wait, as claude-decider.mjs
 * does for a served form, registering again when the service no longer has it. `end` tells the
 * service that the watcher is done, so that the record goes at once, and logs the service's answer;
 * it asks again when the service does not answer or answers with an error (endServiceRecord). When
 * no service answers, or it refuses the decider, it tries again every minute and says so in the log
 * once. A wait that comes back within a few seconds with anything but a 404 (an error, an answered
 * record) is followed by a pause of a few seconds, so that the loop never runs flat out.
 * `remember` is called with the service's id for the record each time the decider is registered,
 * and with null once the service has ended it, so that a record that the watcher could not end can
 * be ended later (watcherFiles, `service`).
 */
export function serviceClient({ origin, key, decider, fetch = globalThis.fetch, log = () => {}, pause = ms => new Promise(r => setTimeout(r, ms).unref?.()), now = Date.now, remember = () => {} }) {
  const headers = serviceHeaders(key);
  let sid = null, stopped = false, said = "";
  // The registration in flight, which `end` waits for, so that the record it makes is ended too.
  let registering = null;
  const say = (state, line) => { if (said !== state) { said = state; log(line); } };
  async function register() {
    const r = await fetch(origin + "/decider", { method: "POST", headers, body: JSON.stringify(decider), signal: AbortSignal.timeout(4000) });
    const j = r.ok ? await r.json().catch(() => null) : null;
    if (!j?.ok || !j.id) return say("refused " + r.status, `the dashboard service refused the decider (HTTP ${r.status}); carrying on without it, and trying again every minute`);
    sid = j.id;
    remember(sid);
    say("registered " + sid, "registered with the dashboard service as " + sid);
  }
  async function keepAlive() {
    while (!stopped) {
      try {
        if (!sid) {
          registering = register();
          try { await registering; } finally { registering = null; }
        }
        if (stopped) return;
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
      await registering?.catch(() => {});
      if (!sid) return;
      const r = await endServiceRecord({ origin, key, sid, delivered, fetch, pause });
      if (!recordGone(r)) return log(`could not end the dashboard service's record ${sid} (${r.error}), so the dashboard may still show this decider as needing a decision; claude-decider.mjs --settled ends it`);
      log(`told the dashboard service that the decider ${delivered ? "was answered" : "no longer waits"}; ` +
        (r.status === 200 ? `it ended its record ${sid}` : `it had no record ${sid} (HTTP 404)`));
      remember(null);
    },
  };
}

/**
 * The command line that starts clipboard.ps1 for the form `id`. It passes the answers block's first
 * and last lines from decider-format.mjs, the one place that defines them.
 */
export const clipboardReaderArgs = (id, parentPid = process.pid) =>
  ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", CLIPBOARD_SCRIPT, "-Start", blockStart(id), "-End", BLOCK_END, "-ParentPid", String(parentPid)];

/** The command line that starts clipboard.ps1 for every mini-decider at once. */
export const miniReaderArgs = () => [...clipboardReaderArgs("mini-").map(a => (a === blockStart("mini-") ? a.slice(0, -2) : a)), "-Many"];

/**
 * Starts clipboard.ps1 with `args`. Its answers come out of `onAnswers` as text, with their number
 * when it was started with -Many; its other lines go to `log`. Returns the child process and
 * `reply`, which answers it on its stdin.
 */
export function startClipboardReader(args, { onAnswers, onEnd, log }) {
  const child = spawn("powershell.exe", args, { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  child.stdin.on("error", e => log("could not write to clipboard.ps1: " + e.message));
  readline.createInterface({ input: child.stdout }).on("line", line => {
    const found = /^ANSWERS (?:(\d+) )?(\S+)$/.exec(line.trim());
    if (found) onAnswers(Buffer.from(found[2], "base64").toString("utf8"), found[1]);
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

/**
 * The `remember` of serviceClient that keeps the service's id for the record in `file`
 * (watcherFiles, `service`).
 */
export const rememberIn = (file, log) => sid => {
  try {
    if (!sid) return fs.rmSync(file, { force: true });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, sid);
  }
  catch (e) { log("could not write the file that holds the dashboard service's id for the form: " + e.message); }
};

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

// The environment variables from which the orca CLI takes the session that calls it.
export const SESSION_IDENTITY = ["ORCA_AGENT_SESSION_ID", "ORCA_AGENT_SESSION_SPAWN_TOKEN", "ORCA_TERMINAL_HANDLE", "ORCA_STRUCTURED_SESSION", "ORCA_CHAT_SCRATCH_DIR"];

/** `env` without the variables that name the calling session. */
export function withoutSessionIdentity(env) {
  const out = { ...env };
  for (const k of SESSION_IDENTITY) delete out[k];
  return out;
}

/**
 * Posts the answers block into the chat of `orcaSession` as a message of the developer's, with
 * `orca agent send`, and resolves with Orca's request id. The watcher's environment is the chat's
 * own, and Orca refuses a message that a bot's chat sends to itself, so the CLI runs without the
 * variables that name the calling session and Orca takes the message as a person's.
 */
export async function sendToChat(orcaSession, block, run = orcaWithEnv, env = process.env) {
  const r = await run(withoutSessionIdentity(env), "agent", "send", "orca_session_id:" + orcaSession, "--text", block);
  if (r?.status !== "accepted") throw new Error(`Orca did not accept the message (${r?.status || "no status"})`);
  return r.receipt?.requestId || "with no request id";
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
  if (!o.id || !FORM_ID.test(o.id)) return "--id takes the form's id: lowercase letters, digits and hyphens";
  if (!o.name || !FORM_ID.test(o.name)) return "--name takes lowercase letters, digits and hyphens";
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
  logDeath(process, log);
  const orcaSession = process.env.ORCA_AGENT_SESSION_ID;
  if (process.platform !== "win32" || !orcaSession || !process.env.ORCA_AGENT_SESSION_SPAWN_TOKEN) {
    log("cannot run: it needs Windows and the Orca session's environment (ORCA_AGENT_SESSION_ID, ORCA_AGENT_SESSION_SPAWN_TOKEN)");
    process.exit(2);
  }

  // A settled file that comes while the watcher is ending does not outlive it.
  const files = watcherFiles(o.id);
  process.on("exit", () => { try { fs.rmSync(files.settled, { force: true }); } catch {} });

  // clipboard.ps1 starts first, so that the developer can press Send as soon as the page shows.
  const events = eventQueue();
  const reader = startClipboardReader(clipboardReaderArgs(o.id), { onAnswers: text => events.push({ text }), onEnd: () => events.close(), log });
  const timer = setInterval(() => events.push({ tick: true }), TICK_MS);

  // The chat's title is only for the dashboard's "In the chat ... of ..." line, so the service
  // hears of the decider once Orca has given it, or has failed to.
  const chat = { orcaSession, title: null };
  const titled = orca("agent", "show", "orca_session_id:" + orcaSession)
    .then(r => { chat.title = r.places?.[0]?.title || null; })
    .catch(e => log("could not read the chat's title from Orca: " + e.message));
  const { origin, key } = serviceAddress();
  const client = serviceClient({ origin, key, log, remember: rememberIn(files.service, log), decider: { name: o.name, topic: o.topic || "", cwd: process.cwd(), chat } });
  const service = { start: () => { titled.then(() => client.start()); }, end: delivered => client.end(delivered) };

  const { code, replied } = await watch({
    id: o.id, name: o.name, events, service, log,
    maxAgeMs: o.maxHours * HOUR,
    send: block => sendToChat(orcaSession, block),
    reply: reader.reply,
    sessionAlive: () => sessionThere(orcaSession),
    settled: () => takeSettled(files.settled),
  });
  clearInterval(timer);
  // After "restore" or "keep", clipboard.ps1 does its part and exits by itself; it is stopped only
  // when it has not done so within 10 seconds, or when it was never answered, which leaves the
  // clipboard as it is.
  if (replied && reader.child.exitCode === null) await new Promise(r => { reader.child.once("close", r); setTimeout(r, 10_000).unref(); });
  reader.child.kill();
  process.exit(code);
}
