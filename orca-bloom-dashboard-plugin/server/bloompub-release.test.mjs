import test from "node:test";
import assert from "node:assert/strict";
import { nextPatch, versionsOf, withBump, checkScripts, releaseView, viewerBehind, draftPublishedAt, fixBrief, fixWorktree, FIX_DONE_FILE } from "./bloompub-release.mjs";
import { parseNotes } from "./prose.mjs";

const pkg = `{
  "name": "bloompub-viewer",
  "version": "2.3.2",
  "dependencies": {
    "bloom-player": "2.20.1",
    "electron-store": "8.0.0"
  }
}
`;

test("nextPatch: bumps the last number; refuses a version that isn't plain x.y.z", () => {
  assert.equal(nextPatch("2.3.2"), "2.3.3");
  assert.equal(nextPatch("2.3.9"), "2.3.10");
  assert.throws(() => nextPatch("2.3.2-beta.1"), /not a plain x\.y\.z/);
});

test("versionsOf: the app's version and its bloom-player", () => {
  assert.deepEqual(versionsOf(pkg), { version: "2.3.2", player: "2.20.1" });
  assert.throws(() => versionsOf(`{"version":"1.0.0"}`), /no bloom-player/);
});

test("withBump: changes exactly the version and bloom-player lines", () => {
  const out = withBump(pkg, "2.3.3", "2.22.0");
  assert.deepEqual(versionsOf(out), { version: "2.3.3", player: "2.22.0" });
  const changed = out.split("\n").filter((line, i) => line !== pkg.split("\n")[i]);
  assert.deepEqual(changed, [`  "version": "2.3.3",`, `    "bloom-player": "2.22.0",`]);
  assert.throws(() => withBump(`{"version":"1.0.0"}`, "1.0.1", "2.0.0"), /no "version" or no "bloom-player"/);
});

test("checkScripts: typecheck only where the app has it, then build, which it must have", () => {
  assert.deepEqual(checkScripts(`{"scripts":{"lint":"eslint","build":"node build.js"}}`), ["build"]);
  assert.deepEqual(checkScripts(`{"scripts":{"build":"electron-vite build","typecheck":"tsc --noEmit"}}`), ["typecheck", "build"]);
  assert.throws(() => checkScripts(`{"scripts":{"lint":"eslint"}}`), /no build script/);
});

const state = more => ({ phase: "preparing", version: "2.3.3", player: "2.22.0", fromVersion: "2.3.2", fromPlayer: "2.20.1", step: "installing", error: "", logFile: "C:/d/bloompub-release.log", at: 1, ...more });
const names = v => v.actions.map(a => a.action ?? a.label);

test("releaseView: Release is offered only when the Viewer is behind bloom-player", () => {
  assert.deepEqual(names(releaseView(null, null, true)), ["bloompub-release-start"]);
  assert.deepEqual(releaseView(null, null, false).actions, []);
  assert.deepEqual(releaseView(null, null, null).actions, [], "before a bloom-player check");
});

test("viewerBehind: only a bloom-player version that the Viewer does not ship counts", () => {
  const report = more => [{ channel: "release", repo: "BloomBooks/bloom-player" }, { channel: "consumer", repo: "BloomBooks/bloompub-viewer", playerVersion: "2.22.0", pendingChangeCount: 3, ...more }];
  assert.equal(viewerBehind(report({ playerLatest: "2.23.0" })), true);
  assert.equal(viewerBehind(report({ playerLatest: "2.22.0" })), false, "commits wait, but no version has them");
  assert.equal(viewerBehind(null), null, "a check that failed");
  assert.equal(viewerBehind(undefined), null, "before a check");
});

test("releaseView: each phase's line and buttons", () => {
  const preparing = releaseView(state(), null, true);
  assert.match(preparing.line, /Preparing v2\.3\.3 \(bloom-player 2\.22\.0\): installing/);
  assert.deepEqual(preparing.actions, [], "nothing to press while preparing");
  assert.deepEqual(names(releaseView(state({ phase: "failed", error: "typechecking: TS2345" }), null, true)), ["bloompub-release-fix", "bloompub-release-start", "bloompub-release-dismiss"]);
  assert.deepEqual(names(releaseView(state({ phase: "building", runUrl: "https://x/run" }), null, true)), ["Open the build"]);
  assert.deepEqual(names(releaseView(state({ phase: "build-failed", error: "x", runUrl: "https://x/run" }), null, true)), ["Open the build", "bloompub-release-dismiss"]);
  assert.deepEqual(names(releaseView(state({ phase: "drafting" }), null, true)), []);
  const draft = releaseView(state({ phase: "draft", releaseUrl: "https://x/rel" }), null, true);
  assert.deepEqual(names(draft), ["Open the draft", "bloompub-release-publish"]);
  assert.equal(draft.actions[1].label, "Publish v2.3.3");
  assert.deepEqual(names(releaseView(state({ phase: "published" }), null, false)), []);
  assert.deepEqual(names(releaseView(state({ phase: "published" }), null, true)), ["bloompub-release-start"], "behind again after a later bloom-player release");
  assert.throws(() => releaseView(state({ phase: "nonsense" }), null, false), /unknown BloomPUB Viewer release phase/);
});

test("releaseView: a finished release shows nothing before a bloom-player check", () => {
  assert.match(releaseView(state({ phase: "published" }), null, false).line, /v2\.3\.3 was published/);
  assert.equal(releaseView(state({ phase: "published" }), null, null).line, "");
});

test("draftPublishedAt: a draft that was published on GitHub, and only that one", () => {
  const draft = state({ phase: "draft", releaseId: 7 });
  const published = { id: 7, draft: false, published_at: "2026-12-08T20:39:03Z" };
  assert.equal(draftPublishedAt(draft, published), Date.UTC(2026, 11, 8, 20, 39, 3));
  assert.equal(draftPublishedAt(draft, { id: 7, draft: true, published_at: null }), null);
  assert.equal(draftPublishedAt(state({ phase: "building", releaseId: 7 }), published), null);
  assert.equal(draftPublishedAt(draft, { ...published, id: 8 }), null, "another release");
});

test("releaseView: a Fix in Orca run under way shows only its session", () => {
  const v = releaseView(state({ phase: "failed", error: "x" }), { path: "C:/w/bloompub-viewer-release-20261208" }, true);
  assert.deepEqual(names(v), ["bloompub-release-fix"]);
  assert.equal(v.actions[0].label, "Show the fix in Orca");
});

test("fixBrief: the versions, the failure, asking before pushing, and the done file", () => {
  const b = fixBrief(state({ phase: "failed", error: "typechecking: TS2345 in Player.tsx" }));
  assert.match(b, /set "bloom-player" to exactly "2\.22\.0" and "version" to "2\.3\.3"/);
  assert.match(b, /failed while preparing it: typechecking: TS2345 in Player\.tsx/);
  assert.match(b, /On their yes, commit .* push it to origin master, then make the tag v2\.3\.3/);
  assert.match(b, /don't make or publish a release yourself/);
  assert.ok(b.includes(FIX_DONE_FILE));
});

test("fixWorktree: the release's run, not another worktree", () => {
  assert.equal(fixWorktree([{ path: "C:/w/bloompub-viewer-release-20261208", branch: "" }]).path, "C:/w/bloompub-viewer-release-20261208");
  assert.equal(fixWorktree([{ path: "C:/dev/bloompub-viewer", branch: "refs/heads/master" }]), null);
});

test("parseNotes: the notes in the model's answer, fenced or not", () => {
  assert.equal(parseNotes('```json\n{"notes": "- Updated to bloom-player 2.22.0\\n- Fixed videos"}\n```'), "- Updated to bloom-player 2.22.0\n- Fixed videos");
  assert.throws(() => parseNotes('{"notes": ""}'), /no notes/);
  assert.throws(() => parseNotes("sorry"), /no JSON object/);
});
