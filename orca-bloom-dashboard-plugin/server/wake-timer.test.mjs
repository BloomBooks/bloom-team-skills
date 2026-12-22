import test from "node:test";
import assert from "node:assert/strict";
import { signatureOf, wakeTaskIsCurrent } from "./wake-timer.mjs";

// The parts of `schtasks /query /tn <task> /xml` that matter here.
const xml = ({ description = "", enabled = null } = {}) => `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>${description}</Description></RegistrationInfo>
  <Settings>${enabled === null ? "" : `<Enabled>${enabled}</Enabled>`}<WakeToRun>true</WakeToRun></Settings>
</Task>`;

const args = ["-Task", "Bloom Greenhouse worker wake", "-Days", "1,2", "-Start", "17:30"];
const signature = signatureOf(args);

test("a change to the timer's arguments changes its signature", () => {
  assert.equal(signatureOf([...args]), signature);
  assert.notEqual(signatureOf(["-Task", "Bloom Greenhouse worker wake", "-Days", "1,2", "-Start", "18:00"]), signature);
});

test("the wake task is current only when Task Scheduler has it, as the service set it, and enabled", () => {
  assert.equal(wakeTaskIsCurrent(xml({ description: "Set by the Bloom dashboard service. " + signature }), signature), true);
  assert.equal(wakeTaskIsCurrent(xml({ description: "Set by the Bloom dashboard service. " + signature, enabled: true }), signature), true);
  // Deleted by hand.
  assert.equal(wakeTaskIsCurrent(null, signature), false);
  // Disabled by hand.
  assert.equal(wakeTaskIsCurrent(xml({ description: signature, enabled: false }), signature), false);
  // Set for other settings, or changed by hand in a way that rewrote its description.
  assert.equal(wakeTaskIsCurrent(xml({ description: signatureOf(["-Start", "18:00"]) }), signature), false);
  assert.equal(wakeTaskIsCurrent(xml({ description: "Wakes the machine" }), signature), false);
});

test("with no timer wanted, the wake task is current only when there is none", () => {
  assert.equal(wakeTaskIsCurrent(null, null), true);
  assert.equal(wakeTaskIsCurrent(xml({ description: signature }), null), false);
});
