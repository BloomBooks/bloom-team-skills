Note: When resolving a git merge conflict in this file, keep both sides' entries unless they can be merged. See the "papercuts" skill for more info.

---

## 2026-12-03 — youtrack-upload can't attach a Playwright trace (HTTP 413)

- **Cut:** `tools.mjs youtrack-upload BL-17296 trace.zip test-failed-1.png` got HTTP 413 from Cloudflare in front of the tool server, because the e2e trace was 172 MB. Nothing was attached, not even the small screenshot, and node then crashed with `Assertion failed: !(handle->flags & UV_HANDLE_CLOSING), file src\win\async.c`. Uploading the screenshot alone worked.
- **Idea:** Have youtrack-upload check each file's size first, upload the ones that fit and name the ones that don't; and say in `youtrack-api` what the limit is and where a big trace should go instead.
- **Context:** BloomDesktop BL-17175 (PR 8936), filing the e2e hang as BL-17296; Claude Opus 5.5 from Steve McConnel's machine during youtrack-create-issue.

## 2026-12-02 — BloomLibrary2's install fails in a git worktree, and then every commit fails

- **Cut:** BloomLibrary2's `postinstall` (`husky install && shx rm -rf .git/hooks && shx ln -s ../.husky .git/hooks`) fails in an Orca worktree, where `.git` is a file, not a folder (`ln: ENOENT ... .git/hooks`). pnpm then sees the install as unfinished, so `pnpm build`, `vp run build` and the lint-staged pre-commit hook each re-run the install and die the same way; no commit can be made. Workaround: `pnpm install --frozen-lockfile --ignore-scripts` (husky has already set `core.hooksPath=.husky`).
- **Idea:** Drop the `.git/hooks` symlink from `postinstall` in BloomLibrary2 (husky's `core.hooksPath` already does the job), or make it skip when `.git` is not a directory.
- **Context:** BloomLibrary2 PR #634 (branch sentry-release); Claude Opus 5.5 from Andrew Polk's machine during preflight.


## 2026-12-02 — devin-review's poll loop takes a `pending` job as finished

- **Cut:** The sample loop in `devin-review` §2b treats any status other than `running` as terminal. A job for a new head sha can sit in `pending` with no `versions` at all, so the loop broke out at once, fetched `job-result/<id>/null` (`{"detail":"Version null not found"}`) and reported a finished review with no findings.
- **Idea:** Wait for `completed` (or an explicit failure status), not for "not running", and treat a job with no `versions` as still pending.
- **Context:** bloom-table PR #11, Claude Opus 5.5 from John Thomson's machine during preflight.

## 2026-12-02 — Preflight's PR-link dedup check matches any PR link on the card

- **Cut:** Phase 3 says to check `grep -i "github.com.*pull"` against the card's comments before posting `PR: <url>`. On BL-17169 an earlier comment mentioned a different PR (#8637) in passing, so the check said "already linked" and the new PR would never have been linked on the card. Posting it by hand then put the link on twice: a comment POST without `fields=` returns no `text`, so a `grep -c text` on the response looked like a failure and was retried.
- **Idea:** Have the check match the PR's own URL (`pull/<n>`), and note in `youtrack-api` that a comment POST should ask for `fields=id` so the response shows whether it worked.
- **Context:** BloomDesktop BL-17169, PR #8927; Claude Opus 5.5 from Steve McConnel's machine during preflight.

## 2026-12-02 — `record.mjs --check` fails after the squash that `request-peer-review` itself makes

- **Cut:** On a branch with master merged in, `record.mjs --check` passed in Step 1, then failed ("no walkaround has read this code") right after Step 2's squash, although `git diff <old> HEAD` was empty. The check excuses a base merge only when it sees the merge commit, and the squash (`reset --soft` to the merge base) removes that commit, so master's changes look like unreviewed edits. Every squashed branch that had master merged in will hit this.
- **Idea:** Have `--check` compare trees, not history: pass when the recorded tree, merged with the current base, gives the current tree (or when HEAD's tree equals a tree that passed). Until then, `before-merge-or-peer-review.md` could say the check is run before Step 2 only.
- **Context:** BloomDesktop BL-17215, PR #8903; Claude Opus 5.5 from Steve McConnel's machine during request-peer-review.

## 2026-12-02 — `yt` paths with `&` are split by a shell, so `$top` never arrives

- **Cut:** In `node ~/.claude/skills/bloom-services/tools.mjs youtrack "/agiles/89-5/sprints?fields=id,name,archived&$top=200"`, everything after the `&` is run as a separate command (`'$top' is not recognized as an internal or external command`, also with `%24top`). Without `$top` YouTrack returns only the first 42 sprints, so a current board such as "Bloom 6.6" looks absent. `youtrack-api` and `youtrack-create-issue` both show paths like that one. Writing `^&` instead of `&` (cmd's escape) works.
- **Idea:** Have the youtrack command pass the path to its HTTP call without going through a shell (or escape it), and until then note `^&` in `youtrack-api`'s Access section.
- **Context:** BloomDesktop BL-17215, creating follow-up card BL-17281; Claude Opus 5.5 from Steve McConnel's machine during youtrack-create-issue.
- seen again 2026-12-03: BL-17175, creating BL-17296/BL-17297; a `?query=...&fields=...` search broke the same way.
- seen again 2026-12-03: BL-17177, creating BL-17299; the sprint list came back without Bloom 6.6 and 6.7 until `^&`.

## 2026-12-01 — The report-chip patch's `clone` + `commit -am` can commit case-collided files

- **Cut:** `before-merge-or-peer-review.md`'s "Correcting the published preflight report's PR-state chip" clones `dev-process-artifacts` and runs `git commit -am`. On Windows the clone warns that `deciders/BloomDesktop-BL-16741-…` / `bloomdesktop-BL-16741-…` (and the BL-16822 pair) collided, and one of each pair shows as modified, so `-a` can commit one file's content over the other. This time the commit held only the report (checked afterwards), but nothing in the procedure guards it. `dev-process-artifacts.md` already says to use the contents API for exactly this case.
- **Idea:** Have the chip step fetch the file through the contents API, patch it, and PUT it back (no working tree), or at least `git add` only the one path; and merge or delete the two collided pairs.
- **Context:** BloomDesktop BL-17190, PR #8900, Claude Opus 5.5 from John Thomson's machine during merge-without-peer-review.

## 2026-12-01 — patch-report-chip.mjs changes the chip's label but not its data-pr-state

- **Cut:** On a decider report built by `build-form.mjs`, the chip sits in JSON-escaped page data (`data-pr-state=\"draft\"`). `patch-report-chip.mjs` matches only `data-pr-state="[a-z]+"`, so it rewrote the label to "Ready for review" and left the attribute at `draft`, while printing `patched`.
- **Idea:** Match an optional backslash before each quote (`data-pr-state=\\?"[a-z]+\\?"`) and keep it in the replacement; have the script fail when the attribute it expected to change is unchanged.
- **Context:** request-peer-review on BloomDesktop BL-17118, PR #8887; Claude Opus 5.5 from John Thomson's machine during request-peer-review.
- **Seen again 2026-12-03:** request-peer-review on BloomDesktop BL-17156, PR #8977 (Steve McConnel's machine); fixed the attribute by hand between the pr-state markers.

## 2026-11-30 — A short (8.3) path makes FullName-based relative paths garbage, and a backup script deleted its backup

- **Cut:** The Claude scratchpad path comes in 8.3 form (`C:\Users\JOHNTH~1\...`), but `Get-ChildItem` returns `FullName` in long form, so `$_.FullName.Substring($shortPath.Length)` gives a wrong relative path. A hand-rolled "copy changed files aside, check out master's, run a test, copy them back" script failed every `Copy-Item` and then ran its `Remove-Item` of the backup folder, losing uncommitted work. (`git checkout <rev> -- files` also staged master's versions.)
- **Idea:** Add to `windows-agent-gotchas`: normalize both sides with `(Resolve-Path x).Path` or `[IO.Path]::GetFullPath`; and to test a branch against base code, commit first (or `git stash push -m <tag>`) and use `git worktree`, never a hand-rolled backup folder.
- **Context:** BloomDesktop BL-17118, PR #8887; Claude Opus 5.5 following a prompt from John Thomson. The work was recovered from the session.

## 2026-11-19 — The `yarn` on PATH ignores `packageManager` and migrates a yarn 1 project to Yarn 4

- **Cut:** On Hatton's machine `yarn` resolves to the vite-plus shim (`C:\Users\hatto\.vite-plus\bin\yarn.exe`). In a package whose package.json says `"packageManager": "yarn@1.22.19"`, `yarn install` ran Yarn 4.18.1, printed "Migrated your project to the latest Yarn version", rewrote `yarn.lock` and added `.yarnrc.yml` and `.yarn/`. `corepack yarn ...` honors the field and runs yarn 1.
- **Idea:** Add a line to `windows-agent-gotchas`: in a repo with a yarn 1 lockfile, run `corepack yarn`, and check `yarn --version` before the first install.
- **Context:** BloomReader-Lite (`D:\dev\BloomReader-Lite`), Claude Fable 5.2 following a prompt from Hatton.

## 2026-11-16 — BloomDesktop: after a master merge that bumps a front-end package, Bloom shows only a spinner

- **Cut:** Preflight merged master, which bumped `@sillsdev/config-r`. After `pnpm install`, a restarted Bloom stayed on its loading spinner, and `run-bloom`'s `switchWorkspaceTab` said it could find no tab. The console showed that Vite was still serving its old pre-bundled copy: `does not provide an export named 'useConfigrValue'`. Neither `--restart` nor a reload fixed it. `launcherControl.mjs --shutdown`, then deleting `src/BloomBrowserUI/node_modules/.vite/deps`, then `--ensure-running` did.
- **Idea:** Have the launcher start Vite with `--force` (or clear `.vite/deps`) when `pnpm-lock.yaml` is newer than the cache, and have `run-bloom` print the page's console errors when the workspace never appears.
- **Context:** BL-17109 preflight, Claude Opus 5.5 from Hatton's machine during preflight.

## 2026-11-14 — devin-review: two runs at once overwrite each other's poll files

- **Cut:** Two agents ran `devin-review` at the same time from one session (PRs onset/lameta#180 and sillsdev/saymore-plugin#6). Both wrote `poll.sh`, `jobs.json` and `result.json` into the shared scratchpad folder; one overwrote the other's `poll.sh`, and the first agent stopped the other's poll before redoing its own from a subfolder.
- **Idea:** Have the skill write its working files into `<scratchpad>/devin-<owner>-<repo>-<n>/`.
- **Context:** preflight of four PRs at once, Claude Opus 5.5 from Hatton's machine during preflight.

## 2026-11-14 — devin-review's thread lookup misses threads that start with the attribution tag

- **Cut:** The skill finds an existing thread for a finding with `startswith("[Devin]")`, but TEAM-AGENTS.md's attribution rule puts `[<model> from <developer>'s machine during <skill>]` on the first line of every post, so the thread the skill itself posted is not found on the next round and could be posted twice.
- **Idea:** Match the finding's title anywhere in the first comment's body, or put `[Devin]` on the line after the tag and look for it there.
- **Context:** preflight of onset/lameta#179 and sillsdev/saymore-plugin#5, Claude Opus 5.5 from Hatton's machine during preflight.

## 2026-11-09 — dev-process-artifacts.md's contents-API snippet reads the wrong arguments

- **Cut:** The "Republishing one file" snippet builds the request body with `node -e '...const [,,html,msg,sha]=process.argv...' <file> <msg> <sha>`. Under `node -e` the first argument is `process.argv[1]`, not `[2]`, so it opens the commit message as the HTML file and dies with ENOENT. The snippet also has a `#` comment inside the JavaScript, which is a syntax error there. A script file using `process.argv.slice(2)` worked.
- **Idea:** Replace the inline snippet with a small `.mjs` (or `[,html,msg,sha]` and a `//` comment), in line with TEAM-AGENTS.md's advice against multi-line `node -e`.
- **Context:** publishing the BL-16859 preflight report, Claude Opus 5.5 from Hatton's machine during preflight.

## 2026-10-22 — wrangler run inside a repo rewrites that repo

- **Cut:** wrangler 4.152, run in a folder that has no `wrangler.jsonc`, configures the project it finds there for Workers. `wrangler pages project create` does this too, because it now hands Pages over to Workers. Run in a lameta checkout, it added `wrangler` to `package.json`, changed `pnpm-lock.yaml` and `vite.config.ts`, and ran `pnpm install`, which removed 128 packages. The command then failed with `ERR_PNPM_IGNORED_BUILDS`, and the only hint about the changes was in its log file.
- **Idea:** Add to the `windows-agent-gotchas` list in TEAM-AGENTS.md: run wrangler with `--cwd <folder outside the repo>` or `--config <file>`, and run `git status` afterwards.
- **Context:** lameta, Claude Opus 5.5 while writing the `share-lameta-alpha` skill.

## 2026-10-12 — add-human-test-ideas' "test-ideas" substring search can pick a human-facing reply

- **Cut:** `add-human-test-ideas` finds its comment by the substring `test-ideas` and updates the most recent match. On BL-16741 a later reply ("I rewrote the test-ideas comment above") matched too, so the most recent match was that reply, not the test-ideas comment. Caught only because the anchored edits failed.
- **Idea:** Match comments whose body starts with the marker line (`<!-- test-ideas -->` or the older `<!-- bloom-test-ideas -->`), not any comment containing the word.
- **Context:** BloomDesktop PR 8463, Claude Opus 5.5 during preflight.

## 2026-10-08 — BloomLibrary2 worktrees: postinstall fails, and pnpm then breaks every `pnpm exec` (incl. the pre-commit hook)

- **Cut:** In a BloomLibrary2 git worktree, `pnpm install`'s postinstall (`shx rm -rf .git/hooks && shx ln -s ../.husky .git/hooks`) fails because `.git` is a file there. pnpm's verify-deps-before-run then re-runs that failing install on every `pnpm exec`, including the husky pre-commit hook's `pnpm exec pretty-quick` / `lint-staged`, so `git commit` fails. `husky install` also rewrites `.husky/.gitignore` each time.
- **Idea:** Make the postinstall skip the hooks symlink when `.git` is not a directory (or drop it; `prepare: husky install` already exists), or document `export npm_config_verify_deps_before_run=false pnpm_config_verify_deps_before_run=false` (both are needed with pnpm 11; hooks still run) plus calling `node_modules/.bin/*` directly.
- **Context:** BL-17000-relogin worktree, PR BloomBooks/BloomLibrary2#625, Claude Opus 5.5 during preflight.

## 2026-07-23 — nx test runner hangs with no output; direct vitest is instant

- **Cut:** Running a package's tests through nx (`npm run … testonce` → `nx vite:test`, or
  `nx run-many --target test`) produced **zero output for 7+ minutes** while the node process
  stayed alive — indistinguishable from a hang. The identical suite run directly with
  `npx vitest run --config vitest.config.ts` (cd'd into the package) finished in ~4s. Made
  preflight's fast gate and full-suite steps unusable through nx.
- **Idea:** Figure out whether it's the nx daemon on this machine or output buffering in nx's
  task runner — try `nx reset`, `NX_DAEMON=false`, or check the daemon logs. If it's chronic,
  teach the preflight/run skills to fall back to per-package `vitest run` (the workaround used
  here) instead of going through nx.
- **Context:** Preflight run on EthnoLib (worktree `C:\dev\EthnoLib.worktrees\next`, PR #150),
  Windows 11, nx 20.4.6. Workaround: loop over packages, `cd $pkg && npx vitest run --config
  vitest.config.ts`.
- seen again: 2026-08-12 (EthnoLib CharacterVariants branch, Hatton's machine) — `nx run-many
  --target=test` over two packages overran a 10-minute timeout while per-package `npx vitest run`
  took ~2s each; NX_DAEMON=false did not help the test target. Same workaround.

## 2026-07-18 — One shared local Supabase stack, many parallel agents

- **Cut:** Parallel agents (and sessions) all share the single local Supabase stack for
  bloom-core-supabase. One agent's `supabase db reset` + reimport wiped another agent's
  in-place data scrub mid-task (books went 699→0→699 under it); the second agent only
  succeeded because it made its scrub idempotent and re-ran in a tight window.
- **Fix:** a rule in bloom-core-supabase's AGENTS.md. `supabase db reset` is never a way to
  check work: an agent runs it only when its task cannot be done without it, and asks the
  developer first, because the reset wipes the data that every other agent on the machine is
  using. A script that changes data in the local stack can be run twice with the same result,
  so that it survives a reset by someone else. No lock file and no database per task: a lock
  needs every agent to honor it and goes stale when a session dies, and a second stack needs
  its own ports and a full import for each task.
- **Context:** bloom-core-supabase readiness work 2026-07-18; CI-fixture agent vs a
  concurrent reset during B-track parallelism.

## 2026-10-17 — Vitest's browser tests can't start when Windows reserves port 63315

- **Cut:** In BloomDesktop, `pnpm exec vitest run` passed all the jsdom files but never ran the
  `*.browser.spec.ts` files: `listen EACCES: permission denied ::1:63315`, even with the Bash sandbox
  off. Port 63315 is Vitest browser mode's default API port, and this machine's TCP excluded port
  ranges (`netsh int ipv4 show excludedportrange protocol=tcp`, which Hyper-V and WinNAT reserve)
  included 63252-63351. The summary still printed "140 passed", so the run reads as green.
  `--browser.api.port` on the command line has no effect, because the browser project's own config
  does not inherit it.
- **Idea:** Set `browser.api.port` in the browser project of `vite.config.mts` to a port outside the
  usual reservations, or have the test script check the excluded ranges first. Meanwhile, a
  temporary config that copies the browser project with `api: { port: 63360 }` runs them.
- **Context:** BL-17020 undo, the whole-suite run before adding commits to PR 8484.
- seen again 2026-12-02 (merging master into PR 8609, BL-17110): the excluded range is now
  63301-63400, which still holds 63315. Adding `api: { port: 51735 }` to the browser block of
  `vite.config.mts` for the one run, then reverting it, ran them.

## 2026-11-10 — The reviewable CLI hangs from an agent's Bash call unless stdin is closed

- **Cut:** `reviewable review discussions list --pr=...` ran past the 120 s tool timeout with no
  output. The CLI reads stdin, and the agent's Bash call leaves stdin open, so it waits for input
  forever. `... </dev/null` returned in a few seconds. The `reviewable-replies` skill shows the
  read-only commands without a redirect.
- **Idea:** In `reviewable-replies`, add `</dev/null` to every command that takes no body (state,
  list, view, publish), and say why.
- **Context:** BL-16859, replying to review comments on PR 8557.

## 2026-11-16 — patch-report-chip.mjs cannot put a report's chip back to draft

- **Cut:** CLAUDE.md asks whether to convert a ready PR back to draft after a code push. When the
  developer says yes, the published preflight report still says "Ready for review", but
  `patch-report-chip.mjs` takes only `ready` or `merged`. I edited the marked span by hand.
- **Idea:** Accept `draft` too, writing `data-pr-state="draft"` and "Draft PR".
- **Context:** BL-16822, answering John Thomson's review of PR 8530.
