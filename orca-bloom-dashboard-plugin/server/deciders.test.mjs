// Tests for when a waiting decider form counts as abandoned (deciders.mjs, isAbandoned), and for
// deciders shown in a chat, which have no page.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// dataDir() reads the home folder on each call, so the forms go in a temporary one.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "deciders-test-"));
process.env.HOME = process.env.USERPROFILE = home;
const { addDecider, getDecider, isAbandoned, waitForAnswers, answerDecider, waitingDeciders, deciderPage, endDecider } = await import("./deciders.mjs");
test.after(() => fs.rmSync(home, { recursive: true, force: true }));

const MIN = 60_000;

test("a new form is not abandoned; one nobody waited on for over 3 minutes is", () => {
  const { id } = addDecider({ name: "f", html: "<p>x</p>" });
  const d = getDecider(id);
  assert.equal(isAbandoned(d, d.createdAt + 2 * MIN), false);
  assert.equal(isAbandoned(d, d.createdAt + 4 * MIN), true);
});

test("a form with a waiter now is never abandoned, and the clock restarts when the waiter leaves", async () => {
  const { id } = addDecider({ name: "g", html: "<p>x</p>" });
  const d = getDecider(id);
  const waiting = waitForAnswers(id, 60 * MIN);
  assert.equal(isAbandoned(d, Date.now() + 10 * MIN), false);
  answerDecider(id, "answers");
  assert.equal(await waiting, "answers");
  assert.equal(isAbandoned(d, Date.now() + 2 * MIN), false);
  assert.equal(isAbandoned(d, Date.now() + 4 * MIN), true);
});

const inChat = { name: "plan", topic: "BL-1-x", chat: { orcaSession: "a24a272c-b9d6", title: "Plan the fix" }, worktree: "d:/bloom/bl-1-x" };

test("a decider shown in a chat is registered without a page and listed with the chat it is in", () => {
  const { id, path: page } = addDecider(inChat);
  assert.equal(page, null);
  assert.equal(deciderPage(id), null);
  const listed = waitingDeciders().find(d => d.id === id);
  assert.deepEqual({ url: listed.url, place: listed.place, worktree: listed.worktree },
    { url: null, place: "In the chat 'Plan the fix' of bl-1-x", worktree: "d:/bloom/bl-1-x" });
  const form = addDecider({ name: "f", html: "<p>x</p>" });
  const served = waitingDeciders().find(d => d.id === form.id);
  assert.match(served.url, /\/decide\/[a-f0-9]{24}$/);
  assert.equal(served.place, "");
});

test("a decider with neither a page nor a chat's Orca session is refused", () => {
  assert.throws(() => addDecider({ name: "x" }), /page, or the Orca session/);
  assert.throws(() => addDecider({ name: "x", chat: { orcaSession: "bad id" } }), /page, or the Orca session/);
});

test("a decider shown in a chat is kept by its waiting watcher, and dropped like a form when nothing waits", () => {
  const { id } = addDecider(inChat);
  const d = getDecider(id);
  const waiting = waitForAnswers(id, 60 * MIN);
  assert.equal(isAbandoned(d, Date.now() + 10 * MIN), false);
  endDecider(id);
  return waiting.then(() => {
    const later = addDecider(inChat);
    assert.equal(isAbandoned(getDecider(later.id), getDecider(later.id).createdAt + 4 * MIN), true);
  });
});

test("when the watcher ends its decider, its wait returns with no answers and the decider is gone at once", async () => {
  const { id } = addDecider(inChat);
  const waiting = waitForAnswers(id, 60 * MIN);
  assert.equal(endDecider(id), true);
  assert.equal(await waiting, null);
  assert.equal(getDecider(id), null);
  assert.equal(waitingDeciders().some(d => d.id === id), false);
  assert.equal(endDecider(id), false, "a second time");
  assert.equal(endDecider(addDecider({ name: "f", html: "<p>x</p>" }).id), false, "a form with a page is answered, not ended");
});

test("a form keeps its first answers: a later Send changes nothing and says the form was answered already", async () => {
  const { id } = addDecider({ name: "h", html: "<p>x</p>" });
  const waiting = waitForAnswers(id, 60 * MIN);
  assert.equal(answerDecider(id, "keep it", 1000), "answered");
  assert.equal(await waiting, "keep it");
  assert.equal(answerDecider(id, "change it", 2000), "already answered");
  assert.deepEqual({ answers: getDecider(id).answers, at: getDecider(id).answeredAt }, { answers: "keep it", at: 1000 });
  assert.equal(await waitForAnswers(id, 10), "keep it");
  assert.equal(answerDecider("0123456789abcdef01234567", "x"), "unknown");
});
