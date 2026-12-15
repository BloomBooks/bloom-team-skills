// The BloomPUB Viewer release, started from the BloomPUB Viewer section of the Tools tab's bloom-player
// check. BloomPUB Viewer releases by a tag: a pushed vX.Y.Z tag makes its GitHub Action build and sign
// the installers into a draft GitHub release, and publishing that draft tells users of the new
// version. So the release is:
//
//   1. preparing  In a temporary worktree of the local clone, from origin/master: set bloom-player to
//                 npm's `latest` and the app's version to the next patch, install, typecheck (where
//                 the app has that script) and build, then commit, push master and push the tag.
//   2. building   Wait for the tag's GitHub Action and its draft release.
//   3. drafting   Ask a model for the release notes and write them into the draft.
//   4. draft      The developer reads the draft (and edits it on GitHub if they want), then Publish.
//   5. published
//
// A failure in step 1 is usually bloom-player changing something the Viewer depends on, which takes
// real work, so it offers "Fix in Orca": Claude (Opus) in a worktree of its own (agent-run.mjs) does
// the same bump, fixes what breaks, and pushes master and the tag on the developer's yes. When that
// run ends and the tag is on GitHub, the release goes on at step 2.

import { namedWorktree, doneInstructions } from "./agent-run.mjs";

export const VIEWER_REPO = "BloomBooks/bloompub-viewer";
export const FIX_MODEL = "opus";
export const FIX_DONE_FILE = "bloompub-release-done.txt";
export const FIX_RUN_NAME = "bloompub-viewer-release";

/** The next patch version: "2.3.2" -> "2.3.3". */
export function nextPatch(version) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(version).trim());
  if (!m) throw new Error(`"${version}" is not a plain x.y.z version`);
  return `${m[1]}.${m[2]}.${Number(m[3]) + 1}`;
}

/** The app's version and the bloom-player it depends on, read from package.json's text. */
export function versionsOf(packageJson) {
  const j = JSON.parse(packageJson);
  const player = j.dependencies?.["bloom-player"] ?? j.devDependencies?.["bloom-player"];
  if (!j.version || !player) throw new Error("package.json names no version or no bloom-player");
  return { version: j.version, player };
}

/**
 * package.json's text with the app's `version` and the exact `bloom-player` version changed, and
 * nothing else touched, so the diff is two lines. Throws when either is missing.
 */
export function withBump(packageJson, version, player) {
  let hits = 0;
  const text = packageJson
    .replace(/^(\s*"version":\s*")[^"]*(")/m, (m, a, b) => (hits++, a + version + b))
    .replace(/^(\s*"bloom-player":\s*")[^"]*(")/m, (m, a, b) => (hits++, a + player + b));
  if (hits !== 2) throw new Error("package.json has no \"version\" or no \"bloom-player\" line to change");
  return text;
}

/** The package.json scripts that check a release before it is pushed: `typecheck` when the app has
 * one (the older build has none), then `build`, which it must have. */
export function checkScripts(packageJson) {
  const scripts = JSON.parse(packageJson).scripts ?? {};
  if (!scripts.build) throw new Error("package.json has no build script");
  return ["typecheck", "build"].filter(s => scripts[s]);
}

/** The run's worktree among Orca's worktrees, or null. */
export const fixWorktree = worktrees => namedWorktree(worktrees, FIX_RUN_NAME);

/**
 * When the draft that `state` waits on was published, in ms, or null while it is still a draft.
 * `release` is that release as GitHub has it: a person can publish it there, without the dashboard.
 */
export const draftPublishedAt = (state, release) => state?.phase === "draft" && release.id === state.releaseId && !release.draft ? Date.parse(release.published_at) : null;

/**
 * Whether npm's latest bloom-player is one that the Viewer does not ship, from the last bloom-player
 * check's report, or null before one. Commits on bloom-player's release branch do not count until a
 * bloom-player version has them, because a Viewer release can only take a version.
 */
export function viewerBehind(report) {
  const entry = report?.find(e => e.channel === "consumer" && e.repo === VIEWER_REPO);
  return entry ? entry.playerVersion !== entry.playerLatest : null;
}

/**
 * What the BloomPUB Viewer section shows of the release: a status line (or "") and its buttons
 * ({ action, label, enabled, reason, href? }). `state` is the release's saved state (or null),
 * `run` the Fix in Orca worktree when one exists, and `behind` whether
 * a newer bloom-player waits for the Viewer (viewerBehind).
 */
export function releaseView(state, run, behind) {
  const release = { action: "bloompub-release-start", label: "Release BloomPUB Viewer", enabled: true,
    reason: `Sets bloom-player to npm's latest and the version to the next patch on master, checks it builds, pushes master and a tag, waits for GitHub to build the installers into a draft release, and writes its notes. Nothing reaches users until you press Publish.` };
  const dismiss = { action: "bloompub-release-dismiss", label: "Dismiss", enabled: true, reason: "Forget this release attempt; nothing on GitHub changes" };
  if (run) return { line: `v${state?.version ?? "?"} is being fixed in Orca (${run.path}).`, actions: [{ action: "bloompub-release-fix", label: "Show the fix in Orca", enabled: true, reason: "Switch Orca to the Claude session that is fixing the release" }] };
  if (!state) return { line: "", actions: behind ? [release] : [] };
  const v = `v${state.version}`;
  switch (state.phase) {
    case "preparing":
      return { line: `Preparing ${v} (bloom-player ${state.player}): ${state.step || "starting"}…`, actions: [] };
    case "failed":
      return { line: `Preparing ${v} failed: ${state.error}`, actions: [
        { action: "bloompub-release-fix", label: "Fix in Orca", enabled: true, reason: `Makes a ${FIX_RUN_NAME} worktree and starts Claude (Opus) to set bloom-player to ${state.player} and the version to ${state.version}, fix what breaks, and push master and the ${v} tag once you say yes` },
        { ...release, label: "Try again" }, dismiss] };
    case "building":
      return { line: `${v} is pushed; GitHub is building the installers into a draft release.`, actions: state.runUrl ? [{ label: "Open the build", href: state.runUrl, enabled: true, reason: "The tag's GitHub Action" }] : [] };
    case "build-failed":
      return { line: `GitHub's build of ${v} failed: ${state.error}`, actions: [{ label: "Open the build", href: state.runUrl, enabled: true, reason: "The tag's GitHub Action, where Re-run jobs builds it again" }, dismiss] };
    case "drafting":
      return { line: `The ${v} draft is built; writing its notes…`, actions: [] };
    case "draft":
      return { line: `The ${v} draft is ready, with bloom-player ${state.player}.` + (state.error ? ` ${state.error}` : ""), actions: [
        { label: "Open the draft", href: state.releaseUrl, enabled: true, reason: "Read or edit the notes on GitHub before publishing" },
        { action: "bloompub-release-publish", label: `Publish ${v}`, enabled: true, reason: `Publishes the ${v} draft as GitHub's latest release, with the notes it has on GitHub now; users get a toast about it on their next run` }] };
    case "published":
      // A finished release is news only beside the Viewer's part of a check.
      if (behind === null) return { line: "", actions: [] };
      return { line: `${v} was published ${new Date(state.at).toLocaleDateString()}.`, actions: behind ? [release] : [] };
    default:
      throw new Error(`unknown BloomPUB Viewer release phase "${state.phase}"`);
  }
}

/** Claude's first message in the Fix in Orca worktree, for a release whose preparing step failed. */
export function fixBrief(state) {
  const v = `v${state.version}`;
  return [
    `Release BloomPUB Viewer ${v} (${VIEWER_REPO}) with bloom-player ${state.player}. The dashboard's Release button tried and failed while preparing it: ${state.error}. This run was started from the dashboard's Tools tab, and this worktree was made for it from origin/master: work here and don't make another.`,
    `1. In package.json, set "bloom-player" to exactly "${state.player}" and "version" to "${state.version}". Install with the repo's own tooling (see its README and AGENTS.md: Vite+, \`vp install\`), which updates pnpm-lock.yaml.`,
    `2. Fix what breaks: \`vp run build\` (and \`vp run typecheck\`, where package.json has it) must pass, and \`vp run lint\` must not get worse. The dashboard's log of the failed attempt is ${state.logFile}. Keep the fixes to what the bloom-player update needs; anything that takes judgment goes to the developer.`,
    `3. Put one decider form to the developer (decider skill) with what failed, what you changed, and the check results. On their yes, commit (one commit, message "Release ${v}: bloom-player ${state.player}" plus a line on the fixes), push it to origin master, then make the tag ${v} on that commit and push it. The tag starts the GitHub Action that builds the draft release; don't make or publish a release yourself, the dashboard takes it from there.`,
    doneInstructions(FIX_DONE_FILE) + ` Say in the report whether ${v} was pushed, and what you changed.`,
  ].join("\n\n");
}
