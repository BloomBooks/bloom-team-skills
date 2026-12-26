import test from "node:test";
import assert from "node:assert/strict";
import { cleanSettings, cleanValues, plan, shutDownReason, hoursBegan, restBegan, restWindow, restNow, supervisorOf, workerShareBeside, workerGate, mayWorkBeforeUsage, workToTake, startDecision, startsInFlight, slept, workerChatIds, nextWake, wakeSchedule, wakeTimerSetting, keepAwakeReason, START_PROMPT, ORCA_CONTINUE_PROMPT, DEFAULTS, VALUE_DEFAULTS } from "./greenhouse-worker-plan.mjs";

// November 2026: the 19th and the 26th are Thursdays. Times are local, as the plan's are.
const at = (day, hour, minute = 0) => new Date(2026, 10, day, hour, minute);
// The work week and the worker's values together, as plan() takes them.
const settings = (workdays, weekShare) => ({ ...cleanSettings(), ...cleanValues({ workdays, weekShare }) });
const everyDay = settings([0, 1, 2, 3, 4, 5, 6], 0.14);
const week = (usage, resetsAt, extra = {}) => ({ usage, weekResetsAt: resetsAt.toISOString(), ...extra });
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);

test("the worker gets its share of the week, whatever the developer has used", () => {
  const p = plan(settings([1, 2, 3, 4, 5], 0.06), week(0.37, at(26, 15)), at(24, 9));
  near(p.weekShare, 0.06);
  near(p.allocatable, 0.06);
  near(p.left, 0.63);
});

test("when less of the week is left than the worker's share, the worker gets what is left", () => {
  const p = plan(everyDay, week(0.95, at(26, 15)), at(25, 22));
  near(p.allocatable, 0.05);
});

test("a fully used week leaves the worker nothing", () => {
  assert.equal(plan(everyDay, week(1, at(26, 15)), at(25, 22)).allocatable, 0);
});

test("a 5-hour period that ends before the next work hours gets the higher ceiling", () => {
  // Thursday 20:00; the period ends at 01:00, and work starts at 8:00.
  const p = plan(everyDay, week(0.3, at(26, 15), { fiveHourUsage: 0.2, fiveHourResetsAt: at(20, 1).toISOString() }), at(19, 20));
  assert.equal(p.inWorkHours, false);
  assert.equal(p.fiveHour.ceiling, VALUE_DEFAULTS.fiveHourCeilingOtherwise);
  near(p.fiveHour.room, 0.7);
});

test("a 5-hour period that reaches into the next work hours gets the lower ceiling", () => {
  // Friday 5:00; the period ends at 10:00, two hours into the workday.
  const p = plan(everyDay, week(0.3, at(26, 15), { fiveHourUsage: 0.2, fiveHourResetsAt: at(20, 10).toISOString() }), at(20, 5));
  assert.equal(p.fiveHour.reachesWorkHours, true);
  assert.equal(p.fiveHour.ceiling, VALUE_DEFAULTS.fiveHourCeilingInWorkHours);
});

test("during work hours the 5-hour period gets the lower ceiling, and none of it is left above the ceiling", () => {
  const p = plan(everyDay, week(0.3, at(26, 15), { fiveHourUsage: 0.6, fiveHourResetsAt: at(20, 14).toISOString() }), at(20, 11));
  assert.equal(p.inWorkHours, true);
  assert.equal(p.fiveHour.ceiling, VALUE_DEFAULTS.fiveHourCeilingInWorkHours);
  assert.equal(p.fiveHour.room, 0);
});

/** Every day from 5:30 to 21:00, with the worker given `start` to `end` every day. */
const withWorker = (start, end, values = {}) => ({
  ...cleanSettings({ workerHours: { days: [0, 1, 2, 3, 4, 5, 6], start, end } }),
  ...cleanValues({ workdays: [0, 1, 2, 3, 4, 5, 6], workStart: "05:30", workEnd: "21:00", weekShare: 0.1, ...values }),
});

test("a 5-hour period that ends inside the worker's hours does not reach into work hours", () => {
  // Work hours end at 21:00, but 18:00 to 21:00 is the worker's; the period ends at 23:30.
  const p = plan(withWorker("18:00", "21:00"), week(0.3, at(26, 15), { fiveHourUsage: 0.1, fiveHourResetsAt: at(19, 23, 30).toISOString() }), at(19, 18, 30));
  assert.equal(p.inWorkHours, false);
  assert.equal(p.fiveHour.reachesWorkHours, false);
  assert.equal(p.fiveHour.ceiling, VALUE_DEFAULTS.fiveHourCeilingOtherwise);
  assert.deepEqual(p.workerHours, { now: true, start: at(19, 18).toISOString(), end: at(19, 21).toISOString() });
});

test("the worker's hours may run past midnight", () => {
  const overnight = withWorker("22:00", "06:00", { workStart: "08:00" });
  assert.deepEqual(plan(overnight, week(0.3, at(26, 15)), at(20, 2)).workerHours, { now: true, start: at(19, 22).toISOString(), end: at(20, 6).toISOString() });
  assert.deepEqual(plan(overnight, week(0.3, at(26, 15)), at(20, 7)).workerHours, { now: false, start: at(20, 22).toISOString(), end: at(21, 6).toISOString() });
});

test("without days for the worker, the plan has no worker's hours", () => {
  const none = { ...withWorker("18:00", "21:00"), workerHours: cleanSettings({ workerHours: { days: [], start: "18:00", end: "21:00" } }).workerHours };
  assert.equal(plan(none, week(0.3, at(26, 15)), at(19, 12)).workerHours, null);
});

test("usage without 5-hour numbers gives a plan without them", () => {
  assert.equal(plan(everyDay, week(0.3, at(26, 15)), at(20, 11)).fiveHour, null);
});

test("cleanSettings keeps what is valid and puts the default in place of what is not", () => {
  const s = cleanSettings({ wakeForWorkerHours: "no", workerHours: { days: [6, 6, 8], start: "19:00", end: "19:00" }, values: { workdays: [5, 1, 1, 9, "2"], workStart: "19:00", workEnd: "07:00", weekShare: 3, awayAfterMinutes: "45" } });
  assert.equal(s.wakeForWorkerHours, DEFAULTS.wakeForWorkerHours);
  assert.deepEqual(s.workerHours, { days: [6], start: DEFAULTS.workerHours.start, end: DEFAULTS.workerHours.end });
  assert.deepEqual(s.values.workdays, [1, 2, 5]);
  assert.equal(s.values.workStart, VALUE_DEFAULTS.workStart);
  assert.equal(s.values.workEnd, VALUE_DEFAULTS.workEnd);
  assert.equal(s.values.weekShare, 1);
  assert.equal(s.values.awayAfterMinutes, 45);
});

test("settings saved by earlier versions of the page keep their choices, and a worker that they turned off gets a share of 0", () => {
  for (const preset of ["on", "custom", "conservative", "anytime"]) near(cleanSettings({ preset, values: { weekShare: 0.2 } }).values.weekShare, 0.2);
  near(cleanSettings({ mode: "away", values: { weekShare: 0.2 } }).values.weekShare, 0.2);
  assert.equal(cleanSettings({ preset: "off", values: { weekShare: 0.2 } }).values.weekShare, 0);
  assert.equal(cleanSettings({ mode: "off", values: { weekShare: 0.2 } }).values.weekShare, 0);
  assert.equal("preset" in cleanSettings({ preset: "on" }), false);
  const earlier = cleanSettings({ preset: "custom", workdays: [1, 2, 3, 4, 5, 6], workStart: "06:00", workEnd: "18:00", custom: { weekShare: 0.1 } });
  assert.deepEqual(earlier.values.workdays, [1, 2, 3, 4, 5, 6]);
  assert.equal(earlier.values.workStart, "06:00");
  near(earlier.values.weekShare, 0.1);
  assert.equal(cleanSettings({ wakeAfterWork: true }).wakeForWorkerHours, true);
});

test("settings without values get the default values, in which the worker's share is 0", () => {
  assert.deepEqual(cleanSettings({}).values, VALUE_DEFAULTS);
  assert.equal(VALUE_DEFAULTS.weekShare, 0);
});

// The worker given 30% of the week and 18:00 to 21:00 every day, with the machine to be shut down after it.
const shutting = (changes = {}) => ({ ...cleanSettings({ values: { weekShare: 0.3 }, shutDownAfterWorker: true, workerHours: { days: [0, 1, 2, 3, 4, 5, 6], start: "18:00", end: "21:00" }, ...changes }) });
const ms = date => date.getTime();

test("the machine shuts down at the first check after the worker's hours end", () => {
  assert.equal(shutDownReason(shutting(), { event: "tick", now: at(19, 21, 1), since: ms(at(19, 20, 59)) }), "the Greenhouse worker's hours ended");
  assert.equal(shutDownReason(shutting(), { event: "tick", now: at(19, 20, 59), since: ms(at(19, 20, 58)) }), null);
  assert.equal(shutDownReason(shutting(), { event: "tick", now: at(19, 21, 3), since: ms(at(19, 21, 2)) }), null);
});

test("a machine that slept through the end of the worker's hours does not shut down when it wakes", () => {
  assert.equal(shutDownReason(shutting(), { event: "tick", now: at(20, 7), since: ms(at(19, 20, 30)) }), null);
});

test("the machine shuts down when the worker stops inside its hours, and not outside them", () => {
  assert.equal(shutDownReason(shutting(), { event: "workerStopped", now: at(19, 19) }), "the Greenhouse worker stopped");
  assert.equal(shutDownReason(shutting(), { event: "workerStopped", now: at(19, 17) }), null);
});

test("nothing shuts down when the developer chose not to, gave the worker 0% of the week, or is at the machine", () => {
  const stopped = { event: "workerStopped", now: at(19, 19) };
  assert.equal(shutDownReason(shutting({ shutDownAfterWorker: false }), stopped), null);
  assert.equal(shutDownReason(shutting({ values: { weekShare: 0 } }), stopped), null);
  assert.equal(shutDownReason(shutting(), { ...stopped, lastPromptAt: ms(at(19, 18, 45)) }), null);
  assert.equal(shutDownReason(shutting(), { ...stopped, lastPromptAt: ms(at(19, 18, 30)) }), "the Greenhouse worker stopped");
});

test("a developer at the keyboard keeps the machine on after the worker stops", () => {
  assert.equal(shutDownReason(shutting(), { event: "workerStopped", now: at(19, 19), idleMs: 60_000 }), null);
  assert.equal(shutDownReason(shutting(), { event: "workerStopped", now: at(19, 19), idleMs: 30 * 60_000 }), "the Greenhouse worker stopped");
});

test("the worker is started once, at the first check after its hours begin", () => {
  assert.equal(hoursBegan(shutting(), { now: at(19, 18, 1), since: ms(at(19, 17, 59)) }), true);
  assert.equal(hoursBegan(shutting(), { now: at(19, 18, 2), since: ms(at(19, 18, 1)) }), false);
  assert.equal(hoursBegan(shutting(), { now: at(19, 20), since: ms(at(19, 17)) }), false);
  assert.equal(hoursBegan(shutting({ values: { weekShare: 0 } }), { now: at(19, 18, 1), since: ms(at(19, 17, 59)) }), false);
});

/** The gate's settings: the worker's hours 18:00 to 21:00, 30% of the week, the default values for the rest. */
const gated = (changes = {}) => ({ ...shutting(), ...cleanValues({ workdays: [1, 2, 3, 4, 5], weekShare: 0.3, ...changes }) });
const planAt = (now, extra = {}) => plan(gated(), week(0.3, at(26, 15), { fiveHourUsage: 0.1, fiveHourResetsAt: at(19, 22).toISOString(), ...extra }), now);
const away = { idleMs: 60 * 60_000, onAc: true };

test("in its hours, with the developer away and something to allocate, the worker may work", () => {
  const g = workerGate(gated(), planAt(at(19, 19)), { now: at(19, 19), ...away });
  assert.equal(g.mayWork, true);
  assert.ok(g.allocatable > 0);
  assert.equal(g.until, at(19, 21).toISOString());
});

test("the worker may not work outside its hours, with 0% of the week, or on battery", () => {
  assert.equal(workerGate(gated(), planAt(at(19, 17)), { now: at(19, 17), ...away }).mayWork, false);
  assert.equal(workerGate(gated({ weekShare: 0 }), planAt(at(19, 19)), { now: at(19, 19), ...away }).mayWork, false);
  assert.equal(workerGate(gated(), planAt(at(19, 19)), { now: at(19, 19), idleMs: away.idleMs, onAc: false }).mayWork, false);
});

test("the worker waits while the developer uses the machine, unless it may run then", () => {
  const recent = { now: at(19, 19), idleMs: 60_000, onAc: true };
  assert.equal(workerGate(gated(), planAt(at(19, 19)), recent).mayWork, false);
  assert.equal(workerGate(gated(), planAt(at(19, 19)), { ...away, now: at(19, 19), lastPromptAt: ms(at(19, 18, 55)) }).mayWork, false);
  assert.equal(workerGate(gated({ whileAtComputer: true }), planAt(at(19, 19)), recent).mayWork, true);
});

test("the 5-hour ceiling stops new items, and the hard stop hands back the one in progress", () => {
  const atCeiling = workerGate(gated(), planAt(at(19, 19), { fiveHourUsage: 0.9 }), { now: at(19, 19), ...away });
  assert.equal(atCeiling.mayWork, false);
  assert.equal(atCeiling.stopNow, true);
  const belowHardStop = workerGate(gated(), planAt(at(19, 19), { fiveHourUsage: 0.5 }), { now: at(19, 19), ...away });
  assert.equal(belowHardStop.stopNow, false);
});

test("without the plan's usage the worker may not work", () => {
  assert.equal(workerGate(gated(), null, { now: at(19, 19), ...away }).mayWork, false);
});

// What the Greenhouse last said about this machine's worker: two ready work items that it could
// take, and the work items that it holds: 20 paused, 21 by a session at work, 22 quiet for two
// hours, 23 reported on a minute ago (just finished, as far as this answer knows). The Greenhouse
// leaves out the ready work of orders that are not open and what the plan's other workers hold.
const board = (changes = {}) => ({
  at: ms(at(19, 19)),
  ready: [{ id: 10, order_id: 1 }, { id: 11, order_id: 1 }],
  holding: [
    { id: 20, reported_at: at(19, 18).toISOString(), paused_at: at(19, 18).toISOString() },
    { id: 21, reported_at: at(19, 10).toISOString(), paused_at: null },
    { id: 22, reported_at: at(19, 17).toISOString(), paused_at: null },
    { id: 23, reported_at: at(19, 19, 59).toISOString(), paused_at: null },
  ],
  ...changes,
});
const take = (changes = {}) => workToTake({ board: board(), heldAtWork: [21], now: at(19, 20), ...changes });

test("a new session can take the ready work items, and what this machine's worker holds that is paused or quiet and no session is at", () => {
  // 10 and 11, then 20 (paused) and 22 (quiet for two hours).
  assert.equal(take(), 4);
  assert.equal(take({ pendingStarts: 3 }), 1);
  assert.equal(take({ pendingStarts: 9 }), 0);
});

test("after a claim found nothing, only a work item that was not ready before counts, for an hour", () => {
  const miss = { at: ms(at(19, 19, 30)), queueIds: [10, 11] };
  // The dashboard was read before the claim found nothing, so it says nothing that the claim did not.
  assert.equal(take({ miss }), 0);
  const later = board({ at: ms(at(19, 19, 45)) });
  assert.equal(take({ miss, board: later }), 0);
  assert.equal(take({ miss, board: board({ at: ms(at(19, 19, 45)), ready: [{ id: 10, order_id: 1 }, { id: 13, order_id: 1 }] }) }), 1);
  assert.equal(take({ miss, board: later, now: at(19, 20, 31) }), 4);
});

test("a start counts as a session on its way until a claim answers it, and for a dashboard read before that claim", () => {
  const start1 = ms(at(19, 19, 52)), start2 = ms(at(19, 19, 56));
  // Neither has claimed; the dashboard was read between them.
  assert.deepEqual(startsInFlight({ starts: [start1, start2], claims: [], now: at(19, 20), boardAt: ms(at(19, 19, 53)) }), { unclaimed: 2, pending: 2 });
  // The first claimed after the dashboard was read: the answer still lists its work item as ready.
  assert.deepEqual(startsInFlight({ starts: [start1, start2], claims: [ms(at(19, 19, 55))], now: at(19, 20), boardAt: ms(at(19, 19, 53)) }), { unclaimed: 1, pending: 1 });
  // Both claimed before the dashboard was read.
  assert.deepEqual(startsInFlight({ starts: [start1, start2], claims: [ms(at(19, 19, 53)), ms(at(19, 19, 57))], now: at(19, 20), boardAt: ms(at(19, 19, 58)) }), { unclaimed: 0, pending: 0 });
  // A start that nothing answered in ten minutes is no longer on its way.
  assert.deepEqual(startsInFlight({ starts: [ms(at(19, 9))], claims: [], now: at(19, 20), boardAt: ms(at(19, 8)) }), { unclaimed: 0, pending: 1 });
});

const decide = (changes = {}) => startDecision({
  now: at(19, 20), boardOk: true, parallelSessions: 2, newEnough: true, atWork: 0, work: 2, offerUsedUp: false, ...changes,
});

test("the service starts sessions up to the number allowed, and one at a time unless the worker counts its tokens by session", () => {
  assert.equal(decide().start, true);
  assert.equal(decide({ atWork: 1 }).start, true);
  assert.equal(decide({ atWork: 2 }).start, false);
  assert.equal(decide({ atWork: 1, newEnough: false }).start, false);
  assert.equal(decide({ boardOk: false }).start, false);
});

test("a worker that starts its own next session is started only after ten quiet minutes", () => {
  assert.equal(decide({ newEnough: false, lastWorkerAt: ms(at(19, 19, 55)) }).start, false);
  assert.equal(decide({ newEnough: false, lastWorkerAt: ms(at(19, 19, 49)) }).start, true);
  assert.equal(decide({ lastWorkerAt: ms(at(19, 19, 59)) }).start, true);
});

test("the worker is done only when no session is at work and there is nothing to take or the offer is used up", () => {
  assert.deepEqual(decide({ work: 0 }), { start: false, reason: "the Greenhouse has nothing for this machine", done: true });
  assert.equal(decide({ offerUsedUp: true }).done, true);
  assert.equal(decide({ atWork: 1, work: 0 }).done, false);
  assert.equal(decide({ atWork: 1, offerUsedUp: true }).done, false);
  assert.equal(decide({ atWork: 2, work: 0 }).done, false);
});

test("the service waits two minutes between starts, and after a wake with sessions at work, and after the gate said no", () => {
  assert.equal(decide({ lastStartAt: ms(at(19, 19, 59)), lastClaimAt: ms(at(19, 20)) }).start, false);
  assert.equal(decide({ lastStartAt: ms(at(19, 19, 57)), lastClaimAt: ms(at(19, 19, 58)) }).start, true);
  assert.equal(decide({ wokeAt: ms(at(19, 19, 40)) }).start, false);
  assert.equal(decide({ wokeAt: ms(at(19, 19, 30)) }).start, true);
  assert.equal(decide({ lastGateNoAt: ms(at(19, 19, 57)) }).start, false);
  assert.equal(slept(at(19, 20), ms(at(19, 19, 54))), true);
  assert.equal(slept(at(19, 20), ms(at(19, 19, 59))), false);
});

test("after a start that led to no claim and no miss, the service waits an hour", () => {
  const started = ms(at(19, 19, 30));
  assert.equal(decide({ lastStartAt: started, lastClaimAt: ms(at(19, 18)) }).start, false);
  assert.equal(decide({ lastStartAt: started, lastClaimAt: ms(at(19, 18)), now: at(19, 20, 31) }).start, true);
  // A miss explains it, and workToTake has the rule for that.
  assert.equal(decide({ lastStartAt: started, lastClaimAt: ms(at(19, 18)), lastMissAt: ms(at(19, 19, 35)) }).start, true);
  // The session that it started is still at work.
  assert.equal(decide({ lastStartAt: started, lastClaimAt: ms(at(19, 18)), atWork: 1 }).start, true);
});

test("the number of sessions at once is a whole number from 1 to 4, 2 unless set", () => {
  assert.equal(cleanValues({}).parallelSessions, 2);
  assert.equal(cleanValues({ parallelSessions: 0 }).parallelSessions, 1);
  assert.equal(cleanValues({ parallelSessions: 7 }).parallelSessions, 4);
  assert.equal(cleanValues({ parallelSessions: 2.6 }).parallelSessions, 3);
  assert.equal(cleanValues({ parallelSessions: "3" }).parallelSessions, 3);
  assert.equal(cleanValues({ parallelSessions: "many" }).parallelSessions, 2);
});

test("the plan's usage is read for a start only when the worker's hours, the power and the developer's absence allow one", () => {
  assert.equal(mayWorkBeforeUsage(gated(), { now: at(19, 19), ...away }), true);
  assert.equal(mayWorkBeforeUsage(gated(), { now: at(19, 12), ...away }), false);
  assert.equal(mayWorkBeforeUsage(gated(), { now: at(19, 19), idleMs: 60_000, onAc: true }), false);
  assert.equal(mayWorkBeforeUsage(gated({ weekShare: 0 }), { now: at(19, 19), ...away }), false);
});

// The week in planAt() resets at(26, 15), a Thursday, with 70% of it left.
const RESET = at(26, 15).toISOString();
const standing = (changes = {}) => ({ use_rest: 1, use_rest_day: null, use_rest_at: "17:00", rest_kept: 0.02, ...changes });

test("the worker begins to use the rest of the week at the last time that the weekday and time that the developer chose come before the week resets", () => {
  // Friday 17:00 comes last on the Friday before; Thursday 9:00, on the morning of the reset; Thursday 17:00, a week before it.
  assert.deepEqual(restWindow(standing({ use_rest_day: 5 }), RESET), { from: at(20, 17), until: RESET, kept: 0.02 });
  assert.equal(restWindow(standing({ use_rest_day: 4, use_rest_at: "09:00" }), RESET).from.getTime(), at(26, 9).getTime());
  assert.equal(restWindow(standing({ use_rest_day: 4 }), RESET).from.getTime(), at(19, 17).getTime());
  assert.equal(restWindow(standing({ use_rest: 0 }), RESET), null);
  assert.equal(restWindow(standing(), null), null);
});

test("without a weekday, the worker begins on the day before the week resets", () => {
  assert.equal(restWindow(standing(), RESET).from.getTime(), at(25, 17).getTime());
  assert.equal(restWindow(standing({ use_rest_at: "09:00" }), RESET).from.getTime(), at(25, 9).getTime());
});

test("the setting stays on, so the next week gets its own window from the same weekday and time", () => {
  const next = restWindow(standing({ use_rest_day: 5 }), at(33, 15).toISOString());
  assert.equal(next.from.getTime(), at(27, 17).getTime());
});

test("in that time the worker may use all of what is left of the week but the share that the developer keeps, outside its hours", () => {
  assert.equal(restNow(standing(), RESET, at(25, 16)), null);
  const now = at(26, 2), rest = restNow(standing({ rest_kept: 0.1 }), RESET, now);
  const g = workerGate(gated(), planAt(now), { now, ...away, rest });
  assert.equal(g.mayWork, true);
  assert.equal(g.useRest, true);
  near(g.allocatable, 0.7 - 0.1);
  assert.equal(g.until, RESET);
  assert.equal(restNow(standing(), RESET, at(26, 15)), null);
});

test("the worker uses the rest of the week with 0% of each week, and still stops for battery, the developer at the machine and the 5-hour ceiling", () => {
  const now = at(26, 2), p = planAt(now), rest = restNow(standing(), RESET, now);
  assert.equal(workerGate(gated({ weekShare: 0 }), p, { now, ...away, rest }).mayWork, true);
  assert.equal(workerGate(gated(), p, { now, idleMs: away.idleMs, onAc: false, rest }).mayWork, false);
  assert.equal(workerGate(gated(), p, { now, idleMs: 60_000, onAc: true, rest }).mayWork, false);
  assert.equal(workerGate(gated(), planAt(now, { fiveHourUsage: 0.95 }), { now, ...away, rest }).mayWork, false);
});

test("a window worked out for another week does not apply to this one", () => {
  const now = at(26, 2);
  const other = restWindow(standing(), at(27, 15).toISOString());
  assert.equal(workerGate(gated(), planAt(now), { now, ...away, rest: other }).useRest, false);
});

test("with less of the week left than the developer keeps, the worker using the rest of the week stops", () => {
  const now = at(26, 2), rest = restNow(standing(), RESET, now);
  assert.equal(workerGate(gated(), plan(gated(), week(0.99, at(26, 15)), now), { now, ...away, rest }).mayWork, false);
});

test("the worker is started once, at the first check after its time to use the rest of the week, and the machine stays on until the week resets", () => {
  const w = restWindow(standing(), RESET);
  assert.equal(restBegan(gated(), w, { now: at(25, 17, 1), since: ms(at(25, 17)) - 60_000 }), true);
  assert.equal(restBegan(gated(), w, { now: at(25, 17, 2), since: ms(at(25, 17, 1)) }), false);
  assert.equal(restBegan(gated({ weekShare: 0 }), w, { now: at(25, 17, 1), since: ms(at(25, 17)) - 60_000 }), true);
  assert.equal(shutDownReason(shutting(), { event: "workerStopped", now: at(25, 19), rest: w }), null);
  assert.equal(shutDownReason(shutting(), { event: "tick", now: at(25, 21, 1), since: ms(at(25, 20, 59)), rest: w }), null);
});

test("the window shows the Greenhouse Supervisor's share only when the Greenhouse says that it runs on this machine's plan", () => {
  assert.deepEqual(supervisorOf({ supervisor: true, plan: { supervisor_share: 0.08 }, supervisorUsed: 0.03 }), { share: 0.08, used: 0.03 });
  assert.equal(supervisorOf({ supervisor: false, plan: { supervisor_share: 0.08 } }), null);
  // A Greenhouse that does not say which plan the Supervisor runs on.
  assert.equal(supervisorOf({ plan: { supervisor_share: 0.08 } }), null);
  assert.equal(supervisorOf(null), null);
  // A plan row without the setting gets the Greenhouse's default, and a Greenhouse that sends no use counts none.
  assert.deepEqual(supervisorOf({ supervisor: true, plan: {} }), { share: 0.05, used: 0 });
});

test("on the Greenhouse Supervisor's plan, the worker's share is at most what the Supervisor's share leaves", () => {
  near(workerShareBeside(0.97, { share: 0.05 }), 0.95);
  near(workerShareBeside(0.3, { share: 0.05 }), 0.3);
  near(workerShareBeside(0.97, null), 0.97);
  near(workerShareBeside(0.5, { share: 1 }), 0);
});

test("only the chats that the service started count as worker sessions, never a person's chat with the bot", () => {
  // As Orca gives `lastAsked`: the start prompt with Orca's note after it, cut at 200 characters.
  const started = (START_PROMPT + " [Orca: it is 2026-12-07T18:27:10.617Z, the time you were asked to act at.]").slice(0, 200);
  const chats = [
    { id: "HOME", home: true, closed: false, lastAsked: started },
    { id: "closed", home: false, closed: true, lastAsked: started },
    { id: "Worker", home: false, closed: false, lastAsked: started },
    { id: "just-started", home: false, closed: false, lastAsked: null },
    { id: "no-ask-yet", home: false, closed: false },
    { id: "empty-ask", home: false, closed: false, lastAsked: "" },
    { id: "cut-in-the-prompt", home: false, closed: false, lastAsked: START_PROMPT.slice(0, 40) },
    { id: "continued", home: false, closed: false, lastAsked: ORCA_CONTINUE_PROMPT },
    { id: "person", home: false, closed: false, lastAsked: "Why did you report that one as failed?" },
    { id: "agent", home: false, closed: false, lastAsked: "──── From: ORCA_SESSION_ID:43765118-5081-454B-82F0-B5CAF95B48D9 (orca_session_id:43765118)" },
    { id: "person-quoting", home: false, closed: false, lastAsked: "Look at this: " + START_PROMPT },
  ];
  assert.deepEqual(workerChatIds(chats), ["worker", "just-started", "no-ask-yet", "empty-ask", "cut-in-the-prompt", "continued"]);
  // For the shutdown check, a chat with a person or another agent counts too, but never the Home Chat or a closed one.
  assert.deepEqual(workerChatIds(chats, { people: true }), ["worker", "just-started", "no-ask-yet", "empty-ask", "cut-in-the-prompt", "continued", "person", "agent", "person-quoting"]);
});

// The worker's settings for the wake timer: on the days given, with a share of the week, and the
// choice to wake the machine.
const waking = (days, start, end, changes = {}) => cleanSettings({ wakeForWorkerHours: true, workerHours: { days, start, end }, values: { weekShare: 0.5 }, ...changes });

test("the wake timer is set for the start of the worker's next hours", () => {
  // Thursday the 19th at 15:00, before hours of 17:30 to 21:00.
  assert.deepEqual(nextWake(waking([0, 1, 2, 3, 4, 5, 6], "17:30", "21:00"), at(19, 15)), at(19, 17, 30));
  // After Thursday's hours have ended, Friday's start.
  assert.deepEqual(nextWake(waking([0, 1, 2, 3, 4, 5, 6], "17:30", "21:00"), at(19, 21, 30)), at(20, 17, 30));
});

test("the wake timer skips the worker's days off", () => {
  // Hours on Mondays (1) and Saturdays (6) only; from Thursday the 19th, the next start is Saturday the 21st.
  assert.deepEqual(nextWake(waking([1, 6], "18:00", "21:00"), at(19, 12)), at(21, 18));
  // After Saturday's hours, Monday the 23rd.
  assert.deepEqual(nextWake(waking([1, 6], "18:00", "21:00"), at(21, 22)), at(23, 18));
});

test("hours that run past midnight start on their own day and are re-checked into the next", () => {
  const overnight = waking([4], "17:30", "07:00");   // Thursdays only, until Friday 7:00
  assert.deepEqual(nextWake(overnight, at(19, 9)), at(19, 17, 30));
  // Under way: every two hours from the start, at 19:30, 21:30, ... 5:30 on Friday.
  assert.deepEqual(nextWake(overnight, at(19, 17, 30)), at(19, 19, 30));
  assert.deepEqual(nextWake(overnight, at(19, 17, 45)), at(19, 19, 30));
  assert.deepEqual(nextWake(overnight, at(19, 23, 40)), at(20, 1, 30));
  assert.deepEqual(nextWake(overnight, at(20, 4)), at(20, 5, 30));
  // 7:30 would be after the end, and 6:50 is too close to it to re-check, so the next is the next Thursday.
  assert.deepEqual(nextWake(overnight, at(20, 5, 45)), at(26, 17, 30));
  // Friday is a day off, so the span that Thursday's runs into is the only one that day.
  assert.deepEqual(nextWake(overnight, at(20, 12)), at(26, 17, 30));
});

test("no re-check wake comes too close to the end of the worker's hours", () => {
  // Hours of 18:00 to 20:15: 20:00 would leave a quarter of an hour, so the next is tomorrow's start.
  assert.deepEqual(nextWake(waking([0, 1, 2, 3, 4, 5, 6], "18:00", "20:15"), at(19, 18, 30)), at(20, 18));
});

test("the wake timer's schedule starts on the worker's days and re-checks every two hours until half an hour before the end", () => {
  // 17:30 to 7:00 is 13.5 hours; re-checks run for 13 of them: 19:30, 21:30, ... 5:30, as nextWake gives above.
  assert.deepEqual(wakeSchedule(waking([1, 2, 3, 4, 5], "17:30", "07:00")), { days: [1, 2, 3, 4, 5], start: "17:30", repeatMinutes: 120, forMinutes: 780 });
  // Hours too short for a re-check wake only at their start.
  assert.deepEqual(wakeSchedule(waking([6], "18:00", "20:15")), { days: [6], start: "18:00", repeatMinutes: 0, forMinutes: 0 });
  assert.deepEqual(wakeSchedule(waking([6], "18:00", "20:30")), { days: [6], start: "18:00", repeatMinutes: 120, forMinutes: 120 });
});

test("no wake timer unless the developer chose it and the worker has a share and hours", () => {
  for (const s of [
    waking([0, 1, 2, 3, 4, 5, 6], "17:30", "21:00", { wakeForWorkerHours: false }),
    waking([0, 1, 2, 3, 4, 5, 6], "17:30", "21:00", { values: { weekShare: 0 } }),
    waking([], "17:30", "21:00"),
  ]) {
    assert.equal(wakeSchedule(s), null);
    assert.equal(nextWake(s, at(19, 12)), null);
  }
});

test("Allow wake timers is read from powercfg's two indexes, in whatever language Windows speaks", () => {
  const output = (ac, dc, label = "Current AC Power Setting Index", dcLabel = "Current DC Power Setting Index") => [
    "Power Scheme GUID: 381b4222-f694-41f0-9685-ff5bb260df2e  (Balanced)",
    "    Power Setting GUID: bd3b718a-0680-4d9d-8ab2-e1d2b4ac806d  (Allow wake timers)",
    "      Possible Setting Index: 000",
    "      Possible Setting Friendly Name: Disable",
    "      Possible Setting Index: 001",
    `    ${label}: 0x0000000${ac}`,
    `    ${dcLabel}: 0x0000000${dc}`,
    "",
  ].join("\r\n");
  assert.deepEqual(wakeTimerSetting(output(1, 0)), { ac: "on", dc: "off" });
  assert.deepEqual(wakeTimerSetting(output(0, 2)), { ac: "off", dc: "important" });
  assert.deepEqual(wakeTimerSetting(output(2, 1, "Index du paramètre d'alimentation secteur actuel", "Index du paramètre batterie actuel")), { ac: "important", dc: "on" });
  assert.equal(wakeTimerSetting("This command requires administrator privileges."), null);
  assert.equal(wakeTimerSetting(undefined), null);
});

test("the machine is kept awake while a session of the worker is at work or starting", () => {
  assert.equal(keepAwakeReason({ atWork: 1, starting: 0 }), "1 session is at work");
  assert.equal(keepAwakeReason({ atWork: 2, starting: 1 }), "2 sessions are at work");
  assert.equal(keepAwakeReason({ atWork: 0, starting: 1 }), "a session of the worker is starting");
  assert.equal(keepAwakeReason({ atWork: 0, starting: 0 }), null);
});
