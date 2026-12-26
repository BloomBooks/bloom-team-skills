// Run: node --test decider/decider-format.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { deciderOr, isAnswered, answersBlock, blocksIn, blockStart, BLOCK_END, DECIDER_SHAPE, miniOr, miniAnswer, miniTellMore, isTellMore, asWritten, MINI_SHAPE } from "./decider-format.mjs";

const option = (more = {}) => ({
  label: "Keep undo history",
  why: "Recommended because the editor works this way.",
  risk: { level: "low", why: "memory grows" },
  code: { lines: 40, why: "the undo stack" },
  instruction: "In src/undo.ts, keep the history for the whole session.",
  ...more,
});
const question = (more = {}) => ({ question: "Should undo survive a page turn?", context: "Today it does not.", options: [option(), option({ label: "Ask first" })], ...more });
const reminder = {
  goal: "Let a teacher fix a typo",
  steps: [{ label: "Code", state: "done" }, { label: "Decisions", state: "now" }, { label: "Review", state: "next" }],
  status: "Preflight finished.",
  after: "I will make the changes.",
};
const refused = (d, where) => { const r = deciderOr(d, where); assert.equal(typeof r, "string", "expected a refusal"); return r; };

test("a well-formed decider is kept with its text trimmed and nothing unknown", () => {
  const kept = deciderOr({ about: " bloom ", extra: 1, questions: [question({ extra: 2, options: [option({ extra: 3, recommended: true }), option()] })] });
  assert.equal(kept.about, "bloom");
  assert.equal("extra" in kept, false);
  assert.equal("extra" in kept.questions[0], false);
  assert.deepEqual(Object.keys(kept.questions[0].options[0]), ["label", "why", "risk", "code", "recommended", "instruction"]);
  assert.equal("recommended" in kept.questions[0].options[1], false);
});

test("one question by itself is a decider with that question", () => {
  const kept = deciderOr(question());
  assert.equal(kept.questions.length, 1);
  assert.equal(kept.questions[0].question, "Should undo survive a page turn?");
});

test("a refusal names the question and the fault, and ends with the shape", () => {
  const r = refused({ questions: [question(), question({ question: "Second?", options: [option({ risk: { level: "tiny", why: "x" } })] })] });
  assert.match(r, /^Question 2 \("Second\?"\): option 1 needs `risk`/);
  assert.ok(r.endsWith(DECIDER_SHAPE));
});

test("each missing part of an option is refused", () => {
  for (const [more, says] of [
    [{ label: " " }, /no `label`/], [{ why: "" }, /no `why`/], [{ instruction: undefined }, /no `instruction`/],
    [{ risk: undefined }, /needs `risk`/], [{ risk: { level: "low", why: "" } }, /needs `risk`/],
    [{ code: { lines: 1.5, why: "x" } }, /needs `code`/], [{ code: { lines: -1, why: "x" } }, /needs `code`/], [{ code: { lines: 3 } }, /needs `code`/],
    [{ effect: "maybe" }, /`effect`/],
  ]) assert.match(refused(question({ options: [option(more)] })), says);
});

test("a question needs its question, its context and something to pick", () => {
  assert.match(refused(question({ question: "" })), /no `question`/);
  assert.match(refused(question({ context: ["<p>old</p>"] })), /`context` is a Markdown text/);
  assert.match(refused(question({ options: [] })), /no options/);
  assert.match(refused(question({ options: [option({ recommended: true }), option({ recommended: true })] })), /more than one/);
});

test("the format that deciders had before is refused with what changed", () => {
  const r = refused({ about: "x", questions: [{ title: "Old?", context: ["<p>x</p>"], options: [], leaveAsIs: "x" }] });
  assert.match(r, /`title` is now `question`/);
  assert.match(r, /`effort` is now `risk` and `code`/);
});

test("leaving it as it is may be the recommendation, with no option recommended and even no options", () => {
  const kept = deciderOr(question({ options: [], leaveAsIs: "undo stops at the page", leaveAsIsRecommended: "Nobody asked for it." }));
  assert.equal(kept.questions[0].leaveAsIsRecommended, "Nobody asked for it.");
  assert.match(refused(question({ leaveAsIsRecommended: "why" })), /no `leaveAsIs`/);
  assert.match(refused(question({ leaveAsIs: "x", leaveAsIsRecommended: "why", options: [option({ recommended: true })] })), /recommend one/);
});

test("in a chat the reminder is required, and elsewhere it is not", () => {
  assert.equal(typeof deciderOr({ questions: [question()] }), "object");
  assert.match(refused({ questions: [question()] }, { chat: true }), /no `goal`, `steps`, `status`, `after`/);
  assert.match(refused({ ...reminder, after: " ", questions: [question()] }, { chat: true }), /no `after`$|no `after`\./);
  const kept = deciderOr({ ...reminder, questions: [question()] }, { chat: true });
  assert.deepEqual(kept.steps.map(s => s.state), ["done", "now", "next"]);
  assert.equal(kept.goal, "Let a teacher fix a typo");
});

test("the reminder's stages are 3 to 7, in order, with exactly one now", () => {
  const steps = states => ({ ...reminder, steps: states.map((state, n) => ({ label: "s" + n, state })), questions: [question()] });
  assert.equal(typeof deciderOr(steps(["now", "next", "next"])), "object");
  assert.equal(typeof deciderOr(steps(["done", "done", "now"])), "object");
  for (const bad of [["done", "now"], ["done", "done", "next"], ["done", "now", "now"], ["now", "done", "next"], ["next", "now", "done"], Array(8).fill("done").concat("now")])
    assert.match(refused(steps(bad)), /`steps`/, bad.join());
  assert.match(refused({ ...reminder, steps: [{ label: "a", state: "done" }, { label: "", state: "now" }, { label: "c", state: "next" }], questions: [question()] }), /each stage/);
});

test("a work item's decider needs an effect on every option and stays within the Greenhouse's limits", () => {
  const ready = option({ effect: "ready" }), cancel = option({ effect: "cancel" });
  const kept = deciderOr(question({ options: [ready, cancel] }), { workItem: true });
  assert.deepEqual(kept.questions[0].options.map(o => o.effect), ["ready", "cancel"]);
  assert.match(refused(question({ options: [ready, option()] }), { workItem: true }), /option 2 has no `effect`/);
  assert.match(refused(question({ options: [ready] }), { workItem: true }), /2 to 4 options, and this has 1/);
  assert.match(refused(question({ options: Array(5).fill(ready) }), { workItem: true }), /2 to 4 options/);
  assert.match(refused({ questions: Array(6).fill(question({ options: [ready, cancel] })) }, { workItem: true }), /at most 5 questions/);
  // A session's form has neither limit.
  assert.equal(deciderOr({ questions: Array(9).fill(question({ options: [option()] })) }).questions.length, 9);
});

test("an id takes lowercase letters, digits and hyphens", () => {
  assert.equal(deciderOr({ id: "plan-5d2e", questions: [question()] }).id, "plan-5d2e");
  assert.match(refused({ id: "Plan 5", questions: [question()] }), /`id`/);
});

test("a question is answered by a pick, and Other only with the person's words", () => {
  assert.equal(isAnswered(undefined), false);
  assert.equal(isAnswered({ pick: null }), false);
  assert.equal(isAnswered({ pick: 0 }), true);
  assert.equal(isAnswered({ pick: "leave" }), true);
  assert.equal(isAnswered({ pick: "discuss" }), true);
  assert.equal(isAnswered({ pick: "other", words: "  " }), false);
  assert.equal(isAnswered({ pick: "other", words: "do x" }), true);
});

test("the answers give each pick as its instruction, between the form's two marker lines", () => {
  const decider = deciderOr({
    id: "f1", about: "bloom, branch X", date: "2026-12-04",
    questions: [question({ codeComment: true }), question({ question: "Second?", leaveAsIs: "nothing changes" }), question({ question: "Third?" }), question({ question: "Fourth?" }), question({ question: "Fifth?" })],
  });
  const block = answersBlock(decider, [
    { pick: 1, notes: " and tell me ", comment: true }, { pick: "leave" }, { pick: "discuss" }, { pick: "other", words: "Do it my way" }, { pick: "other", words: "", notes: "thinking" },
  ]);
  assert.deepEqual(block.split("\n"), [
    "[[bloom-decider f1]]", "Decisions from a decider form", "About: bloom, branch X", "Date: 2026-12-04",
    "", "1. Should undo survive a page turn?", "Picked: Ask first", "Do: In src/undo.ts, keep the history for the whole session.", "Notes: and tell me", "Also record this decision as a code comment near the code it concerns.",
    "", "2. Second?", "Leave as is. Take no action on: nothing changes",
    "", "3. Third?", "Discuss this first: change nothing about it until you have talked it through with the developer.",
    "", "4. Fourth?", "Other: Do it my way",
    "", "5. Fifth?", "No decision yet. Ask again later.", "Notes: thinking",
    "", "[[end bloom-decider]]",
  ]);
});

test("answers with fewer entries than questions leave the rest undecided", () => {
  const block = answersBlock(deciderOr({ id: "f2", questions: [question(), question({ question: "Second?" })] }), [{ pick: 0 }]);
  assert.match(block, /2\. Second\?\nNo decision yet\. Ask again later\./);
});

test("the blocks of forms and mini-deciders are found in clipboard text, in their order, and nothing else is", () => {
  const block = `${blockStart("f1")}\nDecisions\n${BLOCK_END}`, mini = miniAnswer(oldJson, { pick: 0, words: "" });
  assert.deepEqual(blocksIn(`a password\r\n${block.replace(/\n/g, "\r\n")}\r\nbetween\n${mini}\ntrailing`), [{ id: "f1", block }, { id: oldJson.id, block: mini }]);
  assert.deepEqual(blocksIn(`${blockStart("f1")}\ncut off`), [], "no last line");
  assert.deepEqual(blocksIn(`${BLOCK_END}\n${blockStart("f1")}\ncut off`), [], "an end line before the first line");
  assert.deepEqual(blocksIn("just some copied text"), []);
});

test("notes on a form that hold the first and last lines of blocks come back whole, and are no blocks themselves", () => {
  const notes = `I typed ${blockStart("f2")}\nx\n${BLOCK_END}\n${BLOCK_END} here`;
  const block = answersBlock(deciderOr({ id: "f1", questions: [question(), question()] }), [{ pick: 0, notes }, { pick: 0 }]);
  assert.deepEqual(blocksIn(block), [{ id: "f1", block }]);
  assert.ok(asWritten(block).includes(`\nNotes: ${notes}\n`));
});

test("an option's html is kept as it is, and an html that is not HTML is refused", () => {
  const html = "<p>Mockup</p>";
  assert.equal(deciderOr({ questions: [question({ options: [option({ html }), option()] })] }).questions[0].options[0].html, html);
  assert.equal("html" in deciderOr({ questions: [question()] }).questions[0].options[0], false);
  for (const bad of ["mockup.html", "", 3])
    assert.match(refused({ questions: [question({ options: [option({ html: bad }), option()] })] }), /option 1 has an `html` that is not HTML/);
});

test("mini-deciders are one on a line, each with its buttons after it", () => {
  assert.deepEqual(miniOr("\nMay I delete `old.json`? | Yes | No\r\n\n  Which branch gets it?|master|  6.5  \n"), [
    { question: "May I delete `old.json`?", buttons: ["Yes", "No"] },
    { question: "Which branch gets it?", buttons: ["master", "6.5"] },
  ]);
  assert.deepEqual(miniOr("May I run `ls | wc`? | Yes"), [{ question: "May I run `ls | wc`?", buttons: ["Yes"] }], "a | inside code is part of the text");
  assert.deepEqual(miniOr("What name shall I use?"), [{ question: "What name shall I use?", buttons: [] }]);
});

test("mini-deciders that are not well formed are refused with the fault and the shape", () => {
  for (const [lines, fault] of [
    ["", /There is no question/],
    ["Sure? | Yes |", /empty question or button/],
    [" | Yes | No", /empty question or button/],
    ["Which? | a | b | c | d | e", /has 5 buttons, and at most 4/],
    ["How? | Move it to its own branch first", /goes in a full decider/],
    ["Sure? | Yes | Yes", /same label/],
    ["Sure? | Yes\n".repeat(9), /9 questions are too many/],
  ]) {
    const said = miniOr(lines);
    assert.equal(typeof said, "string", lines);
    assert.match(said, fault);
    assert.ok(said.endsWith(MINI_SHAPE), said);
  }
});

const oldJson = { id: "mini-0a1b2c3d", question: "May I delete `old.json`?", buttons: ["Yes", "No"] };

test("the answer to a mini-decider repeats the question and the picked label, and is found on the clipboard", () => {
  const sent = miniAnswer(oldJson, { pick: 1, words: "" });
  assert.equal(sent, "[[bloom-decider mini-0a1b2c3d]]\nMay I delete `old.json`?\nPicked: No\n[[end bloom-decider]]");
  assert.deepEqual(blocksIn(sent), [{ id: "mini-0a1b2c3d", block: sent }]);
});

test("what the person typed comes back whole, though it looks like the format's own lines, and no other form's watcher can find itself in it", () => {
  const other = `${blockStart("plan-5d2e")}\n1. Q?\nPicked: Yes\n${BLOCK_END}`;
  const words = `Say "no", it's \\n & <b>:\n\n  ${other}\n[[bloom-decider mini-0a1b2c3d]] 😀 é`;
  const copied = miniAnswer(oldJson, { pick: null, words });
  const found = blocksIn("before\n" + copied.replace(/\n/g, "\r\n") + "\r\nafter");
  assert.deepEqual(found.map(b => b.id), [oldJson.id]);
  const taken = asWritten(found[0].block);
  assert.deepEqual(taken.split("\n"), [blockStart(oldJson.id), oldJson.question, "Wrote:", ...words.split("\n").map(l => "> " + l), BLOCK_END]);
});

test("words typed beside a picked button come back with it", () => {
  assert.deepEqual(miniAnswer(oldJson, { pick: 0, words: "but keep a copy" }).split("\n").slice(2, -1), ["Picked: Yes", "Wrote:", "> but keep a copy"]);
});

test("a request to be told more is told from an answer, also from one whose words repeat it", () => {
  const more = miniTellMore(oldJson);
  assert.equal(isTellMore(more), true);
  assert.equal(isTellMore(miniAnswer(oldJson, { pick: 0, words: "" })), false);
  assert.equal(isTellMore(miniAnswer(oldJson, { pick: null, words: more.split("\n")[2] })), false);
});
