// Run: node --test decider/mini-view.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { questionBox, mountMini, enterDoes, MINI_START, MOST_WORDS } from "./mini-view.mjs";
import { miniTellMore } from "./decider-format.mjs";

const mini = { id: "mini-0a1b2c3d", question: "Keep `a.json`, as [agreed](https://x.org)?", buttons: ["Yes", "No"] };

/** Mounts `mini` in a stand-in for a page element. `click` clicks a button by its data attributes. */
function mount({ copy = async () => true } = {}) {
  const copied = [], on = {}, element = { innerHTML: "", addEventListener: (type, listener) => { on[type] = listener; } };
  const record = async text => { copied.push(text); return copy(copied.length); };
  mountMini(element, mini, { send: record, copy: record });
  const target = { tagName: "TEXTAREA" };
  return {
    copied, html: () => element.innerHTML,
    click: dataset => on.click({ target: { closest: () => ({ dataset }) } }),
    type: value => on.input({ target: { value } }),
    enter: (more = {}) => on.keydown({ target, key: "Enter", preventDefault() {}, ...more }),
  };
}
const answer = (...lines) => ["[[bloom-decider mini-0a1b2c3d]]", mini.question, ...lines, "[[end bloom-decider]]"].join("\n");

test("a click sends that answer at once and locks the box, so a second click sends nothing", async () => {
  const page = mount();
  const first = page.click({ pick: "1" });
  await page.click({ pick: "0" });   // before the copy has finished
  await first;
  await page.click({ pick: "0" });
  await page.enter();
  assert.deepEqual(page.copied, [answer("Picked: No")]);
  assert.equal(page.html().match(/ disabled/g).length, 2);
  assert.match(page.html(), /data-pick="1" aria-pressed="true"/);
  assert.match(page.html(), /data-pick="0" aria-pressed="false"/);
  assert.match(page.html(), /<span>Sent<\/span>/);
  assert.doesNotMatch(page.html(), /<textarea|data-act="more"/);
});

test("Enter sends what was typed, whole, and the box locks and shows it", async () => {
  const page = mount();
  page.type("Only the <old> ones,\n\nplease");
  await page.enter();
  await page.click({ pick: "0" });
  assert.deepEqual(page.copied, [answer("Wrote:", "> Only the <old> ones,", "> ", "> please")]);
  assert.match(page.html(), /class="wrote">Only the &lt;old&gt; ones,\n\nplease</);
  assert.equal(page.html().match(/ disabled/g).length, 2);
  assert.doesNotMatch(page.html(), /<textarea/);
});

test("the Send button sends what was typed, and blank words send nothing", async () => {
  const page = mount();
  await page.click({ act: "send" });
  page.type("  \n ");
  await page.enter();
  assert.deepEqual(page.copied, []);
  page.type("Later");
  await page.click({ act: "send" });
  assert.deepEqual(page.copied, [answer("Wrote:", "> Later")]);
});

test("Enter with Shift, or that ends an input method's word, does not send", () => {
  assert.equal(enterDoes({ key: "Enter" }), "send");
  for (const e of [{ key: "Enter", shiftKey: true }, { key: "Enter", isComposing: true }, { key: "Enter", keyCode: 229 }, { key: "a" }]) assert.equal(enterDoes(e), null);
});

test("words typed before a click on a button go with it", async () => {
  const page = mount();
  page.type("but keep a copy");
  await page.click({ pick: "0" });
  assert.deepEqual(page.copied, [answer("Picked: Yes", "Wrote:", "> but keep a copy")]);
});

test("words too long to send stay in the field, and nothing is sent", async () => {
  const page = mount();
  page.type("x".repeat(MOST_WORDS + 1));
  await page.enter();
  assert.deepEqual(page.copied, []);
  assert.match(page.html(), /Too long/);
  assert.match(page.html(), /<textarea[^>]*>\nx{100}/);
});

test("Tell me more is sent once, keeps what was typed, and leaves the question to be answered", async () => {
  const page = mount();
  page.type("half a thou");
  await page.click({ act: "more" });
  assert.deepEqual(page.copied, [miniTellMore(mini)]);
  assert.match(page.html(), /<span>Asked<\/span>/);
  assert.doesNotMatch(page.html(), /data-act="more"| disabled/);
  assert.match(page.html(), /half a thou<\/textarea>/);
  page.type("");
  await page.click({ pick: "0" });
  assert.deepEqual(page.copied.slice(1), [answer("Picked: Yes")]);
});

test("a Tell me more whose copy is refused can be clicked again; one that ends after an answer was sent changes nothing", async () => {
  const page = mount({ copy: async n => n !== 1 });
  await page.click({ act: "more" });
  assert.match(page.html(), /Answer in the chat/);
  assert.match(page.html(), /data-act="more"/);
  const asking = page.click({ act: "more" }), answering = page.click({ pick: "0" });
  await Promise.all([asking, answering]);
  assert.match(page.html(), /<span>Sent<\/span>/);
});

test("when the copy is refused, nothing was sent, so the page says to answer in the chat, keeps what was typed, and works again", async () => {
  const page = mount({ copy: async n => n > 1 });
  page.type("Later");
  await page.enter();
  assert.match(page.html(), /Answer in the chat/);
  assert.match(page.html(), /Later<\/textarea>/);
  assert.doesNotMatch(page.html(), / disabled|aria-pressed="true"/);
  await page.enter();
  assert.match(page.html(), /<span>Sent<\/span>/);
});

test("once sent, the same answer can be copied again for a paste, and not before", async () => {
  const page = mount();
  assert.doesNotMatch(page.html(), /data-act="copy"/);
  page.type("Later");
  await page.enter();
  await page.click({ act: "copy" });
  assert.deepEqual(page.copied, [answer("Wrote:", "> Later"), answer("Wrote:", "> Later")]);
  assert.match(page.html(), /Copied\. Paste into the chat\./);
});

test("the question's code and links are drawn, and HTML in it, in a label or in typed words stays text", () => {
  const html = questionBox({ ...mini, buttons: ["<b>"], question: mini.question + " <img src=x>" }, { ...MINI_START, words: "</textarea><b>" });
  assert.match(html, /<code>a\.json<\/code>/);
  assert.match(html, /<a href="https:\/\/x\.org" target="_blank"/);
  assert.doesNotMatch(html, /<img|<b>/);
});

test("a question without buttons has just the field", () => {
  const html = questionBox({ ...mini, buttons: [] }, MINI_START);
  assert.match(html, /<textarea/);
  assert.doesNotMatch(html, /data-pick/);
});
