// Tests for test-build.mjs. Run: node --test "**/*.test.mjs"
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { canTest, statusFile, bloomLabel, bloomArgs, bloomEnv, branchArgs, buildView, runsBuild, runBuild, START_MS } from "./test-build.mjs";

const PR = "https://github.com/BloomBooks/BloomDesktop/pull/8123";

test("only a BloomDesktop PR can have a test build", () => {
  assert.equal(canTest(PR), true);
  assert.equal(canTest("https://github.com/BloomBooks/bloom-player/pull/12"), false);
  assert.equal(canTest("https://github.com/BloomBooks/BloomDesktop/issues/8123"), false);
  assert.equal(canTest(""), false);
});

test("a PR's status file is named for its repo and number, whatever the case of the URL", () => {
  assert.equal(statusFile("d", PR), path.join("d", "bloombooks-bloomdesktop-8123.json"));
  assert.equal(statusFile("d", PR.replace("BloomBooks/BloomDesktop", "bloombooks/bloomdesktop")), statusFile("d", PR));
  assert.throws(() => statusFile("d", "https://example.com/x"), /not a GitHub PR/);
});

test("Bloom's window title names the PR's card, when it has one, the PR, and the PR's summary, when it has one", () => {
  assert.equal(bloomLabel(PR, "BL-17226"), "BL-17226 PR 8123");
  assert.equal(bloomLabel(PR, null), "PR 8123");
  assert.equal(bloomLabel(PR, "BL-17226", " Save a page while its Motion preview plays "), "BL-17226 PR 8123: Save a page while its Motion preview plays");
  assert.equal(bloomLabel(PR, "BL-17226", "  "), "BL-17226 PR 8123");
  assert.equal(bloomLabel(PR, "BL-17226", "BL-17226 Save a page"), "BL-17226 PR 8123: Save a page");
  assert.equal(bloomLabel(PR, "BL-17226", "BL-17226: Save a page"), "BL-17226 PR 8123: Save a page");
  assert.equal(bloomLabel(PR, "BL-17226", "BL-17226"), "BL-17226 PR 8123");
});

test("a test build of Bloom starts while another Bloom runs, and its title names the PR", () => {
  const args = bloomArgs(PR, "BL-17226");
  assert.ok(args.includes("--automation"));
  assert.equal(args[args.indexOf("--label") + 1], "BL-17226 PR 8123");
});

test("a test build of Bloom opens where the reviewer can see it, whatever BLOOM_AUTOMATION_MONITOR says, and sends no analytics", () => {
  const mine = { PATH: "C:/bin", BLOOM_AUTOMATION_MONITOR: "0", Bloom_Automation_Monitor: "headless", FEEDBACK: "on" };
  const env = bloomEnv(mine);
  assert.equal(env.PATH, "C:/bin");
  assert.equal(env.FEEDBACK, "off");
  assert.deepEqual(Object.keys(env).filter(k => k.toUpperCase() === "BLOOM_AUTOMATION_MONITOR"), []);
  assert.equal(mine.BLOOM_AUTOMATION_MONITOR, "0", "bloomEnv must not change the environment it is given");
});

const building = { pr: PR, worktree: "D:/wt", setup: "bash ./init.sh", state: "building", step: "setup", startedAt: 1000 };

test("a build whose script runs shows as building, with its step and its tab", () => {
  const v = buildView({ ...building, pid: 7, tab: "term_1" }, { now: 5000, alive: pid => pid === 7 });
  assert.equal(v.state, "building");
  assert.equal(v.step, "setup");
  assert.equal(v.tab, "term_1");
});

test("a build whose script's process is gone has failed", () => {
  const v = buildView({ ...building, pid: 7 }, { now: 5000, alive: () => false });
  assert.equal(v.state, "failed");
  assert.match(v.reason, /tab closed/);
});

test("a build whose script never started has failed once START_MS has passed", () => {
  const alive = () => { throw new Error("no pid to ask about"); };
  assert.equal(buildView(building, { now: 1000 + START_MS - 1, alive }).state, "building");
  const late = buildView(building, { now: 1000 + START_MS, alive });
  assert.equal(late.state, "failed");
  assert.match(late.reason, /never started/);
});

test("a finished build shows as the script left it, and no status shows nothing", () => {
  const alive = () => false;
  assert.equal(buildView({ ...building, state: "ready", pid: 7, commit: "abc" }, { now: 1e9, alive }).state, "ready");
  assert.equal(buildView({ ...building, state: "failed", pid: 7, reason: "x" }, { now: 1e9, alive }).reason, "x");
  assert.equal(buildView(null, { now: 0, alive }), null);
});

test("the Bloom button runs a ready build of the code that the worktree holds", () => {
  const ready = { state: "ready", commit: "abc", changes: "m1" };
  const now = { head: "abc", changes: "m1", built: true };
  assert.equal(runsBuild(ready, now), true);
  assert.equal(runsBuild(ready, { ...now, built: false }), false);
  assert.equal(runsBuild({ ...ready, state: "failed" }, now), false);
  assert.equal(runsBuild({ ...ready, state: "building" }, now), false);
  assert.equal(runsBuild(null, now), false);
});

test("the Bloom button builds again when the worktree is on another commit or has other uncommitted changes", () => {
  const ready = { state: "ready", commit: "abc", changes: "m1" };
  assert.equal(runsBuild(ready, { head: "def", changes: "m1", built: true }), false);
  assert.equal(runsBuild(ready, { head: "abc", changes: "m2", built: true }), false);
  assert.equal(runsBuild(ready, { built: true }), false);
});

// Runs runBuild with programs that exit with the given codes, and returns what ran and what was written.
async function build({ codes = {}, bloomRunning = false, built = true, setup = building.setup, run = ["--automation"], launchFails = false, checkouts = [{ head: "abc123", changes: "m1" }] } = {}) {
  const ran = [], written = [], launched = [];
  let checked = 0;
  const result = await runBuild({ ...building, setup, run }, {
    run: async (command, args) => { ran.push([command, ...args].join(" ")); return codes[command] ?? 0; },
    write: c => written.push(c),
    // Each call reads the next checkout given, and the last one from then on.
    bloomRunning: () => bloomRunning, checkout: async () => checkouts[Math.min(checked++, checkouts.length - 1)], built: () => built, now: () => 42,
    launch: async args => { if (launchFails) throw new Error("could not start Bloom: denied"); launched.push(args); },
  });
  return { ran, written, result, launched };
}

test("a build that succeeds starts Bloom with the arguments that the status file records", async () => {
  const args = bloomArgs(PR, "BL-17226");
  const { launched, result } = await build({ run: args });
  assert.deepEqual(launched, [args]);
  assert.equal(result.state, "ready");
});

test("a build that fails starts no Bloom", async () => {
  assert.deepEqual((await build({ codes: { dotnet: 1 } })).launched, []);
  assert.deepEqual((await build({ built: false })).launched, []);
  assert.deepEqual((await build({ bloomRunning: true })).launched, []);
});

test("a build whose worktree changed while it ran starts no Bloom, and says why", async () => {
  const start = { head: "abc123", changes: "m1" };
  for (const after of [{ head: "def456", changes: "m1" }, { head: "abc123", changes: "m2" }]) {
    const { launched, result } = await build({ checkouts: [start, after] });
    assert.deepEqual(launched, []);
    assert.equal(result.state, "ready");
    assert.match(result.notStarted, /changed during the build/);
  }
});

test("a Bloom that does not start leaves the build ready, and says why", async () => {
  const { written, result } = await build({ launchFails: true });
  assert.equal(result.state, "ready");
  assert.match(result.launchError, /denied/);
  assert.equal(written.at(-1).state, "ready");
});

test("a build runs the setup command, then the Release build, and records the code it built", async () => {
  const { ran, written, result } = await build({ setup: "bash ./mine.sh" });
  assert.deepEqual(ran, ["bash -c bash ./mine.sh", "dotnet build src/BloomExe/BloomExe.csproj -c Release"]);
  assert.deepEqual(written[0], { step: "setup", commit: "abc123", changes: "m1" });
  assert.deepEqual(result, { state: "ready", step: "", reason: "", endedAt: 42 });
});

test("a setup script that fails ends the build before dotnet runs", async () => {
  const { ran, result } = await build({ codes: { bash: 3 } });
  assert.equal(ran.length, 1);
  assert.equal(result.state, "failed");
  assert.equal(result.step, "setup");
  assert.match(result.reason, /code 3/);
});

test("a failed dotnet build, or one that leaves no Bloom.exe, is a failed build", async () => {
  assert.match((await build({ codes: { dotnet: 1 } })).result.reason, /dotnet build exited with code 1/);
  const none = (await build({ built: false })).result;
  assert.equal(none.state, "failed");
  assert.match(none.reason, /left no output\/Release\/AnyCPU\/Bloom\.exe/);
});

test("a build is refused while the worktree's Release build of Bloom runs", async () => {
  const { ran, result } = await build({ bloomRunning: true });
  assert.deepEqual(ran, []);
  assert.equal(result.state, "failed");
  assert.match(result.reason, /close it/);
});

test("a branch that a merged PR went into can be built too, with a status file and a label of its own", () => {
  const master = "https://github.com/BloomBooks/BloomDesktop/tree/master";
  assert.equal(canTest(master), true);
  assert.equal(canTest("https://github.com/BloomBooks/bloom-player/tree/master"), false);
  assert.equal(statusFile("d", master), path.join("d", "bloombooks-bloomdesktop-branch-master.json"));
  const tree = "https://github.com/BloomBooks/BloomDesktop/tree/";
  assert.equal(statusFile("d", tree + "release-6.5"), path.join("d", "bloombooks-bloomdesktop-branch-release-6.5.json"));
  assert.notEqual(statusFile("d", tree + "release/6.5"), statusFile("d", tree + "release-6.5"), "two branches never share a build");
  assert.notEqual(statusFile("d", master), statusFile("d", "https://github.com/BloomBooks/BloomDesktop/pull/1"));
  assert.throws(() => statusFile("d", "https://github.com/BloomBooks/BloomDesktop"), /not a GitHub PR or branch/);
  assert.deepEqual(branchArgs("master", "1a2b3c4d5e6f"), ["--label", "master at 1a2b3c4", "--automation"]);
});
