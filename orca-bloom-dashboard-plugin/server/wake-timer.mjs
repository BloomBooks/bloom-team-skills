// Waking the machine for the Greenhouse worker's hours, and keeping it awake while the worker works.
// greenhouse-worker.mjs decides when (wakeSchedule and keepAwakeReason in greenhouse-worker-plan.mjs);
// this does it on Windows.
//
// While "Wake it when these hours begin" is on, a task of the developer's in Task Scheduler, with
// "Wake the computer to run this task", runs on wakeSchedule(): at the start of the worker's hours on
// each of its days, and every two hours while they run. Windows keeps such a timer while the machine
// sleeps, in Modern Standby (S0 low-power idle) as in S3, and runs it whether or not the service is
// running; a task of the developer's own needs no administrator. The task holds the machine awake
// for WAKE_HOLD_S (keep-awake.ps1), long enough for the service's ticks to read the Greenhouse and
// start a session; while a session is at work or starting, the service holds it awake itself
// (holdAwake). wake-timer.ps1 sets and removes the task.
import path from "node:path";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import crypto from "node:crypto";
import { serviceDir, dataFile, readJsonFile, writeJsonFile, log, TRIAL } from "./env.mjs";
import { wakeSchedule, nextWake, wakeTimerSetting } from "./greenhouse-worker-plan.mjs";

const execFileP = promisify(execFile);
const WAKE_TASK = "Bloom Greenhouse worker wake";
const WAKE_HOLD_S = 600;
const powershell = (script, args) => ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(serviceDir, script), ...args];
// Each attempt to set the timer is a PowerShell, so one that failed is tried again only after this
// long, or when the settings change.
const WAKE_RETRY_MS = 15 * 60_000;
// Task Scheduler is read back this often, or at once when the settings change, so that a task that
// someone deleted, disabled or changed by hand is set again.
const WAKE_CHECK_MS = 15 * 60_000;
// The power plan's "Allow wake timers" is read again when it was read longer ago than this.
const WAKE_SETTING_MS = 15 * 60_000;
// Whether this service can set the wake timer and hold the machine awake at all.
const ACTIVE = !TRIAL && process.platform === "win32";
// The task that the service last set, kept in this file so that it outlives a restart (see wakeTaskIsCurrent).
const WAKE_RECORD = "wake-timer.json";
// That record (null for no task), and when the service last read the task back; why the last attempt
// to set the task failed and when; and "Allow wake timers" ({ ac, dc } from wakeTimerSetting(), null
// when unknown) and when it was read.
const wake = { record: ACTIVE ? readJsonFile(dataFile(WAKE_RECORD), null) : null, checkedAt: 0, error: "", failedAt: 0, setting: null, settingAt: 0 };

const hash = text => crypto.createHash("sha256").update(text).digest("hex").slice(0, 16);
/** A hash of wake-timer.ps1's arguments `args`, which stand for the task that they set. */
export const signatureOf = args => hash(args.join("\n"));
/** A hash of the triggers, actions, settings and account of the task's XML: what it runs, when, as
 * whom, and whether it is enabled. A change to any of them in Task Scheduler changes this. */
export const contentOf = xml => hash((xml.match(/<(Triggers|Actions|Settings|Principals)\b[\s\S]*?<\/\1>/g) || []).join("\n"));
/** Whether the task's XML (`schtasks /query /xml`, null when there is no task) is the task that the
 * arguments with `signature` set, as the service found it right after it set it (`record`, from
 * the last set: { signature, content }); with a null `signature`, whether there is no task. */
export function wakeTaskIsCurrent(xml, record, signature) {
  if (!signature) return !xml;
  return !!xml && record?.signature === signature && record.content === contentOf(xml);
}
/** The wake task as Task Scheduler holds it, in XML, or null when there is none. */
const taskXml = () => execFileP("schtasks", ["/query", "/tn", WAKE_TASK, "/xml"], { windowsHide: true, timeout: 20_000 }).then(r => r.stdout, () => null);

/** Reads "Allow wake timers" from the power plan when it was read longer ago than WAKE_SETTING_MS,
 * and logs when it keeps Windows from waking the machine on AC power. */
async function readWakeSetting() {
  if (Date.now() - wake.settingAt < WAKE_SETTING_MS) return;
  wake.settingAt = Date.now();
  let setting = null;
  try { setting = wakeTimerSetting((await execFileP("powercfg", ["/q", "SCHEME_CURRENT", "SUB_SLEEP", "RTCWAKE"], { windowsHide: true, timeout: 20_000 })).stdout); }
  catch (error) { log("greenhouse worker: could not read Allow wake timers: " + String(error.message).split("\n")[0]); }
  if (setting && setting.ac !== "on" && setting.ac !== wake.setting?.ac) log(`greenhouse worker: Allow wake timers is "${setting.ac}" on AC power in the power plan, so Windows will not wake the machine for the worker`);
  wake.setting = setting;
}

// Each sync waits for the one before it, so that the last change of the settings is the one that
// Task Scheduler keeps, and a sync that a later one has replaced before it began does nothing.
let syncs = Promise.resolve();
let queued = 0;
// Whether a sync since the last one that ran was forced, so that the one that replaces it is too.
let forced = false;
/** Sets the wake timer to wakeSchedule() for `settings` (null when none are saved), or removes it when
 * there is none, unless Task Scheduler already has it so. Task Scheduler is read back every
 * WAKE_CHECK_MS, and at once with `force` (a change of the settings). After a failure the service
 * tries again only after WAKE_RETRY_MS, or at once with `force`. */
export function syncWakeTimer(settings, { force = false } = {}) {
  if (!ACTIVE) return syncs;
  const n = ++queued;
  forced ||= force;
  return (syncs = syncs.then(() => {
    if (n !== queued) return undefined;
    const f = forced;
    forced = false;
    return sync(settings, f);
  }));
}
async function sync(settings, force) {
  const schedule = settings ? wakeSchedule(settings) : null;
  if (schedule) await readWakeSetting();
  const args = schedule
    ? ["-Task", WAKE_TASK, "-Days", schedule.days.join(","), "-Start", schedule.start, "-RepeatMinutes", String(schedule.repeatMinutes), "-ForMinutes", String(schedule.forMinutes),
      "-KeepAwake", path.join(serviceDir, "keep-awake.ps1"), "-Log", dataFile("service.log"), "-Seconds", String(WAKE_HOLD_S)]
    : ["-Task", WAKE_TASK, "-Remove"];
  const signature = schedule ? signatureOf(args) : null;
  const now = Date.now();
  if (!force && (now - wake.failedAt < WAKE_RETRY_MS || (signature === (wake.record?.signature ?? null) && now - wake.checkedAt < WAKE_CHECK_MS))) return;
  wake.checkedAt = now;
  if (wakeTaskIsCurrent(await taskXml(), wake.record, signature)) return;
  if (schedule && signature === wake.record?.signature) log("greenhouse worker: the wake timer in Task Scheduler was deleted, disabled or changed, so it is set again");
  try {
    await execFileP("powershell.exe", powershell("wake-timer.ps1", args), { windowsHide: true, timeout: 60_000 });
    let record = null;
    if (schedule) {
      const xml = await taskXml();
      if (!xml) throw new Error("Task Scheduler does not have the task after wake-timer.ps1 set it");
      record = { signature, content: contentOf(xml) };
    }
    wake.record = record;
    writeJsonFile(dataFile(WAKE_RECORD), record);
    log(schedule ? `greenhouse worker: the wake timer is set for ${schedule.start} on days ${schedule.days.join(",")}${schedule.repeatMinutes ? `, and every ${schedule.repeatMinutes} minutes for ${schedule.forMinutes} minutes after` : ""}` : "greenhouse worker: the wake timer is removed");
    Object.assign(wake, { error: "", failedAt: 0 });
  } catch (error) {
    const reason = String(error.stderr || error.message).trim().split("\n")[0];
    if (reason !== wake.error) log(`greenhouse worker: could not ${schedule ? "set" : "remove"} the wake timer: ${reason}`);
    Object.assign(wake, { error: reason, failedAt: Date.now() });
  }
}

/** Removes the wake timer, for the dashboard's uninstall, and says how that went. */
export async function removeWakeTimer() {
  await syncWakeTimer(null, { force: true });
  return wake.error ? "could not be removed: " + wake.error : "none is set now";
}

// keep-awake.ps1 while the service holds the machine awake, or null. Closing its standard input ends it.
let awake = null;
// Why the last hold failed, or "" after one that did not, so that the log says each reason once.
let holdError = "";
function holdFailed(why) {
  if (why !== holdError) log("greenhouse worker: could not keep the machine awake: " + why);
  holdError = why;
}
/** Holds the machine awake while there is a `reason` (from keepAwakeReason()), and lets it sleep
 * again once there is none. */
export function holdAwake(reason) {
  if (!ACTIVE) return;
  if (reason && !awake) {
    const child = spawn("powershell.exe", powershell("keep-awake.ps1", ["-Reason", "Bloom Greenhouse worker: a session is at work"]), { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    let stderr = "";
    child.stderr.on("data", d => { stderr += d; });
    // keep-awake.ps1 prints "held" once Windows has the power request.
    child.stdout.once("data", () => { holdError = ""; log(`greenhouse worker: keeping the machine awake (${reason})`); });
    child.on("error", error => holdFailed(error.message));
    child.on("exit", code => {
      if (awake === child) awake = null;
      if (code) holdFailed(stderr.trim().split("\n")[0] || "keep-awake.ps1 exited with " + code);
    });
    awake = child;
  } else if (!reason && awake) {
    awake.stdin.end();
    awake = null;
    log("greenhouse worker: no longer keeping the machine awake");
  }
}

/** What the page says under "Wake it when these hours begin", for `settings`: when the wake timer
 * next wakes the machine (`next`, null for never), why setting it failed (`error`), and "Allow wake
 * timers" on AC power as last read (`wakeTimers`: "on", "off", "important", or null when unknown).
 * `supported` is false where the service cannot wake the machine. */
export function wakeState(settings) {
  if (process.platform !== "win32") return { supported: false };
  return { supported: true, next: nextWake(settings, new Date())?.toISOString() ?? null, error: wake.error, wakeTimers: wake.setting?.ac ?? null };
}
