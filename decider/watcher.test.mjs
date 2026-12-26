// Tests for the watcher (watcher.mjs): what it does with what the clipboard reports, when it stops
// listening, and what it tells the dashboard service. Run: node --test decider/watcher.test.mjs
//
// The last two tests run the real watcher and clipboard.ps1 with a clipboard of their own
// (private-clipboard.ps1), so they never touch the developer's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { pathToFileURL } from "node:url";
import { watch, startClipboardReader, SAME_REQUEST_MS, serviceClient, eventQueue, sessionThere, sendToChat, orcaEnvOf, watcherFiles, takeSettled, logDeath, SENDING, END_TRIES } from "./watcher.mjs";
import { pendingStore, onlyOne } from "./pending.mjs";
import { answersBlock, miniAnswer, miniTellMore } from "./decider-format.mjs";

const HOUR = 3600e3;
const [A, B, C] = ["mini-0000000a", "mini-0000000b", "mini-0000000c"];
const block = id => miniAnswer({ id, question: "Sure?", buttons: ["Yes"] }, { pick: 0, words: "" });
const more = id => miniTellMore({ id, question: "Sure?", buttons: ["Yes"] });
/** Resolves once everything that needs no timer has run. */
const settle = () => new Promise(r => setImmediate(r));

/** Runs watch over the questions `sessions` ({ id: Orca session }), and records what it does. */
function start(sessions, more = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "watcher-test-"));
  const store = pendingStore(tmp), events = eventQueue(), w = { store, events, sent: [], replies: [], records: [], log: [], settled: new Set(), clock: 0, n: 0 };
  w.add = (id, orcaSession) => store.add({ id, name: "mini-decider", topic: "Sure?", orcaSession, orcaEnv: {}, createdAt: w.clock });
  w.copy = text => { const n = ++w.n; events.push({ text, reply: word => { w.replies.push(`${word} ${n}`); } }); };
  w.click = id => w.copy("before\n" + block(id));
  w.tick = async () => { events.push({ tick: true }); await settle(); };
  for (const [id, session] of Object.entries(sessions)) w.add(id, session);
  let over = false;
  // The timer's ticks go on until the watcher ends.
  w.finish = async () => { while (!over) await w.tick(); await done; };
  const done = watch({
    store, events, now: () => w.clock,
    send: async (pending, text) => { w.sent.push([pending.orcaSession, text]); return "m1"; },
    sessionAlive: async () => true,
    settled: id => w.settled.delete(id),
    serviceFor: pending => ({ start: () => w.records.push("start " + pending.id), end: async delivered => { w.records.push(`end ${pending.id} ${delivered}`); } }),
    log: (id, line) => w.log.push(`${id} ${line}`),
    ...more,
  }).finally(() => { over = true; fs.rmSync(tmp, { recursive: true, force: true }); });
  return w;
}

test("answers in any order each go once to the chat that asked, and answering one leaves the others listening", async () => {
  const w = start({ [A]: "chat-1", [B]: "chat-2", [C]: "chat-1" });
  w.click(B);
  await settle();
  assert.deepEqual(w.store.ids().sort(), [A, C]);
  assert.deepEqual(w.records, [`start ${A}`, `start ${B}`, `start ${C}`, `end ${B} true`], "only the answered one stops waiting on the dashboard");
  w.click(B);
  w.click(C);
  w.click(A);
  await w.finish();
  assert.deepEqual(w.sent, [["chat-2", block(B)], ["chat-1", block(C)], ["chat-1", block(A)]]);
  assert.deepEqual(w.replies.sort(), ["ignore 2", "restore 1", "restore 3", "restore 4"]);
});

test("a click that comes while Orca is still taking the last answer is taken at once; answers for the same chat wait their turn, and other chats' do not", async () => {
  const release = {}, began = [];
  const w = start({ [A]: "chat-1", [B]: "chat-1", [C]: "chat-2" }, {
    send: ({ id }) => { began.push(id); return new Promise(r => { release[id] = () => r("m"); }); },
  });
  for (const id of [A, B, C]) w.click(id);
  await settle();
  assert.deepEqual(w.store.ids(), [B], "the one that waits its turn stays pending, for the next watcher when this one is killed");
  assert.deepEqual(began.sort(), [A, C]);
  release[A]();
  await settle();
  assert.deepEqual(began.sort(), [A, B, C]);
  release[B](); release[C]();
  await w.finish();
});

test("an answer that waits its turn is not sent once the session settled its question", async () => {
  const release = {};
  const w = start({ [A]: "chat-1", [B]: "chat-1" }, { send: ({ id }) => new Promise(r => { release[id] = () => r("m"); }) });
  w.click(A); w.click(B);
  await settle();
  w.settled.add(B);
  await w.tick();
  release[A]();
  await w.finish();
  assert.deepEqual(Object.keys(release), [A]);
  assert.deepEqual(w.replies, ["restore 1", "keep 2"]);
});

test("an answer that waits its turn is sent though its question reaches its age limit meanwhile", async () => {
  let release;
  const w = start({ [A]: "chat-1", [B]: "chat-1" }, { send: ({ id }) => new Promise(r => { if (id === A) release = () => r("m"); else { w.sent.push(id); r("m"); } }) });
  w.click(A); w.click(B);
  await settle();
  w.clock = 72 * HOUR;
  await w.tick();
  release();
  await w.finish();
  assert.deepEqual(w.sent, [B]);
});

test("a question that is asked while the watcher runs is listened for, even when its click comes before the next tick", async () => {
  const w = start({ [A]: "chat-1" });
  w.add(B, "chat-2");
  w.click(B);
  await settle();
  assert.deepEqual(w.sent, [["chat-2", block(B)]]);
  w.add(C, "chat-1");
  await w.tick();
  assert.ok(w.records.includes("start " + C));
  w.click(A); w.click(C);
  await w.finish();
});

test("a request to be told more reaches the chat once and leaves the question pending; an answer right after it goes after it, once", async () => {
  const w = start({ [A]: "chat-1" });
  w.clock = HOUR;
  w.copy(more(A)); w.copy(more(A));
  await settle();
  assert.deepEqual(w.sent, [["chat-1", more(A)]]);
  assert.deepEqual(w.store.ids(), [A]);
  assert.deepEqual(w.records, ["start " + A], "the dashboard still shows it as waiting");
  assert.equal(w.log.some(l => l.includes(SENDING) || l.includes("delivered the answers")), false, "--settled does not take it for an answer");
  w.clock += SAME_REQUEST_MS;
  w.copy(more(A)); w.click(A); w.copy(more(A)); w.click(A);
  await w.finish();
  assert.deepEqual(w.sent.map(s => s[1]), [more(A), more(A), block(A)]);
  assert.deepEqual(w.records, ["start " + A, `end ${A} true`]);
  assert.deepEqual(w.replies.sort(), ["ignore 2", "ignore 5", "ignore 6", "restore 1", "restore 3", "restore 4"]);
});

test("an answer waits for the request that is still on its way, and a request that fails leaves the question pending", async () => {
  let fail;
  const w = start({ [A]: "chat-1" }, { send: (_, text) => text === more(A) ? new Promise((_, no) => { fail = no; }) : (w.sent.push(text), Promise.resolve("m")) });
  w.clock = HOUR;
  w.copy(more(A)); w.click(A);
  await settle();
  assert.deepEqual(w.sent, []);
  fail(new Error("busy"));
  await w.finish();
  assert.deepEqual(w.sent, [block(A)]);
  assert.deepEqual(w.replies, ["keep 1", "restore 2"]);
});

test("a settled question ends alone, and the watcher ends when no question is left", async () => {
  const w = start({ [A]: "chat-1", [B]: "chat-1" });
  w.settled.add(A);
  await w.tick();
  assert.deepEqual(w.store.ids(), [B]);
  assert.ok(w.log.includes(`${A} ended: the session settled the question another way`));
  w.settled.add(B);
  await w.tick();
  await w.finish();
  assert.deepEqual(w.sent, []);
});

test("a question ends at its own age limit, and when two checks in a row do not find its chat", async () => {
  const w = start({ [A]: "gone", [B]: "chat-1" }, { sessionAlive: async p => p.orcaSession !== "gone" });
  w.clock = HOUR; await w.tick();
  assert.deepEqual(w.store.ids().sort(), [A, B], "one check that does not find it is not enough");
  w.clock = 2 * HOUR; await w.tick(); await w.tick();
  assert.deepEqual(w.store.ids(), [B]);
  w.clock = 71 * HOUR; await w.tick();
  assert.deepEqual(w.store.ids(), [B]);
  w.clock = 72 * HOUR; await w.tick();
  await w.finish();
});

test("a send that fails keeps the block on the clipboard and leaves the other questions listening", async () => {
  const w = start({ [A]: "chat-1", [B]: "chat-1" }, { send: async p => { if (p.id === A) throw new Error("no such chat"); return "m1"; } });
  w.click(A); w.click(B);
  await w.finish();
  assert.deepEqual(w.replies, ["keep 1", "restore 2"]);
  assert.ok(w.records.includes(`end ${A} false`) && w.records.includes(`end ${B} true`));
  assert.deepEqual(w.log.filter(l => l.startsWith(A)).slice(1), [`${A} ${SENDING}`, `${A} could not send the answers to the chat: no such chat`, `${A} ended: the send failed`]);
});

test("a text that also holds an answer that did not reach its chat stays on the clipboard, whether that answer failed before or while the next one is sent", async () => {
  let fail;
  const w = start({ [A]: "chat-1", [B]: "chat-2", [C]: "chat-2" }, { send: p => p.id === A ? new Promise((_, no) => { fail = no; }) : Promise.resolve("m") });
  w.click(A);
  w.copy([block(A), block(B)].join("\n"));
  await settle();
  assert.ok(w.records.includes(`end ${B} true`), "the one that was delivered does not wait for the other");
  assert.deepEqual(w.replies, []);
  fail(new Error("no such chat"));
  await settle();
  w.copy([block(A), block(B), block(C)].join("\n"));
  await w.finish();
  assert.deepEqual(w.replies.sort(), ["keep 1", "keep 2", "keep 3"]);
});

test("a request to be told more that an earlier watcher delivered is not sent again with the next click", async () => {
  const w = start({ [A]: "chat-1", [B]: "chat-1" });
  w.copy(more(A));
  await settle();
  const [asked] = w.store.ids().filter(id => id === A).map(w.store.read);
  w.click(A); w.click(B);
  await w.finish();
  const next = start({ [B]: "chat-1" });
  next.store.add(asked);
  next.copy([more(A), block(B)].join("\n"));
  next.click(A);
  await next.finish();
  assert.deepEqual(next.sent.map(s => s[1]), [block(B), block(A)]);
});

test("a clipboard.ps1 that cannot be started counts as ended once", async () => {
  const { PATH } = process.env;
  let ends = 0;
  try { process.env.PATH = ""; startClipboardReader({ onAnswers() {}, onEnd: () => { ends++; }, log() {} }); }
  finally { process.env.PATH = PATH; }
  await new Promise(r => setTimeout(r, 300));
  assert.equal(ends, 1);
});

test("of two watchers that see the same click, one sends it", async () => {
  const w = start({ [A]: "chat-1" });
  assert.equal(w.store.take(A), true);
  assert.equal(w.store.take(A), false);
  w.click(A);
  await w.finish();
  assert.deepEqual(w.sent, []);
});

const formBlock = id => answersBlock({ id, questions: [{ question: "Which?" }] }, [{ pick: "other", words: "Mine" }]);

test("one text can hold several blocks, as when no watcher ran: each goes once to its own chat, in order, a form's and a mini-decider's alike, and the clipboard is restored once", async () => {
  const w = start({ [A]: "chat-1", "plan-5d2e": "chat-2", [B]: "chat-1" });
  w.copy([block(A), formBlock("plan-5d2e"), more(B)].join("\n"));
  await settle();
  assert.deepEqual(w.sent, [["chat-1", block(A)], ["chat-2", formBlock("plan-5d2e")], ["chat-1", more(B)]]);
  assert.deepEqual(w.replies, ["restore 1"]);
  w.copy([block(A), formBlock("plan-5d2e"), more(B), block(B)].join("\n"));
  await w.finish();
  assert.deepEqual(w.sent.slice(3), [["chat-1", block(B)]], "what was delivered before is not sent again");
  assert.deepEqual(w.replies, ["restore 1", "restore 2"]);
});

test("when a box was drawn anew and answered again, its last answer goes to the chat", async () => {
  const w = start({ [A]: "chat-1" }), changed = miniAnswer({ id: A, question: "Sure?", buttons: ["Yes"] }, { pick: null, words: "No, wait" });
  w.copy(block(A) + "\n" + changed);
  await w.finish();
  assert.deepEqual(w.sent, [["chat-1", changed]]);
});

test("a pending file that --settled took away, or that holds no JSON, is not waited for", async () => {
  const w = start({ [A]: "chat-1" });
  fs.writeFileSync(path.join(w.store.dir, B + ".json"), "");
  w.store.take(A);
  await w.finish();
  assert.deepEqual(w.sent, []);
});

test("when one of several answers in a text could not be sent, the text stays on the clipboard", async () => {
  const w = start({ [A]: "chat-1", [B]: "chat-2" }, { send: async p => { if (p.id === A) throw new Error("no such chat"); return "m1"; } });
  w.copy(block(A) + "\n" + block(B));
  await w.finish();
  assert.deepEqual(w.replies, ["keep 1"]);
});

test("the text copied around the answers is neither sent nor logged", async () => {
  const w = start({ [A]: "chat-1" });
  w.copy("hunter2 [[bloom-decider other-1]]\r\nx\r\n[[end bloom-decider]]\r\n" + block(A).replace(/\n/g, "\r\n") + "\r\ns3cret");
  await w.finish();
  assert.deepEqual(w.sent, [["chat-1", block(A)]]);
  assert.doesNotMatch(w.log.join("\n"), /hunter2|s3cret|Picked/);
});

test("while an answer is being sent, its log's last line is the one that --settled reads as a watcher still sending", async () => {
  let lastWhileSending;
  const w = start({ [A]: "chat-1" }, { send: async () => { lastWhileSending = w.log.at(-1); return "m"; } });
  w.click(A);
  await w.finish();
  assert.equal(lastWhileSending, `${A} ${SENDING}`);
});

test("a decider whose answer is being sent is still one whose log says how the watcher died", async () => {
  const listening = new Map();
  let whileSending;
  const w = start({ [A]: "chat-1" }, { listening, send: async () => { whileSending = [...listening.keys()]; return "m"; } });
  w.click(A);
  await w.finish();
  assert.deepEqual(whileSending, [A]);
  assert.equal(listening.size, 0);
});

test("a dashboard service that cannot be told does not stop the answer from being delivered", async () => {
  const w = start({ [A]: "chat-1" }, { serviceFor: () => ({ start() {}, end: async () => { throw new Error("ECONNREFUSED"); } }) });
  w.click(A);
  await w.finish();
  assert.deepEqual(w.replies, ["restore 1"]);
});

test("a check of a chat that fails counts as the chat being there, and one that Orca never answers does not hold up a settling", async () => {
  for (const sessionAlive of [async () => { throw new Error("Orca is not running"); }, () => new Promise(() => {})]) {
    const w = start({ [A]: "chat-1" }, { sessionAlive });
    for (const h of [1, 2, 3]) { w.clock = h * HOUR; await w.tick(); }
    assert.deepEqual(w.store.ids(), [A]);
    w.settled.add(A);
    await w.finish();
    assert.ok(w.log.includes(`${A} ended: the session settled the question another way`));
  }
});

test("onlyOne lets one holder have the pipe at a time", { skip: process.platform !== "win32" && "named pipes are Windows only" }, async () => {
  const name = `\\\\.\\pipe\\bloom-decider-test-${process.pid}`;
  const release = await onlyOne(name);
  assert.equal(await onlyOne(name), null);
  await release();
  const again = await onlyOne(name);
  assert.equal(typeof again, "function");
  await again();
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

test("eventQueue gives what was pushed, in order, also what was pushed before it is read", async () => {
  const q = eventQueue();
  setTimeout(() => { q.push({ tick: true }); q.push({ text: "a" }); }, 5);
  const got = [];
  for await (const e of q) if (got.push(e) === 2) break;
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

test("a session counts as gone when Orca does not know it or shows no place for it; any other failure is thrown", async () => {
  const orcaSays = answer => async (...args) => { assert.deepEqual(args, ["agent", "show", "orca_session_id:s-1"]); return answer(); };
  const fails = code => () => { const e = new Error("orca agent show: " + code); e.code = code; throw e; };
  assert.equal(await sessionThere("s-1", orcaSays(() => ({ places: [{ kind: "chat" }] }))), true);
  assert.equal(await sessionThere("s-1", orcaSays(() => ({ places: [] }))), false, "a closed chat");
  assert.equal(await sessionThere("s-1", orcaSays(fails("agent_unknown"))), false);
  await assert.rejects(sessionThere("s-1", orcaSays(fails("runtime_unavailable"))), /runtime_unavailable/);
});

test("the answers go into the chat with agent send, from an environment that names the chat's Orca and no calling session", async () => {
  const env = { PATH: "p", ORCA_CLI_COMMAND: "watcher's.exe", ORCA_USER_DATA_PATH: "watcher's", ORCA_AGENT_SESSION_ID: "s-0", ORCA_AGENT_SESSION_SPAWN_TOKEN: "t", ORCA_TERMINAL_HANDLE: "h" };
  assert.deepEqual(orcaEnvOf({ orcaEnv: { ORCA_CLI_COMMAND: "chat's.exe" } }, env), { PATH: "p", ORCA_CLI_COMMAND: "chat's.exe", ORCA_USER_DATA_PATH: undefined });
  let call;
  const run = async (...args) => { call = args; return { status: "accepted", receipt: { requestId: "r-1" } }; };
  assert.equal(await sendToChat("s-1", "the block\nof answers", run), "r-1");
  assert.deepEqual(call, ["agent", "send", "orca_session_id:s-1", "--text", "the block\nof answers"]);
  await assert.rejects(sendToChat("s-1", "b", async () => ({ status: "refused" })), /did not accept the message \(refused\)/);
  const failed = Object.assign(new Error("Command failed: orca agent send --text s3cret"), { cmd: "orca agent send --text s3cret", killed: true });
  await assert.rejects(sendToChat("s-1", "s3cret", async () => { throw failed; }), e => /killed by the time limit/.test(e.message) && !/s3cret/.test(e.message));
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

/** Runs `script` of this folder with an empty folder and a clipboard of its own, and returns the JSON that it wrote. */
function runPrivately(script) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "watcher-trial-"));
  try {
    const result = path.join(dir, "result.json");
    execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(import.meta.dirname, "private-clipboard.ps1"),
      `"${process.execPath}" "${path.join(import.meta.dirname, script)}" "${dir}" "${result}"`], { stdio: "pipe", windowsHide: true });
    return JSON.parse(fs.readFileSync(result, "utf8"));
  } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
}
const onWindows = { skip: process.platform !== "win32" && "clipboard.ps1 is Windows only", timeout: 180_000 };

test("the real clipboard.ps1 reports blocks, never reads private content, and restores or keeps as it is told", onWindows, () => {
  assert.equal(runPrivately("clipboard-trial.mjs").error, undefined);
});

test("the real watcher and clipboard.ps1: what was clicked while no watcher ran, and after one was killed, arrives once and in order when the next one starts; answers a tenth of a second apart all arrive, while Orca takes a second for each; and the clipboard then holds what it held before", onWindows, () => {
  const { error, asked, sent, clipboard, left, watchers, logs } = runPrivately("watcher-trial.mjs");
  assert.equal(error, undefined);
  for (const chat of ["chat-0", "chat-1"]) assert.deepEqual(sent.filter(s => s[0].endsWith(chat)), asked.filter(s => s[0].endsWith(chat)), logs);
  assert.equal(clipboard, "the developer's own copy");
  assert.deepEqual(left, []);
  assert.equal(watchers, 2, "the one that was killed and the next one, though more were asked for");
});
