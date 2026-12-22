import test from "node:test";
import assert from "node:assert/strict";
import { signatureOf, contentOf, wakeTaskIsCurrent } from "./wake-timer.mjs";

// The parts of `schtasks /query /tn <task> /xml` that matter here.
const xml = ({ description = "Set by the Bloom dashboard service.", enabled = null, start = "17:30", wakeToRun = true, command = "conhost.exe" } = {}) => `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>${description}</Description></RegistrationInfo>
  <Settings>${enabled === null ? "" : `<Enabled>${enabled}</Enabled>`}<WakeToRun>${wakeToRun}</WakeToRun></Settings>
  <Triggers><CalendarTrigger><StartBoundary>2026-12-22T${start}:00</StartBoundary></CalendarTrigger></Triggers>
  <Actions Context="Author"><Exec><Command>${command}</Command></Exec></Actions>
</Task>`;

const args = ["-Task", "Bloom Greenhouse worker wake", "-Days", "1,2", "-Start", "17:30"];
const signature = signatureOf(args);
// What the service keeps after it sets the task.
const record = { signature, content: contentOf(xml()) };

test("a change to the timer's arguments changes its signature", () => {
  assert.equal(signatureOf([...args]), signature);
  assert.notEqual(signatureOf(["-Task", "Bloom Greenhouse worker wake", "-Days", "1,2", "-Start", "18:00"]), signature);
});

test("the wake task is current only when Task Scheduler has it as the service set it, for these settings", () => {
  assert.equal(wakeTaskIsCurrent(xml(), record, signature), true);
  // Only its description changed by hand.
  assert.equal(wakeTaskIsCurrent(xml({ description: "Wakes the machine" }), record, signature), true);
  // Deleted by hand.
  assert.equal(wakeTaskIsCurrent(null, record, signature), false);
  // Disabled by hand.
  assert.equal(wakeTaskIsCurrent(xml({ enabled: false }), record, signature), false);
  // Its trigger, its settings or its action changed by hand.
  assert.equal(wakeTaskIsCurrent(xml({ start: "19:00" }), record, signature), false);
  assert.equal(wakeTaskIsCurrent(xml({ wakeToRun: false }), record, signature), false);
  assert.equal(wakeTaskIsCurrent(xml({ command: "notepad.exe" }), record, signature), false);
  // Set for other settings, or before the service kept a record of it.
  assert.equal(wakeTaskIsCurrent(xml(), record, signatureOf(["-Start", "18:00"])), false);
  assert.equal(wakeTaskIsCurrent(xml(), null, signature), false);
});

test("with no timer wanted, the wake task is current only when there is none", () => {
  assert.equal(wakeTaskIsCurrent(null, null, null), true);
  assert.equal(wakeTaskIsCurrent(xml(), record, null), false);
});
