// Run: node --test decider/build-form.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { prepare, buildPage } from "./build-form.mjs";
import { DECIDER_SHAPE } from "./decider-format.mjs";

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
