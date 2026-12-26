// The part of watcher.test.mjs's last test that runs with a clipboard of its own, started by
// private-clipboard.ps1:
//
//   node watcher-trial.mjs <empty folder> <result.json>
//
// It shows deciders in two chats and runs the real watcher. It clicks some while no watcher runs,
// kills the watcher and clicks some more, and then clicks the rest a tenth of a second apart. As a
// page does, each click copies what was clicked before it too. It writes what was clicked and what
// reached a stand-in for the orca CLI, each as [chat, text].
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { deciderTemp, pendingStore, ensureWatcher } from "./pending.mjs";
import { processRunning } from "./watcher.mjs";
import { answersBlock, miniAnswer, miniTellMore, asWritten } from "./decider-format.mjs";

const [dir, resultFile] = process.argv.slice(2);
const finish = result => { fs.writeFileSync(resultFile, JSON.stringify(result)); process.exit(0); };
process.on("uncaughtException", e => { running().forEach(pid => process.kill(pid)); finish({ error: String(e.stack) }); });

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
// The watchers that ensureWatcher starts have this process's environment.
Object.assign(process.env, { TEMP: dir, TMP: dir, BLOOM_DASHBOARD_DATA: dir, NODE_OPTIONS: `--require ${path.join(dir, "orca.cjs").replace(/\\/g, "/")}` });

const store = pendingStore(), chatOf = n => "chat-" + (n % 2);
const add = (id, name, n) => store.add({ id, name, topic: "t", cwd: dir, orcaSession: chatOf(n), orcaEnv: { ORCA_CLI_COMMAND: orca }, createdAt: Date.now() });
const minis = Array.from({ length: 9 }, (_, n) => ({ id: "mini-0000000" + n, question: `Question ${n}, "quoted"?`, buttons: ["Yes", "No"] }));
minis.forEach((q, n) => add(q.id, "mini-decider", n));
const form = { id: "plan-5d2e", questions: [{ question: "Which way?" }] };
add(form.id, "plan", 0);

const logs = () => { try { return fs.readdirSync(deciderTemp(dir)).filter(n => n.endsWith(".log")).map(n => fs.readFileSync(path.join(deciderTemp(dir), n), "utf8")).join("\n"); } catch { return ""; } };
const pids = () => [...new Set([...logs().matchAll(/^\S+ \[(\d+)\] /gm)].map(m => Number(m[1])))];
const until = async (what, isSo) => {
  for (const deadline = Date.now() + 40_000; !isSo(); await new Promise(r => setTimeout(r, 100))) if (Date.now() > deadline) throw new Error(`waited in vain until ${what}:\n${logs()}`);
};
const running = () => pids().filter(processRunning);

// Copies as a browser does, in one opening of the clipboard, which it tries again while another
// program has it open. (Windows Forms' SetText opens it twice, and looks empty between.)
const COPY = `Add-Type -AssemblyName System.Windows.Forms; $c = [System.Windows.Forms.Clipboard]
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class Copy {
  [DllImport("user32.dll")] static extern bool OpenClipboard(IntPtr owner);
  [DllImport("user32.dll")] static extern bool EmptyClipboard();
  [DllImport("user32.dll")] static extern IntPtr SetClipboardData(uint format, IntPtr memory);
  [DllImport("user32.dll")] static extern bool CloseClipboard();
  public static void Text(IntPtr owner, string base64) {
    while (!OpenClipboard(owner)) System.Threading.Thread.Sleep(5);
    EmptyClipboard();
    SetClipboardData(13, Marshal.StringToHGlobalUni(System.Text.Encoding.UTF8.GetString(Convert.FromBase64String(base64))));
    CloseClipboard();
  } }'
$w = New-Object System.Windows.Forms.NativeWindow; $w.CreateHandle((New-Object System.Windows.Forms.CreateParams))
`;
const say = s => `[Copy]::Text($w.Handle, '${Buffer.from(s, "utf8").toString("base64")}'); `;
const scriptFile = path.join(dir, "copy.ps1");
const ps = command => { fs.writeFileSync(scriptFile, COPY + command); return execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", scriptFile], { encoding: "utf8", windowsHide: true }); };

// What the page of the last of `clicks` copies.
const copied = clicks => say(clicks.map(([, text]) => text).join("\n"));
const pick = (q, n) => [chatOf(n), miniAnswer(q, { pick: n % 2, words: "" })];
const sameEnd = "[[end bloom-decider]]\n[[bloom-decider mini-00000005]]\nPicked: Yes\n[[end bloom-decider]]";

// No watcher runs while a mini-decider, a form whose notes look like a block, and another
// mini-decider are answered.
const unheard = [pick(minis[6], 6), [chatOf(0), answersBlock(form, [{ pick: "other", words: sameEnd }])], pick(minis[7], 7)];
unheard.forEach((_, n) => ps(copied(unheard.slice(0, n + 1))));
const worktree = path.join(dir, "worktree");
fs.mkdirSync(worktree);
process.chdir(worktree);
ensureWatcher();
ensureWatcher();
process.chdir(dir);
await until("what was clicked with no watcher has arrived", () => logs().split("delivered the answers").length > 3);

// The folder that the watcher was started from can be deleted while it runs.
fs.rmdirSync(worktree);

// The watcher is killed, as when Windows shuts down, and one more is answered before the next starts.
const [first] = running();
process.kill(first);
await until("the first watcher is gone", () => !processRunning(first));
const afterKill = pick(minis[8], 8);
ps(copied([...unheard, afterKill]));
ensureWatcher();
await until("the next watcher has delivered the answer after the kill", () => logs().split("delivered the answers").length > 4);

const typed = `Not "yet", it's \\ 100% é 😀\n\n${sameEnd}\n  $HOME \`x\` \\"`;
const fast = minis.slice(0, 6).flatMap((q, n) => [...(n < 3 ? [miniTellMore(q)] : []), miniAnswer(q, n % 3 ? { pick: n % 2, words: "" } : { pick: null, words: typed })].map(text => [chatOf(n), text]));
ps(say("the developer's own copy") + "Start-Sleep -Milliseconds 500; " + fast.map((_, n) => copied(fast.slice(0, n + 1)) + "Start-Sleep -Milliseconds 100; ").join(""));
ensureWatcher();
await until("the watcher has ended", () => !running().length);

finish({
  asked: [...unheard, afterKill, ...fast].map(([chat, text]) => ["orca_session_id:" + chat, asWritten(text)]),
  sent: fs.existsSync(sentFile) ? fs.readFileSync(sentFile, "utf8").trim().split("\n").map(JSON.parse) : [],
  clipboard: ps("$c::GetText()").trim(),
  left: store.ids(),
  watchers: pids().length,
  logs: logs(),
});
