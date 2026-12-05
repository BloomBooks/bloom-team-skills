// Run: node --test decider/decider-view.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { deciderOr } from "./decider-format.mjs";
import { startAnswers, startState, controls, afterTyping, questionHtml, viewHtml, markdownWith, basicMarkdown, frameDocument, quickAction, afterPost } from "./decider-view.mjs";

const option = (more = {}) => ({
  label: "Keep undo history",
  why: "Because the editor works this way.",
  risk: { level: "low", why: "memory grows" },
  code: { lines: 40, why: "the undo stack" },
  instruction: "In src/undo.ts, keep the history.",
  ...more,
});
const question = (more = {}) => ({ question: "Should undo survive a page turn?", context: "Today it does not.", options: [option(), option({ label: "Ask first" })], ...more });
const decider = (count = 3, more = {}) => {
  const d = deciderOr({ questions: Array.from({ length: count }, (_, n) => question({ question: `Question ${n + 1}?` })), ...more });
  assert.equal(typeof d, "object", d);
  return d;
};
/** A state in which the questions whose places are in `answered` have a pick. */
const stateWith = (d, answered, more = {}) => {
  const state = startState(d);
  for (const n of answered) state.answers[n].pick = 0;
  return { ...state, ...more };
};
const send = async () => "sent";

test("a new form starts with no pick on any question", () => {
  const d = decider(4);
  assert.deepEqual(startAnswers(d).map(a => a.pick), [null, null, null, null]);
  assert.equal(controls(d, startState(d)).left, 4);
});

test("paged, Next goes to the following question and is lit until every question is answered", () => {
  const d = decider(3);
  const cases = [
    // [answered, at, next.to, next.disabled, next.lit, send.lit]
    [[], 0, 1, false, true, false],
    [[0], 1, 2, false, true, false],
    [[0, 1, 2], 0, 1, false, false, true],
    [[0, 1, 2], 1, 2, false, false, true],
  ];
  for (const [answered, at, to, disabled, lit, sendLit] of cases) {
    const c = controls(d, stateWith(d, answered, { at }), { paged: true, send });
    assert.deepEqual([c.next.to, c.next.disabled, c.next.lit, c.send.lit], [to, disabled, lit, sendLit], `answered ${answered}, at ${at}`);
  }
});

test("paged, from the last question Next goes to the first other question with no answer, and is disabled and plain when there is none", () => {
  const d = decider(4);
  const next = answered => controls(d, stateWith(d, answered, { at: 3 }), { paged: true }).next;
  assert.deepEqual(next([0]), { to: 1, disabled: false, lit: true });
  assert.deepEqual(next([0, 1]), { to: 2, disabled: false, lit: true });
  assert.deepEqual(next([0, 1, 2]), { to: 3, disabled: true, lit: false }, "only the current question is open");
  assert.deepEqual(next([0, 1, 2, 3]), { to: 3, disabled: true, lit: false });
});

test("paged, Back is disabled on the first question, and one question alone has no Back, Next or numbered buttons", () => {
  const d = decider(3);
  assert.equal(controls(d, stateWith(d, [], { at: 0 }), { paged: true }).back.disabled, true);
  assert.deepEqual(controls(d, stateWith(d, [], { at: 2 }), { paged: true }).back, { to: 1, disabled: false });
  const one = controls(decider(1), startState(decider(1)), { paged: true, send });
  assert.equal(one.next, null);
  assert.equal(one.dots, null);
});

test("the numbered buttons mark the current question and say which are answered", () => {
  const d = decider(3);
  const html = viewHtml(d, stateWith(d, [0], { at: 1 }), { paged: true });
  const dots = [...html.matchAll(/<button type="button" class="decider-dot[^>]*>/g)].map(m => m[0]);
  assert.equal(dots.length, 3);
  assert.deepEqual(dots.map(b => b.includes("aria-current")), [false, true, false]);
  assert.notEqual(dots[0].match(/title="([^"]*)"/)[1], dots[1].match(/title="([^"]*)"/)[1]);
  assert.equal((html.match(/class="decider-question"/g) || []).length, 1, "paged draws one question");
});

test("stacked, every question is drawn, Send is lit once all are answered, and works before that", () => {
  const d = decider(3);
  assert.equal((viewHtml(d, startState(d), { send }).match(/class="decider-question"/g) || []).length, 3);
  const some = controls(d, stateWith(d, [0]), { send });
  assert.equal(some.next, null);
  assert.deepEqual([some.send.lit, some.send.disabled, some.left], [false, false, 2]);
  assert.equal(controls(d, stateWith(d, [0, 1, 2]), { send }).send.lit, true);
});

test("Other counts as an answer only with the person's words", () => {
  const d = decider(2);
  const state = stateWith(d, [0]);
  state.answers[1] = { pick: "other", words: "  " };
  assert.equal(controls(d, state).left, 1);
  state.answers[1].words = "my way";
  assert.equal(controls(d, state).left, 0);
});

test("with no send there is no Send button, and Copy answers shows only when asked for", () => {
  const d = decider(2);
  const c = controls(d, startState(d), {});
  assert.equal(c.send, null);
  assert.equal(c.copy, null);
  assert.doesNotMatch(viewHtml(d, startState(d), {}), /data-act=/);
  assert.match(viewHtml(d, startState(d), { copy: true }), /data-act="copy"/);
});

test("while the send runs and after it succeeded, everything is locked; after it failed, nothing is", () => {
  const d = decider(2, { questions: [question({ codeComment: true }), question()] });
  const inputs = html => [...html.matchAll(/<(input|textarea)\b[^>]*>/g)].map(m => m[0]);
  for (const [sending, locked, disabled] of [["idle", false, false], ["sending", true, true], ["sent", true, true], ["failed", false, false]]) {
    const state = stateWith(d, [0], { send: sending, line: sending === "failed" ? "Refused" : "" });
    const c = controls(d, state, { send });
    assert.equal(c.locked, locked, sending);
    assert.equal(c.send.disabled, disabled, sending);
    const all = inputs(viewHtml(d, state, { send }));
    assert.ok(all.length > 4);
    assert.ok(all.every(i => / disabled/.test(i) === locked), `${sending}: every input ${locked ? "locked" : "open"}`);
  }
  const sent = controls(d, stateWith(d, [0, 1], { send: "sent" }), { send, paged: true });
  assert.equal(sent.send.done, true);
  assert.equal(sent.send.lit, false);
  assert.equal(sent.next.lit, false);
  assert.match(viewHtml(d, stateWith(d, [0], { send: "sent", line: "Sent at 14:02." }), { send }), /Sent at 14:02\./);
  assert.equal(controls(d, stateWith(d, [], { locked: true })).locked, true, "the host locks it");
});

test("suspended, no option is drawn as chosen, and the picks are kept", () => {
  const d = decider(2);
  const state = stateWith(d, [0], { suspended: true });
  state.answers[1] = { pick: "other", words: "mine" };
  const html = viewHtml(d, state, {});
  assert.doesNotMatch(html, / checked/);
  assert.doesNotMatch(html, /decider-chosen/);
  assert.doesNotMatch(html, /data-field="words"/, "the box for Other's words is hidden");
  assert.deepEqual(state.answers.map(a => a.pick), [0, "other"]);
  const shown = viewHtml(d, { ...state, suspended: false }, {});
  assert.equal((shown.match(/ checked/g) || []).length, 2);
});

test("Leave as is shows only on a question that has leaveAsIs, and carries the tag when it is recommended", () => {
  const d = deciderOr({ questions: [
    question(),
    question({ leaveAsIs: "undo stops at the page" }),
    question({ options: [option()], leaveAsIs: "undo stops at the page", leaveAsIsRecommended: "Nobody asked for it." }),
  ] });
  const leave = n => questionHtml(d, n, startState(d), {}).match(/<div class="decider-option" data-q="\d" data-pick="leave">[\s\S]*?<\/div><\/div>/);
  assert.equal(leave(0), null);
  assert.ok(leave(1));
  assert.doesNotMatch(leave(1)[0], /decider-tag/);
  assert.match(leave(2)[0], /decider-tag/);
  assert.match(leave(2)[0], /Nobody asked for it\./);
  assert.doesNotMatch(questionHtml(d, 1, startState(d), { leaveAsIs: false }), /data-pick="leave"/);
});

test("the added choices, the notes box and Leave comment follow the options and the question", () => {
  const d = deciderOr({ questions: [question({ codeComment: true }), question()] });
  const all = questionHtml(d, 0, startState(d), {});
  for (const pick of ["discuss", "other"]) assert.match(all, new RegExp(`data-pick="${pick}"`));
  assert.match(all, /data-field="notes"/);
  assert.match(all, /data-field="comment"/);
  assert.doesNotMatch(questionHtml(d, 1, startState(d), {}), /data-field="comment"/);
  const bare = questionHtml(d, 0, startState(d), { discuss: false, other: false, notes: false });
  assert.doesNotMatch(bare, /data-pick="(discuss|other)"|data-field="notes"/);
  assert.doesNotMatch(all, /data-field="words"/, "Other's box shows only once Other is picked");
  const other = stateWith(d, []);
  other.answers[0] = { pick: "other", words: "mine <b>" };
  assert.match(questionHtml(d, 0, other, {}), /data-field="words"[^>]*>mine &lt;b&gt;<\/textarea>/);
});

test("Markdown cannot bring in the agent's own HTML, whatever the renderer", () => {
  const attack = 'Hi <script>alert(1)</script> <img src=x onerror="alert(1)"> `a<b`';
  for (const render of [undefined, s => s, basicMarkdown]) {
    const html = markdownWith(render)(attack);
    assert.doesNotMatch(html, /<script|<img/i);
  }
  assert.match(markdownWith()(attack), /<code>a&lt;b<\/code>/, "a < in a code span still reads as <");
  const d = decider(1, { context: "<b onclick=x>shared</b>" });
  d.questions[0].context = "<iframe src=x>";
  assert.doesNotMatch(viewHtml(d, startState(d), {}), /<b onclick|<iframe/);
});

test("every link opens in a new tab, and a link that is not http, https or mailto has no address", () => {
  const md = markdownWith();
  assert.match(md("See [the card](https://example.org/a?b=1&c=2)."), /<a href="https:\/\/example\.org\/a\?b=1&amp;c=2" target="_blank" rel="noreferrer">the card<\/a>/);
  const bad = md("[x](javascript:alert(1))");
  assert.doesNotMatch(bad, /href/);
  assert.match(bad, /target="_blank"/);
  // A renderer of its own, which writes its own target.
  const own = markdownWith(() => '<p><a href="https://x.org" target="_self">x</a> <a href="data:text/html,1">y</a></p>')("x");
  assert.equal((own.match(/target="_blank" rel="noreferrer"/g) || []).length, 2);
  assert.doesNotMatch(own, /_self|data:/);
});

test("the default Markdown draws a link whose label is code, and leaves link syntax inside a code span as code", () => {
  assert.equal(basicMarkdown("See [`FixThing`](https://github.com/x/y/pull/17) and [the **card**](https://example.org/c)."),
    '<p>See <a href="https://github.com/x/y/pull/17"><code>FixThing</code></a> and <a href="https://example.org/c">the <strong>card</strong></a>.</p>');
  assert.equal(basicMarkdown("Write `[label](url)` for a link."), "<p>Write <code>[label](url)</code> for a link.</p>");
});

test("the default Markdown keeps paragraphs and code spans", () => {
  assert.equal(markdownWith()("One `x`.\n\nTwo."), "<p>One <code>x</code>.</p><p>Two.</p>");
});

test("a host's questionHead takes the place of each question's heading and context, and the question then names its options", () => {
  const d = decider(2);
  const heads = [];
  const html = viewHtml(d, startState(d), { questionHead: (q, n, count) => (heads.push([q.question, n, count]), `<h3 class="host">Ask ${n + 1} of ${count}</h3>`) });
  assert.deepEqual(heads, [["Question 1?", 0, 2], ["Question 2?", 1, 2]]);
  assert.match(html, /<h3 class="host">Ask 2 of 2<\/h3>/);
  assert.doesNotMatch(html, /decider-ask|Today it does not\./);
  assert.match(html, /role="radiogroup" aria-label="Question 1\?"/);
  assert.doesNotMatch(html, /aria-labelledby/);
});

test("the box for the person's own words under Other shows wordsPrompt", () => {
  const d = decider(1);
  const state = stateWith(d, []);
  state.answers[0].pick = "other";
  assert.match(questionHtml(d, 0, state, {}), /placeholder="What you want done, in your own words"/);
  assert.match(questionHtml(d, 0, state, { wordsPrompt: "For the worker that takes it" }), /placeholder="For the worker that takes it"/);
});

test("an option kept without risk or code draws only the meter that it has", () => {
  const d = decider(1);
  d.questions[0].options[0] = { label: "Old", why: "Kept before meters.", instruction: "x", code: { lines: 12, why: "a file" } };
  d.questions[0].options[1] = { label: "Older", why: "No meters at all.", instruction: "y" };
  const html = questionHtml(d, 0, startState(d), {});
  assert.equal((html.match(/decider-cost/g) || []).length, 1);
  assert.doesNotMatch(html, /decider-risk/);
  assert.match(html, /~12 lines, a file/);
});

test("wordsPrompt cannot bring HTML into the box's label", () => {
  const d = decider(1);
  const state = stateWith(d, []);
  state.answers[0].pick = "other";
  const html = questionHtml(d, 0, state, { wordsPrompt: '"><img src=x onerror=alert(1)>' });
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /placeholder="&quot;&gt;&lt;img/);
});

test("a keystroke draws the controls again only when it settles or unsettles its question or clears Copied, and waits while an input method composes", () => {
  const typed = (answeredBefore, answeredAfter, copy = "idle", composing = false) => afterTyping({ answeredBefore, answeredAfter, copy, composing });
  assert.equal(typed(false, false), "nothing");
  assert.equal(typed(true, true), "nothing");
  assert.equal(typed(false, true), "controls", "the first letter of Other's words");
  assert.equal(typed(true, false), "controls", "Other's words deleted");
  assert.equal(typed(true, true, "copied"), "controls");
  assert.equal(typed(true, true, "refused"), "controls");
  assert.equal(typed(false, true, "idle", true), "later");
  assert.equal(typed(true, true, "copied", true), "later");
  assert.equal(typed(false, false, "idle", true), "nothing");
});

test("Copy answers set to after shows only once the send succeeded, while true shows it always", () => {
  const d = decider(2);
  const copyIn = (copy, sending, more = {}) => controls(d, stateWith(d, [0], { send: sending }), { send, copy, ...more }).copy;
  for (const sending of ["idle", "sending", "failed"]) assert.equal(copyIn("after", sending), null, sending);
  assert.deepEqual(copyIn("after", "sent"), { done: false, label: "Copy answers" });
  assert.equal(controls(d, stateWith(d, [0], { send: "sent", copy: "copied" }), { send, copy: "after" }).copy.done, true);
  for (const sending of ["idle", "sending", "sent", "failed"]) assert.ok(copyIn(true, sending), sending);
  assert.equal(copyIn(false, "sent"), null);
  assert.equal(controls(d, startState(d), { copy: "after" }).copy, null, "with no send the form is never sent");
  assert.match(viewHtml(d, stateWith(d, [0], { send: "sent" }), { send, copy: "after", paged: true }), /data-act="copy"[\s\S]*data-act="send"/);
});

test("a Markdown picture is drawn only from a data: image or https, and the agent's own img tag stays text", () => {
  const md = markdownWith();
  const png = "data:image/png;base64,iVBORw0KGgo=";
  assert.equal(basicMarkdown(`See ![the shot](${png}) here`), `<p>See <img src="${png}" alt="the shot"> here</p>`);
  assert.match(md(`![a](${png})`), new RegExp(`<img src="${png.replace(/[+.]/g, "\$&")}" alt="a">`));
  assert.match(md("![a](https://example.org/a.png)"), /<img src="https:\/\/example.org\/a.png" alt="a">/);
  for (const src of ["http://example.org/a.png", "javascript:alert(1)", "file:///C:/a.png", "data:text/html;base64,PHA+"])
    assert.doesNotMatch(md(`![a](${src})`), /<img/, src);
  // A renderer such as marked may draw a picture with any address; the same rule holds.
  assert.equal(markdownWith(() => '<p><img src="http://x/a.png" alt="a" onerror="x()"></p>')("x"), "<p></p>");
  assert.doesNotMatch(md(`<img src="${png}">`), /<img/);
});

test("an option's html is drawn in a frame sandboxed with scripts only, with the frame script first in its document", () => {
  const d = deciderOr({ questions: [question({ options: [option({ html: "<!doctype html><html><head><style>p{}</style></head><body><p>Mock</p></body></html>" }), option()] })] });
  const h = questionHtml(d, 0, startState(d));
  const frames = [...h.matchAll(/<iframe [^>]*>/g)].map(m => m[0]);
  assert.equal(frames.length, 1, "only the option with html has a frame");
  assert.match(frames[0], /sandbox="allow-scripts"/);
  assert.doesNotMatch(frames[0], /allow-same-origin/);
  assert.match(frames[0], /data-frame="q0-0"/);
  const doc = frames[0].match(/srcdoc="([^"]*)"/)[1].replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
  assert.match(doc, /^<!doctype html><html><head><script>\(\(\)=>\{.*?<\/script><style>/);
});

test("frameDocument puts the frame script after <head>, else after the doctype, else at the start", () => {
  const script = frameDocument("").replace(/^(<script>[\s\S]*<\/script>)$/, "$1");
  assert.match(script, /^<script>[\s\S]*<\/script>$/);
  assert.equal(frameDocument('<head lang="x"><title>t</title></head>'), `<head lang="x">${script}<title>t</title></head>`);
  assert.equal(frameDocument("<!DOCTYPE html><p>x</p>"), `<!DOCTYPE html>${script}<p>x</p>`);
  assert.equal(frameDocument("<p>x</p>"), `${script}<p>x</p>`);
});

test("the code meter takes risk's color levels: sizes 1-2 low, 3 medium, 4-5 high, and no level for no code", () => {
  const levels = [[8, "low"], [40, "low"], [120, "medium"], [300, "high"], [900, "high"], [0, null]];
  const d = deciderOr({ questions: [question({ options: levels.map(([lines], k) => option({ label: `Option ${k}`, code: { lines, why: "somewhere" } })) })] });
  const found = [...questionHtml(d, 0, startState(d)).matchAll(/<span class="decider-squares([^"]*)"/g)].map(m => (/decider-code-(\w+)/.exec(m[1]) || [])[1] || null);
  assert.deepEqual(found, levels.map(([, level]) => level));
});

test("paged, the option just picked carries Next while another question is open, and Send once all are answered", () => {
  const d = decider(3);
  const quick = (answered, at, more = {}) => {
    const h = questionHtml(d, at, stateWith(d, answered, { at, ...more }), { paged: true, send });
    const buttons = [...h.matchAll(/<button [^>]*decider-quick[^>]*>([^<]*)<\/button>/g)];
    assert.ok(buttons.length <= 1);
    if (!buttons.length) return null;
    const inPicked = /data-pick="0"><label>[\s\S]*?<\/label><button [^>]*decider-quick/.test(h);
    assert.ok(inPicked, "the button sits in the picked option, right after its label");
    const [tag, label] = buttons[0];
    return [label, (/data-go="(\d+)"/.exec(tag) || [])[1] ?? (/data-act="(\w+)"/.exec(tag) || [])[1]];
  };
  assert.deepEqual(quick([0], 0), ["Next", "1"]);
  assert.deepEqual(quick([0, 2], 2), ["Next", "1"], "from the last question, Next goes to the one still open");
  assert.deepEqual(quick([0, 1, 2], 1), ["Send", "send"]);
  assert.equal(quick([], 0), null, "nothing is picked");
  assert.equal(quick([0, 1, 2], 1, { send: "sent" }), null, "the answers are sent and locked");
  // Stacked, the row's Send is enough.
  assert.doesNotMatch(questionHtml(d, 0, stateWith(d, [0, 1, 2]), { send }), /decider-quick/);
});

test("quickAction prefers a lit Send, then a Next that goes somewhere, else nothing", () => {
  assert.deepEqual(quickAction({ send: { lit: true, disabled: false, label: "Send" }, next: { to: 2, disabled: false } }), { act: "send", label: "Send" });
  assert.deepEqual(quickAction({ send: { lit: false, disabled: false, label: "Send" }, next: { to: 2, disabled: false } }), { go: 2, label: "Next" });
  assert.equal(quickAction({ send: { lit: false, disabled: false, label: "Send" }, next: { to: 1, disabled: true } }), null);
  assert.equal(quickAction({ send: { lit: true, disabled: true, label: "Sending…" }, next: null }), null);
  assert.deepEqual(quickAction({ send: { lit: true, disabled: false, label: "Send" }, next: null }), { act: "send", label: "Send" }, "one question alone");
});

test("after a served page posts its answers: success says the session has them, 409 says it has the first answers, and any other status is an error", () => {
  assert.equal(afterPost(200), "The session has your answers.");
  assert.throws(() => afterPost(409), /answered already, and the session has those first answers, so these were not sent/);
  assert.throws(() => afterPost(404), /could not be sent \(HTTP 404\)/);
  assert.throws(() => afterPost(500), /could not be sent \(HTTP 500\)/);
});
