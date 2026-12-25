// Run: node --test decider/build-form.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { prepare, buildPage, readFiles, checkChatSize, eachPicture, prepareMini, buildMiniPage } from "./build-form.mjs";
import { DECIDER_SHAPE, MINI_ID } from "./decider-format.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SAMPLE = path.join(HERE, "sample-form.json");
const sample = () => JSON.parse(fs.readFileSync(SAMPLE, "utf8"));
const MODES = ["chat", "served", "static"];

/** The page's inline scripts that run, without the JSON ones and those loaded by `src`. */
const inlineScripts = html => [...html.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/g)]
  .filter(m => !/\b(src|type)=/.test(m[1] || "")).map(m => m[2]);
const jsonElement = (html, id) => JSON.parse(html.match(new RegExp(`<script type="application/json" id="${id}">([\\s\\S]*?)</script>`))[1]);

test("prepare gives a form its own id and today's date, and keeps those it has", () => {
  const d = prepare(sample());
  assert.match(d.id, /^[0-9a-f]{8}$/);
  assert.equal(d.date, new Date().toLocaleDateString("en-CA"));
  assert.notEqual(prepare(sample()).id, d.id);
  const own = prepare({ ...sample(), id: "plan-5d2e", date: "2026-01-02" });
  assert.deepEqual([own.id, own.date], ["plan-5d2e", "2026-01-02"]);
  // In a chat, two forms that were given the same id still get different ones.
  const a = prepare({ ...sample(), id: "plan" }, { chat: true }), b = prepare({ ...sample(), id: "plan" }, { chat: true });
  assert.match(a.id, /^plan-[0-9a-f]{8}$/);
  assert.notEqual(a.id, b.id);
});

test("prepare throws the refusal, and a chat requires the reminder", () => {
  assert.throws(() => prepare({ questions: [] }), e => e.message.endsWith(DECIDER_SHAPE));
  const { goal, ...noGoal } = sample();
  assert.ok(goal);
  assert.equal(typeof prepare(noGoal).id, "string");
  assert.throws(() => prepare(noGoal, { chat: true }), /no `goal`/);
});

test("each mode's page has scripts that parse, and carries the decider", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "decider-page-"));
  try {
    const d = prepare(sample(), { chat: true });
    for (const mode of MODES) {
      const html = buildPage(d, { mode });
      assert.doesNotMatch(html, /\/\*(MODE|DECIDER_CSS|FORM|PAGE|DECIDER_CODE|if [a-z ]+|end)\*\//, `${mode}: every placeholder is filled`);
      assert.deepEqual(jsonElement(html, "decider-form"), d);
      assert.match(html, new RegExp(`<html lang="en" data-mode="${mode}">`));
      const scripts = inlineScripts(html);
      assert.ok(scripts.some(s => s.includes("mountDecider(")), mode);
      scripts.forEach((script, n) => {
        const file = path.join(dir, `${mode}-${n}.js`);
        fs.writeFileSync(file, script);
        execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
      });
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the chat page uses no network, no storage and no viewport height, and stays under 512 KB", () => {
  const html = buildPage(prepare(sample(), { chat: true }), { mode: "chat", watcher: true });
  const code = inlineScripts(html).join("\n");
  assert.doesNotMatch(code, /fetch\(|XMLHttpRequest|localStorage|sessionStorage/);
  assert.doesNotMatch(html, /\d+(\.\d+)?(vh|dvh|svh|lvh)\b/);
  assert.ok(Buffer.byteLength(html) < 512 * 1024);
  assert.equal(jsonElement(html, "decider-page").watcher, true);
});

test("only the served page sends anywhere, and only to window.DECIDER_ENDPOINT", () => {
  const d = prepare(sample());
  const code = mode => inlineScripts(buildPage(d, { mode })).join("\n");
  assert.match(code("served"), /fetch\(endpoint/);
  assert.match(code("served"), /window\.DECIDER_ENDPOINT/);
  assert.doesNotMatch(code("static"), /fetch\(|DECIDER_ENDPOINT/);
});

test("a </script> inside the form's text cannot end the JSON element", () => {
  const form = sample();
  form.questions[0].question = "Is </script><script>alert(1)</script> <!-- safe?";
  form.questions[0].options[0].why = "</SCRIPT> and </script >";
  const d = prepare(form);
  for (const mode of MODES) {
    const html = buildPage(d, { mode });
    assert.deepEqual(jsonElement(html, "decider-form"), d);
    assert.doesNotMatch(html, /alert\(1\)<\/script>/);
  }
});

test("buildPage refuses a mode it does not know", () => {
  assert.throws(() => buildPage(prepare(sample()), { mode: "artifact" }), /mode/);
  assert.throws(() => buildPage(prepare(sample())), /mode/);
});

test("the command line writes a static page, or with --chat a chat page", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "decider-cli-"));
  try {
    for (const [args, mode] of [[[], "static"], [["--chat"], "chat"]]) {
      const out = path.join(dir, `${mode}.html`);
      execFileSync(process.execPath, [path.join(HERE, "build-form.mjs"), SAMPLE, out, ...args], { stdio: "pipe" });
      assert.match(fs.readFileSync(out, "utf8"), new RegExp(`<html lang="en" data-mode="${mode}">`));
    }
    const bad = path.join(dir, "bad.json");
    fs.writeFileSync(bad, JSON.stringify({ questions: [{ title: "Old?" }] }));
    assert.throws(() => execFileSync(process.execPath, [path.join(HERE, "build-form.mjs"), bad, path.join(dir, "bad.html")], { stdio: "pipe" }), e => /`title` is now `question`/.test(e.stderr.toString()));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("readFiles reads each Markdown picture and each option's .html file, from the JSON's folder", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "decider-files-"));
  try {
    fs.writeFileSync(path.join(dir, "shot.png"), Buffer.from([1, 2, 3]));
    fs.mkdirSync(path.join(dir, "mock"));
    fs.writeFileSync(path.join(dir, "mock", "a.html"), "<p>Mock A</p>");
    const form = sample();
    form.context = "Before ![now](shot.png) and ![web](https://example.org/x.png)";
    form.questions[0].options[0].why = "See ![it](shot.png).";
    form.questions[0].options[0].html = "mock/a.html";
    form.questions[0].options[1].html = "<p>inline</p>";
    const read = readFiles(form, dir);
    assert.equal(read.context, "Before ![now](data:image/png;base64,AQID) and ![web](https://example.org/x.png)");
    assert.equal(read.questions[0].options[0].why, "See ![it](data:image/png;base64,AQID).");
    assert.equal(read.questions[0].options[0].html, "<p>Mock A</p>");
    assert.equal(read.questions[0].options[1].html, "<p>inline</p>");
    assert.equal(form.questions[0].options[0].html, "mock/a.html", "the form passed in is not changed");
    assert.equal("leaveAsIsRecommended" in read.questions[1], "leaveAsIsRecommended" in sample().questions[1]);
    assert.equal(typeof prepare(read, { chat: true }).id, "string");

    const missing = sample();
    missing.questions[1].options[0].why = "![x](gone.png)";
    assert.throws(() => readFiles(missing, dir), /question 2, option 1 names gone\.png/);
    const odd = sample();
    odd.questions[0].context = "![x](notes.txt)";
    assert.throws(() => readFiles(odd, dir), /question 1 has a picture, notes\.txt, that is not PNG/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("readFiles reads the files of a form that is one question by itself", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "decider-files-"));
  try {
    fs.writeFileSync(path.join(dir, "shot.png"), Buffer.from([1, 2, 3]));
    fs.writeFileSync(path.join(dir, "a.html"), "<p>Mock A</p>");
    const one = sample().questions[0];
    one.context = "Now: ![now](shot.png)";
    one.options[0].why = "See ![it](shot.png).";
    one.options[0].html = "a.html";
    const read = readFiles(one, dir);
    assert.equal(read.context, "Now: ![now](data:image/png;base64,AQID)");
    assert.equal(read.options[0].why, "See ![it](data:image/png;base64,AQID).");
    assert.equal(read.options[0].html, "<p>Mock A</p>");
    assert.equal(prepare(read).questions[0].options[0].html, "<p>Mock A</p>");
    assert.equal("leaveAsIsRecommended" in read, "leaveAsIsRecommended" in one);

    const missing = sample().questions[0];
    missing.options[1].html = "gone.html";
    assert.throws(() => readFiles(missing, dir), /the question, option 2 names gone\.html/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("readFiles leaves picture syntax inside code spans and fenced code blocks alone", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "decider-files-"));
  try {
    fs.writeFileSync(path.join(dir, "shot.png"), Buffer.from([1, 2, 3]));
    const form = sample();
    form.context = "Write `![alt](example.png)` or ``![a](b.png) `x` `` to show ![real](shot.png).\n\n" +
      "```md\n![alt](fenced.png)\n```\n\nAfter ![again](shot.png)\n\n~~~\n![open](unclosed.png)";
    const read = readFiles(form, dir);
    assert.equal(read.context, "Write `![alt](example.png)` or ``![a](b.png) `x` `` to show ![real](data:image/png;base64,AQID).\n\n" +
      "```md\n![alt](fenced.png)\n```\n\nAfter ![again](data:image/png;base64,AQID)\n\n~~~\n![open](unclosed.png)");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("eachPicture replaces the pictures that marked's lexer finds, and leaves picture syntax inside code alone", () => {
  const found = markdown => { const srcs = []; eachPicture(markdown, (whole, alt, src) => { srcs.push(src); return whole; }); return srcs; };
  // A longer fence holds a shorter one, and a fence of the other character, as text.
  assert.deepEqual(found("````md\n```\n![a](inner.png)\n```\n~~~\n![b](tilde.png)\n````\n![c](after.png)"), ["after.png"]);
  // A closing line with text after its fence does not close it.
  assert.deepEqual(found("```\n``` not a close\n![a](in.png)\n```\n![b](out.png)"), ["out.png"]);
  // A picture whose alt text holds code is still a picture.
  assert.deepEqual(found("![The `Save` button](shot.png)"), ["shot.png"]);
  // An escaped backtick starts no code span.
  assert.deepEqual(found("\\` is a backtick. ![Shot](shot.png) Open `Settings`."), ["shot.png"]);
  // A code span closes only at a run of as many backticks, and not past its paragraph.
  assert.deepEqual(found("``a ` ![x](in.png)`` ![y](out.png)"), ["out.png"]);
  assert.deepEqual(found("`unclosed\n\n![z](next.png)"), ["next.png"]);
  // A fence inside a list item, indented four spaces, is still a fence.
  assert.deepEqual(found("1. Write this:\n\n    ~~~md\n    ![a](in.png)\n    ~~~\n\n![b](out.png)"), ["out.png"]);
  // An indented code block holds code, but indented text that continues a list item does not.
  assert.deepEqual(found("Like this:\n\n    ![a](in.png)\n\n    ![b](still-in.png)\n\n![c](out.png)"), ["out.png"]);
  assert.deepEqual(found("- An item\n\n    ![a](item.png)"), ["item.png"]);
  // A list item whose paragraph wraps onto a two-space line keeps its indented picture paragraph.
  assert.deepEqual(found("- An item that\n  wraps\n\n    ![s](shot.png)"), ["shot.png"]);
  // A fence indented four spaces in plain prose is an indented code block, still code.
  assert.deepEqual(found("Text\n\n    ```\n    ![a](in.png)\n    ```\n\n![b](out.png)"), ["out.png"]);
  // An unclosed fence in a list item ends with the item.
  assert.deepEqual(found("- ```\n  ![a](in.png)\n\nAfter the list ![b](out.png)"), ["out.png"]);
  // A "![" shown as code does not swallow the picture after it.
  assert.deepEqual(found("The syntax starts with `![`. Screenshot: ![Preview](shot.png)"), ["shot.png"]);
  // A Windows path, whose backslash marked reads as an escape, and an escaped "[" in alt text.
  assert.deepEqual(found("![Before](shots\\_before.png) ![a \\[b](x.png)"), ["shots\\_before.png", "x.png"]);
  // A line that starts with a tag is text to the page, which escapes "<", so the picture after it counts.
  assert.deepEqual(found("<div> is the wrapper.\n![Preview](shot.png)"), ["shot.png"]);
  // Alt text over two lines of a quote, which marked reads without the "> ".
  assert.deepEqual(found("> ![two\n> lines](quote.png)"), ["quote.png"]);
  // The same picture text as a picture and inside code: both copies are replaced.
  assert.deepEqual(found("`![a](x.png)` and ![a](x.png)"), ["x.png", "x.png"]);
  const replaced = eachPicture("Before `![a](x.png)` and ![b](y.png)\n```\n![c](z.png)\n```\n", (w, alt) => `[${alt}]`);
  assert.equal(replaced, "Before `![a](x.png)` and [b]\n```\n![c](z.png)\n```\n");
});

test("a chat page of 512 KB or more is refused, naming its biggest parts", () => {
  const form = sample();
  form.questions[0].options[1].html = "<p>" + "x".repeat(300 * 1024) + "</p>";
  form.questions[1].context = `![big](data:image/png;base64,${"A".repeat(280 * 1024)})`;
  const d = prepare(form, { chat: true });
  const page = buildPage(d, { mode: "chat" });
  assert.throws(() => checkChatSize(page, d), e =>
    /would be \d+ KB/.test(e.message) && /the html of question 1, option 2 \(300 KB\), a picture in question 2 \(280 KB\)/.test(e.message));
  const small = prepare(sample(), { chat: true });
  assert.doesNotThrow(() => checkChatSize(buildPage(small, { mode: "chat" }), small));
});

test("an option's html cannot end the page's script, and its frame carries it whole", () => {
  const form = sample();
  form.questions[0].options[0].html = "<p>a</p><script>parent.x=1</script><!-- c -->";
  const d = prepare(form);
  for (const mode of MODES) {
    const html = buildPage(d, { mode });
    assert.deepEqual(jsonElement(html, "decider-form"), d);
  }
});

test("a mini-decider's page has a script that parses and carries the question, whose text cannot end the page's elements", () => {
  const [mini, other] = prepareMini("Is </script><script>alert(1)</script> <!-- safe? | Yes | No\nAnd this? | Yes");
  assert.match(mini.id, new RegExp(`^${MINI_ID.source}$`));
  assert.notEqual(mini.id, other.id);
  const html = buildMiniPage(mini);
  assert.deepEqual(jsonElement(html, "mini-decider"), mini);
  const scripts = inlineScripts(html);
  assert.equal(scripts.length, 1);
  assert.doesNotThrow(() => new vm.Script(scripts[0]));
});
