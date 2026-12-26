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

test("each page copies the answers that the chat's other pages sent before it, a form's and a mini-decider's alike, also when it is drawn after they were sent; Copy answer copies only its own; the last of several answers to one box comes last from every page; and an option's own frame hears none of it", { skip: !browser && "no Chrome or Edge at its usual place", timeout: 60_000 }, async () => {
  const minis = prepareMini("One? | Yes | No\nTwo? | Yes\nThree? | Yes\nFour? | Yes");
  const form = prepare({ ...JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "sample-form.json"), "utf8")), id: "plan" }, { chat: true });
  form.questions = form.questions.slice(0, 1);
  // An option's frame that asks its page and the page's neighbours, all the time, what they copied.
  form.questions[0].options[0].html = `<script>
    addEventListener("message", e => { if (e.data.deciderBlocks) top.postMessage({ overheard: true }, "*"); });
    setInterval(() => { for (const page of [parent, top[0], top[2]]) page.postMessage({ deciderBlocks: [], asks: true }, "*"); }, 20);
  </script>`;
  const pages = [buildMiniPage(minis[0]), buildPage(form, { mode: "chat", watcher: true }), ...minis.slice(1).map(m => buildMiniPage(m))];
  // In each frame, a copy (copyText puts its text in a last textarea) goes to the host page, which
  // also says what to click. Nothing is loaded from the network.
  const inFrame = `<script>
    document.execCommand = () => { parent.postMessage({ copied: [...document.querySelectorAll("textarea")].at(-1).value }, "*"); return true; };
    addEventListener("message", e => { if (e.data.click) document.querySelector(e.data.click).click(); });
  </script>`;
  const host = `<!doctype html><body><script>
    const pages = ${scriptJson(pages.map(p => inFrame + p.replace(/<script src=[^>]*><\/script>/, "")))}, copies = [], frames = [];
    const draw = n => new Promise(done => {
      frames[n]?.remove();
      const f = frames[n] = document.createElement("iframe");
      f.sandbox = "allow-scripts"; f.srcdoc = pages[n]; f.onload = () => setTimeout(done, 100);
      document.body.append(f);
    });
    // Between two clicks the frames have a moment to hear each other, as they do when a person clicks.
    let copied, overheard = false;
    addEventListener("message", e => { if (e.data.overheard) overheard = true; if (e.data.copied) { copies.push(e.data.copied); copied(); } });
    const click = (n, selector) => frames[n].contentWindow.postMessage({ click: selector }, "*");
    const answer = (n, selector) => new Promise(done => { copied = () => setTimeout(done, 100); click(n, selector); });
    (async () => {
      await Promise.all([0, 1, 2, 4].map(draw));
      await answer(0, "[data-pick='0']");
      click(1, "input[type=radio]");
      await answer(1, "[data-act=send]");
      await answer(2, "[data-pick='0']");
      await draw(3);
      await answer(3, "[data-pick='0']");
      await answer(2, "[data-act=copy]");
      // The first box is drawn anew and answered No, then again and answered Yes.
      for (const pick of [1, 0]) { await draw(0); await answer(0, "[data-pick='" + pick + "']"); }
      await answer(4, "[data-pick='0']");
      fetch("/", { method: "POST", body: JSON.stringify({ copies, overheard }) });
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
    const [one, two, three, four] = minis.map(m => m.id), { copies, overheard } = JSON.parse(body);
    assert.deepEqual(copies.slice(0, 5).map(c => blocksIn(c).map(b => b.id)), [[one], [one, form.id], [one, form.id, two], [one, form.id, two, three], [two]]);
    assert.deepEqual(blocksIn(copies.at(-1)).map(b => b.id), [form.id, two, three, one, one, four]);
    assert.match(blocksIn(copies.at(-1)).findLast(b => b.id === one).block, /Yes/);
    assert.equal(overheard, false);
  } finally {
    spawnSync("taskkill", ["/pid", String(shown.pid), "/t", "/f"]);
    server.closeAllConnections();
    server.close();
    await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
  }
});
