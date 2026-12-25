// The watcher of mini-deciders: waits for the answers to every mini-decider that is pending, in
// every chat, and sends each into the chat that asked it. claude-decider.mjs --mini starts it.
//
//   node mini-watcher.mjs        (it takes no arguments)
//
// It does for mini-deciders what watcher.mjs does for one form, and uses watcher.mjs's parts for
// it. A question can be answered once, and before that its box can ask to be told more about it,
// which goes to the chat in the same way and leaves the question pending. A form has a watcher
// process of its own, which with its clipboard.ps1 takes about 100 MB. Mini-deciders can be pending
// by the dozen, so one process serves them all.
//
// Each pending question is a file in the OS temp folder (miniStore), which claude-decider.mjs
// writes before it starts this. The watcher takes the file away when it takes the answer, so an
// answer is sent only once. The files outlive the watcher: when it was killed, the next
// mini-decider starts a watcher that listens for the earlier ones too.
//
// Every --mini starts this. It holds a named pipe while it runs, which Windows gives to one
// process at a time and frees when that process ends, however it ends; a second one finds the pipe
// taken and exits. The holder looks for new questions once more after it gave the pipe up, so a
// question that is written while it ends is never left without a watcher.
//
// Each question has the log, the settled file and the dashboard record that a form has
// (watcher.mjs's watcherFiles), so `claude-decider.mjs --settled <id>` works on it alike.
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { answersIn, asWritten, blockStart, isTellMore, MINI_ID } from "./decider-format.mjs";
import { deciderTemp, watcherFiles, takeSettled, logDeath, eventQueue, startClipboardReader, miniReaderArgs, serviceAddress, serviceClient, rememberIn, sendToChat, sessionThere, SENDING, MAX_AGE_MS, SESSION_CHECK_MS, TICK_MS } from "./watcher.mjs";
import { orcaWithEnv } from "../orca-worktrees.mjs";
import { withoutOrcaSession } from "../orca-bloom-dashboard-plugin/server/orca-call.mjs";
import { isMain } from "../is-main.mjs";

/**
 * The pending mini-deciders, one file each in the OS temp folder.
 * @typedef {{ id: string, name: string, topic: string, cwd: string, orcaSession: string, orcaEnv: Record<string, string>, createdAt: number }} Pending
 *   `orcaEnv` holds the variables that say which Orca the chat is in (withoutOrcaSession keeps them).
 */
export function miniStore(tmp = os.tmpdir()) {
  const dir = path.join(deciderTemp(tmp), "mini-deciders");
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
    /** @returns {Pending | null} */
    read(id) {
      try { return JSON.parse(fs.readFileSync(fileOf(id), "utf8")); } catch { return null; }
    },
    /** Takes the question away, and says whether it was there: of several calls, one gets true. */
    take(id) {
      try { fs.unlinkSync(fileOf(id)); return true; } catch { return false; }
    },
  };
}

/** The id of the mini-decider whose block `text` holds, or null. */
export const miniIdIn = text => new RegExp(blockStart("ID").replace(/[[\]]/g, "\\$&").replace("ID", `(${MINI_ID.source})`)).exec(text)?.[1] ?? null;

/** For how long the same request to be told more counts as one, since the clipboard can be seen twice. */
export const SAME_REQUEST_MS = 5000;

/**
 * Waits for the answers to every question in `store` and delivers them, until none is pending. It
 * keeps reading the clipboard while an answer is on its way to a chat, since Orca can take seconds
 * and the developer may click the next question's button meanwhile. What goes to one chat goes one
 * after the other, in the order of the clicks. A request to be told more is delivered like an
 * answer, and its question stays pending. Every effect comes in as an argument, as for watcher.mjs's `watch`.
 *
 * @param {object} o
 * @param {ReturnType<typeof miniStore>} o.store
 * @param {AsyncIterable<{ text?: string, n?: string, tick?: true }>} o.events What clipboard.ps1
 *   reported, with its number, and the timer's ticks.
 * @param {(pending: Pending, block: string) => Promise<string>} o.send
 * @param {(word: string) => void | Promise<void>} o.reply Answers clipboard.ps1 about the text with a number.
 * @param {(pending: Pending) => Promise<boolean>} o.sessionAlive
 * @param {(id: string) => boolean} o.settled
 * @param {(pending: Pending, log: (line: string) => void) => { start: () => void, end: (delivered: boolean) => Promise<void> }} o.serviceFor
 *   The dashboard service's record of one question.
 * @param {(id: string, line: string) => void} o.log Writes to the log of the question `id`.
 */
export async function watchMini({ store, events, send, reply, sessionAlive, settled, serviceFor, log, now = Date.now, maxAgeMs = MAX_AGE_MS, sessionCheckMs = SESSION_CHECK_MS }) {
  const listening = new Map();   // id -> { pending, service, askedAt }, askedAt being when it last asked to be told more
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
    log(id, `started for the mini-decider ${id} ("${pending.name}")`);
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
  const tellMore = async (id, pending, block, n, before) => {
    await before;
    try {
      const requestId = await send(pending, block);
      log(id, `delivered a request to be told more (Orca request ${requestId}); still waiting for the answer`);
      await answer("restore " + n);
    } catch (e) {
      log(id, "could not send a request to be told more: " + e.message);
      await answer("keep " + n);
    }
  };
  const deliver = async (id, block, n, before) => {
    await before;
    try {
      const requestId = await send(listening.get(id).pending, block);
      log(id, `delivered the answers to the chat (Orca request ${requestId})`);
      await answer("restore " + n);
      end(id, 0, "the answers were delivered", true);
    } catch (e) {
      log(id, "could not send the answers to the chat: " + e.message);
      await answer("keep " + n);
      end(id, 1, "the send failed");
    }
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
    for (const [id, { pending }] of [...listening]) {
      if (!store.ids().includes(id)) continue;   // its answer is on its way
      if (settled(id)) end(id, 0, "the session settled the question another way");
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
      const id = miniIdIn(e.text), block = id && answersIn(e.text, id);
      const heard = block && (listening.get(id) || listen(id));
      const more = heard && isTellMore(block);
      // Taking the question away here, before anything is awaited, is what makes an answer go once.
      if (!heard || (more ? now() - heard.askedAt < SAME_REQUEST_MS || !store.read(id) : !store.take(id))) { await answer("ignore " + e.n); continue; }
      const { pending } = heard, session = pending.orcaSession, text = asWritten(block), before = lastSend.get(session);
      if (more) heard.askedAt = now();
      else log(id, SENDING);
      lastSend.set(session, meanwhile(more ? tellMore(id, pending, text, e.n, before) : deliver(id, text, e.n, before)));
    }
    if (!listening.size) break;
  }
  // What is still listening here outlived clipboard.ps1, which could not go on.
  while (working.size) await Promise.all(working);
  for (const id of [...listening.keys()]) end(id, 3, "clipboard.ps1 stopped");
  await Promise.all(working);
}

/** The named pipe that the one watcher of the questions in `dir` holds. */
const pipeOf = dir => `\\\\.\\pipe\\bloom-decider-mini-${crypto.createHash("sha256").update(path.resolve(dir).toLowerCase()).digest("hex").slice(0, 16)}`;

/**
 * Takes the pipe `name`, and resolves to the function that gives it up, or to null when another
 * process has it. When the pipe cannot be had for another reason, it resolves to a function too:
 * two watchers are harmless, since only one can take a question away, and none is not.
 */
export function onlyOne(name) {
  return new Promise(resolve => {
    const server = net.createServer();
    server.once("error", e => resolve(e.code === "EADDRINUSE" ? null : async () => {}));
    server.listen(name, () => resolve(() => new Promise(done => server.close(done))));
  });
}

/** How many times a watcher starts clipboard.ps1 again after it stopped by itself. */
const READER_RESTARTS = 5;

/** Serves the questions in `store` until none is pending, with the real clipboard, Orca and service. */
async function serve(store, log) {
  const events = eventQueue();
  let reader, restarts = 0, over = false;
  const sayAll = line => { for (const id of store.ids()) log(id, line); };
  const startReader = () => {
    reader = startClipboardReader(miniReaderArgs(), {
      log: sayAll,
      onAnswers: (text, n) => events.push({ text, n }),
      onEnd: () => {
        if (over) return;
        if (restarts++ < READER_RESTARTS) setTimeout(() => { if (!over) startReader(); }, 1000);
        else events.close();
      },
    });
  };
  startReader();
  const timer = setInterval(() => events.push({ tick: true }), TICK_MS);
  const orcaOf = pending => (_, ...args) => orcaWithEnv({ ...withoutOrcaSession(process.env), ORCA_USER_DATA_PATH: undefined, ORCA_CLI_COMMAND: undefined, ...pending.orcaEnv }, ...args);
  const show = pending => orcaOf(pending)(null, "agent", "show", "orca_session_id:" + pending.orcaSession);
  const { origin, key } = serviceAddress();

  await watchMini({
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
  const store = miniStore();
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
