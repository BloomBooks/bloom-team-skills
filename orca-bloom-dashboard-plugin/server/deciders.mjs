// The decider forms that wait for the developer's answers. A session that needs decisions hands
// its form to the service (decider/claude-decider.mjs) and waits; the service serves the form at
// a URL of its own, lists it on the dashboard beside the card it belongs to, and hands the answers
// to the waiting session when the developer presses Send. Any number of sessions can
// have forms waiting at once, and no session runs a web server for its form.
//
// A decider shown in a chat has no page here: the chat shows it, and its watcher
// (decider/watcher.mjs) gets the answers to the chat. The watcher registers it with the chat's
// Orca session and title, so that the dashboard can say where it waits, and keeps it alive by
// waiting on it like a served form's process. When the watcher has delivered the answers, or ends
// for another reason, it tells the service (endDecider), and the record goes at once.
//
// Each form is a file in dataDir()/deciders/, so one that was waiting when the service restarted
// is still there afterwards.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ORIGIN, dataDir, readJsonFile, writeJsonFile } from "./env.mjs";

const dir = () => path.join(dataDir(), "deciders");
const fileOf = id => path.join(dir(), id + ".json");
const validId = id => /^[a-f0-9]{24}$/.test(id);
// An answered form is kept this long, for a session that asks a moment later.
const KEEP_ANSWERED_MS = 60 * 60_000;
// A form that nobody answers is dropped after this long.
const KEEP_WAITING_MS = 3 * 24 * 3600e3;

// A form that nobody has waited on for this long has been abandoned: the session's
// claude-decider.mjs timed out (after 115 minutes) or was stopped because the session went on
// without the form, for instance after the developer answered in the terminal. claude-decider.mjs
// asks again within a few seconds of each 50-second wait ending, and retries for two minutes while
// the service restarts, so a waiting form is never this long without a waiter.
const ABANDONED_MS = 3 * 60_000;
const started = Date.now();

const waiters = new Map();   // id -> Set of functions to call with the answers
const waitedAt = new Map();  // id -> when a waiter last came or went, since this process started

function all() {
  let names = [];
  try { names = fs.readdirSync(dir()); } catch { return []; }
  return names.filter(n => n.endsWith(".json")).map(n => readJsonFile(path.join(dir(), n))).filter(Boolean);
}

/**
 * Registers a form: { name, topic, html, session, worktree }, or for a decider shown in a chat
 * { name, topic, chat: { orcaSession, title }, worktree } with no html. Returns { id, path }, where
 * `path` is the page's address, or null for a decider shown in a chat.
 */
export function addDecider({ name, topic, html, session = null, worktree = null, chat = null }, now = Date.now()) {
  const page = typeof html === "string" && html ? html : null;
  const orcaSession = String(chat?.orcaSession || "");
  if (!page && !/^[\w-]{1,80}$/.test(orcaSession)) throw new Error("a decider needs its page, or the Orca session of the chat that shows it");
  fs.mkdirSync(dir(), { recursive: true });
  const id = crypto.randomBytes(12).toString("hex");
  writeJsonFile(fileOf(id), {
    id, name: String(name || "form").slice(0, 60), topic: String(topic || "").slice(0, 80), html: page, session, worktree,
    chat: page ? null : { orcaSession, title: String(chat.title || "").slice(0, 120) },
    createdAt: now, answeredAt: null, answers: null,
  });
  return { id, path: page ? "/decide/" + id : null };
}

export function getDecider(id) {
  return validId(id) ? readJsonFile(fileOf(id)) : null;
}

/**
 * Where the developer finds a decider shown in a chat: "In the chat '<title>' of <worktree>", with
 * the worktree's folder name. Empty for a decider with a page.
 */
export function chatPlace(d) {
  if (!d?.chat) return "";
  const chat = d.chat.title ? `the chat '${d.chat.title}'` : "a chat";
  const folder = String(d.worktree || "").split("/").filter(Boolean).pop();
  return `In ${chat}${folder ? " of " + folder : ""}`;
}

/** The form's page, with the address its Send button posts to. Null for a decider shown in a chat. */
export function deciderPage(id) {
  const d = getDecider(id);
  if (!d?.html) return null;
  return d.html.replace(/window\.DECIDER_ENDPOINT\s*=\s*"[^"]*"/, `window.DECIDER_ENDPOINT=${JSON.stringify(`/decide/${id}/answers`)}`);
}

/**
 * Records the answers and hands them to every session waiting on the form, and returns "answered".
 * A form keeps its first answers: the session that took them has stopped waiting, so a later Send
 * (from the page, reloaded) changes nothing and returns "already answered". Returns "unknown" when
 * there is no such form.
 */
export function answerDecider(id, answers, now = Date.now()) {
  const d = getDecider(id);
  if (!d) return "unknown";
  if (d.answeredAt) return "already answered";
  d.answeredAt = now;
  d.answers = String(answers);
  writeJsonFile(fileOf(id), d);
  for (const give of waiters.get(id) || []) give(d.answers);
  waiters.delete(id);
  return "answered";
}

/** Resolves with the form's answers, or with null after `ms` when it has none yet. */
export function waitForAnswers(id, ms) {
  const d = getDecider(id);
  if (!d) return Promise.reject(new Error("no such decider"));
  if (d.answeredAt) return Promise.resolve(d.answers);
  waitedAt.set(id, Date.now());
  return new Promise(resolve => {
    const set = waiters.get(id) ?? waiters.set(id, new Set()).get(id);
    const give = answers => { clearTimeout(timer); set.delete(give); waitedAt.set(id, Date.now()); resolve(answers); };
    const timer = setTimeout(() => give(null), ms);
    set.add(give);
  });
}

/**
 * The forms still waiting, oldest first, for the page: { id, name, topic, worktree, session, url,
 * place, createdAt }. A decider shown in a chat has no `url`, and its `place` says where it is
 * (chatPlace).
 */
export function waitingDeciders(now = Date.now()) {
  const out = [];
  for (const d of all()) {
    const old = d.answeredAt ? now - d.answeredAt > KEEP_ANSWERED_MS : now - d.createdAt > KEEP_WAITING_MS;
    if (old) { try { fs.rmSync(fileOf(d.id)); } catch {} continue; }
    if (!d.answeredAt) out.push({
      id: d.id, name: d.name, topic: d.topic, worktree: d.worktree, session: d.session,
      url: d.html ? ORIGIN + "/decide/" + d.id : null, place: chatPlace(d), createdAt: d.createdAt,
    });
  }
  return out.sort((a, b) => a.createdAt - b.createdAt);
}

/**
 * Whether nothing waits on the form any more (ABANDONED_MS): no waiter now, and none since the
 * later of its creation, this process's start and the last waiter's coming or going.
 */
export function isAbandoned(d, now = Date.now()) {
  if (waiters.get(d.id)?.size) return false;
  return now - Math.max(d.createdAt, started, waitedAt.get(d.id) ?? 0) > ABANDONED_MS;
}

/** Drops a waiting form that nobody can receive the answers of: its session ended, or it was abandoned. */
export function dropDecider(id) {
  if (validId(id)) try { fs.rmSync(fileOf(id)); } catch {}
  waiters.delete(id);
  waitedAt.delete(id);
}

/**
 * Ends a decider shown in a chat, when its watcher has delivered the answers or stops waiting:
 * the watcher's own wait returns with no answers, and the record goes. False when there is no such
 * decider, or it has a page, whose answers come through answerDecider.
 */
export function endDecider(id) {
  const d = getDecider(id);
  if (!d?.chat) return false;
  for (const give of waiters.get(id) || []) give(null);
  dropDecider(id);
  return true;
}
