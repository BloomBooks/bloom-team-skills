Note: When resolving a git merge conflict in this file, keep both sides' entries unless they can be merged. See the "papercuts" skill for more info.

---

## 2026-12-19 — The PowerShell tool splits an argument with double quotes in it when it runs a native program

- **Cut:** Windows PowerShell 5.1 passes an argument that contains `"` to a native exe in pieces. `git commit -m @'... "No lost books found." ...'@` committed nothing and reported the words after the quote as pathspecs, and `gh pr edit --title 'BL-17544 (4/17 in stack) Rename "Bloom Reader Lite" to ...'` failed with "accepts at most 1 arg(s), received 4" while the loop's other titles went through.
- **Idea:** Add it to `windows-agent-gotchas` and to TEAM-AGENTS.md's "Tooling traps": pass text that may contain quotes through a file (`git commit -F`, `gh pr edit --body-file`, `gh api --input` with JSON) or use the Bash tool.
- **Context:** BloomReader-Lite PR 62 (BL-17544-f12-cutover), preflight; Claude Opus 5.5 from Andrew Polk's machine.

## 2026-12-17 — add-human-test-ideas keeps one test-ideas comment per card, but a card can carry several open PRs

- **Cut:** BL-15892 (System.Drawing) is worked in slices, and two PRs were open on it at once (BloomDesktop 9310 and 9313). `add-human-test-ideas` updates "the most recent marked comment" on the card, so preflight of 9313 would have overwritten 9310's test ideas with its own, and the next preflight of 9310 will overwrite 9313's. This session posted a second marked comment for 9313 by hand, which only moves the problem to the next refresh.
- **Idea:** Key the marker by PR, e.g. `<!-- test-ideas pr=9313 -->`, and have the find-or-create step match on it (falling back to the bare marker when the card has a single PR).
- **Context:** preflight of BloomDesktop PR 9313 (BL-15892); Claude Opus 5.5 from Steve McConnel's machine.

## 2026-12-17 — preflight's report-artifact.md names a skill that is not installed, and says both to open the report and never to open it

- **Cut:** `preflight/references/report-artifact.md` starts with "Load the `artifact-design` skill first", but no skill of that name is in bloom-team-skills or in the session's skill list, so the step cannot be done and the agent has to decide alone to skip it. Its Publishing section then says "After publishing, open the report in the user's default browser exactly once" and, two sentences on, "When you published to the public repo, the Pages URL is a written-down fallback: print it, never open it", which leaves it unclear whether a report on Pages is opened at all.
- **Idea:** Remove the `artifact-design` line or name the skill that replaced it, and rewrite the Publishing bullet to say which URL is opened and when (in an Orca chat the decider already shows inline, so perhaps nothing is opened).
- **Context:** preflight of BloomDesktop PR 9310 (BL-15892); the session printed the Pages URL and opened nothing.
## 2026-12-16 — A decider answered in the terminal keeps the dashboard's "Needs your decision" badge for days

- **Cut:** During preflight of BloomDesktop PR 9256, the session showed a chat decider, and its `watcher.mjs` registered the form with the dashboard. The decisions were then settled another way: the developer answered in the terminal, and the session removed them from the report and stopped its own background task. Nobody ran `claude-decider.mjs --settled <id>`, so the watcher kept running. The dashboard's abandonment check (`isAbandoned`) never fires while a watcher waits, so the card showed "Needs your decision" the next day, after the handoff was done. The watcher would only have ended at `--max-hours` (72).
- **Second way in (PR 9300):** The session stopped its first `claude-decider.mjs` run with TaskStop after 30 minutes, because the output went through `tail`, and started the decider again. TaskStop killed the shell but not the `watcher.mjs` it had spawned. The second watcher delivered the answers and ended, but the orphaned first watcher kept its record alive, so the card showed "Needs your decision" the next morning. Stopping the orphaned watcher's process and deleting its file in `~/.claude/bloom-dashboard/deciders/` cleared the badge. `claude-decider.mjs` could end its watcher when it is itself killed, or the decider skill could tell a session to run `--settled` before it starts the form again.
- **Idea:** Have preflight and request-peer-review run `claude-decider.mjs --settled` for every decider of the worktree whenever they record that the report has no decisions left. Or have the dashboard drop a worktree's chat decider when that worktree's report count goes to 0 after the form was created.
- **Context:** BloomDesktop BL-13051, PR 9256; Claude Opus 5.5 following a prompt from Steve McConnel.

## 2026-12-15 — A `git push` over SSH hung with no prompt partway through a session

- **Cut:** On Steve's machine the first `git push` of a session went through, but a second push 40 minutes later (and a `git fetch`) hung for over 5 minutes with an open `ssh.exe ... git-receive-pack` and no output, twice. Git Bash's own `ssh` has no key (`Permission denied (publickey)`), so git uses Windows OpenSSH, whose agent was probably waiting on an approval prompt the agent could not see. A push over HTTPS with `-c credential.helper="!gh auth git-credential"` worked at once.
- **Idea:** In `windows-agent-gotchas`, name the symptom (push or fetch sits on `ssh.exe` with no output) and the HTTPS-with-gh fallback; have preflight run its pushes with a time limit so a hang shows as a failure instead of a stalled run.
- **Context:** BloomDesktop BL-17499, PR 9261; Claude Opus 5.5 from Steve McConnel's machine during preflight.

## 2026-12-14 — devin-review: Devin errors with "git provider rate limit"

- **Cut:** Since about 18:00 UTC on 2026-12-14, Devin review jobs have ended with `status: errored` and "Devin Review could not finish: git provider rate limit", in at least six sessions (Greenhouse workers, BL-17460 in bloom-core-supabase and BloomLibrary2, bloom-image-gallery PR 36). A re-trigger errored the same way. The limit is on Devin's side, so nothing visible tells how big it is or when it resets: the message has no numbers, the jobs API sends no rate-limit headers, and the developer's own GitHub quota was nearly full. `devin-review` treats `error_message` as a generic failure; it does not say this one is transient, or when to fall back to a substitute reviewer.
- **Idea:** In `devin-review`, name this error as an outcome of its own, `devin-unavailable (rate limit)`: re-trigger once after a few minutes, then let preflight substitute a reviewer, as for a large PR.
- **Context:** bloom-image-gallery PR 36 preflight, Claude Opus 5.5 from Andrew Polk's machine during preflight.

## 2026-12-07 — The preflight report lists decisions with no way to answer them

- **Cut:** John opened the preflight report for PR 9082 and found its open decisions without controls, as `references/report-artifact.md` says it should be ("The page has nothing to fill in"). The decider form that preflight then ran was outside an Orca chat, so it opened as a separate browser page and printed nothing to the session; John answered in the chat instead.
- **Idea:** Give the report the decider's controls (or embed the decider page in it), or put a prominent link from the report's decisions to the live form, so the page a developer opens is where they answer.
- **Context:** BloomDesktop BL-17269, PR 9082; Claude Opus 5.5 following a prompt from John Thomson.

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

## 2026-10-22 — wrangler run inside a repo rewrites that repo

- **Cut:** wrangler 4.152, run in a folder that has no `wrangler.jsonc`, configures the project it finds there for Workers. `wrangler pages project create` does this too, because it now hands Pages over to Workers. Run in a lameta checkout, it added `wrangler` to `package.json`, changed `pnpm-lock.yaml` and `vite.config.ts`, and ran `pnpm install`, which removed 128 packages. The command then failed with `ERR_PNPM_IGNORED_BUILDS`, and the only hint about the changes was in its log file.
- **Idea:** Add to the `windows-agent-gotchas` list in TEAM-AGENTS.md: run wrangler with `--cwd <folder outside the repo>` or `--config <file>`, and run `git status` afterwards.
- **Context:** lameta, Claude Opus 5.5 while writing the `share-lameta-alpha` skill.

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

## 2026-12-22 — Taking the first emulator that adb lists installs over another agent's build

- **Cut:** Two workers each ran an Android emulator on one machine. A script that took the first
  line of `adb devices` installed one worker's APK over the other's build in the middle of its
  test run. Nothing failed at that moment; the other worker's results were just for the wrong app.
- **Idea:** Say in the team's agent rules that every `adb` and Maestro call names its device
  (`adb -s <serial>`, `maestro --device <serial>`), after a check that
  `adb -s <serial> emu avd name` prints the agent's own AVD.
- **Context:** BL-17544, the desktop and iOS workers side by side.
