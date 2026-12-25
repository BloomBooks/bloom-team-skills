// Tests for the watcher of mini-deciders (mini-watcher.mjs). Run: node --test decider/mini-watcher.test.mjs
//
// The last test runs the real watcher and clipboard.ps1 with a clipboard of their own
// (private-clipboard.ps1), so it never touches the developer's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { miniStore, miniIdIn, watchMini, onlyOne, SAME_REQUEST_MS } from "./mini-watcher.mjs";
import { eventQueue, SENDING } from "./watcher.mjs";
import { miniAnswer, miniTellMore } from "./decider-format.mjs";

const HOUR = 3600e3;
const [A, B, C] = ["mini-0000000a", "mini-0000000b", "mini-0000000c"];
const block = id => miniAnswer({ id, question: "Sure?", buttons: ["Yes"] }, { pick: 0, words: "" });
const more = id => miniTellMore({ id, question: "Sure?", buttons: ["Yes"] });
/** Resolves once everything that needs no timer has run. */
const settle = () => new Promise(r => setImmediate(r));

/** Runs watchMini over the questions `sessions` ({ id: Orca session }), and records what it does. */
function start(sessions, more = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mini-watcher-test-"));
  const store = miniStore(tmp), events = eventQueue(), w = { store, events, sent: [], replies: [], records: [], log: [], settled: new Set(), clock: 0, n: 0 };
  w.add = (id, orcaSession) => store.add({ id, name: "mini-decider", topic: "Sure?", orcaSession, orcaEnv: {}, createdAt: w.clock });
  w.copy = text => events.push({ text, n: String(++w.n) });
  w.click = id => w.copy("before\n" + block(id));
  w.tick = async () => { events.push({ tick: true }); await settle(); };
  for (const [id, session] of Object.entries(sessions)) w.add(id, session);
  let over = false;
  // The timer's ticks go on until the watcher ends.
  w.finish = async () => { while (!over) await w.tick(); await done; };
  const done = watchMini({
    store, events, now: () => w.clock,
    send: async (pending, text) => { w.sent.push([pending.orcaSession, text]); return "m1"; },
    reply: word => { w.replies.push(word); },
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
  assert.deepEqual(w.store.ids(), [], "all three were taken");
  assert.deepEqual(began.sort(), [A, C]);
  release[A]();
  await settle();
  assert.deepEqual(began.sort(), [A, B, C]);
  release[B](); release[C]();
  await w.finish();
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
  assert.ok(w.log.includes(`${A} ended: the session settled the question another way (exit 0)`));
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
  assert.deepEqual(w.log.filter(l => l.startsWith(A)).slice(1), [`${A} ${SENDING}`, `${A} could not send the answers to the chat: no such chat`, `${A} ended: the send failed (exit 1)`]);
});

test("of two watchers that see the same click, one sends it", async () => {
  const w = start({ [A]: "chat-1" });
  assert.equal(w.store.take(A), true);
  assert.equal(w.store.take(A), false);
  w.click(A);
  w.events.close();
  await w.finish();
  assert.deepEqual(w.sent, []);
});

test("miniIdIn finds a mini-decider's id and no other's", () => {
  assert.equal(miniIdIn(block(A)), A);
  assert.equal(miniIdIn("[[bloom-decider q-0000000a]]\nx\n[[end bloom-decider]]"), null);
  assert.equal(miniIdIn("[[bloom-decider plan-0000000a]]\nx\n[[end bloom-decider]]"), null);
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

test("the real watcher and clipboard.ps1: answers, typed words and requests to be told more, a tenth of a second apart, all reach their chats once, while Orca takes a second for each, and the clipboard then holds what it held before", { skip: process.platform !== "win32" && "clipboard.ps1 is Windows only", timeout: 120_000 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mini-trial-"));
  try {
    const result = path.join(dir, "result.json");
    execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(import.meta.dirname, "private-clipboard.ps1"),
      `"${process.execPath}" "${path.join(import.meta.dirname, "mini-trial.mjs")}" "${dir}" "${result}"`], { stdio: "pipe", windowsHide: true });
    const { error, asked, sent, clipboard, left, logs } = JSON.parse(fs.readFileSync(result, "utf8"));
    assert.equal(error, undefined);
    for (const chat of ["chat-0", "chat-1"]) assert.deepEqual(sent.filter(s => s[0].endsWith(chat)), asked.filter(s => s[0].endsWith(chat)), logs);
    assert.equal(clipboard, "the developer's own copy");
    assert.deepEqual(left, []);
  } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
});
