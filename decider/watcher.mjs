// The watcher: waits for the developer's answers to every decider that is shown in a chat, forms and
// mini-deciders alike, and sends each into the chat that asked. pending.mjs's ensureWatcher starts it.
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
// Each pending decider is a file in the OS temp folder (pending.mjs), which claude-decider.mjs
// writes before it starts this. The watcher takes the file away as it starts to send the answer, so an
// answer is sent only once, and one that still waited its turn when a watcher was killed is sent by the
// next one. The files outlive the watcher, which Windows kills without a word when
// it shuts down. So whoever finds pending files and no watcher starts one (ensureWatcher): the
// dashboard service looks every few seconds, from the moment Orca starts it, and
// claude-decider.mjs looks each time it shows a decider. What was clicked meanwhile is still on the
// clipboard, with the earlier clicks before it (decider-view.mjs's watcherCopier), and a watcher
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
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { asWritten, blocksIn, isTellMore, BLOCK_MARK, BLOCK_END } from "./decider-format.mjs";
import { deciderTemp, pendingStore, onlyOne, pipeOf } from "./pending.mjs";
import { orcaWithEnv, ORCA_TIMEOUT_MS } from "../orca-worktrees.mjs";
import { withoutOrcaSession, orcaFailure } from "../orca-bloom-dashboard-plugin/server/orca-call.mjs";
import { isMain } from "../is-main.mjs";

/** @typedef {import("./pending.mjs").Pending} Pending */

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

/**
 * The watcher's files for the decider `id`, in the OS temp folder: its log, the file by which the
 * session settles the decider (see the top of this file), and the file that holds the dashboard
 * service's id for the decider while the service has a record of it that the watcher has not ended.
 * The service's id differs from the decider's id, and `claude-decider.mjs --settled` reads it from
 * that file to end a record that the watcher left behind.
 */
export function watcherFiles(id, tmp = os.tmpdir()) {
  const base = path.join(deciderTemp(tmp), "watcher-" + id);
  return { log: base + ".log", settled: base + ".settled", service: base + ".service" };
}

/** How the last line starts that the watcher's process writes to its log as it exits through Node. */
const EXITED = "the process exited with code ";
/** How the line starts that the watcher logs when it begins to listen for a decider. */
const STARTED = "started for the ";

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
/** How the line starts that the watcher logs once Orca has answered, when it took the answers and when it did not. */
const DELIVERED = "delivered the answers to the chat", NOT_SENT = "could not send the answers to the chat";
const SENDING_MS = ORCA_TIMEOUT_MS + 30_000;

/**
 * What the session is told about a watcher that did not take a decider's settled file in time,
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
  const starts = (l, ...words) => words.some(w => l.text.startsWith(w));
  const isEnd = l => starts(l, "ended: ", "crashed on ", "stopped by ");
  const sendAt = lines.findLastIndex(l => l.text === SENDING);
  const send = lines[sendAt];
  const sendEnded = lines.slice(sendAt + 1).some(l => isEnd(l) || starts(l, DELIVERED, NOT_SENT, EXITED));
  if (send && !sendEnded && now() - Date.parse(send.at) < SENDING_MS && isRunning(send.pid)) {
    return { sending: true, how: `its watcher (process ${send.pid}) is still sending the answers to the chat, which it began at ${send.at}`,
      then: "Wait a few minutes for the answers to arrive in this chat; if none do, run this command again." };
  }
  const then = lines.some(l => starts(l, DELIVERED)) ? ""
    : "If the developer pressed Send on the form and the answers are not in this chat, they reached nobody: ask them to press Copy answers on the form and paste the answers into this chat.";
  if (!lines.length) return { how: "its watcher left no log, so it never started", then };
  // A watcher may log more after a decider's end line, such as what the dashboard service answered,
  // and when it was killed, the next one starts for the decider in the same log.
  const end = lines.findLast(l => isEnd(l) || starts(l, STARTED));
  if (!end || !isEnd(end)) {
    const last = lines.at(-1);
    return { how: `its watcher was killed from outside without a word (by Task Manager, or by Windows ending the process tree that it ran in); its log's last line, at ${last.at}: "${last.text}"`, then };
  }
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
 * `onAnswers`, each with the function that answers clipboard.ps1 about that text ("restore", "keep" or
 * "ignore"); its other lines go to `log`. Returns the child process.
 */
export function startClipboardReader({ onAnswers, onEnd, log, parentPid = process.pid }) {
  const args = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", CLIPBOARD_SCRIPT, "-Start", BLOCK_MARK, "-End", BLOCK_END, "-ParentPid", String(parentPid)];
  const child = spawn("powershell.exe", args, { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  child.stdin.on("error", e => log("could not write to clipboard.ps1: " + e.message));
  readline.createInterface({ input: child.stdout }).on("line", line => {
    const found = /^ANSWERS (\d+) (\S+)$/.exec(line.trim());
    if (found) onAnswers(Buffer.from(found[2], "base64").toString("utf8"), word => reply(`${word} ${found[1]}`));
    else if (line === "READY") log("clipboard.ps1 is watching the clipboard");
    else if (line.startsWith("ERROR ")) log("clipboard.ps1: " + line.slice(6));
  });
  let err = "";
  child.stderr.on("data", d => { err += d; });
  child.on("error", e => log("could not start clipboard.ps1: " + e.message));
  // This comes after a failed start too.
  child.on("close", code => { if (code) log(`clipboard.ps1 exited ${code}: ${err.trim().split("\n")[0] || "no message"}`); onEnd(); });
  // Resolves once the word is written, so that the watcher does not exit before clipboard.ps1 has it.
  const reply = word => new Promise((resolve, reject) => child.stdin.write(word + "\n", e => e ? reject(e) : resolve()));
  return child;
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
  catch (e) { log("could not write the file that holds the dashboard service's id for the decider: " + e.message); }
};

/** A queue of events that `watch` reads with `for await`. */
export function eventQueue() {
  const items = [];
  let wake = null;
  return {
    push(e) { items.push(e); wake?.(); },
    async *[Symbol.asyncIterator]() {
      for (;;) {
        if (items.length) { yield items.shift(); continue; }
        await new Promise(r => { wake = r; });
        wake = null;
      }
    },
  };
}

/**
 * The environment in which the orca CLI reaches the chat of `pending`, from the watcher's own `env`:
 * the chat may be in another Orca than the one that the watcher was started from. The watcher's
 * environment may be a chat's own, and Orca refuses a message that a bot's chat sends to itself, so
 * no variable names a calling session, and Orca takes the message as a person's.
 */
export const orcaEnvOf = (pending, env = process.env) =>
  ({ ...withoutOrcaSession(env), ORCA_USER_DATA_PATH: undefined, ORCA_CLI_COMMAND: undefined, ...pending.orcaEnv });

/**
 * Posts the answers block into the chat of `orcaSession` as a message of the developer's, with
 * `orca agent send`, and resolves with Orca's request id. `run` calls the orca CLI.
 */
export async function sendToChat(orcaSession, block, run) {
  // The message of a command that failed to run holds its command line, and so the answers, which no log may hold.
  const r = await run("agent", "send", "orca_session_id:" + orcaSession, "--text", block)
    .catch(e => { throw e.cmd ? new Error(orcaFailure(["agent", "send"], e)) : e; });
  if (r?.status !== "accepted") throw new Error(`Orca did not accept the message (${r?.status || "no status"})`);
  return r.receipt?.requestId || "with no request id";
}

/**
 * Whether Orca still has the chat of `orcaSession`, by `orca agent show`. Orca answers
 * `agent_unknown` for a session it does not have, and shows no place for a chat that was closed;
 * both count as gone. Any other failure is thrown, and the watcher counts it as the session being
 * there. `run` calls the orca CLI.
 */
export async function sessionThere(orcaSession, run) {
  try {
    return ((await run("agent", "show", "orca_session_id:" + orcaSession)).places || []).length > 0;
  } catch (e) {
    if (e.code === "agent_unknown") return false;
    throw e;
  }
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
 * @param {AsyncIterable<{ text?: string, reply?: (word: "restore" | "keep" | "ignore") => void | Promise<void>, tick?: true }>} o.events
 *   What clipboard.ps1 reported, with the function that answers it about that text, and the timer's ticks.
 * @param {(pending: Pending, block: string) => Promise<string>} o.send
 * @param {(pending: Pending) => Promise<boolean>} o.sessionAlive
 * @param {(id: string) => boolean} o.settled
 * @param {(pending: Pending, log: (line: string) => void) => { start: () => void, end: (delivered: boolean) => Promise<void> }} o.serviceFor
 *   The dashboard service's record of one decider.
 * @param {(id: string, line: string) => void} o.log Writes to the log of the decider `id`.
 * @param {Map<string, object>} o.listening Starts empty, and holds each decider, by its id, while this listens
 *   for it or sends its answer.
 */
export async function watch({ store, events, send, sessionAlive, settled, serviceFor, log, listening = new Map(), now = Date.now, maxAgeMs = MAX_AGE_MS, sessionCheckMs = SESSION_CHECK_MS }) {
  // In `listening`, id -> { pending, service, answer }: `answer` is null until an answer came, "queued" while that
  // waits for what went to the chat before it, and then "sending"
  const working = new Set();     // promises of answers on their way, and of records being ended
  const lastSend = new Map();    // Orca session -> the promise of its latest answer
  const sends = new Map();       // id -> the promise of whether its latest block reached the chat
  const missing = new Map();     // Orca session -> how many checks in a row did not find it
  let checkedAt = now(), checking = null;
  // Work that goes on while the clipboard is read; the watcher ends only once it is all done.
  const meanwhile = promise => { working.add(promise); promise.finally(() => working.delete(promise)); return promise; };
  const tellReader = async (reply, word) => { try { await reply(word); } catch {} };

  const listen = id => {
    const pending = store.read(id);
    if (!pending) return null;
    const heard = { pending, service: serviceFor(pending, line => log(id, line)), answer: null };
    listening.set(id, heard);
    log(id, `${STARTED}decider ${id} ("${pending.name}")`);
    heard.service.start();
    return heard;
  };
  const end = (id, why, delivered = false) => {
    const { service } = listening.get(id);
    listening.delete(id);
    store.take(id);
    log(id, `ended: ${why}`);
    meanwhile(service.end(delivered).catch(e => log(id, "could not tell the dashboard service: " + e.message)));
  };
  // These two send `text` to the chat that asked, and resolve to whether it reached the chat. Each runs
  // when its turn comes, and sends nothing when its decider has ended meanwhile.
  const sendAnswer = async (heard, text) => {
    const { pending } = heard, { id } = pending;
    // Taking the decider away here is what makes an answer go once. Until then the next watcher
    // would find it, when this one is killed.
    if (!store.take(id)) return false;
    heard.answer = "sending";
    log(id, SENDING);
    try {
      const requestId = await send(pending, text);
      log(id, `${DELIVERED} (Orca request ${requestId})`);
      end(id, "the answers were delivered", true);
      return true;
    } catch (e) {
      log(id, `${NOT_SENT}: ${e.message}`);
      end(id, "the send failed");
      return false;
    }
  };
  const sendRequest = async ({ pending }, text) => {
    const { id } = pending;
    if (!store.read(id)) return false;
    try {
      store.add(pending);   // with its new askedAt
      const requestId = await send(pending, text);
      log(id, `delivered a request to be told more (Orca request ${requestId}); still waiting for the answer`);
      return true;
    } catch (e) {
      log(id, `could not send a request to be told more: ${e.message}`);
      return false;
    }
  };
  // Takes one block and starts to send it, and returns whether anything waited for it. A block that is
  // not the last of its text was sent by a neighbour of the page that was clicked, and may have
  // been delivered then.
  const take = ({ id, block }, isLast) => {
    const heard = listening.get(id) || listen(id);
    if (!heard) return false;
    const { pending } = heard, more = isTellMore(block);
    if (heard.answer || !store.read(id)) return false;
    if (more && (isLast ? now() - pending.askedAt < SAME_REQUEST_MS : pending.askedAt !== undefined)) return false;
    if (more) pending.askedAt = now();
    else heard.answer = "queued";
    const session = pending.orcaSession, before = lastSend.get(session) ?? Promise.resolve();
    const sent = before.then(() => (more ? sendRequest : sendAnswer)(heard, asWritten(block)));
    lastSend.set(session, sent);
    sends.set(id, sent);
    return true;
  };
  // The text stays on the clipboard when any answer in it did not reach its chat, also one that was
  // taken from an earlier text, since this text may be the only place that still holds it.
  const finish = async (blocks, reply) => {
    const reached = await Promise.all(blocks.map(b => sends.get(b.id)));
    await tellReader(reply, reached.includes(false) ? "keep" : "restore");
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
    const ids = store.ids(), t = now();
    for (const id of ids) if (!listening.has(id)) listen(id);
    for (const [id, { pending, answer }] of [...listening]) {
      if (answer === "sending") continue;
      // `--settled` takes the file away itself when this did not see the settling in time.
      if (settled(id) || !ids.includes(id)) end(id, "the session settled the question another way");
      // Only a question that still has no answer can wait too long.
      else if (answer) continue;
      else if (t - pending.createdAt >= maxAgeMs) end(id, "no answer came in time");
      else if (missing.get(pending.orcaSession) >= 2) end(id, "its Orca session is gone");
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
      const all = blocksIn(e.text), isAnswer = b => !isTellMore(b.block);
      const lastAnswer = new Map(all.filter(isAnswer).map(b => [b.id, b]));
      const blocks = all.filter(b => !isAnswer(b) || lastAnswer.get(b.id) === b);
      const taken = blocks.map((b, k) => take(b, k === blocks.length - 1));
      if (taken.includes(true)) meanwhile(finish(blocks, e.reply));
      else await tellReader(e.reply, "ignore");
    }
    if (!listening.size && !working.size) break;
  }
  while (working.size) await Promise.all(working);
}

/** How long after clipboard.ps1 stopped by itself the watcher starts it again. */
const READER_RESTART_MS = 5000;

/** Serves the deciders in `store` until none is pending, with the real clipboard, Orca and service. */
async function serve(store, log, listening) {
  const events = eventQueue();
  let reader, over = false;
  const sayAll = line => { for (const id of listening.keys()) log(id, line); };
  const startReader = () => {
    reader = startClipboardReader({
      log: sayAll,
      onAnswers: (text, reply) => events.push({ text, reply }),
      onEnd: () => { if (!over) setTimeout(() => { if (!over) startReader(); }, READER_RESTART_MS); },
    });
  };
  startReader();
  const timer = setInterval(() => events.push({ tick: true }), TICK_MS);
  const orcaOf = pending => (...args) => orcaWithEnv(orcaEnvOf(pending), ...args);
  const { origin, key } = serviceAddress();

  await watch({
    store, events, log, listening,
    send: (pending, block) => sendToChat(pending.orcaSession, block, orcaOf(pending)),
    sessionAlive: pending => sessionThere(pending.orcaSession, orcaOf(pending)),
    settled: id => takeSettled(watcherFiles(id).settled),
    serviceFor(pending, say) {
      // The chat's title is for the dashboard's "In the chat ... of ..." line.
      const chat = { orcaSession: pending.orcaSession, title: null };
      const client = serviceClient({ origin, key, log: say, remember: rememberIn(watcherFiles(pending.id).service, say), decider: { name: pending.name, topic: pending.topic, cwd: pending.cwd, chat } });
      return {
        start() {
          orcaOf(pending)("agent", "show", "orca_session_id:" + pending.orcaSession).then(r => { chat.title = r.places?.[0]?.title || null; })
            .catch(e => say("could not read the chat's title from Orca: " + e.message))
            .then(() => client.start());   // which does nothing after `end`
        },
        end: client.end,
      };
    },
  });
  over = true;
  clearInterval(timer);
  // clipboard.ps1 acts on what it was told, then exits when its stdin closes.
  if (reader.exitCode === null) {
    const closed = new Promise(r => reader.once("close", r));
    reader.stdin.end();
    await Promise.race([closed, new Promise(r => setTimeout(r, 10_000).unref())]);
    reader.kill();
  }
}

if (isMain(import.meta.url)) {
  const store = pendingStore();
  const log = (id, line) => { try { fs.appendFileSync(watcherFiles(id).log, `${new Date().toISOString()} [${process.pid}] ${line}\n`); } catch {} };
  const listening = new Map();
  logDeath(process, line => { for (const id of listening.keys()) log(id, line); });
  while (store.ids().length) {
    const release = await onlyOne(pipeOf(store.dir));
    if (!release) break;
    await serve(store, log, listening);
    await release();
  }
  process.exit(0);
}
