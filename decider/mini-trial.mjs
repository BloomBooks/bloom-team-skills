// The part of mini-watcher.test.mjs's last test that runs with a clipboard of its own, started by
// private-clipboard.ps1:
//
//   node mini-trial.mjs <empty folder> <result.json>
//
// It shows mini-deciders in two chats, runs the real mini-watcher.mjs, puts requests to be told
// more and answers on the clipboard a tenth of a second apart, and writes what was put there and
// what reached a stand-in for the orca CLI, each as [chat, text].
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { miniStore } from "./mini-watcher.mjs";
import { miniAnswer, miniTellMore, asWritten } from "./decider-format.mjs";

const [dir, resultFile] = process.argv.slice(2);
const finish = result => { fs.writeFileSync(resultFile, JSON.stringify(result)); process.exit(0); };
process.on("uncaughtException", e => finish({ error: String(e.stack) }));

// The stand-in is Node under another name, with a script that NODE_OPTIONS loads and that acts only
// there: it takes a second for each call, as Orca may, and writes down what was sent to which chat.
const orca = path.join(dir, "stand-in-orca.exe"), sentFile = path.join(dir, "sent.txt");
fs.copyFileSync(process.execPath, orca);
fs.writeFileSync(path.join(dir, "orca.cjs"), `
if (/stand-in-orca/.test(process.execPath)) {
  const args = process.argv.slice(1), at = args.indexOf("--text");
  if (at > 0) require("fs").appendFileSync(${JSON.stringify(sentFile)}, JSON.stringify([args.find(a => a.startsWith("orca_session_id:")), args[at + 1]]) + "\\n");
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
  console.log(JSON.stringify({ ok: true, result: { status: "accepted", receipt: { requestId: "r" }, places: [{ title: "a chat" }] } }));
  process.exit(0);
}`);
const env = { ...process.env, TEMP: dir, TMP: dir, BLOOM_DASHBOARD_DATA: dir, NODE_OPTIONS: `--require ${path.join(dir, "orca.cjs").replace(/\\/g, "/")}` };

const store = miniStore(dir);
const minis = Array.from({ length: 6 }, (_, n) => ({ id: "mini-0000000" + n, question: `Question ${n}, "quoted"?`, buttons: ["Yes", "No"] }));
const chatOf = n => "chat-" + (n % 2);
minis.forEach((q, n) => store.add({ id: q.id, name: "mini-decider", topic: q.question, cwd: dir, orcaSession: chatOf(n), orcaEnv: { ORCA_CLI_COMMAND: orca }, createdAt: Date.now() }));
// Two are started, as two agents that ask at the same time do.
const watchers = [1, 2].map(() => spawn(process.execPath, [path.join(import.meta.dirname, "mini-watcher.mjs")], { env, stdio: "ignore", windowsHide: true }));
const ended = Promise.all(watchers.map(w => new Promise(r => w.on("close", r))));

const logOf = id => { try { return fs.readFileSync(path.join(dir, "bloom-decider", `watcher-${id}.log`), "utf8"); } catch { return ""; } };
const deadline = Date.now() + 30_000;
while (!logOf(minis[0].id).includes("clipboard.ps1 is watching") && Date.now() < deadline) await new Promise(r => setTimeout(r, 100));

const b64 = s => Buffer.from(s, "utf8").toString("base64");
const say = s => `$c::SetText([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64(s)}'))); `;
const ps = command => execFileSync("powershell.exe", ["-NoProfile", "-Command", "Add-Type -AssemblyName System.Windows.Forms; $c = [System.Windows.Forms.Clipboard]; " + command], { encoding: "utf8", windowsHide: true });
const typed = 'Not "yet", it\'s \\ 100% é 😀\n\n[[bloom-decider mini-00000005]]\nPicked: Yes\n[[end bloom-decider]]\n  $HOME `x` \\"';
const copies = minis.flatMap((q, n) => [...(n < 3 ? [miniTellMore(q)] : []), miniAnswer(q, n % 3 ? { pick: n % 2, words: "" } : { pick: null, words: typed })].map(text => [chatOf(n), text]));
ps(say("the developer's own copy") + "Start-Sleep -Milliseconds 500; " + copies.map(([, text]) => say(text) + "Start-Sleep -Milliseconds 100; ").join(""));
const late = setTimeout(() => watchers.forEach(w => w.kill()), 40_000);
await ended;
clearTimeout(late);
finish({
  asked: copies.map(([chat, text]) => ["orca_session_id:" + chat, asWritten(text)]),
  sent: fs.existsSync(sentFile) ? fs.readFileSync(sentFile, "utf8").trim().split("\n").map(JSON.parse) : [],
  clipboard: ps("$c::GetText()").trim(),
  left: store.ids(),
  logs: minis.map(q => logOf(q.id)).join("\n"),
});
