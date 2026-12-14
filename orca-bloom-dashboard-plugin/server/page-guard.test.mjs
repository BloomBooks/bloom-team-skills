// Runs the script that the service puts in each page's head, in a stand-in for the page's window.
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { headScript } from "./page-guard.mjs";

function page(readyState = "loading") {
  const listeners = [], timers = [], body = [];
  const win = {
    reloads: 0,
    body,
    timers,
    addEventListener: (type, fn, capture) => listeners.push({ type, fn, capture }),
    setTimeout: (fn, ms) => timers.push({ fn, ms }),
    location: { reload: () => win.reloads++ },
    document: {
      readyState,
      body: { append: n => body.push(n.textContent) },
      createElement: () => ({ style: {} }),
      addEventListener: () => {},
    },
    fire: e => listeners.filter(l => l.type === "error").forEach(l => l.fn(e)),
  };
  win.window = win;
  vm.runInNewContext(headScript("tok", 42).replace(/^<script>|<\/script>$/g, ""), win);
  return win;
}

test("the head script still sets the token and the assets stamp", () => {
  const win = page();
  assert.equal(win.DASHBOARD_TOKEN, "tok");
  assert.equal(win.DASHBOARD_ASSETS, 42);
});

test("a syntax error in the page's script while it loads says so and reloads the page once, 5 s later", () => {
  const win = page();
  win.fire({ error: { name: "SyntaxError" }, message: "Uncaught SyntaxError: Unexpected token '<<'" });
  win.fire({ error: { name: "SyntaxError" }, message: "again" });
  assert.equal(win.timers.length, 1);
  assert.equal(win.timers[0].ms, 5000);
  assert.match(win.body[0], /Unexpected token '<<'.*reload in 5 s/);
  win.timers[0].fn();
  assert.equal(win.reloads, 1);
});

test("a script file that fails to load reloads the page too", () => {
  const win = page();
  win.fire({ target: { tagName: "SCRIPT", src: "http://localhost/row.js" } });
  assert.equal(win.timers.length, 1);
  assert.match(win.body[0], /couldn't load http:\/\/localhost\/row\.js/);
});

test("other errors, and any error once the page has loaded, reload nothing", () => {
  const loading = page();
  loading.fire({ error: { name: "TypeError" }, message: "x is undefined" });
  loading.fire({ target: { tagName: "IMG" } });
  assert.equal(loading.timers.length, 0);
  const loaded = page("complete");
  loaded.fire({ error: { name: "SyntaxError" }, message: "bad JSON" });
  assert.equal(loaded.timers.length, 0);
});
