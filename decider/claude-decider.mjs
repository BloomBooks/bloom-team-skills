// Shows one decider to the developer and gets the answers back to the session that asked.
//
// Usage: node claude-decider.mjs --name <form-name> <form.json | page.html> [--topic "<few words>"] [--no-open] [--timeout-min N] [--browser]
//
// In an Orca chat (ORCA_CHAT_SCRATCH_DIR and ORCA_AGENT_SESSION_ID are set, and --browser was not
// given), the page is shown inline in the chat. Such a page can make no network request, so its Send
// button puts the answers block on the clipboard. This script writes the page into the chat's
// scratch folder, starts the watcher (watcher.mjs) detached with the session's environment when the
// machine can run one (Windows), prints the line that the agent puts in its reply to show the page,
// and exits at once. The watcher sends the answers into the chat as a message, which wakes it.
// Without a watcher, the developer pastes the answers into the chat.
//
// Anywhere else, the page goes to the dashboard service on this machine when one runs
// (orca-bloom-dashboard-plugin/server): the service serves it, lists it on the dashboard with the
// other forms that wait, and hands the answers back here. With no service, this process serves the
// page itself on a port of its own. Either way it opens in the browser, and this script waits and
// prints the answers between "=== DECIDER ANSWERS (<name>) ===" lines, so that the agent that
// started it in the background is notified the moment the developer sends.
//
// A form.json (see SKILL.md) is built into a page by build-form.mjs. A ready-made .html page is
// served as it is; it cannot be shown in a chat. The served page POSTs the answers as plain text to
// window.DECIDER_ENDPOINT, which whoever serves the page sets.
//
// The file name and --name are what a person sees in Task Manager's "Command line" column, so keep
// this file named claude-decider.mjs and pass a short name for the form. The bar of a served page,
// its browser tab and the title of a page in a chat show what the session is working on: the git
// branch of the folder this starts in (the session's worktree, e.g. "BL-16822-Inline-Fixes"), or
// --topic's words instead.
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as forms from "./build-form.mjs";
import { isMain } from "../is-main.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const USAGE = 'usage: node claude-decider.mjs --name <form-name> <form.json | page.html> [--topic "<few words>"] [--no-open] [--timeout-min N] [--browser]';

/** The command line's options, or the reason it is wrong. The topic is checked later, once the branch is known. */
export function parseArgs(argv) {
  const o = { pagePath: null, name: null, topic: null, noOpen: false, timeoutMin: 115, browser: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--no-open") o.noOpen = true;
    else if (a === "--browser") o.browser = true;
    else if (a === "--name") o.name = argv[++i];
    else if (a === "--topic") o.topic = (argv[++i] || "").trim();
    else if (a === "--timeout-min") o.timeoutMin = Number(argv[++i]);
    else if (a.startsWith("--")) return "unknown option " + a;
    else if (o.pagePath) return `one form at a time: got ${o.pagePath} and ${a}`;
    else o.pagePath = a;
  }
  if (!o.pagePath) return "no form given: pass the path of the form's JSON (or of a ready-made .html page)";
  if (!o.name) return "--name is missing: a short name for the form";
  if (!/^[a-z0-9][a-z0-9-]*$/.test(o.name)) return "--name takes lowercase letters, digits and hyphens";
  if (!(o.timeoutMin > 0)) return "--timeout-min takes a number of minutes greater than 0";
  return o;
}

/** Whether the decider is shown inline in an Orca chat. */
export const inChat = (env, browser) => !browser && !!env.ORCA_CHAT_SCRATCH_DIR && !!env.ORCA_AGENT_SESSION_ID;

/** Whether this machine can run a watcher, which needs clipboard.ps1. */
export const canWatch = platform => platform === "win32";

/** The page's file name in the chat's scratch folder: letters, digits, ".", "_" and "-" only. */
export const pageFileName = (name, id) => `decider-${name}-${id}.html`.replace(/[^A-Za-z0-9._-]/g, "-");

/** The title of the page in the chat: "Decisions: <topic>", at most 120 characters, with no `"`, `{`, `}` or backslash. */
export const visualTitle = topic => ("Decisions: " + topic).replace(/["{}\\]/g, "").replace(/\s+/g, " ").trim().slice(0, 120);

/** Where the watcher of the form `id` writes its log. */
export const watcherLog = (id, tmp = os.tmpdir()) => path.join(tmp, "bloom-decider", `watcher-${id}.log`);

/**
 * Shows the decider in the chat: writes the page into `scratchDir`, starts the watcher when it can
 * run, and returns what to print and the exit code. A refusal is { code: 2, err }.
 */
export function showInChat({ form, name, topic, scratchDir, platform = process.platform, prepare = forms.prepare, buildPage = forms.buildPage, startWatcher, tmp = os.tmpdir() }) {
  let decider;
  try { decider = prepare(form, { chat: true }); }
  catch (e) { return { code: 2, err: e.message }; }
  const watcher = canWatch(platform);
  const file = pageFileName(name, decider.id);
  fs.writeFileSync(path.join(scratchDir, file), buildPage(decider, { mode: "chat", watcher }));
  const log = watcherLog(decider.id, tmp);
  if (watcher) startWatcher(["--id", decider.id, "--name", name, "--topic", topic, "--log", log]);
  const out = [
    `DECIDER_INLINE file=${file} id=${decider.id} watcher=${watcher ? "listening" : "none"}`,
    "Put this line in your reply, on a line of its own:",
    `::orca-visual{file="${file}" title="${visualTitle(topic)}"}`,
    watcher
      ? `End your turn after your reply. The developer's answers will arrive in this chat as a message whose subject is 'Decider answers (${name})'.`
      : "No watcher can run on this machine, so the page's Send button puts the answers on the clipboard and the developer will paste them into this chat. End your turn after your reply.",
  ];
  if (watcher) out.push(`The watcher's log, for when the answers do not arrive: ${log}`);
  return { code: 0, out };
}

/** Starts watcher.mjs detached from this process and from the session's command, with its environment. */
function startWatcher(args) {
  spawn(process.execPath, [path.join(HERE, "watcher.mjs"), ...args], {
    detached: true, stdio: "ignore", windowsHide: true, cwd: process.cwd(), env: process.env,
  }).unref();
}

const escapeHtml = s => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// The decider's icon, a question mark on an orange circle: the tab's icon and the bar's mark. The
// dashboard's is an orange speedometer.
const ICON = "data:image/svg+xml,%3Csvg%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3Cg%20clip-path%3D%22url(%23clip0_4296_95)%22%3E%3Ccircle%20cx%3D%2212.0149%22%20cy%3D%2212%22%20r%3D%2211.9851%22%20fill%3D%22%23D97757%22%2F%3E%3Cpath%20d%3D%22M13.5229%2016.5915H10.2918C10.2834%2016.1271%2010.2791%2015.8442%2010.2791%2015.7429C10.2791%2014.6958%2010.4523%2013.8345%2010.7986%2013.159C11.145%2012.4834%2011.8377%2011.7235%2012.8767%2010.8791C13.9157%2010.0346%2014.5366%209.48156%2014.7393%209.21979C15.0519%208.80603%2015.2082%208.35005%2015.2082%207.85185C15.2082%207.15943%2014.9294%206.56834%2014.3719%206.07859C13.8228%205.58038%2013.0794%205.33128%2012.1418%205.33128C11.2379%205.33128%2010.4819%205.58883%209.87366%206.10392C9.26545%206.61901%208.84731%207.40431%208.61923%208.45982L5.3501%208.05451C5.44302%206.54301%206.08502%205.25951%207.2761%204.204C8.47562%203.14848%2010.0468%202.62073%2011.9897%202.62073C14.034%202.62073%2015.6601%203.15693%2016.8681%204.22933C18.0761%205.29328%2018.68%206.53457%2018.68%207.95318C18.68%208.73848%2018.4562%209.48156%2018.0085%2010.1824C17.5692%2010.8833%2016.6231%2011.8375%2015.1702%2013.045C14.4183%2013.6698%2013.9495%2014.1723%2013.7637%2014.5522C13.5863%2014.9322%2013.506%2015.612%2013.5229%2016.5915ZM10.2918%2021.3793V17.8201H13.8524V21.3793H10.2918Z%22%20fill%3D%22%23FBF9F6%22%2F%3E%3C%2Fg%3E%3Cdefs%3E%3CclipPath%20id%3D%22clip0_4296_95%22%3E%3Crect%20width%3D%2224%22%20height%3D%2224%22%20fill%3D%22white%22%2F%3E%3C%2FclipPath%3E%3C%2Fdefs%3E%3C%2Fsvg%3E";
const PLEX = `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@600&family=IBM+Plex+Mono&display=swap">`;

// A bar at the top of every served form saying which tool it came from and what the session is
// working on (its branch, or --topic); the skill's tag sits at its far right. Inline styles, so the
// form's own CSS can't hide it and the form needs nothing to show it. Its content row is as wide
// as a decider form's column. Its charcoal is the ink of the icon and of the palette that the
// decider's SKILL.md gives forms. The dashboard's board.html carries the same bar on its own dark
// page, with its own mark.
const servedBy = topic => `<div role="banner" style="background:#2F2F2F;color:#fff;margin:0">` +
  `<div style="box-sizing:content-box;max-width:760px;min-height:40px;margin:0 auto;` +
  `padding:10px max(16px,env(safe-area-inset-right,0px)) 10px max(16px,env(safe-area-inset-left,0px));` +
  `display:flex;flex-wrap:wrap;align-items:center;gap:12px">` +
  `<img src="${ICON}" alt="" width="28" height="28" style="display:block;flex:none">` +
  `<span style="font:600 16px/1.2 'IBM Plex Sans',system-ui,sans-serif;letter-spacing:-0.01em;color:#fff">Decider</span>` +
  `<span style="font:400 16px/1.3 system-ui,-apple-system,'Segoe UI',sans-serif;color:#F2EFE8;` +
  `border-left:1px solid #5A5955;padding-left:12px;min-width:0;overflow-wrap:anywhere">${escapeHtml(topic)}</span>` +
  `<span style="margin-left:auto;font:400 12px/1.4 'IBM Plex Mono',ui-monospace,Consolas,monospace;color:#C9C5BC;` +
  `border:1px solid #4A4946;border-radius:999px;padding:2px 10px">bloom-team skill</span>` +
  `</div></div>`;

/**
 * A served page: `source` with the bar, the favicon, the title (the topic first, so that a row of
 * decider tabs can be told apart) and the address that its Send button posts to.
 */
export function servedPage(source, topic, endpoint) {
  let html = source.replace(/<title>[\s\S]*?<\/title>/i, "");
  const inject = `<title>${escapeHtml(topic)} · Decider</title><script>window.DECIDER_ENDPOINT=${JSON.stringify(endpoint)};</script>${PLEX}<link rel="icon" href="${ICON}">`;
  const bar = servedBy(topic);
  if (!/^\s*<!doctype/i.test(html)) {
    return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${inject}<style>body{margin:0}</style></head><body>${bar}${html}</body></html>`;
  }
  html = html.replace(/<head[^>]*>/i, m => m + inject);
  return /<body[^>]*>/i.test(html) ? html.replace(/<body[^>]*>/i, m => m + bar) : bar + html;
}

// Inside an Orca terminal, bring the tab of the session that started this server to the front.
function focusOrcaTab(done) {
  const handle = process.env.ORCA_TERMINAL_HANDLE;
  if (!handle) { done("ORCA_FOCUS skipped: not running in an Orca terminal"); return; }
  if (!/^[\w-]+$/.test(handle)) { done("ORCA_FOCUS skipped: unexpected terminal handle"); return; }
  const cli = process.env.ORCA_CLI_COMMAND || "orca";
  let out = "";
  let finished = false;
  const finish = note => { if (!finished) { finished = true; done(note); } };
  // On Windows `orca` is a .cmd shim, which needs a shell; a single command string avoids
  // Node's warning about passing an args array with shell: true. The handle was checked above.
  const command = `${cli} terminal switch --terminal ${handle} --json`;
  const child = process.platform === "win32"
    ? spawn(command, { shell: true, windowsHide: true })
    : spawn(cli, ["terminal", "switch", "--terminal", handle, "--json"]);
  child.stdout.on("data", d => { out += d; });
  child.stderr.on("data", d => { out += d; });
  child.on("error", e => finish("ORCA_FOCUS failed: " + e.message));
  child.on("close", code => finish("ORCA_FOCUS exit " + code + ": " + out.trim().replace(/\s+/g, " ").slice(0, 300)));
  setTimeout(() => { child.kill(); finish("ORCA_FOCUS timed out"); }, 5000).unref();
}

/** Serves `source` in the browser through the dashboard service or by itself, waits for the answers and prints them. */
async function serve({ source, name, topic, noOpen, timeoutMin }) {
  // The token keeps other web pages from posting to this port.
  const endpoint = "/answers/" + crypto.randomBytes(16).toString("hex");
  const html = servedPage(source, topic, endpoint);

  // Prints the answers for the session that waits on this process, and exits.
  const deliver = body => focusOrcaTab(focusNote => {
    process.stdout.write(focusNote + "\n=== DECIDER ANSWERS (" + name + ") ===\n" + body + "\n=== END DECIDER ANSWERS ===\n", () => process.exit(0));
  });
  const openInBrowser = url => {
    if (noOpen) return;
    const [cmd, cmdArgs] = process.platform === "win32" ? ["cmd", ["/c", "start", "", url]]
      : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
    spawn(cmd, cmdArgs, { stdio: "ignore", detached: true }).unref();
  };

  setTimeout(() => {
    console.log("DECIDER_TIMEOUT no answers after " + timeoutMin + " minutes");
    process.exit(3);
  }, timeoutMin * 60 * 1000).unref();

  // The dashboard service, when one runs: it takes the page and this process asks it for the
  // answers, each request waiting up to 50 seconds. Returns false when no service took the page.
  async function throughService() {
    const dataDir = process.env.BLOOM_DASHBOARD_DATA ? path.resolve(process.env.BLOOM_DASHBOARD_DATA) : path.join(os.homedir(), ".claude", "bloom-dashboard");
    const service = `http://127.0.0.1:${Number(process.env.BLOOM_DASHBOARD_PORT || 47600)}`;
    let key;
    try { key = fs.readFileSync(path.join(dataDir, "service.key"), "utf8").trim(); } catch { return false; }
    const headers = { "content-type": "application/json", "x-bloom-key": key };
    let made;
    try {
      const r = await fetch(service + "/decider", { method: "POST", headers, signal: AbortSignal.timeout(4000),
        body: JSON.stringify({ name, topic, html, cwd: process.cwd(), session: process.env.CLAUDE_CODE_SESSION_ID || null }) });
      made = r.ok ? await r.json() : null;
    } catch { return false; }
    if (!made?.ok) return false;
    console.log("DECIDER_URL " + made.url + " (" + name + ", pid " + process.pid + ", served by the dashboard service)");
    openInBrowser(made.url);
    for (let failures = 0; ;) {
      try {
        const r = await fetch(`${service}/decider/${made.id}/wait`, { headers, signal: AbortSignal.timeout(70_000) });
        if (r.status === 404) { console.log("DECIDER_GONE the dashboard service no longer has this form"); process.exit(4); }
        const j = await r.json();
        failures = 0;
        if (j.answered) return void deliver(j.answers);
      } catch {
        // The service restarts onto new code within a few seconds and still has the form.
        if (++failures > 60) { console.log("DECIDER_LOST the dashboard service stopped answering"); process.exit(4); }
        await new Promise(r => setTimeout(r, 2000));
      }
    }
  }

  function serveItself() {
    const server = http.createServer((req, res) => {
      if (req.method === "GET" && (req.url === "/" || req.url === "/index.html")) {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        res.end(html);
        return;
      }
      if (req.method === "POST" && req.url === endpoint) {
        let body = "";
        req.setEncoding("utf8");
        req.on("data", c => { body += c; if (body.length > 1e6) req.destroy(); });
        req.on("end", () => {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ ok: true }), () => { server.close(); deliver(body); });
        });
        return;
      }
      res.writeHead(404); res.end();
    });
    server.listen(0, "127.0.0.1", () => {
      const url = `http://127.0.0.1:${server.address().port}/`;
      console.log("DECIDER_URL " + url + " (" + name + ", pid " + process.pid + ")");
      openInBrowser(url);
    });
    server.on("error", e => { console.error("SERVER_ERROR " + e.message); process.exit(1); });
  }

  if ((await throughService()) === false) serveItself();
}

if (isMain(import.meta.url)) {
  const o = parseArgs(process.argv.slice(2));
  if (typeof o === "string") { console.error(o + "\n" + USAGE); process.exit(2); }
  let topic = o.topic;
  if (!topic) {
    try {
      const branch = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
      if (branch && branch !== "HEAD") topic = branch;
    } catch {}
  }
  if (!topic || topic.length > 60 || /[\r\n]/.test(topic)) {
    console.error(USAGE + "\nStart it in the session's worktree so the page can show its branch, or pass --topic: a few words on one line, at most 60 characters");
    process.exit(2);
  }
  const isJson = o.pagePath.toLowerCase().endsWith(".json");
  let form = null;
  try { if (isJson) form = JSON.parse(fs.readFileSync(o.pagePath, "utf8")); }
  catch (e) { console.error(`could not read the form's JSON from ${o.pagePath}: ${e.message}`); process.exit(2); }

  if (inChat(process.env, o.browser)) {
    if (!isJson) {
      console.error("A ready-made .html page cannot be shown in a chat: only a page built from the form's JSON puts its answers where this chat can get them. Pass the form's JSON, or add --browser to open this page in the browser.");
      process.exit(2);
    }
    const r = showInChat({ form, name: o.name, topic, scratchDir: process.env.ORCA_CHAT_SCRATCH_DIR, startWatcher });
    if (r.err) console.error(r.err);
    else console.log(r.out.join("\n"));
    process.exit(r.code);
  }

  let source;
  if (isJson) {
    let decider;
    try { decider = forms.prepare(form); }
    catch (e) { console.error(e.message); process.exit(2); }
    source = forms.buildPage(decider, { mode: "served" });
  } else source = fs.readFileSync(o.pagePath, "utf8");
  await serve({ source, name: o.name, topic, noOpen: o.noOpen, timeoutMin: o.timeoutMin });
}
