Note: When resolving a git merge conflict in this file, keep both sides' entries unless they can be merged. See the "papercuts" skill for more info.

---

## 2026-11-26 — Orca mail to a chat on a paired computer is declined with no reason

- **Cut:** The Greenhouse Supervisor, an Orca bot on John's Mac mini, sent new mail to an Orca chat on Optiplex7000 with `orca orchestration send --on-client Optiplex7000 --to orca_session_id:<chat id>`. Orca accepted the send and gave it a message id. Then the message came back with only "Declined on Optiplex7000.": no reason, and no approval prompt in the chat. Orca's help says `--on-client` is for `--to bot:<id>`, not a chat session. A bot can answer mail from a chat but cannot start a conversation with one.
- **Idea:** Report to Orca: when a session cannot be a target, refuse the send at once and say why, rather than accept it and decline it later. Until then, a bot that has to raise something without being asked should write a GitHub issue or mail a bot, not a chat.
- **Context:** greenhouse, testing whether the Supervisor can report bugs to a dev session. Claude Opus 5.5 following a prompt from Hatton.
- **Seen with it:** a second `orca orchestration reply` to the same message is refused ("You already answered that request, so send new mail if there's more to say"). With new mail declined, a bot has no way to correct or add to an answer it has sent.

## 2026-11-24 — pnpm 11 says "Already up to date" after a rebase changed the lockfile, and installs nothing

- **Cut:** After rebasing a BloomDesktop branch onto master, whose `pnpm-lock.yaml` moved `bloom-player` from 2.22.0-alpha.2 to alpha.3, `pnpm install` in `src/BloomBrowserUI` printed "Already up to date" in 0.3 s, even with `--frozen-lockfile --force` and with `node_modules/.pnpm/lock.yaml` deleted. alpha.2 stayed installed, and master's new `gamePlayMode.spec.ts` failed 2 tests in a way that looked like a bug in the branch. Deleting `node_modules/.pnpm-workspace-state-v1.json` made the next `pnpm install` do the real install (77 s), and the tests passed.
- **Idea:** Add it to `windows-agent-gotchas` (or the repo's front-end AGENTS.md): after a rebase or merge, if a test from the base fails only on your branch, compare `node_modules/<pkg>/package.json` versions with the lockfile, and delete `.pnpm-workspace-state-v1.json` before reinstalling.
- **Context:** BL-17042 (BloomDesktop PR #8516) rebase, Claude Opus 5.5 following a prompt from Andrew Polk.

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

## 2026-11-07 — Orca's plugin check, types and scenario shots fail on this install

- **Cut:** On Orca 1.4.248, `orca plugin types` and `orca plugin create --template worker-panel` fail with ENOENT for `resources/plugins/declarative/orca.d.ts`, so the plugin has no typings and `tsc` cannot run. `orca plugin check` and `orca plugin shot --scenario` fail with `orca-testing.mjs: cannot import "./orca-runtime.mjs": no such file in the plugin`, so no panel test or scenario check runs. The workaround was to transpile with esbuild for syntax only, and to screenshot the live panel with `orca plugin shot <key> --panel <id>` after focusing a worktree.
- **Idea:** Retry after the pending Orca update (1.4.253); if it still fails, report it to Orca. Until then, say in the dashboard's plugin docs that `orca plugin check` cannot verify the panels.
- **Context:** building `dashboard/worktree-panel`, Claude Opus 5.5 following a prompt from Hatton.

## 2026-10-22 — wrangler run inside a repo rewrites that repo

- **Cut:** wrangler 4.152, run in a folder that has no `wrangler.jsonc`, configures the project it finds there for Workers. `wrangler pages project create` does this too, because it now hands Pages over to Workers. Run in a lameta checkout, it added `wrangler` to `package.json`, changed `pnpm-lock.yaml` and `vite.config.ts`, and ran `pnpm install`, which removed 128 packages. The command then failed with `ERR_PNPM_IGNORED_BUILDS`, and the only hint about the changes was in its log file.
- **Idea:** Add to the `windows-agent-gotchas` list in TEAM-AGENTS.md: run wrangler with `--cwd <folder outside the repo>` or `--config <file>`, and run `git status` afterwards.
- **Context:** lameta, Claude Opus 5.5 while writing the `share-lameta-alpha` skill.

## 2026-10-20 — youtrack-create-issue's sprint endpoint returns 404

- **Cut:** Step 3 of `youtrack-create-issue` adds the issue to the release sprint with `POST /api/agiles/89-5/sprints/93-213/issues` and `{"id":"<numeric id>"}`. As the Bot, that returned HTTP 404, so the following `State Ready For Work` command failed with "Set Kanban Board before leaving Incoming". The command `Kanban Board Bloom 6.5` through `POST /api/commands` set the field at once.
- **Idea:** Replace step 3 with the `Kanban Board Bloom <version>` command (the field's values are named like the sprints, e.g. `Bloom 6.5`).
- **Context:** creating BL-17026, Claude Opus 5.5 during youtrack-create-issue.
- **Note (2026-10-22):** caused by using an archived board, not a broken endpoint. Sprint `93-213`
  is Bloom 6.5, which was already archived on 2026-10-20; the same call adding BL-17040 to the live
  Bloom 6.6 sprint (`93-216`) returned 200. The skill now says never to create a card on an
  archived board.

## 2026-10-15 — Breaking the source on purpose can break an e2e run that uses the same dev server

- **Cut:** An e2e run whose Bloom loads its UI from a worktree's Vite dev server runs whatever source is on disk at that moment. An agent that breaks the source on purpose, for a minute, to check that its tests catch the breakage can make a concurrent e2e run fail in a way the real code doesn't. This is a risk; it was not proven to cause the failure that raised it.
- **Idea:** Say in the testing guidance (TEAM-AGENTS.md or BloomDesktop's AGENTS.md) that such deliberate breakage belongs in a separate copy (another worktree or a scratch copy of the files), never in a worktree whose dev server an e2e run may be using.
- **Context:** BloomDesktop worktree D:\undo (more-undo-exploration); an undo-routing.spec.ts failure that couldn't be reproduced afterwards. Claude Opus 5.5 following a prompt from Hatton.

## 2026-10-12 — add-test-ideas' "test-ideas" substring search can pick a human-facing reply

- **Cut:** `add-test-ideas` finds its comment by the substring `test-ideas` and updates the most recent match. On BL-16741 a later reply ("I rewrote the test-ideas comment above") matched too, so the most recent match was that reply, not the test-ideas comment. Caught only because the anchored edits failed.
- **Idea:** Match comments whose body starts with the marker line (`<!-- test-ideas -->` or the older `<!-- bloom-test-ideas -->`), not any comment containing the word.
- **Context:** BloomDesktop PR 8463, Claude Opus 5.5 during preflight.

## 2026-10-08 — BloomLibrary2 worktrees: postinstall fails, and pnpm then breaks every `pnpm exec` (incl. the pre-commit hook)

- **Cut:** In a BloomLibrary2 git worktree, `pnpm install`'s postinstall (`shx rm -rf .git/hooks && shx ln -s ../.husky .git/hooks`) fails because `.git` is a file there. pnpm's verify-deps-before-run then re-runs that failing install on every `pnpm exec`, including the husky pre-commit hook's `pnpm exec pretty-quick` / `lint-staged`, so `git commit` fails. `husky install` also rewrites `.husky/.gitignore` each time.
- **Idea:** Make the postinstall skip the hooks symlink when `.git` is not a directory (or drop it; `prepare: husky install` already exists), or document `export npm_config_verify_deps_before_run=false pnpm_config_verify_deps_before_run=false` (both are needed with pnpm 11; hooks still run) plus calling `node_modules/.bin/*` directly.
- **Context:** BL-17000-relogin worktree, PR BloomBooks/BloomLibrary2#625, Claude Opus 5.5 during preflight.

## 2026-10-05 — `reviewable-replies` cannot start a new thread, and its Bash recipe hangs

- **Cut:** the installed `reviewable` CLI (1.0.1) has no `discussions create`, so a reviewer's
  "post a comment on this line" can't be done; 1.3.1 (`pnpm dlx reviewable@1.3.1`) has it, but
  its `location` needs Reviewable's internal file key, found only via `review files list`. Every
  `reviewable` call from the Bash tool hung with no output (even under `timeout 60`); the same
  calls from PowerShell via `cmd /c "... < body.json > out.txt"` worked at once.
- **Idea:** in `reviewable-replies`, bump the CLI to 1.3.x, add the create recipe (files list →
  file key → `discussions create`, which leaves a draft), and make the PowerShell/cmd form the
  primary one instead of Bash.
- **Context:** reviewing PR 8388 (BL-16902) for Hatton.

## 2026-10-02 — Vite+ downloads pnpm 12.8.1, which then will not run

- **Cut:** `vp create vite -- <name> --template react-ts` wrote `devEngines.packageManager` pnpm
  12.8.1 into package.json and downloaded it under `D:\.pnpm-store\v11\links\@\pnpm\12.8.1\`, but
  every `vp install` then failed: `'...\node_modules\pnpm\pnpm' is not recognized as an internal
  or external command`.
- **Idea:** Find out why the downloaded pnpm has no runnable entry point. Until then, the
  workaround is to set `devEngines.packageManager.version` to the globally installed pnpm (11.0.3).
- **Context:** D:\coanda scaffold, vp v0.2.1, hit by Hatton's agent.

## 2026-09-27 — `curl -F file=@/c/...` in Git Bash uploads nothing and says nothing

- **Cut:** Git Bash's `curl` is the mingw64 build, which does not translate MSYS paths inside
  `-F "file=@/c/Users/..."`. The `youtrack-api` attachment upload then returned an empty body with
  exit 0 and attached nothing; only listing the attachments afterwards showed it had failed.
- **Idea:** In `youtrack-api` (and `pr-attach`, if it takes paths the same way), say to pass a
  Windows path (`C:/Users/...`) to `-F`, and add `-w '%{http_code}'` to the upload example so a
  silent failure shows.
- **Context:** BL-16931 preflight, attaching a screenshot to the card.

## 2026-09-23 — Orca-started workers cannot build a worktree's front end without an auto-mode allow line

- **Cut:** a Claude worker following `add-e2e-test` in its own worktree was refused `pnpm build`
  by the auto-mode classifier ("Modify Shared Resources"), refused again after the developer added
  `Bash(pnpm -C * build)` to `permissions.allow` (the worker had appended `> log 2>&1`, so the
  pattern no longer matched, and a go-ahead relayed by the controller session was read as an
  "Auto-Mode Bypass"). The controller may not run it on the worker's behalf. BL-16777's card sat
  blocked for over an hour on a five-minute build.
- **Idea:** what worked was a plain-language entry in `autoMode.allow` in `~/.claude/settings.json`
  ("Building BloomDesktop into a worktree's own output folder … while writing or running BloomE2E
  tests in a worktree no developer is running Bloom from, as the add-e2e-test skill directs"). Put
  that sentence in `add-e2e-test` and `improve-test-automation-coverage` as a one-time setup step,
  and tell workers to run the build without output redirection so allow patterns match.
- **Context:** the 2026-09-23 UI-test run over John's 6.6 cards; worker in D:/grid-calendar.

## 2026-09-22 — `ln -s` in Git Bash copies a skill folder instead of linking it

- **Cut:** `ln -s /d/bloom-team-skills/bloom-docs/ ~/.claude/skills/bloom-docs` reported no
  error, and the result was a plain directory holding a copy of the files. Without Windows
  developer-mode symlinks, MSYS falls back to copying, so a skill linked that way goes stale on
  the next pull. `ls -la` shows `drwx` where a real link shows `lrwx`.
- **Idea:** add it to `windows-agent-gotchas` and to TEAM-AGENTS.md's trap index: link skills
  with `New-Item -ItemType Junction` (what `update-team-skills` does), or just run that skill.

## 2026-09-16 — A `| tail` inside an `&&` chain hides the failure, and the next command runs anyway

- **Cut:** `git checkout Version6.5 2>&1 | tail -2 && git merge --ff-only origin/Version6.5 2>&1 | tail -2`
  — the checkout failed ("already checked out at D:/bl-65"), but a pipeline's exit status is the
  *last* command's, so `tail` returned 0 and the `&&` let the merge run on the branch I was still
  on. It fast-forwarded a feature branch onto Version6.5 silently; nothing in the output said the
  first half had failed. Piping a git command through `tail`/`head`/`grep` to keep the output
  short is exactly when this bites.
- **Idea:** in a guarded chain, never pipe the guard. Run the command bare, or `set -o pipefail`
  first, or split it into separate tool calls and read the result. Possibly a line in the shell
  section of TEAM-AGENTS.md next to the "never `cd`" rule.
- **Context:** D:\bloom, moving the AI image editor pin to dist-v0.2.3; caught and reset within
  the same turn, no push happened.

## 2026-09-05 — A worktree named `*-tests` made vitest coverage exclude the whole tree
- **Cut:** In bloom-table, `coverage.exclude: ["tests/**"]` in `vite.config.ts` reported 0 of 0
  files with no warning. The pattern is matched against the absolute path, and the worktree was
  `D:/more-e2e-tests`, whose own directory name ends in `tests`, so every file was excluded.
  Anchoring the pattern as `./tests/**` did not help.
- **Idea:** Name what to measure, not what to skip: `coverage.include: ["src/**"]`. Worth a line
  in the worktree-naming guidance in TEAM-AGENTS.md, because Orca worktree names are free text and
  `tests`, `dist` or `src` at the end of one silently changes what such globs match.
- **Context:** bloom-table branch `more-e2e-tests`, Phase 0 of `plans/005-test-coverage-for-shipping.md`.

## 2026-09-02 — The worktree git guard fires on the string "github.com" in a URL

- **Cut:** In a worktree-isolated session, three commands were refused with "this command names
  git in a form too complex to verify that it stays inside the worktree" — none of them invoked
  git at all. The trigger was the literal substring `git` inside `github.com` in a `curl` URL
  (Devin's `?pr_path=github.com%2FBloomBooks%2F…`) and in a `gh api` body containing an Actions
  run link. It also fired on a `gh api … --input file.json` line with a `$(cat …)` in it.
- **Idea:** Have the guard recognise `gh`/`curl`/`github.com` as not-git before deciding a command
  is an unverifiable git invocation; at minimum, don't match `git` inside a longer token.
  Workaround: put the payload in a scratchpad file with the Write tool and pass its path, and
  build JSON payloads with a small script file rather than inline.
- **Context:** BloomDesktop PR #8280 preflight, 2026-09-02. Cost ~5 extra turns across the Devin
  poll loop and mirroring a finding.

## 2026-08-06 — The Remove-Item safety hook mis-parses a quoted path containing a space

- **Cut:** `Remove-Item "C:\Screenshot History\some file.png" -Force` was refused with
  `Remove-Item on system path '"C:\Screenshot' is blocked. This path is protected from removal.`
  The guard splits the command on whitespace before honouring the quotes, so it judges the
  leading fragment `"C:\Screenshot` rather than the real path, and every path with a space in a
  top-level folder name reads as a protected root. The whole tool call is refused, not just the
  one cmdlet, so anything chained after it silently does not run either.
- **Idea:** Teach the guard to parse the argument as PowerShell does (respect quotes, and
  `-LiteralPath`) before matching against the protected list. Meanwhile the workarounds are
  `[System.IO.File]::Delete($full)` or `Remove-Item -LiteralPath $full`, and it is worth
  building the path with `Join-Path` into a variable rather than inlining a quoted literal.
- **Context:** Hit on Hatton's machine while an agent cleaned up its own test files under
  `C:\Screenshot History` during work on the screen-tray project.

## 2026-07-28 — Markdown links in Claude Code replies aren't clickable in Orca's terminal

- **Cut:** `[BL-16618](https://…)` in a chat reply renders coloured + underlined but does
  nothing on click, and the URL is hidden inside the markup so it can't be copied either —
  strictly worse than plain text. Cause is Claude Code's hyperlink gate, not Orca: it emits OSC 8
  only for `WT_SESSION`, or `TERM_PROGRAM` in {ghostty, Hyper, kitty, alacritty, iTerm.app,
  iTerm2, WezTerm, vscode}, or JediTerm/alacritty. Orca sets `TERM_PROGRAM=Orca`, which matches
  nothing, so hyperlinks are suppressed. Orca's own terminal is fine — it bundles xterm.js with
  `OscLinkService` + `WebLinksAddon` (which is why *bare* URLs are clickable).
- **Idea:** Fixed locally with `"FORCE_HYPERLINK": "1"` in the `env` block of
  `~/.claude/settings.json` (scoped to Claude Code; a machine-wide env var would force
  hyperlinks on every CLI). Worth asking Orca to set `FORCE_HYPERLINK` itself when it launches
  an agent, and/or asking Anthropic to add `Orca` to the allowlist. Note Claude Code checks an
  embedder handshake (`attacherCaps.hyperlinks`) *before* the env var, so if Orca ever declares
  that capability explicitly it wins over `FORCE_HYPERLINK`.
- **Context:** Found 2026-07-28 while reporting BL-16618 links; guidance to prefer bare URLs in
  chat replies added to `TEAM-AGENTS.md` regardless, since it survives copy-paste and doesn't
  depend on the reader's terminal.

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

## 2026-07-18 — Background subagents go idle without delivering their final report

- **Cut:** Claude Code background agents (Agent tool) frequently finish and emit only an
  `idle_notification` — the final report never arrives until the coordinator sends a
  SendMessage ping asking for it, which then works immediately. Hit 5 times in one
  session (roughly half of all spawned agents); each costs a round-trip and user-visible
  delay.
- **Idea:** Investigate whether this is a harness bug or a prompt-shape issue (agents may
  be ending on a tool call instead of final text). If prompt-shape: add a standard
  "your final message must be the report, output it as plain text last" line to our
  agent-spawning conventions; if harness: report upstream.
- **Context:** bloom-core-supabase readiness session 2026-07-18, agents on sonnet+opus.
- seen again: 2026-07-18 (decisions round) — opus agent idled twice without its report even
  after a SendMessage ping; coordinator gave up and read the working-tree diff instead,
  which worked fine as a fallback. The "final message must be the report" prompt line was
  present and did not help.

## 2026-07-18 — Orca worktree rm hangs on zombie PTYs; workaround is sending "exit"

- **Cut:** `orca worktree rm --force` fails with "Timed out waiting for physical PTY
  teardown" / "Failed to physically stop every PTY" even after `orca terminal stop` and
  `orca terminal close` both report success (`ptyKilled: true`); the terminals stay listed as
  `connected: true` and the worktree dir stays locked (cwd of the live shell).
- **Idea:** Report upstream to Orca. Until fixed: `orca terminal send --text "exit" --enter`
  to each stuck shell (send `/exit` first if a TUI agent like claude is running in it), then
  `worktree rm` succeeds and locked dirs become deletable.
- **Context:** Hit removing failed SupabaseMigration worktrees of the blorg repo (Windows,
  Git Bash PTYs).

## 2026-07-17 — Machine-wide SUPABASE_* env vars silently redirect tools to a cloud project

- **Cut:** John's machine has global `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` env vars
  pointing at a real cloud Supabase project (live service key). Any tool reading the
  conventional `SUPABASE_*` names targets that project instead of the local stack — the new
  sync-tool in bloom-core-supabase nearly wrote sample data into it before a Parse-side error
  stopped the run.
- **Idea:** Tools should use app-specific env names (sync-tool now uses `SYNC_*`) and refuse
  non-localhost writes without an explicit opt-in flag. Also review whether those global env
  vars should be removed from the machine (deploy creds belong in per-repo `.env` files).
- **Context:** Hit while building `packages/sync-tool` in bloom-core-supabase (Local
  Supabase + Blorg milestone).

## 2026-07-14 — plannotator-last shows a blank page when reviewing plans

- **Cut:** `/plannotator-last` runs `plannotator annotate-last`, which annotates the *last
assistant chat message*. After plan-mode work the last message is often a one-liner, so the
review page looks empty/broken; one invocation also died with exit code 4 after an
interrupted turn, and retries left multiple zombie plannotator instances on different ports.
- **Idea:** Teach the skill (or the CLI) a plan-file mode: `plannotator annotate-last --stdin --gate < <plan-file>` works today; the skill could locate the current session's plan file
automatically, kill stale instances, and print the localhost URL.
- **Context:** Hit while reviewing the AI-source-bubbles batch plan in BloomDesktop.
- **Cut:** An agent driving Bloom (or another GUI app) gets stuck because a native dialog box
opened that it doesn't see; John has to notice and dismiss it by hand.
- **Idea:** Detection/notification: a watcher that spots unexpected top-level windows/dialogs
during agent runs and either alerts John or auto-dismisses known-safe ones; or make the
run-bloom skill screenshot-check for dialogs when the app seems unresponsive.
- **Context:** Recurring across agent sessions driving Bloom.exe/WebView2.

## 2026-07-29 — The Read tool renders `//` as `\` in some source files, so comments look like syntax errors
- **Cut:** Reading `packages/lib/src/4-generate-html/html-generator.ts` with the Read tool, several
  line comments came back with the `//` replaced by a single backslash — e.g.
  `const MARGIN_PX = 12 * MM_TO_PX; \ --page-margin: 12mm` and
  `return i < count - 1 ? 1 \ 2 ** (i + 1) : 1 / 2 ** i;`. Both are valid `//` in the file
  (confirmed with `grep | cat -A`). The mangling is *inconsistent within one Read* — some `//`
  survive, some don't — and it lands on real code (`1 \ 2 **` reads as a broken expression), so I
  stopped mid-investigation to check whether the repo was actually corrupt.
- **Idea:** Worth reporting upstream as a Read/display bug. Meanwhile: if a Read shows a lone `\`
  where an operator or comment marker belongs, don't trust it — confirm with `grep -n … | cat -A`
  before concluding the source is broken. Never "fix" such a line based on Read output alone; an
  edit built on the mangled text would corrupt a file that was fine.
- **Context:** investigating a BloomBridge origami/overflow bug; reading `HtmlGenerator.pagePx` and
  `origamiPaneRect`.

## 2026-08-06 — Chrome MCP `computer` screenshots dead in this session; `chrome-devtools-cli` covered for it
- **Cut:** Every `mcp__claude-in-chrome__computer` action with `action: screenshot` failed with
  "Script injection timed out after 5000ms — the page is busy or mid-navigation", including on a
  freshly-loaded `https://example.com` in a brand new tab. So it was not the page: the extension's
  capture path was simply broken for the whole session. `javascript_tool`, `navigate`,
  `read_console_messages` and `tabs_*` on the *same* tab all worked fine throughout, which makes the
  failure easy to misread as "my app is hanging" and send you debugging a nonexistent render loop.
  I burned several round trips proving the page was idle (patched `console.log` and counted calls
  over 1s: zero) before concluding the tool was at fault.
- **Idea:** When `computer screenshot` times out, don't debug the page — first sanity-check the tool
  against `example.com` in a new tab. If that fails too, fall back to the `chrome-devtools-cli`
  skill: `chrome-devtools new_page <url>` then `chrome-devtools take_screenshot --filePath <png>`
  worked first try. Two gotchas with that fallback: it drives its **own** Chrome instance (separate
  profile, so localStorage from the extension-driven tab is not there — seed it with
  `evaluate_script`), and `evaluate_script` rejects a multi-line arrow function ("Unexpected token
  ')'"), so collapse the script to one line before passing it. Remember `chrome-devtools stop` at
  the end; `new_page` also holds the terminal until the daemon is stopped, so run it backgrounded.
- **Context:** verifying the config-r prototyper's three-pane layout (Phase 0 + 1) in the browser.
- **seen again 2026-09-11:** two more `evaluate_script` traps, both from its argument splitting.
  It splits the script on spaces, so any selector containing a space — `[data-q="Q2 leave-comment"]`
  — is torn into separate args and comes back as `Element uid "..." not found`; `--args` does not
  help, as those are read as element UIDs, not strings. Worse, the split fragments are then
  interpreted by the shell, which silently created three junk files in the repo working tree
  (`1+1`, `document.documentElement.clientWidth`, ...) that would have been committed unnoticed.
  Workaround: keep the whole script space-free outside string literals, or select without spaces
  and compare attributes in JS. Check `git status` after driving the CLI.
- **seen again 2026-08-19:** same failure across a whole session, on a local Vite dev server and
  its `vite preview` build alike, in a fresh tab. `javascript_tool`, `navigate`,
  `read_console_messages` and `tabs_close_mcp` all worked on that tab throughout. Verified a new
  dashboard tab entirely through the DOM instead: read back the SVG geometry and the rendered
  labels, dispatched `click` on the regions, and drove the filter box with the native value
  setter plus an `input` event. That was enough to catch a real bug (a filter left over from the
  previously selected region), so DOM-reading is a workable substitute for anything but pure
  appearance.
- **seen again 2026-08-24:** same failure for a whole session on Google Sheets, a localhost Vite
  dev page, and every other tab: `computer screenshot` and `get_page_text` timed out on every
  attempt, while `navigate`, `read_console_messages` and `tabs_*` worked. The `chrome-devtools-cli`
  fallback again worked first try (new_page, take_snapshot, click, take_screenshot), and it was
  enough to verify the bloom-budget-tracker dashboard visually and drive its review-queue flow.

## 2026-08-13 — The Edit tool cannot touch a line containing a zero-width character
- **Cut:** ESLint's `no-irregular-whitespace` flagged a literal U+200B in a spec assertion
  (`expect(entries).not.toContain("​")` written with the real character). Every attempt to
  replace it with `Edit` failed: pasting the line into `old_string`/`new_string` loses the
  zero-width character somewhere between reading the file and the tool comparing strings, so the
  call comes back "No changes to make: old_string and new_string are exactly the same" — even
  though the file on disk plainly differs from what I asked for. `Read` shows the line; the
  invisible character just doesn't survive the round trip. Three wasted calls, and the failure
  message actively misleads (it says my two strings match, not that the *file* couldn't be
  matched).
- **Idea:** Don't try to edit a line whose content includes an invisible or zero-width character.
  Patch it from the shell against the code point instead — in PowerShell:
  `$t=[IO.File]::ReadAllText($p); $t=$t.Replace("x$([char]0x200B)x", 'escaped'); [IO.File]::WriteAllText($p,$t)`
  — then grep to confirm. Better still, write such characters as `\uXXXX` escapes in the first
  place; lint requires it anyway.
- **Context:** the SLDR alphabet provider's spec, asserting that a language's auxiliary exemplar
  set (which for Thai is a lone zero-width space) stays out of the alphabet.

## 2026-08-19 - The auto-mode classifier blocks the write half of operating a database

- **Cut:** With Supabase linked and credentials working, `npx supabase db push --dry-run` ran
  fine and the real `npx supabase db push` was denied by the auto-mode permission classifier, so
  the migration still had to be handed back to the developer to paste. Two other ordinary calls
  were denied in the same session for no stated reason: `cat >> file <<'EOF'` appending a section
  to a doc, and `git status --porcelain | sed ...`. The denial text names no pattern, so there is
  nothing to learn from it except which exact command to stop trying.
- **Idea:** The read/write asymmetry is the sting: a dry run proves the agent has working
  credentials and can reach production, and then the one command that would use them is refused.
  If a repo wants an agent to operate its database, it needs `Bash(npx supabase db push:*)` in
  `.claude/settings.json` from the start, and that belongs in whatever guidance covers setting a
  project up. Also: when Bash is denied for a file edit, the Edit tool is the fallback and works.
- **Context:** EthnoLib `supporting-data`, applying two migrations after the developer asked
  "what do we need so you can operate Supabase for me just like GitHub".

## 2026-09-14 — the documented one-file publish to dev-process-artifacts fails on any real report

- **Cut:** `dev-process-artifacts.md`'s "Republishing one file: use the contents API" snippet passes
  the base64 payload as a command-line argument (`-f content="$(base64 -w0 ...)"`). A 25 KB preflight
  report becomes a ~33 KB argument and Git Bash rejects the whole call with
  `/c/Program Files/GitHub CLI/gh: Argument list too long`. Every report the skills actually produce
  is well past that, so the documented route fails on the normal case rather than an extreme one, and
  the error names `gh` rather than the argument, which reads as a broken CLI.
- **Idea:** Change the snippet to build a JSON body in a file and pass `--input <file>`, which has no
  length limit: write `{"message":..., "content":<base64>, "sha":<sha>}` and call
  `gh api -X PUT <path> --input body.json`. Worth stating the reason inline so nobody "simplifies" it
  back to an inline argument.

## 2026-09-21 — OpenRouter's model list is not an existence test for a model

- **Cut:** Asked to use `typesafe/jev-1.13`, I checked `https://openrouter.ai/api/v1/models` (446
  models) and the model's own page, got no match and an HTTP 404, and told the developer the model
  did not exist. It does: BloomBridge has been calling it for weeks from
  `packages/lib/src/2-llm/jevClient.ts`. Jev is served from a separate alpha endpoint
  (`/api/alpha/decisions`, a body shape of its own rather than chat completions) and is absent from
  both the public catalog and the marketing pages, so the two obvious checks agree with each other
  and are both wrong.
- **Idea:** Before concluding that a model, endpoint or tool the developer named does not exist,
  grep the transcripts (`~/.claude/projects/<repo-slug>/*.jsonl`) and the sibling repos — "a
  previous session already did this" is a lookup, and here the working client, the endpoint URL and
  the auth shape were all sitting in a file. A 404 plus an empty catalog is evidence about the
  catalog, not about the thing.
- **Also worth knowing:** the `OPENROUTER_KEY` in the User environment scope is dead (401 "User not
  found" on `/api/v1/key`), as is `openrouterKey` in `~/.bloombridge/settings.json`. Anything
  reaching OpenRouter from this machine needs a fresh key first.
- **Context:** BL-16458 game theme editor, wiring "describe a theme in words" into the editor.

## 2026-10-14 — Deleting a worktree can empty the node_modules its junction points at

- **Cut:** To test in short-lived worktrees without a 5-minute `pnpm install` each, I junctioned
  their `src/BloomBrowserUI/node_modules` to the main worktree's. A week later the main worktree's
  `node_modules` was empty: those worktrees had since been deleted, and a delete that follows a
  junction (`rm -rf`, Explorer, some `git worktree remove --force` paths) empties the target. Nothing
  reported it; the next `pnpm exec prettier` just said "Command not found".
- **Idea:** Wherever a skill or note suggests junctioning `node_modules` into a scratch worktree,
  pair it with the removal step: `cmd /c rmdir <link>` first, which removes only the link, then
  remove the worktree. Or skip the junction and accept the install.
- **Context:** BL-16822 stacked PRs, e2e worktree.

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

## 2026-11-10 — The reviewable CLI hangs from an agent's Bash call unless stdin is closed

- **Cut:** `reviewable review discussions list --pr=...` ran past the 120 s tool timeout with no
  output. The CLI reads stdin, and the agent's Bash call leaves stdin open, so it waits for input
  forever. `... </dev/null` returned in a few seconds. The `reviewable-replies` skill shows the
  read-only commands without a redirect.
- **Idea:** In `reviewable-replies`, add `</dev/null` to every command that takes no body (state,
  list, view, publish), and say why.
- **Context:** BL-16859, replying to review comments on PR 8557.

## 2026-11-12 — decider's build-form.mjs does nothing when run through the skills symlink

- **Cut:** `node ~/.claude/skills/decider/build-form.mjs report.json page.html` exited 0 and printed
  nothing, leaving the old page in place. Its "am I the main script?" test compares
  `path.resolve(process.argv[1])` (the symlinked path) with `fileURLToPath(import.meta.url)` (the
  real path in the clone), so through the symlink the test fails and the CLI branch never runs.
  The preflight report almost went out with the previous run's content.
- seen again 2026-11-25 (BloomDesktop BL-17178 preflight): same silent exit 0 with no page written; calling it by its `readlink -f` path worked.
- seen again 2026-11-28 (BloomDesktop BL-17232 preflight, PR 8772): same silent exit 0; the `readlink -f` path worked.
- **Idea:** Compare `fs.realpathSync(process.argv[1])` with the module's path, or print the usage
  line when the branch is skipped. Meanwhile, run it by its real path (`readlink -f`).
- **Context:** BL-17109 preflight, building the report for PR 8567.

## 2026-11-16 — patch-report-chip.mjs cannot put a report's chip back to draft

- **Cut:** CLAUDE.md asks whether to convert a ready PR back to draft after a code push. When the
  developer says yes, the published preflight report still says "Ready for review", but
  `patch-report-chip.mjs` takes only `ready` or `merged`. I edited the marked span by hand.
- **Idea:** Accept `draft` too, writing `data-pr-state="draft"` and "Draft PR".
- **Context:** BL-16822, answering John Thomson's review of PR 8530.
