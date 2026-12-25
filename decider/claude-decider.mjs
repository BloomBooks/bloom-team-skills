// Shows one decider to the developer and gets the answers back to the session that asked.
//
// Usage: node claude-decider.mjs --name <form-name> <form.json> [--topic "<few words>"] [--no-open] [--timeout-min N] [--browser]
//    or: node claude-decider.mjs --mini     (mini-deciders on stdin; in an Orca chat on Windows only)
//
// In an Orca chat (ORCA_CHAT_SCRATCH_DIR and ORCA_AGENT_SESSION_ID are set, and --browser was not
// given), the page is shown inline in the chat. Such a page can make no network request, so its Send
// button puts the answers block on the clipboard. This script writes the page into the chat's
// scratch folder, starts the watcher (watcher.mjs) detached with the session's environment when the
// machine can run one (Windows), prints the line that the agent puts in its reply to show the page,
// and exits at once. The watcher sends the answers into the chat as a message, which wakes it.
// Without a watcher, the developer pastes the answers into the chat.
//
// --mini shows mini-deciders (MINI_SHAPE in decider-format.mjs), each as a page of its own with
// a button for each answer and a field to type in. It works as for a form in a chat, except that a
// click sends the answer, and that one watcher (mini-watcher.mjs) serves every mini-decider that is
// pending. No watcher can run outside Windows, so there it refuses and says how to ask instead.
//
//   node claude-decider.mjs --settled <id>
//
// tells the watcher of the form or mini-decider <id> that the session has the answers some other
// way (typed or pasted in the chat), or replaced the form with a newer one, so that it stops (see watcher.mjs).
// When no watcher was listening, it says from the watcher's log how the watcher stopped, and that
// answers sent from the page since then reached nobody, so that the developer copies them again
// with the form's Copy answers button and pastes them into the chat.
//
// Anywhere else, the page goes to the dashboard service on this machine when one runs
// (orca-bloom-dashboard-plugin/server): the service serves it, lists it on the dashboard with the
// other forms that wait, and hands the answers back here. With no service, this process serves the
// page itself on a port of its own. Either way it opens in the browser, and this script waits and
// prints the answers between "=== DECIDER ANSWERS (<name>) ===" lines, so that the agent that
// started it in the background is notified the moment the developer sends.
//
// The form's JSON (see SKILL.md) is built into a page by build-form.mjs. The served page POSTs the
// answers as plain text to window.DECIDER_ENDPOINT, which whoever serves the page sets.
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
import { describeWatcherLog, processRunning, serviceAddress, serviceHeaders, watcherFiles, endServiceRecord, recordGone, TICK_MS } from "./watcher.mjs";
import { FORM_ID } from "./decider-format.mjs";
import { escapeHtml } from "./decider-view.mjs";
import { miniStore } from "./mini-watcher.mjs";
import { withoutOrcaSession } from "../orca-bloom-dashboard-plugin/server/orca-call.mjs";
import { isMain } from "../is-main.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const USAGE = 'usage: node claude-decider.mjs --name <form-name> <form.json> [--topic "<few words>"] [--no-open] [--timeout-min N] [--browser]\n   or: node claude-decider.mjs --mini     (questions on stdin)\n   or: node claude-decider.mjs --settled <id>';

/**
 * The command line's options, or the reason it is wrong. The topic is checked later, once the
 * branch is known. With --settled, only { settled: <id> }; with --mini, only { mini: true }.
 */
export function parseArgs(argv) {
  const at = argv.indexOf("--settled");
  if (at >= 0) {
    const id = argv[at + 1];
    if (argv.length !== 2 || at !== 0) return "--settled takes the form's id and nothing else";
    return id && FORM_ID.test(id) ? { settled: id } : "--settled takes the form's id: lowercase letters, digits and hyphens";
  }
  if (argv.includes("--mini")) return argv.length === 1 ? { mini: true } : "--mini takes no other argument: the questions come on stdin";
  const o = { formPath: null, name: null, topic: null, noOpen: false, timeoutMin: 115, browser: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--no-open") o.noOpen = true;
    else if (a === "--browser") o.browser = true;
    else if (a === "--name") o.name = argv[++i];
    else if (a === "--topic") o.topic = (argv[++i] || "").trim();
    else if (a === "--timeout-min") o.timeoutMin = Number(argv[++i]);
    else if (a.startsWith("--")) return "unknown option " + a;
    else if (o.formPath) return `one form at a time: got ${o.formPath} and ${a}`;
    else o.formPath = a;
  }
  if (!o.formPath) return "no form given: pass the path of the form's JSON";
  if (!o.name) return "--name is missing: a short name for the form";
  if (!FORM_ID.test(o.name)) return "--name takes lowercase letters, digits and hyphens";
  if (!(o.timeoutMin > 0)) return "--timeout-min takes a number of minutes greater than 0";
  return o;
}

/** Whether the decider is shown inline in an Orca chat. */
export const inChat = (env, browser) => !browser && !!env.ORCA_CHAT_SCRATCH_DIR && !!env.ORCA_AGENT_SESSION_ID;

/** The page's file name in the chat's scratch folder: letters, digits, ".", "_" and "-" only. */
export const pageFileName = (name, id) => `decider-${name}-${id}.html`.replace(/[^A-Za-z0-9._-]/g, "-");

/** The title of the page in the chat: `before` and the topic, at most 120 characters, with no `"`, `{`, `}` or backslash. */
export const visualTitle = (topic, before = "Decisions: ") => (before + topic).replace(/["{}\\]/g, "").replace(/\s+/g, " ").trim().slice(0, 120);

/**
 * Shows the decider in the chat: writes the page into `scratchDir`, starts the watcher when it can
 * run, and returns what to print and the exit code. A refusal is { code: 2, err }.
 */
export function showInChat({ form, name, topic, scratchDir, platform = process.platform, prepare = forms.prepare, buildPage = forms.buildPage, startWatcher, tmp = os.tmpdir() }) {
  let decider;
  try { decider = prepare(form, { chat: true }); }
  catch (e) { return { code: 2, err: e.message }; }
  // A watcher needs clipboard.ps1, so it runs only on Windows.
  const watcher = platform === "win32";
  const file = pageFileName(name, decider.id);
  const page = buildPage(decider, { mode: "chat", watcher });
  try { forms.checkChatSize(page, decider); }
  catch (e) { return { code: 2, err: e.message }; }
  fs.writeFileSync(path.join(scratchDir, file), page);
  const { log } = watcherFiles(decider.id, tmp);
  if (watcher) startWatcher(["--id", decider.id, "--name", name, "--topic", topic, "--log", log]);
  const out = [
    `DECIDER_INLINE file=${file} id=${decider.id} watcher=${watcher ? "listening" : "none"}`,
    "Put this line in your reply, on a line of its own:",
    `::orca-visual{file="${file}" title="${visualTitle(topic)}"}`,
    watcher
      ? `End your turn after your reply. The developer's answers will arrive in this chat as a message of theirs that starts '[[bloom-decider ${decider.id}]]'.`
      : "No watcher can run on this machine, so the page's Send button puts the answers on the clipboard and the developer will paste them into this chat. End your turn after your reply.",
  ];
  if (watcher) out.push(
    `If the answers reach you any other way (typed or pasted in this chat), or you replace this form with a newer one, run \`node "${path.join(HERE, "claude-decider.mjs")}" --settled ${decider.id}\` so that its watcher stops.`,
    `The watcher's log, for when the answers do not arrive: ${log}`);
  return { code: 0, out };
}

/** A mini-decider as plain words, for the dashboard and the page's title. */
const plainQuestion = markdown => markdown.replace(/\[([^\]]+)\]\([^)\s]+\)/g, "$1").replace(/`|\*\*/g, "");

/**
 * Shows the mini-deciders in `lines` in the chat of `env`: writes a page for each into the chat's
 * scratch folder, puts each in `store` as pending, and starts the watcher. Returns what to print and
 * the exit code. A refusal is { code: 2, err }, which outside an Orca chat, and on a system where no
 * watcher can run, says how to ask instead.
 */
export function showMini({ lines, env, cwd, startWatcher, platform = process.platform, store = miniStore(), now = Date.now() }) {
  if (platform !== "win32" || !inChat(env, false)) return { code: 2, err: "mini-deciders show only in an Orca chat on Windows, and this is not one. Ask with AskUserQuestion, or without that tool in your reply, and wait for the answer. A question that needs background can be a full decider, which works here too." };
  let questions;
  try { questions = forms.prepareMini(lines); }
  catch (e) { return { code: 2, err: e.message }; }
  const { ORCA_USER_DATA_PATH, ORCA_CLI_COMMAND } = withoutOrcaSession(env);
  const out = [`Put ${questions.length === 1 ? "this line" : "each of these lines"} in your reply, on a line of its own:`];
  for (const mini of questions) {
    const file = `${mini.id}.html`, topic = plainQuestion(mini.question);
    fs.writeFileSync(path.join(env.ORCA_CHAT_SCRATCH_DIR, file), forms.buildMiniPage(mini));
    store.add({ id: mini.id, name: "mini-decider", topic, cwd, orcaSession: env.ORCA_AGENT_SESSION_ID, orcaEnv: { ORCA_USER_DATA_PATH, ORCA_CLI_COMMAND }, createdAt: now });
    out.push(`::orca-visual{file="${file}" title="${visualTitle(topic, "")}"}`);
  }
  startWatcher();
  out.push(`End your turn after your reply. Each answer will arrive in this chat as a message of its own that starts '[[bloom-decider <id>]]' (${questions.map(q => q.id).join(", ")}). If the developer answers in words instead, or a question no longer matters, run \`node "${path.join(HERE, "claude-decider.mjs")}" --settled <id>\`.`);
  return { code: 0, out };
}

/**
 * Tells the watcher of the form `id` that the session settled the form: writes the form's settled
 * file and waits for a watcher to take it away, which a watcher does at its next tick. A file that
 * is still there after one and a half ticks has no watcher to take it: it is removed, and that is
 * not an error, but then the watcher's log says why, and what to do about the answers
 * (describeWatcherLog). A watcher that is gone may have left the dashboard service's record of
 * the form behind (watcherFiles, `service`), which keeps the card's row at "Needs your decision";
 * then this asks the service to end that record. A mini-decider that no watcher took is no
 * longer pending in `store` either. Returns what to print.
 */
export async function settle(id, { tmp = os.tmpdir(), pause = ms => new Promise(r => setTimeout(r, ms)), waitMs = TICK_MS * 1.5, isRunning = processRunning, now = Date.now, service = null, fetch = globalThis.fetch } = {}) {
  const { settled, log, service: serviceFile } = watcherFiles(id, tmp);
  fs.mkdirSync(path.dirname(settled), { recursive: true });
  fs.writeFileSync(settled, String(now()));
  for (let waited = 0; waited < waitMs; waited += 250) {
    await pause(250);
    if (!fs.existsSync(settled)) return `DECIDER_SETTLED ${id}: its watcher stopped listening`;
  }
  fs.rmSync(settled, { force: true });
  miniStore(tmp).take(id);
  const { how, then, sending } = describeWatcherLog(fs.existsSync(log) ? fs.readFileSync(log, "utf8") : null, { isRunning, now });
  // A watcher that is still sending ends its own record once Orca answers.
  const record = sending ? "" : await endLeftRecord(serviceFile, { service, fetch, pause });
  return [`DECIDER_SETTLED ${id}: no watcher answered for this form, because ${how}.`, record, then].filter(Boolean).join("\n");
}

/**
 * Ends the dashboard service's record that a gone watcher left in `serviceFile`, if it left one.
 * Returns a sentence about what became of it, or "" when there was none.
 */
async function endLeftRecord(serviceFile, { service, fetch, pause }) {
  let sid = "";
  try { sid = fs.readFileSync(serviceFile, "utf8").trim(); } catch {}
  if (!sid) return "";
  const { origin, key } = service ?? serviceAddress();
  if (!key) return `Its watcher left a record (${sid}) for the dashboard service, but no dashboard service runs on this machine.`;
  const r = await endServiceRecord({ origin, key, sid, delivered: false, fetch, pause });
  if (!recordGone(r)) return `Could not end the record (${sid}) that its watcher left on the dashboard service: ${r.error}.`;
  fs.rmSync(serviceFile, { force: true });
  return r.status === 200
    ? `Ended the record (${sid}) that its watcher left on the dashboard service, so the dashboard no longer shows it.`
    : `The dashboard service no longer had the record (${sid}) that its watcher left.`;
}

/** Starts `script`, a watcher of this folder, detached from this process and from the session's command, with its environment. */
function startDetached(script, args = []) {
  spawn(process.execPath, [path.join(HERE, script), ...args], {
    detached: true, stdio: "ignore", windowsHide: true, cwd: process.cwd(), env: process.env,
  }).unref();
}

// The decider's icon, a question mark on an orange circle: the tab's icon and the bar's mark. The
// dashboard's is an orange speedometer.
const ICON = "data:image/svg+xml,%3Csvg%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3Cg%20clip-path%3D%22url(%23clip0_4296_95)%22%3E%3Ccircle%20cx%3D%2212.0149%22%20cy%3D%2212%22%20r%3D%2211.9851%22%20fill%3D%22%23D97757%22%2F%3E%3Cpath%20d%3D%22M13.5229%2016.5915H10.2918C10.2834%2016.1271%2010.2791%2015.8442%2010.2791%2015.7429C10.2791%2014.6958%2010.4523%2013.8345%2010.7986%2013.159C11.145%2012.4834%2011.8377%2011.7235%2012.8767%2010.8791C13.9157%2010.0346%2014.5366%209.48156%2014.7393%209.21979C15.0519%208.80603%2015.2082%208.35005%2015.2082%207.85185C15.2082%207.15943%2014.9294%206.56834%2014.3719%206.07859C13.8228%205.58038%2013.0794%205.33128%2012.1418%205.33128C11.2379%205.33128%2010.4819%205.58883%209.87366%206.10392C9.26545%206.61901%208.84731%207.40431%208.61923%208.45982L5.3501%208.05451C5.44302%206.54301%206.08502%205.25951%207.2761%204.204C8.47562%203.14848%2010.0468%202.62073%2011.9897%202.62073C14.034%202.62073%2015.6601%203.15693%2016.8681%204.22933C18.0761%205.29328%2018.68%206.53457%2018.68%207.95318C18.68%208.73848%2018.4562%209.48156%2018.0085%2010.1824C17.5692%2010.8833%2016.6231%2011.8375%2015.1702%2013.045C14.4183%2013.6698%2013.9495%2014.1723%2013.7637%2014.5522C13.5863%2014.9322%2013.506%2015.612%2013.5229%2016.5915ZM10.2918%2021.3793V17.8201H13.8524V21.3793H10.2918Z%22%20fill%3D%22%23FBF9F6%22%2F%3E%3C%2Fg%3E%3Cdefs%3E%3CclipPath%20id%3D%22clip0_4296_95%22%3E%3Crect%20width%3D%2224%22%20height%3D%2224%22%20fill%3D%22white%22%2F%3E%3C%2FclipPath%3E%3C%2Fdefs%3E%3C%2Fsvg%3E";
const PLEX = `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@600&family=IBM+Plex+Mono&display=swap">`;

// A bar at the top of every served form saying which tool it came from and what the session is
// working on (its branch, or --topic); the skill's tag sits at its far right. Inline styles, so the
// form's own CSS can't hide it and the form needs nothing to show it. Its content row is as wide
// as a decider form's column. Its charcoal is the ink of the icon and of a served form's palette
// (form.html). The dashboard's board.html carries the same bar on its own dark page, with its own
// mark.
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
 * A served page: the page that build-form.mjs made, with the bar, the favicon, the title (the
 * topic first, so that a row of decider tabs can be told apart) and the address that its Send
 * button posts to.
 */
export function servedPage(page, topic, endpoint) {
  const inject = `<title>${escapeHtml(topic)} · Decider</title><script>window.DECIDER_ENDPOINT=${JSON.stringify(endpoint)};</script>${PLEX}<link rel="icon" href="${ICON}">`;
  return page.replace(/<title>[\s\S]*?<\/title>/i, "").replace(/<head[^>]*>/i, m => m + inject).replace(/<body[^>]*>/i, m => m + servedBy(topic));
}

/**
 * Starts the orca CLI `cli` with `args`. The CLI is an executable (orca.exe), which runs without a
 * shell, so a path with spaces needs no quoting. A development build's CLI is a .cmd file, and on
 * Windows a bare `orca` may find one on PATH; only a shell runs those, so then the path is quoted
 * and `args` may hold only letters, digits, "-" and "_". It runs from the home folder, because
 * Windows looks for a program in the current folder before PATH.
 */
export function spawnOrca(cli, args, platform = process.platform) {
  const options = { cwd: os.homedir(), windowsHide: true };
  const needsShell = /\.(cmd|bat)$/i.test(cli) || (platform === "win32" && !/\.exe$/i.test(cli) && !/[\\/]/.test(cli));
  if (!needsShell) return spawn(cli, args, options);
  if (args.some(a => !/^[\w-]+$/.test(a))) throw new Error("spawnOrca: an argument for a .cmd CLI holds a character that a shell could act on");
  // A single command string avoids Node's warning about passing an args array with shell: true.
  return spawn([`"${cli}"`, ...args].join(" "), { ...options, shell: true });
}

/**
 * Opens `url` in the default browser with `opener`, a command and its arguments. Returns the
 * opener's process. An opener that cannot start (xdg-open on a Linux without it) prints why on
 * stderr and leaves this process running, since it waits for the answers.
 */
export function openUrl(url, opener = process.platform === "win32" ? ["cmd", ["/c", "start", "", url]]
  : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]]) {
  const child = spawn(opener[0], opener[1], { stdio: "ignore", detached: true });
  child.on("error", e => console.error(`Could not open ${url} in a browser (${e.message}); open it by hand.`)).unref();
  return child;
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
  // The handle was checked above, so it is safe in a shell's command line.
  const child = spawnOrca(cli, ["terminal", "switch", "--terminal", handle, "--json"]);
  child.stdout.on("data", d => { out += d; });
  child.stderr.on("data", d => { out += d; });
  child.on("error", e => finish("ORCA_FOCUS failed: " + e.message));
  child.on("close", code => finish("ORCA_FOCUS exit " + code + ": " + out.trim().replace(/\s+/g, " ").slice(0, 300)));
  setTimeout(() => { child.kill(); finish("ORCA_FOCUS timed out"); }, 5000).unref();
}

/**
 * Whether a request's Host header names this machine's server on `port`. A web page whose name
 * someone points at 127.0.0.1 (DNS rebinding) sends its own name as the host, so refusing other
 * hosts keeps such a page from reading the form and posting answers.
 */
export function isOwnHost(host, port) {
  return host === `127.0.0.1:${port}` || host === `localhost:${port}`;
}

/** Serves `page` in the browser through the dashboard service or by itself, waits for the answers and prints them. */
async function serve({ page, name, topic, noOpen, timeoutMin }) {
  // The token keeps other web pages from posting to this port.
  const endpoint = "/answers/" + crypto.randomBytes(16).toString("hex");
  const html = servedPage(page, topic, endpoint);

  // Prints the answers for the session that waits on this process, and exits.
  const deliver = body => focusOrcaTab(focusNote => {
    process.stdout.write(focusNote + "\n=== DECIDER ANSWERS (" + name + ") ===\n" + body + "\n=== END DECIDER ANSWERS ===\n", () => process.exit(0));
  });
  const openInBrowser = url => { if (!noOpen) openUrl(url); };

  setTimeout(() => {
    console.log("DECIDER_TIMEOUT no answers after " + timeoutMin + " minutes");
    process.exit(3);
  }, timeoutMin * 60 * 1000).unref();

  // The dashboard service, when one runs: it takes the page and this process asks it for the
  // answers, each request waiting up to 50 seconds. Returns false when no service took the page.
  async function throughService() {
    const { origin: service, key } = serviceAddress();
    if (!key) return false;
    const headers = serviceHeaders(key);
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
      if (!isOwnHost(req.headers.host, server.address().port)) { res.writeHead(403); res.end(); return; }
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
  if (o.settled) { console.log(await settle(o.settled)); process.exit(0); }
  if (o.mini) {
    const r = showMini({ lines: fs.readFileSync(0, "utf8").replace(/^\uFEFF/, ""), env: process.env, cwd: process.cwd(), startWatcher: () => startDetached("mini-watcher.mjs") });
    if (r.err) console.error(r.err);
    else console.log(r.out.join("\n"));
    process.exit(r.code);
  }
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
  let form;
  try { form = JSON.parse(fs.readFileSync(o.formPath, "utf8")); }
  catch (e) { console.error(`could not read the form's JSON from ${o.formPath}: ${e.message}`); process.exit(2); }
  try { form = forms.readFiles(form, path.dirname(path.resolve(o.formPath))); }
  catch (e) { console.error(e.message); process.exit(2); }

  if (inChat(process.env, o.browser)) {
    const r = showInChat({ form, name: o.name, topic, scratchDir: process.env.ORCA_CHAT_SCRATCH_DIR, startWatcher: args => startDetached("watcher.mjs", args) });
    if (r.err) console.error(r.err);
    else console.log(r.out.join("\n"));
    process.exit(r.code);
  }

  let decider;
  try { decider = forms.prepare(form); }
  catch (e) { console.error(e.message); process.exit(2); }
  await serve({ page: forms.buildPage(decider, { mode: "served" }), name: o.name, topic, noOpen: o.noOpen, timeoutMin: o.timeoutMin });
}
