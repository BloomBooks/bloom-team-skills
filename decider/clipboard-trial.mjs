// The test of clipboard.ps1 on a clipboard of its own: watcher.test.mjs starts it through
// private-clipboard.ps1.
//
//   node clipboard-trial.mjs <empty folder> <result.json>
//
// It writes {} when all is well, and { error } otherwise.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { startClipboardReader } from "./watcher.mjs";
import { blockStart, BLOCK_END } from "./decider-format.mjs";

const resultFile = process.argv[3];
const finish = result => { for (const c of children) c.kill(); fs.writeFileSync(resultFile, JSON.stringify(result)); process.exit(0); };
process.on("uncaughtException", e => finish({ error: String(e.stack) }));

const block = id => `${blockStart(id)}\nDecisions from a decider form\n\n1. Which?\nPicked: This one\n\n${BLOCK_END}`;
// Windows PowerShell 5.1 reads and writes its console in the OEM code page, so text crosses as base64.
const forms = "Add-Type -AssemblyName System.Windows.Forms; $c = [System.Windows.Forms.Clipboard]; ";
const ps = (command, input) => execFileSync("powershell.exe", ["-NoProfile", "-Command", forms + command], { encoding: "utf8", windowsHide: true, input });
const b64 = t => Buffer.from(t, "utf8").toString("base64");
const getText = () => ps("if ($c::ContainsText()) { [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($c::GetText())) } else { 'NONE' }").trim();
const text = () => { const t = getText(); return t === "NONE" ? null : Buffer.from(t, "base64").toString("utf8").replace(/\r\n/g, "\n"); };
const isMarked = () => ps("$c::ContainsData('ExcludeClipboardContentFromMonitorProcessing')").trim() === "True";
// Puts text on the clipboard; `marked` adds the format that password managers add.
const setClip = (t, marked = false) => ps("$t = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())); " +
  "$d = New-Object System.Windows.Forms.DataObject; $d.SetText($t); " +
  (marked ? "$d.SetData('ExcludeClipboardContentFromMonitorProcessing', (New-Object IO.MemoryStream (,[byte[]](0,0,0,0)))); " : "") +
  "$c::SetDataObject($d, $true)", b64(t));
// A picture of `w` by `h` pixels with one red pixel at (5, 7), and what the clipboard's picture
// reads back as: "<width>x<height> <red>,<green>,<blue> of (5, 7)", or "" when it holds none.
const setPicture = (w = 37, h = 23) => ps(`Add-Type -AssemblyName System.Drawing; $b = New-Object System.Drawing.Bitmap ${w}, ${h}; $b.SetPixel(5, 7, [System.Drawing.Color]::FromArgb(255, 0, 0)); $c::SetImage($b)`);
const picture = () => ps("if ($c::ContainsImage()) { $i = $c::GetImage(); $p = $i.GetPixel(5, 7); '' + $i.Width + 'x' + $i.Height + ' ' + $p.R + ',' + $p.G + ',' + $p.B }").trim();
// A list of files (two that exist), and the list that the clipboard holds.
const fileList = ["clipboard.ps1", "watcher.mjs"].map(f => path.join(import.meta.dirname, f));
const setFiles = () => ps("$s = New-Object System.Collections.Specialized.StringCollection; " + fileList.map(f => `[void]$s.Add('${f}'); `).join("") + "$c::SetFileDropList($s)");
const files = () => ps("if ($c::ContainsFileDropList()) { $c::GetFileDropList() -join '|' }").trim().split("|").filter(Boolean);
const wait = ms => new Promise(r => setTimeout(r, ms));
const id = "trial-7f3a";

// Starts clipboard.ps1. `answers()` resolves with the last text that it reported, once there is one,
// and `end(word)` gives it that word about the text, closes its stdin and resolves with its exit code.
// `log` holds its errors.
const children = [];
async function reader(parentPid = process.pid) {
  const texts = [], log = [];
  let ready;
  const isReady = new Promise(r => { ready = r; });
  const { child, reply } = startClipboardReader({ parentPid, onAnswers: (text, n) => texts.push([text, n]), onEnd() {}, log: line => (/is watching/.test(line) ? ready() : log.push(line)) });
  children.push(child);
  const exited = new Promise(r => child.on("close", r));
  await isReady;
  const answers = async () => {
    for (let i = 0; i < 40 && !texts.length; i++) await wait(150);
    return texts.at(-1)?.[0].replace(/\r\n/g, "\n") ?? null;
  };
  return { texts, log, answers, reply, end: async word => { await reply(`${word} ${texts.at(-1)[1]}`); child.stdin.end(); return exited; } };
}

// An earlier trial may have left something, since every trial's clipboard is the same one.
ps("$c::Clear()");

// restore: the earlier text comes back.
let r = await reader();
setClip("the text from before");
await wait(500);
const wrapped = "copied before it\n" + block(id) + "\ncopied after it";
setClip(wrapped);
assert.equal(await r.answers(), wrapped);
await wait(600);
assert.equal(r.texts.length, 1);
assert.equal(text(), wrapped, "the block stays until the watcher answers");
assert.equal(await r.end("restore"), 0);
assert.equal(text(), "the text from before");
assert.deepEqual(r.log, []);

// keep: the block stays.
r = await reader();
setClip(block(id));
assert.equal(await r.answers(), block(id));
assert.equal(await r.end("keep"), 0);
assert.equal(text(), block(id));

// restore after a newer copy: the newer content stays.
r = await reader();
setClip("older text");
await wait(500);
setClip(block(id));
await wait(500);
assert.equal(await r.answers(), block(id));
setClip("a newer copy");
await wait(500);
assert.equal(await r.end("restore"), 0);
assert.equal(text(), "a newer copy");

// Marked content: never reported, never put back; restore clears the clipboard.
r = await reader();
setClip("hunter2 " + block(id), true);
await wait(1000);
assert.deepEqual(r.texts, [], "marked content is not read");
setClip(block(id));
assert.equal(await r.answers(), block(id));
assert.equal(await r.end("restore"), 0);
assert.equal(text(), null, "the clipboard is cleared");
assert.equal(isMarked(), false);
assert.deepEqual(r.log, []);

// A block that is on the clipboard already when the script starts is reported; restore leaves
// the clipboard empty, since nothing was there before it.
setClip(block(id));
r = await reader();
assert.equal(await r.answers(), block(id));
assert.equal(await r.end("restore"), 0);
assert.equal(text(), null);
assert.equal(picture(), "");

// A picture on the clipboard before the block is there again after restore, put back from its
// device-independent bitmap: Windows Forms reads it back as a picture of the same size, with
// the red pixel where it was. One of more than 16 MB (2600 by 2600 pixels) is not kept.
for (const [size, after] of [[[], "37x23 255,0,0"], [[2600, 2600], ""]]) {
  setPicture(...size);
  assert.match(picture(), / 255,0,0$/);
  r = await reader();
  setClip(block(id));
  assert.equal(await r.answers(), block(id));
  assert.equal(await r.end("restore"), 0);
  assert.equal(picture(), after);
  assert.equal(text(), null);
}

// A list of files comes back too. -ParentPid 0 watches no process and still reports the answers.
setFiles();
r = await reader(0);
setClip(block(id));
assert.equal(await r.answers(), block(id));
assert.equal(await r.end("restore"), 0);
assert.deepEqual(files(), fileList);
assert.deepEqual(r.log, []);

// A parent that is gone already: it exits at once, and never says that it is watching.
const gone = spawnSync(process.execPath, ["-e", "0"]);
assert.equal(await Promise.race([reader(gone.pid).then(() => "it is watching"), ...children.slice(-1).map(c => new Promise(r => c.on("close", r)))]), 0);
finish({});
