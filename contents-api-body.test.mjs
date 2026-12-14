import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { contentsApiBody } from "./contents-api-body.mjs";

const script = path.join(import.meta.dirname, "contents-api-body.mjs");

test("the body carries the message and the file as base64, and a sha only when one is given", () => {
  const html = Buffer.from("<p>é</p>");
  assert.deepEqual(contentsApiBody(html, "Publish it"), { message: "Publish it", content: html.toString("base64") });
  assert.deepEqual(contentsApiBody(html, "Publish it", "abc123"), {
    message: "Publish it",
    content: html.toString("base64"),
    sha: "abc123",
  });
});

test("run as a script, it reads the file named first and prints the body", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "contents-api-body-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const html = path.join(dir, "report.html");
  fs.writeFileSync(html, "<html>report</html>");
  const run = (...args) => JSON.parse(execFileSync(process.execPath, [script, html, ...args], { encoding: "utf8" }));

  const body = run("Publish report for BloomDesktop PR 1", "abc123");
  assert.equal(body.message, "Publish report for BloomDesktop PR 1");
  assert.equal(Buffer.from(body.content, "base64").toString(), "<html>report</html>");
  assert.equal(body.sha, "abc123");

  // An empty sha, as `$(gh api ... --jq .sha)` gives on a first publish, creates the file.
  assert.equal("sha" in run("First publish", ""), false);
});

test("run without a commit message, it says how to use it and exits with code 1", () => {
  assert.throws(
    () => execFileSync(process.execPath, [script, "report.html"], { stdio: "pipe" }),
    (e) => e.status === 1 && /usage:/.test(e.stderr.toString()),
  );
});
