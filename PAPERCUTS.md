Note: When resolving a git merge conflict in this file, keep both sides' entries unless they can be merged. See the "papercuts" skill for more info.

---

## 2026-12-07 — The preflight report lists decisions with no way to answer them

- **Cut:** John opened the preflight report for PR 9082 and found its open decisions without controls, as `references/report-artifact.md` says it should be ("The page has nothing to fill in"). The decider form that preflight then ran was outside an Orca chat, so it opened as a separate browser page and printed nothing to the session; John answered in the chat instead.
- **Idea:** Give the report the decider's controls (or embed the decider page in it), or put a prominent link from the report's decisions to the live form, so the page a developer opens is where they answer.
- **Context:** BloomDesktop BL-17269, PR 9082; Claude Opus 5.5 following a prompt from John Thomson.

## 2026-12-07 — The Supabase CLI's default local ports fall inside a range that Windows reserves

- **Cut:** On John's machine, `supabase start` could not bind its default ports 54321 (API) and 54322 (Postgres), because the TCP excluded port ranges that Hyper-V and WinNAT reserve (`netsh int ipv4 show excludedportrange protocol=tcp`) included 54255-54354. The Docker error names the port and does not say that Windows reserved it.
- **Idea:** A line in `windows-agent-gotchas`: when a local server cannot bind a port, check the excluded ranges first. For Supabase, move the ports in `supabase/config.toml` (bloom-accounts uses 553xx), and write the chosen ports where every agent and script reads them.
- **Context:** bloom-accounts, first local Supabase stack; a subagent of Claude Fable 5.2 following a prompt from Hatton. The Vitest entry of 2026-10-17 below is the same cause on another port.

## 2026-12-07 — The team rule puts a test run's log inside the folder Playwright empties

- **Cut:** TEAM-AGENTS.md "Every test run keeps the evidence of its failures" says to keep the console output in `<folder>/run.log`, where `<folder>` is the run's own `--output` folder. Playwright empties `--output` as it starts, so it deleted that `run.log` part way through the run, and the failing test's `trace.zip` that was left would not unzip. The run's error message was lost.
- **Idea:** Have the rule say to put the log beside the folder (`<folder>.log`), not inside it.
- **Context:** BloomDesktop BL-17269, running `tables-core.spec.ts`; Claude Opus 5.5 following a prompt from John Thomson.

## 2026-12-07 — Two preflight reports whose names differ only in case show as an uncommitted change forever on Windows

- **Cut:** `dev-process-artifacts` tracks both `deciders/BloomDesktop-BL-16822-inline-4-interactions.html` and `deciders/bloomdesktop-bl-16822-inline-4-interactions.html`. A Windows checkout can hold only one of them, so `git status` always shows the other as modified, with a diff of over 200 lines. It reads as someone's unpublished rewrite of a report, and a session spent a decider question on whether to publish or discard it.
- **Idea:** Have the preflight report's file name take the repo's name in one fixed case (`report-artifact.md` says `deciders/<sourceRepo>-<branch>.html` and does not say which), and delete the older of each pair that already collides (`git ls-files | sort -f | uniq -di` finds them).
- **Context:** bloom-team-skills PR 25; Claude Fable 5.2 from Hatton's machine during preflight.

## 2026-12-07 — A clean Greptile re-review posts no review, so preflight's wait never ends

- **Cut:** after a `@greptile-apps review` re-trigger, Greptile reviewed the new commit but only edited its summary comment ("Reviews (3) · Last reviewed commit: …", "no new actionable issues"). It posted no PR review object and no check run. preflight's rule for a comment-posting bot ("a review/comment dated after the latest commit") therefore never matched, and a wait on `pulls/<n>/reviews` ran to the 30-min cap although Greptile had finished minutes earlier.
- **Idea:** In preflight's Phase 4 step 5, say that Greptile is complete for HEAD when its summary comment's "Last reviewed commit" link names the HEAD sha (check `issues/<n>/comments` for that link, not only `pulls/<n>/reviews`).
- **Context:** bloom-image-gallery PR 28 (BL-17152), Claude Opus 5.5 from Andrew Polk's machine during preflight.

## 2026-12-03 — youtrack-upload can't attach a Playwright trace (HTTP 413)

- **Cut:** `tools.mjs youtrack-upload BL-17296 trace.zip test-failed-1.png` got HTTP 413 from Cloudflare in front of the tool server, because the e2e trace was 172 MB. Nothing was attached, not even the small screenshot, and node then crashed with `Assertion failed: !(handle->flags & UV_HANDLE_CLOSING), file src\win\async.c`. Uploading the screenshot alone worked.
- **Idea:** Have youtrack-upload check each file's size first, upload the ones that fit and name the ones that don't; and say in `youtrack-api` what the limit is and where a big trace should go instead.
- **Context:** BloomDesktop BL-17175 (PR 8936), filing the e2e hang as BL-17296; Claude Opus 5.5 from Steve McConnel's machine during youtrack-create-issue.

## 2026-12-02 — BloomLibrary2's install fails in a git worktree, and then every commit fails

- **Cut:** BloomLibrary2's `postinstall` (`husky install && shx rm -rf .git/hooks && shx ln -s ../.husky .git/hooks`) fails in an Orca worktree, where `.git` is a file, not a folder (`ln: ENOENT ... .git/hooks`). pnpm then sees the install as unfinished, so `pnpm build`, `vp run build` and the lint-staged pre-commit hook each re-run the install and die the same way; no commit can be made. Workaround: `pnpm install --frozen-lockfile --ignore-scripts` (husky has already set `core.hooksPath=.husky`).
- **Idea:** Drop the `.git/hooks` symlink from `postinstall` in BloomLibrary2 (husky's `core.hooksPath` already does the job), or make it skip when `.git` is not a directory.
- **Context:** BloomLibrary2 PR #634 (branch sentry-release); Claude Opus 5.5 from Andrew Polk's machine during preflight.
- seen again 2026-10-08: BL-17000-relogin worktree, PR BloomBooks/BloomLibrary2#625. The re-run comes from pnpm's verify-deps-before-run, and `husky install` also rewrites `.husky/.gitignore` each time. Another workaround: `export npm_config_verify_deps_before_run=false pnpm_config_verify_deps_before_run=false` (pnpm 11 needs both), and call `node_modules/.bin/*` directly.


## 2026-12-02 — Preflight's PR-link dedup check matches any PR link on the card

- **Cut:** Phase 3 says to check `grep -i "github.com.*pull"` against the card's comments before posting `PR: <url>`. On BL-17169 an earlier comment mentioned a different PR (#8637) in passing, so the check said "already linked" and the new PR would never have been linked on the card. Posting it by hand then put the link on twice: a comment POST without `fields=` returns no `text`, so a `grep -c text` on the response looked like a failure and was retried.
- **Idea:** Have the check match the PR's own URL (`pull/<n>`), and note in `youtrack-api` that a comment POST should ask for `fields=id` so the response shows whether it worked.
- **Context:** BloomDesktop BL-17169, PR #8927; Claude Opus 5.5 from Steve McConnel's machine during preflight.

## 2026-12-01 — The report-chip patch's `clone` + `commit -am` can commit case-collided files

- **Cut:** `before-merge-or-peer-review.md`'s "Correcting the published preflight report's PR-state chip" clones `dev-process-artifacts` and runs `git commit -am`. On Windows the clone warns that `deciders/BloomDesktop-BL-16741-…` / `bloomdesktop-BL-16741-…` (and the BL-16822 pair) collided, and one of each pair shows as modified, so `-a` can commit one file's content over the other. This time the commit held only the report (checked afterwards), but nothing in the procedure guards it. `dev-process-artifacts.md` already says to use the contents API for exactly this case.
- **Idea:** Have the chip step fetch the file through the contents API, patch it, and PUT it back (no working tree), or at least `git add` only the one path; and merge or delete the two collided pairs.
- **Context:** BloomDesktop BL-17190, PR #8900, Claude Opus 5.5 from John Thomson's machine during merge-without-peer-review.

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

## 2026-12-07 — A node_modules shared into a scratch worktree is deleted along with it

- **Cut:** To compare typecheck errors with master, I made a scratch `git worktree add` of
  origin/master and ran `ln -s <worktree>/node_modules node_modules` in it from Git Bash. Without
  native symlinks Git Bash copies the folder instead, and pnpm's top-level packages are junctions
  into the real `node_modules/.pnpm`, so the copy kept pointing at the real packages.
  `git worktree remove --force` then deleted through those junctions, emptying `typescript` and
  others in the real worktree. Plain `pnpm install` said "Already up to date" and then failed with
  ENOENT; `pnpm install --force --frozen-lockfile` restored it.
- **Idea:** Add this to `windows-agent-gotchas`: never share a pnpm `node_modules` into a scratch
  checkout. Run `pnpm install --frozen-lockfile` there instead, or compare against a stash-free
  WIP commit in the same worktree.
- **Context:** BL-17152, bloom-image-gallery preflight.
