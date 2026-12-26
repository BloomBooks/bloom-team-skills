// Tests in a real browser, headless, that the pages of a chat carry each other's answers, in frames
// like the ones that Orca shows them in: sandboxed, so that they can store nothing and share no
// origin. Copying is replaced, so no clipboard is touched. Run: node --test decider/neighbours.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { prepare, prepareMini, buildPage, buildMiniPage, scriptJson } from "./build-form.mjs";
import { blocksIn } from "./decider-format.mjs";

const browser = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find(f => fs.existsSync(f));

test("each page copies the answers that the chat's other pages sent before it, a form's and a mini-decider's alike, also when it is drawn after they were sent; Copy answer copies only its own", { skip: !browser && "no Chrome or Edge at its usual place", timeout: 60_000 }, async () => {
  const minis = prepareMini("One? | Yes\nTwo? | Yes\nThree? | Yes");
  const form = prepare({ ...JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "sample-form.json"), "utf8")), id: "plan" }, { chat: true });
  form.questions = form.questions.slice(0, 1);
  const pages = [buildMiniPage(minis[0]), buildPage(form, { mode: "chat", watcher: true }), buildMiniPage(minis[1]), buildMiniPage(minis[2])];
  // In each frame, a copy (copyText puts its text in a last textarea) goes to the host page, which
  // also says what to click. Nothing is loaded from the network.
  const inFrame = `<script>
    document.execCommand = () => { parent.postMessage({ copied: [...document.querySelectorAll("textarea")].at(-1).value }, "*"); return true; };
    addEventListener("message", e => { if (e.data.click) document.querySelector(e.data.click).click(); });
  </script>`;
  const host = `<!doctype html><body><script>
    const pages = ${scriptJson(pages.map(p => inFrame + p.replace(/<script src=[^>]*><\/script>/, "")))}, copies = [], frames = [];
    const draw = n => new Promise(done => {
      const f = frames[n] = document.createElement("iframe");
      f.sandbox = "allow-scripts"; f.srcdoc = pages[n]; f.onload = () => setTimeout(done, 100);
      document.body.append(f);
    });
    // Between two clicks the frames have a moment to hear each other, as they do when a person clicks.
    let copied;
    addEventListener("message", e => { if (e.data.copied) { copies.push(e.data.copied); copied(); } });
    const click = (n, selector) => frames[n].contentWindow.postMessage({ click: selector }, "*");
    const answer = (n, selector) => new Promise(done => { copied = () => setTimeout(done, 100); click(n, selector); });
    (async () => {
      await Promise.all([0, 1, 2].map(draw));
      await answer(0, "[data-pick='0']");
      click(1, "input[type=radio]");
      await answer(1, "[data-act=send]");
      await answer(2, "[data-pick='0']");
      await draw(3);
      await answer(3, "[data-pick='0']");
      await answer(2, "[data-act=copy]");
      fetch("/", { method: "POST", body: JSON.stringify(copies) });
    })();
  </script>`;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "neighbours-"));
  // Serves the host page, and takes what was copied.
  let body = "";
  const server = http.createServer((req, res) => {
    if (req.method === "GET") return res.end(req.url === "/" ? host : "");
    req.setEncoding("utf8").on("data", d => { body += d; }).on("end", () => { res.end(); server.emit("copies"); });
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const shown = spawn(browser, ["--headless=new", "--disable-gpu", "--no-first-run", "--user-data-dir=" + profile, `http://127.0.0.1:${server.address().port}/`], { stdio: "ignore", windowsHide: true });
  try {
    await once(server, "copies", { signal: AbortSignal.timeout(30_000) });
    const [one, two, three] = minis.map(m => m.id);
    assert.deepEqual(JSON.parse(body).map(c => blocksIn(c).map(b => b.id)), [[one], [one, form.id], [one, form.id, two], [one, form.id, two, three], [two]]);
  } finally {
    spawnSync("taskkill", ["/pid", String(shown.pid), "/t", "/f"]);
    server.closeAllConnections();
    server.close();
    await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
  }
});
