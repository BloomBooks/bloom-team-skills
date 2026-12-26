// The watcher: waits for the developer's answers to every decider that is shown in a chat, forms and
// mini-deciders alike, and sends each into the chat that asked. ensureWatcher starts it.
//
//   node watcher.mjs        (it takes no arguments)
//
// A page shown inline in an Orca chat can make no network request and cannot message the chat. A
// click that answers it puts the block of answers (decider-format.mjs) on the clipboard instead.
// clipboard.ps1 watches the clipboard for such blocks, and this process posts each into its chat with
// `orca agent send`, as a message of the developer's, which wakes the chat when it is idle and waits
// behind a turn that is running. A mini-decider can also ask to be told more, which goes to the chat
// in the same way and leaves the question pending.
//
// Each pending decider is a file in the OS temp folder (pendingStore), which claude-decider.mjs
// writes before it starts this. The watcher takes the file away when it takes the answer, so an
// answer is sent only once. The files outlive the watcher, which Windows kills without a word when
// it shuts down. So whoever finds pending files and no watcher starts one (ensureWatcher): the
// dashboard service looks every few seconds, from the moment Orca starts it, and
// claude-decider.mjs looks each time it shows a decider. What was clicked meanwhile is still on the
// clipboard, with the earlier clicks before it (decider-view.mjs's copyForWatcher), and a watcher
// looks at the clipboard as it starts.
//
// One process serves every chat. It holds a named pipe while it runs, which Windows gives to one
// process at a time and frees when that process ends, however it ends; a second one finds the pipe
// taken and exits. The holder looks for pending files once more after it gave the pipe up, so one
// that is written while it ends is never left without a watcher.
//
// While it runs, it tells the dashboard service that each chat waits for answers, so the card's row
// says "Needs your decision" (orca-bloom-dashboard-plugin/server/deciders.mjs). A machine with no
// service running is normal, and the watcher carries on without it. When a decider ends, it asks the
// service to end that record. A record that it could not end stays on the dashboard until
// `claude-decider.mjs --settled <id>` ends it.
//
// The developer can also answer some other way, by typing or pasting in the chat, which the
// watcher cannot see. Then the session runs `claude-decider.mjs --settled <id>`, which writes the
// file watcherFiles(id).settled; the watcher looks for it every few seconds, takes it away, and
// stops listening for that decider. A file that goes away therefore means that a watcher took it,
// and one that stays means that nothing listens.
//
// The watcher stops listening for a decider when it has sent the answers, when the session settled
// it, when the send failed (the block stays on the clipboard), when its Orca session is gone, and
// after 72 hours. Each decider has its own log (watcherFiles), which records what happened and never
// any clipboard text; describeWatcherLog reads it for `claude-decider.mjs --settled`.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { asWritten, blocksIn, isTellMore, BLOCK_MARK, BLOCK_END } from "./decider-format.mjs";
import { orca, orcaWithEnv, ORCA_TIMEOUT_MS } from "../orca-worktrees.mjs";
import { withoutOrcaSession, orcaFailure } from "../orca-bloom-dashboard-plugin/server/orca-call.mjs";
import { isMain } from "../is-main.mjs";

const HOUR = 3600e3;
/** How long the watcher waits for the answers to a decider at most. */
export const MAX_AGE_MS = 72 * HOUR;
/** How often the watcher asks Orca whether the chats are still there. */
export const SESSION_CHECK_MS = 5 * 60_000;
/**
 * How often the watcher looks for new deciders, for ones that their session settled, and at their
 * age; the session check keeps its own pace (SESSION_CHECK_MS).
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
 * Starts clipboard.ps1, with the words that a block starts with and its last line from
 * decider-format.mjs, the one place that defines them. The texts that hold blocks come out of
 * `onAnswers`, each with its number; its other lines go to `log`. Returns the child process and
 * `reply`, which answers it on its stdin.
 */
export function startClipboardReader({ onAnswers, onEnd, log, parentPid = process.pid }) {
  const args = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", CLIPBOARD_SCRIPT, "-Start", BLOCK_MARK, "-End", BLOCK_END, "-ParentPid", String(parentPid)];
  const child = spawn("powershell.exe", args, { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  child.stdin.on("error", e => log("could not write to clipboard.ps1: " + e.message));
  readline.createInterface({ input: child.stdout }).on("line", line => {
    const found = /^ANSWERS (\d+) (\S+)$/.exec(line.trim());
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
 * `orca agent send`, and resolves with Orca's request id. The watcher's environment may be a chat's
 * own, and Orca refuses a message that a bot's chat sends to itself, so the CLI runs without the
 * variables that name the calling session and Orca takes the message as a person's.
 */
export async function sendToChat(orcaSession, block, run = orcaWithEnv, env = process.env) {
  // The message of a command that failed to run holds its command line, and so the answers, which no log may hold.
  const r = await run(withoutSessionIdentity(env), "agent", "send", "orca_session_id:" + orcaSession, "--text", block)
    .catch(e => { throw e.cmd ? new Error(orcaFailure(["agent", "send"], e)) : e; });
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

/**
 * The pending deciders, one file each in the OS temp folder.
 * @typedef {{ id: string, name: string, topic: string, cwd: string, orcaSession: string, orcaEnv: Record<string, string>, createdAt: number }} Pending
 *   `orcaEnv` holds the variables that say which Orca the chat is in (withoutOrcaSession keeps them).
 */
export function pendingStore(tmp = os.tmpdir()) {
  const dir = path.join(deciderTemp(tmp), "pending");
  const fileOf = id => path.join(dir, id + ".json");
  return {
    dir,
    /** @param {Pending} pending */
    add(pending) {
      fs.mkdirSync(dir, { recursive: true });
      const part = path.join(dir, pending.id + ".part");
      fs.writeFileSync(part, JSON.stringify(pending));
      fs.renameSync(part, fileOf(pending.id));
    },
    ids() {
      try { return fs.readdirSync(dir).filter(n => n.endsWith(".json")).map(n => n.slice(0, -5)); } catch { return []; }
    },
    /** The decider, or null when it is not there. A file that a power cut left without its text is taken away. */
    read(id) {
      try { return JSON.parse(fs.readFileSync(fileOf(id), "utf8")); }
      catch (e) { if (e instanceof SyntaxError) this.take(id); return null; }
    },
    /** Takes the decider away, and says whether it was there: of several calls, one gets true. */
    take(id) {
      try { fs.unlinkSync(fileOf(id)); return true; } catch { return false; }
    },
  };
}

/** For how long the same request to be told more counts as one, since the clipboard can be seen twice. */
export const SAME_REQUEST_MS = 5000;

/**
 * Waits for the answers to every decider in `store` and delivers them, until none is pending. It
 * keeps reading the clipboard while an answer is on its way to a chat, since Orca can take seconds
 * and the developer may click the next question's button meanwhile. What goes to one chat goes one
 * after the other, in the order of the clicks. A request to be told more is delivered like an
 * answer, and its question stays pending. Every effect comes in as an argument, so that the
 * decisions can be tested without Windows, PowerShell, Orca or a service.
 *
 * @param {object} o
 * @param {ReturnType<typeof pendingStore>} o.store
 * @param {AsyncIterable<{ text?: string, n?: string, tick?: true }>} o.events What clipboard.ps1
 *   reported, with its number, and the timer's ticks.
 * @param {(pending: Pending, block: string) => Promise<string>} o.send
 * @param {(word: string) => void | Promise<void>} o.reply Answers clipboard.ps1 about the text with a number.
 * @param {(pending: Pending) => Promise<boolean>} o.sessionAlive
 * @param {(id: string) => boolean} o.settled
 * @param {(pending: Pending, log: (line: string) => void) => { start: () => void, end: (delivered: boolean) => Promise<void> }} o.serviceFor
 *   The dashboard service's record of one decider.
 * @param {(id: string, line: string) => void} o.log Writes to the log of the decider `id`.
 */
export async function watch({ store, events, send, reply, sessionAlive, settled, serviceFor, log, now = Date.now, maxAgeMs = MAX_AGE_MS, sessionCheckMs = SESSION_CHECK_MS }) {
  // id -> { pending, service, askedAt, sending }: when it last asked to be told more, and whether its answer is on its way
  const listening = new Map();
  const working = new Set();     // promises of answers on their way, and of records being ended
  const lastSend = new Map();    // Orca session -> the promise of its latest answer
  const missing = new Map();     // Orca session -> how many checks in a row did not find it
  let checkedAt = now(), checking = null;
  // Work that goes on while the clipboard is read; the watcher ends only once it is all done.
  const meanwhile = promise => { working.add(promise); promise.finally(() => working.delete(promise)); return promise; };
  const answer = async word => { try { await reply(word); } catch {} };

  const listen = id => {
    const pending = store.read(id);
    if (!pending) return null;
    const heard = { pending, service: serviceFor(pending, line => log(id, line)) };
    listening.set(id, heard);
    log(id, `started for the decider ${id} ("${pending.name}")`);
    heard.service.start();
    return heard;
  };
  const end = (id, code, why, delivered = false) => {
    const { service } = listening.get(id);
    listening.delete(id);
    store.take(id);
    log(id, `ended: ${why} (exit ${code})`);
    meanwhile(service.end(delivered).catch(e => log(id, "could not tell the dashboard service: " + e.message)));
  };
  // Resolves to whether `text` reached the chat, once `before`, the chat's last one, is done.
  const sendAfter = async (before, id, pending, text, more) => {
    await before;
    try {
      const requestId = await send(pending, text);
      log(id, more ? `delivered a request to be told more (Orca request ${requestId}); still waiting for the answer` : `delivered the answers to the chat (Orca request ${requestId})`);
      return true;
    } catch (e) {
      log(id, `could not send ${more ? "a request to be told more" : "the answers to the chat"}: ${e.message}`);
      return false;
    }
  };
  // Takes one block, and returns { id, more, sent }, or null when nothing waits for it. A block that
  // is not the last of its text was sent by a neighbour of the page that was clicked, and may have
  // been delivered then.
  const take = ({ id, block }, isLast) => {
    const heard = listening.get(id) || listen(id);
    if (!heard) return null;
    const more = isTellMore(block);
    if (more && (isLast ? now() - heard.askedAt < SAME_REQUEST_MS : heard.askedAt !== undefined)) return null;
    // Taking the decider away here, before anything is awaited, is what makes an answer go once.
    if (more ? !store.read(id) : !store.take(id)) return null;
    if (more) heard.askedAt = now();
    else { heard.sending = true; log(id, SENDING); }
    const { pending } = heard, session = pending.orcaSession;
    const sent = sendAfter(lastSend.get(session), id, pending, asWritten(block), more);
    lastSend.set(session, sent);
    return { id, more, sent };
  };
  const finish = async (taken, n) => {
    const sent = await Promise.all(taken.map(t => t.sent));
    await answer((sent.every(Boolean) ? "restore " : "keep ") + n);
    taken.forEach(({ id, more }, k) => { if (!more) end(id, sent[k] ? 0 : 1, sent[k] ? "the answers were delivered" : "the send failed", sent[k]); });
  };
  const checkSessions = async () => {
    const bySession = new Map([...listening.values()].map(h => [h.pending.orcaSession, h.pending]));
    for (const [session, pending] of bySession) {
      // A question to Orca that fails says nothing about the session, so it counts as there.
      const alive = await sessionAlive(pending).catch(() => true);
      missing.set(session, alive ? 0 : (missing.get(session) || 0) + 1);
    }
  };

  const tick = () => {
    for (const id of store.ids()) if (!listening.has(id)) listen(id);
    const t = now();
    for (const [id, { pending, sending }] of [...listening]) {
      if (sending) continue;
      // `--settled` takes the file away itself when this did not see the settling in time.
      if (settled(id) || !store.ids().includes(id)) end(id, 0, "the session settled the question another way");
      else if (t - pending.createdAt >= maxAgeMs) end(id, 3, "no answer came in time");
      else if (missing.get(pending.orcaSession) >= 2) end(id, 3, "its Orca session is gone");
    }
    if (t - checkedAt >= sessionCheckMs && !checking) {
      checkedAt = t;
      // Not awaited, since a tick that waited for Orca would hold up the clicks.
      checking = checkSessions().finally(() => { checking = null; });
    }
  };

  tick();
  if (listening.size) for await (const e of events) {
    if (e.tick) tick();
    else {
      // When a box was drawn anew and answered again, its last answer counts.
      const isAnswer = b => !isTellMore(b.block);
      const blocks = blocksIn(e.text).filter((b, k, all) => !isAnswer(b) || !all.slice(k + 1).some(later => later.id === b.id && isAnswer(later)));
      const taken = blocks.map((b, k) => take(b, k === blocks.length - 1)).filter(Boolean);
      if (taken.length) meanwhile(finish(taken, e.n));
      else await answer("ignore " + e.n);
    }
    if (!listening.size) break;
  }
  while (working.size) await Promise.all(working);
}

const PIPES = "\\\\.\\pipe\\";
/** The named pipe that the one watcher of the deciders in `dir` holds. */
const pipeOf = dir => `${PIPES}bloom-decider-${crypto.createHash("sha256").update(path.resolve(dir).toLowerCase()).digest("hex").slice(0, 16)}`;

/**
 * Takes the pipe `name`, and resolves to the function that gives it up, or to null when it cannot
 * be had, which is when another process has it.
 */
export function onlyOne(name) {
  return new Promise(resolve => {
    const server = net.createServer();
    server.once("error", () => resolve(null));
    server.listen(name, () => resolve(() => new Promise(done => server.close(done))));
  });
}

/**
 * Starts a watcher, detached from this process, when deciders are pending in `store` and none runs.
 * Only a watcher on Windows can read the clipboard, so elsewhere nothing is ever pending.
 */
export function ensureWatcher(store = pendingStore()) {
  if (!store.ids().length || fs.readdirSync(PIPES).includes(path.basename(pipeOf(store.dir)))) return;
  spawn(process.execPath, [fileURLToPath(import.meta.url)], { detached: true, stdio: "ignore", windowsHide: true }).unref();
}

/** How long after clipboard.ps1 stopped by itself the watcher starts it again. */
const READER_RESTART_MS = 5000;

/** Serves the deciders in `store` until none is pending, with the real clipboard, Orca and service. */
async function serve(store, log) {
  const events = eventQueue();
  let reader, over = false;
  const sayAll = line => { for (const id of store.ids()) log(id, line); };
  const startReader = () => {
    reader = startClipboardReader({
      log: sayAll,
      onAnswers: (text, n) => events.push({ text, n }),
      onEnd: () => { if (!over) setTimeout(() => { if (!over) startReader(); }, READER_RESTART_MS); },
    });
  };
  startReader();
  const timer = setInterval(() => events.push({ tick: true }), TICK_MS);
  const orcaOf = pending => (_, ...args) => orcaWithEnv({ ...withoutOrcaSession(process.env), ORCA_USER_DATA_PATH: undefined, ORCA_CLI_COMMAND: undefined, ...pending.orcaEnv }, ...args);
  const show = pending => orcaOf(pending)(null, "agent", "show", "orca_session_id:" + pending.orcaSession);
  const { origin, key } = serviceAddress();

  await watch({
    store, events, log,
    send: (pending, block) => sendToChat(pending.orcaSession, block, orcaOf(pending)),
    reply: word => reader.reply(word),
    sessionAlive: pending => sessionThere(pending.orcaSession, () => show(pending)),
    settled: id => takeSettled(watcherFiles(id).settled),
    serviceFor(pending, say) {
      // The chat's title is for the dashboard's "In the chat ... of ..." line.
      const chat = { orcaSession: pending.orcaSession, title: null };
      const client = serviceClient({ origin, key, log: say, remember: rememberIn(watcherFiles(pending.id).service, say), decider: { name: pending.name, topic: pending.topic, cwd: pending.cwd, chat } });
      let ended = false;
      return {
        start() {
          show(pending).then(r => { chat.title = r.places?.[0]?.title || null; })
            .catch(e => say("could not read the chat's title from Orca: " + e.message))
            .then(() => { if (!ended) client.start(); });
        },
        end(delivered) { ended = true; return client.end(delivered); },
      };
    },
  });
  over = true;
  clearInterval(timer);
  // clipboard.ps1 acts on what it was told, then exits when its stdin closes.
  if (reader.child.exitCode === null) {
    const closed = new Promise(r => reader.child.once("close", r));
    reader.child.stdin.end();
    await Promise.race([closed, new Promise(r => setTimeout(r, 10_000).unref())]);
    reader.child.kill();
  }
}

if (isMain(import.meta.url)) {
  const store = pendingStore();
  const log = (id, line) => { try { fs.appendFileSync(watcherFiles(id).log, `${new Date().toISOString()} [${process.pid}] ${line}\n`); } catch {} };
  let holds = false;
  logDeath(process, line => { if (holds) for (const id of store.ids()) log(id, line); });
  while (store.ids().length) {
    const release = await onlyOne(pipeOf(store.dir));
    if (!release) break;
    holds = true;
    await serve(store, log);
    holds = false;
    await release();
  }
  process.exit(0);
}
