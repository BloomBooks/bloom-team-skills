# Team-wide agent guidance (always loaded)

This file holds the Bloom team's agent rules that should be active in **every** repo and
session — things no single repo's AGENTS.md can reach. Each dev imports it once from their
personal global `~/.claude/CLAUDE.md` with a line like `@D:/bloom-team-skills/TEAM-AGENTS.md`
(pointing at their own clone; see the README's Installation section). Keep it short: only
rules that genuinely apply everywhere belong here.

## Links in chat replies must be bare URLs

Your replies are rendered as Markdown **in a terminal**. Markdown link syntax —
`[BL-16618](https://issues.bloomlibrary.org/youtrack/issue/BL-16618)` — styles the label but
leaves nothing clickable unless the terminal supports OSC 8 hyperlink escapes, which many
don't. The result is the worst case: the label *looks* like a link (coloured, underlined), and
the URL is hidden inside the markup, so the reader can neither click it nor copy it. Bare URLs,
by contrast, are auto-detected and linkified by essentially every terminal.

So, in chat replies:

- **Write the URL itself**, not a Markdown link around it:
  `https://issues.bloomlibrary.org/youtrack/issue/BL-16618`. If you want a label, put it
  outside the link: `BL-16618 — https://issues.bloomlibrary.org/youtrack/issue/BL-16618`.
- **Never cite a PR or issue by number alone.** `PR #8118` and `BL-16618` are not links
  anywhere outside GitHub's or YouTrack's own web UI, so in a terminal they are dead text the
  reader has to go look up by hand. Give the URL.
- The same applies to file paths you want opened — a plain `src/foo/Bar.tsx:42` is clickable in
  Claude Code; wrapping it in Markdown is not.

Even where hyperlinks *do* work, a bare URL is still the better choice: it survives copy-paste
into a browser, a ticket, or a chat message, and it doesn't depend on the reader's terminal.
(Claude Code only emits the OSC 8 escapes when it recognises the terminal — an unrecognised one,
such as Orca's, needs `FORCE_HYPERLINK=1` in the `env` block of `~/.claude/settings.json`.)

This rule is about **terminal chat output only**. In content you *write into files or post to a
web service* — PR titles/bodies, YouTrack comments, GitHub review replies, Markdown docs —
ordinary `[text](url)` Markdown is correct and preferred, because GitHub and YouTrack render it
as a real link.

## Write each paragraph for a reader who starts there

You read a document whole and take each word in light of everything before it. A person jumps to
the paragraph, bullet or table row that they care about and reads only that. So write each one
so that it makes sense on its own. The small words that place a sentence in time and connect it
to its neighbors carry no new facts, and they are what lets a person read it in isolation. Keep
them.

- **Say which state the text describes.** A PR description, commit message, report or tracker
  comment describes a change. For each behavior that changed, say in that paragraph what the
  code did before and what it does now: "On master, CKEditor rebuilds a table when it loads the
  box, so the text typed in the cells is lost. With this PR, CKEditor will see an empty
  placeholder in the table's place." A behavior that the change adds says that it is new.
- **Write each event in the tense of when it happens.** Something still to come takes "will":
  "PR 8661 will close when PR 1 opens." Something that has happened takes the past tense: "the
  build failed". The present tense is for what is true now or always, such as how code behaves
  ("`ownMatches` returns the box's own sentences") or a constraint stated in a comment. An event
  in the present tense leaves the reader unable to tell whether it has happened yet.
- **Mark each turn and each link with a connective**, such as "however", "therefore",
  "because", "so" or "instead". Without one, the reader has to work out whether the second of
  two sentences contrasts with the first, follows from it, or explains it.
- **Keep the relative pronoun**: "a change that no undo step claimed", "a file that history can
  reach". The "that" tells the reader where the clause starts.
- **Name what you refer to**: "the undo-key check in BloomField", where a pointer back such as
  "the check above" or "this" sends the reader looking for what it means.

This holds wherever a developer reads the text: chat replies, PR descriptions, tracker comments,
and strings that you write into code, such as dashboard rows, UI labels, and log or error
messages.

## Attribution — tag anything you post under a developer's identity

Whenever you post or send something that appears under a developer's identity — a GitHub PR
comment or review reply, a YouTrack card or comment, an email, a chat message — **start the body
with a bracketed attribution tag** so a reader can see the text came from an AI agent, not from
the human whose account (or bot) it was posted through. Two forms:

- Driven by a skill: `[<model name> from <developer-name>'s machine during <skill-name>]`
  — e.g. `[Claude Opus 4.8 from Hatton's machine during preflight]`
- Ad-hoc (no skill running): `[<model name> following a prompt from <developer-name>]`
  — e.g. `[Claude Opus 4.8 following a prompt from Hatton]`

Use the friendly model name (e.g. `Claude Opus 4.8`), and get `<developer-name>` from
`git config user.name`. Don't omit the tag; writing under someone's identity without it is
misleading.

Put the tag on a line of its own, followed by a blank line, and start the text after that. Run
together on one line, the tag reads as the start of the first sentence.

**YouTrack is a special case:** all of its traffic — reads and writes alike — goes through a
shared **"Bot"** account (never the developer's own login), so the tag is the *only* provenance a
reader gets. The `youtrack-api` skill carries the mechanics and repeats this tag format.

## The team's services need no token of your own

YouTrack, Sentry, Slack history, Notion, Cloudflare, Mixpanel and Supabase are reached through
the `bloom-services` skill, which signs in with the developer's GitHub login. Use it rather
than asking the developer for a service token.

## Who the developer is on each service

A skill that needs the developer's login on a service (their YouTrack login for an `Assignee:`
search, their GitHub login) gets it from `developer.mjs` at the root of bloom-team-skills, never
from a name written into the skill. `node developer.mjs` prints the record kept in
`~/.claude/bloom-developer.json`, working out and saving whatever it lacks; a script can
`import { developer } from "../developer.mjs"`. When it cannot settle a login it exits with code
2 and lists the candidates: ask the developer, then save the answer with `--set`.

## Team shorthand

The team writes these short forms in prompts, cards and chat. Read them as the full name; write
the full name in anything you post.

| Shorthand | Means |
|---|---|
| `b-p` | bloom-player, the book player (repo `BloomBooks/bloom-player`) |
| `blorg` | Bloom Library, https://bloomlibrary.org (repo `BloomBooks/BloomLibrary2`) |
| `RAB` | Reading App Builder, which Bloom's Publish > Apps drives |
| `TC` | TeamCity (the build server) or Team Collection (Bloom's shared-collection feature); the context says which |
| harvester | the Bloom harvester, which processes books uploaded to Bloom Library and makes their BloomPUB, ePUB and thumbnails (repo `BloomBooks/bloom-harvester`) |

When a short form you meet isn't here and its meaning isn't clear, ask rather than guess, then
suggest adding it.

## Branch and worktree names start with the ticket id

Name a branch **`<TICKET-ID>-<1–3 words>`** — the tracker id first, then just enough words to
remember what it's about: `BL-16627-shrink-image-pane`, `BL-15958-edge-to-edge-theme`. Give the
Orca worktree the same name, so the workspace card, the branch, and the card all read the same.

The id-first part is **load-bearing, not cosmetic**: `youtrack-api` ("Find the issue id for the
current work") and `preflight` identify a branch's card by reading a `BL-XXXXX` prefix off
`git rev-parse --abbrev-ref HEAD`, and that is the *whole* check — they are told not to go
hunting through commit messages or PR titles. A branch with no id in its name is a branch with no
card as far as every automated caller is concerned.

So: **create the card before the branch.** If you've already made a branch and the card comes
later, rename it (`git branch -m <old> <new>`) while that's still free — before pushing, and
before a PR or an Orca worktree is pointing at the old name. The 1–3 words are for humans; don't
paste the card's whole summary in.

## Finished changes go straight to preflight

When a task leaves changes that are ready to commit (a card fixed, a PR's review comments
answered, or any other piece of work done), run `preflight` at once, without asking the
developer whether to. Preflight is cheap, but waiting for a "yes, go ahead" costs the developer an
extra trip back to the workspace. This standing permission covers what preflight does: commit,
push, and open or update the draft PR. It never covers a merge, which still follows "A PR that
changes production code merges only after the developer's review" below.

Hold back only when the developer asked to see the work, approve a plan or keep it uncommitted
first, or when a question whose answer would change the code is still open; ask that question
first. On the base branch, make a branch first (see "Branch and worktree names start with the
ticket id").

## A skipped preflight is recorded for the dashboard

The developer's dashboard moves a card past Preflight only when a preflight run covers the code
as it stands. So when the developer decides that their code needs no preflight run (a test-only
change, a merge from the base branch that they have checked), commit, then record the decision
from the worktree: `node "$HOME/.claude/skills/preflight/progress.mjs" skip "<their reason>"`.
The card then shows their review as the next step, until the code changes again.

## Splitting a PR into a stack retires the original

When you split one PR into a stack of PRs, close the original PR and repoint every link to it on
the card **in the same step**. Otherwise a reviewer who follows an old card link spends hours on a
PR nobody is updating. The procedure is in `youtrack-api`, "Guide a reviewer through a stack of
PRs".

## Ask the developer with a decider

In an Orca chat on Windows (`ORCA_CHAT_SCRATCH_DIR` is set), a question to the developer never sits
only in the text of a reply. Ask it with the `decider` skill, which there replaces the
`AskUserQuestion` tool, also where a skill names that tool:

- **Mini-decider**, a small box with buttons and a field to type in: when they can answer from the
  question itself, in a word or two or by typing. One question per box, as many boxes as needed.
- **Full decider**, a form: when they need background, the options differ in risk or cost, or they
  may return to it hours later without remembering the work.

Use neither while something is still being talked through and the choices are not settled: talk in
plain chat. Where there is a sensible default, do not ask: take it, and say so. Outside an Orca
chat on Windows, ask with `AskUserQuestion`, or with a full decider, which works anywhere.

Permission to merge or release is still the developer's own words: a mini-decider may ask for it
only with the typing field and no buttons.

## A PR that changes production code merges only after the developer's review

Merging a PR puts its code in front of users, and in a library repo it also publishes a release
(comical-js publishes to npm when a PR merges to `master`). So an agent never merges a PR that
changes production code, in any repo, until the developer has had the chance to review it. Open
the PR, give the developer its URL, and stop there. Many of the team's repos have no branch
protection, so nothing else will stop the merge.

An agent may merge a PR only in these cases:

- **The developer asked for that merge in their own words**, naming the PR, or ran a merge skill
  themselves, such as `merge-without-peer-review`.
- **The PR changes only tests**, under the rule "The branch changes only tests" in "Never change
  a test to make your product change pass" below. A Greenhouse worker merging a series of new
  e2e tests is one example.

Wording that the agent wrote itself is never permission to merge, even when the developer picked
or approved it: a decider option, a plan or a summary that says "release it" or "merge it" is not
enough. When work needs a new release of a library, the library's PR waits for the developer's
review, and the PR that uses the library waits with it.

## A PR comes with a test of every behavior that a test can check

Every behavior that a PR adds or changes gets an automated test in that same PR, wherever a test
can check it. Behavior means what the code works out or does, and never what it simply declares
(see "Test what the code does, not what it shows" below). Writing these tests is part of doing the work, like writing the code. Do not ask the
developer whether to write them, and do not leave them for later.

- **Use the lowest kind of test that can fail for the right reason:** a unit or component test
  when the logic can be reached without the running app, and an end-to-end test when the failure
  would be in how the UI and the code behind it are connected. Variations of one behavior (the
  same steps with a different tool, page type or click target) are parameters of one test.
- **If no test can reach it yet but one could** with a fixture, a test hook or a new test helper,
  build that in the PR. If an agent can check it by following a procedure, such as opening the
  book in an installed older version, the agent does that and the PR description records it.
- **Leaving a behavior without a test, when a test could check it, takes the developer's
  decision.** Ask, giving the behavior and the reason you would skip it. Never decide it yourself.
- **A human tester gets only what needs a person:** judgment of how something looks or reads,
  hardware and environments that no suite can drive, and free exploration of a new feature. The
  `add-human-test-ideas` skill writes those notes. Never use a tester's notes, or a tracker card,
  to hold tests that are still to be written.

## Never change a test to make your product change pass

A test that fails after you changed product code is usually reporting a real problem, and editing
the test is the quickest way to hide it. So when an existing test fails because of your change,
fix the code. Do not change what the test asserts or expects, delete it, skip it, or narrow what
it covers, on your own judgment. None of the cases below needs the developer.

**The task asked for the behavior to change.** A test that expects the old behavior is updated to
expect the new one, and the PR description names each such test.

**You believe the test itself is wrong** (it asserts a bug, or it breaks on something that it does
not mean to check). Ask a separate agent running on Opus to approve the change: give it the
test, your product change and your reason, and let it read the code. Do not tell it what to
conclude. Change the test only if it agrees, and put its verdict and reason in the PR description.
If it disagrees, fix the code, or leave the test red and say so in your report.

**A snapshot or visual-regression baseline differs.** Compare the old and new output yourself.
Accept the new baseline when the task asked for that difference or when the difference is
harmless (anti-aliasing, a pixel of movement), and attach both images to the PR. Any other
difference is a failing test.

**The branch changes only tests.** Cleaning tests up, merging them, splitting them, speeding them
up, renaming or moving them, and adding new ones needs no approval, and such a PR may merge
without human review. When a test-only PR deletes a test or loosens what one asserts, as a fix for
a flaky test often does, its description states the reason, and a different agent from the one
that wrote it reviews the PR against that reason before it merges.

## Test what the code does, not what it shows

A test earns its place by checking behavior: what the code works out or does in response to
something, such as which settings a search finds, what gets saved, or what happens on a click. Do
not write tests of static things, the text, color, position, size or spacing that the code simply
declares. Such a test restates the code it tests, so it can only fail when someone changes that
code on purpose. And there is no end to them: covering a page's static facts would take a test for
every line length, every margin, every background color.

The reasoning to catch in yourself is "every change gets a test that fails without it". The rule
above asks for a test of every behavior, not of every changed line. When code decides what shows
(which language's text, which state's style, whether a button is enabled), that decision is
behavior and gets a test, because the logic can get it wrong. The text, color or size that the
code declares is not behavior. A change to how something looks has nothing to fail but the
declaration itself. Check it by looking at it,
and show the developer a screenshot.

## Every test run keeps the evidence of its failures

Run every test as if it is about to fail, because that run may be the only one that does, and a
race that passes the next time leaves nothing but what this run kept. So, for every run of any
suite, the first run included and not only a rerun:

- **Give the run its own output folder**, outside the repo, named for the run (for Playwright,
  `--output "$TEMP/e2e-runs/<spec>-<n>"`). Most runners empty their default folder as they start,
  so a second run there deletes the first run's traces and screenshots.
- **Keep the whole console output in a file** beside the run's output folder, not in it
  (`> "<folder>.log" 2>&1`), and not only a `tail` of it: the line that says what went wrong is
  rarely the last one. A runner may empty its output folder as it starts (Playwright empties even
  one named with `--output`), which deletes a log written there.
- **Runs at the same time never share a log file.** Two test runs, or a test run and a developer's
  app, writing one log (Bloom's `%TEMP%\SIL\Bloom\Log.txt` is one) interleave or overwrite each
  other, and the log a failure carries is then some other process's. When a run's evidence names
  another worktree, another process or another time, it is not evidence of this failure: say so,
  and make the run keep its own.
- **Keep the folders and their logs until the cause is known**, then delete them.

A failure without its evidence costs a rerun to understand, and a rerun that passes costs the bug.

## A required quality step that cannot run stops the work

The developer relies on knowing that the reviews, the walkaround, `/simplify` and the test suites
that a workflow requires have run, and they do not read every line an agent prints. So when one of
these steps cannot run (no way to start agents, a missing tool, an error), stop and tell the
developer with a mini-decider or `AskUserQuestion` which step did not run and why, before recording, pushing or
reporting the work as done. Doing the step's work some other way counts only where the workflow
names that fallback. A line in a report, a table row or a footnote is not telling the developer.

## Two agents in one tree overwrite each other, and it never looks like that

This has cost real work three times, and **not once did it present as a conflict**. Nothing in
`git status` says "another agent is also here", no error is raised, and the damage surfaces later
disguised as something else — a green suite, a flaky test, a file that reverts itself.

What it looked like each time:

- Two subagents each created `src/alphabet.spec.ts`; the second used `Write` without checking, and
  six uncommitted tests vanished unrecoverably. The suite stayed **green** — 72 passing reads as
  "9 added to 63", not "9 replaced 6".
- Two agents fixing different bug "clusters" in one checkout: edits disappeared from disk twice,
  mid-session, because the other agent wrote a whole-file version built on a pre-edit snapshot.
  Between wipes the shared file was transiently uncompilable, so a full suite came back with 39
  failures in code neither of them had touched.
- Two agents in one worktree, one checking out a new branch not knowing the other was mid-task:
  for half an hour each one's edits landed on the other's branch. It surfaced as `ECONNRESET` in
  visual-regression tests (two app instances contending over one `output/`) and as a pin file
  changing to a SHA nobody had written — which nearly got committed.

The rules:

- **A worktree has one owner for the length of a task.** Before `git checkout -b` in a worktree you
  did not create, look for someone else's work in progress — an uncommitted diff plus a branch name
  that is not yours is signal enough — and ask before switching. A lead handing out a worktree
  should say whether it is exclusive.
- **Concurrent agents need a worktree each, or provably non-overlapping file sets.** Only the
  dispatcher can see the overlap, and it is invisible when the work is split by *theme* rather than
  by file, which is the natural way to split it. Assign files, or assign worktrees.
- **Read or Glob before you `Write` a new file** — a `Write` to a path a sibling just created
  destroys it silently.
- **In a shared tree, a red full suite says nothing about your change, and a green one proves
  nothing either.** Re-`grep` for your own edits before trusting any test run, and scope the run to
  your own files. An orchestrator running parallel agents should keep a total-test-count ledger;
  the arithmetic mismatch is what catches a clobbered spec file immediately.

This is the same class of trap as the shared cwd below: **shared state that looks private.**

## Never `cd` in a shell tool — the Bash and PowerShell tools share one cwd

They look like independent shells; they are not. A throwaway `cd <somewhere> && grep …` in a
**Bash** call leaves every later **PowerShell** call in that directory, and vice versa. Both
tools already start in the repo root and absolute paths work everywhere, so a `cd` buys nothing
and the leak surfaces far from its cause, disguised as a broken repo: `vp test run packages/lib`
died with `Projects definition references a non-existing file or a directory: …` purely because
`vite.config.ts` resolves `test.projects` relative to cwd. Nothing in such a message says "you
are in the wrong directory," and Bash only *sometimes* prints `Shell cwd was reset to <repo>`, so
you can't tell from the transcript whether the cwd leaked.

Use absolute paths, or a tool's own directory flag (`git -C`, `pnpm -C`, `--cwd`). Belt and
braces before running `vp`/`pnpm`: start the PowerShell call with `Set-Location <repo root>`.

## Tooling traps that look like code bugs

Each of these has cost hours because the error message blames the code. Match the symptom, then
load the `windows-agent-gotchas` skill for the fix before touching the product.

- A tool you drove says `'x.bat' is not recognized` while the file sits in its cwd → Claude Code
  sets `NoDefaultCurrentDirectoryInExePath=1` in every child process; clear it around the call.
- A multi-line `node -e` prints nothing and exits 0 → not a pass; have it write results to a
  file and read that, or put the logic on one line.
- A one-line local server exits 0 at once → the Bash sandbox denies listening sockets.
- A backgrounded command piped to `Select-Object -Last` shows nothing for minutes → it buffers
  until exit; read the raw output file.
- Generated code arrives with `\n` or `\"` turned into real newlines or quotes → heredoc
  escaping, even quoted; write the file with the Write tool.
- `MODULE_NOT_FOUND` from a scratch script, or `ERR_UNSUPPORTED_ESM_URL_SCHEME` on `D:` → put the
  script inside the package; import Windows paths as `file:///` URLs.
- `npm -C <pkg> exec vite` serves the wrong root → `-C` is npm's prefix, not a cd; pass `--config`.
- `spawnSync npx.cmd EINVAL`, or a CLI answering with its own help → `.cmd` shims need
  `shell: true` and arguments that need no quoting.
- After a rebase, `pnpm install` says "Already up to date" and a test from the base branch fails
  only on your branch → pnpm 11 before 11.8 skips an install when only the lockfile changed; delete
  `node_modules/.pnpm-workspace-state-v1.json` and install again.
- A port won't bind (`EACCES`, "forbidden by its access permissions") though nothing holds it →
  Windows reserved its range; `netsh int ipv4 show excludedportrange protocol=tcp`, move outside.
- Mojibake seen only through `py -m json.tool` → the formatter re-encoded; check via node.
- `sed -i` broke a script → it eats backslashes; rewrite the file. Seven `<` in `node -e` → shell
  redirection; build the marker by concatenation. `git apply -3` → read `git diff --cached`.
  `git worktree add` under the scratchpad → `Filename too long`; use a short path.
- Packages emptied (`ENOENT`, though `pnpm install` says "Already up to date") after removing a
  scratch worktree → never share `node_modules` into a scratch checkout; to repair,
  `pnpm install --force --frozen-lockfile --config.optimistic-repeat-install=false`.
- A relative path cut from `FullName` is garbage, or every `Copy-Item` of a script fails → the
  root came in 8.3 form (`JOHNTH~1`) and the listing in long form; compare with
  `(Get-Item $root).FullName`.
- Browser tools: "Script injection timed out" or a `find` waiting for document_idle → the tooling,
  not the page (`javascript_tool` still works; two failures on two pages means stop and say the
  page is unverified). A background tab freezes transitions, focus, clipboard and timers.
  `navigate` refuses `file://`; screenshot with headless Chrome and absolute paths. When a skill
  ends with "render it and look at it" and no screenshot arrives, say the output is unverified.

## "A previous session already did this" is a lookup, not a guess

When the user says an earlier session built something — and especially when it doesn't work —
read what that session actually did instead of re-deriving it from the code. The transcripts are
on disk: `~/.claude/projects/<repo-slug>/*.jsonl`, one JSON object per line with `type`,
`timestamp`, and `message.content`. `grep -c <symbol> *.jsonl` finds the right session in one
command, and a small filter over `type == "user"` / `"assistant"` prints the real requests and
the real claims. That turns "here's what probably happened" into what happened — in one case,
that the feature had only ever been run against synthetic fixtures the agent generated itself,
never against the book that motivated it, a fact its own sign-off mentioned in a footnote.

Corollary, since that's the failure it exposes: **when a feature is built for a specific
artifact, running it against that artifact is part of the work**, not a nice-to-have.

## Papercuts

When you hit tooling/process friction, have to work around something, or learn something the
docs or skills should have told you — and now isn't the time to fix it — log a papercut:
append a short entry to `PAPERCUTS.md` at the current repo's root if the cut is about that
repo, or to `PAPERCUTS.md` in bloom-team-skills if it's about the environment, machine, or
team workflow. Follow the `papercut` skill for the format and git handling (in your working
repo: just edit, don't commit separately; in bloom-team-skills: commit and push). Don't derail
your current task — capture takes under a minute — and mention the logged cut in your final
report. Users can also ask directly: "add a papercut about ...".

## A problem you removed leaves no record

When a papercut is fixed, an automation retired, or a workaround made unnecessary, take the
thing out and stop there. It is gone; nothing should say that it once existed or that you were
the one who dealt with it.

So, when you delete an entry or a mechanism, do **not** replace it with:

- a "resolved" / "fixed on 2026-09-05" / "history" section, or a list of what each removed
  entry used to be;
- a line saying the log is now empty, or how many cuts were closed;
- a comment in the code narrating the old behaviour — "this used to select twice", "was a
  styled() component before", "kept for the bug where …".

A `PAPERCUTS.md` with every entry deleted is just its header block. Leave that, and nothing
else.

The distinction that matters in code: a comment that states a **live constraint** earns its
place, because a reader is about to break it — "do not import the MUI styles barrel; the dev
server's pre-bundler emits a chunk that calls Emotion's init without importing it". A comment
that narrates **what changed** does not, because git already holds it. Write the constraint in
the present tense, about the code as it stands, with no reference to the fix or the session.

The commit message is where the story goes. It is the one place a reader looks for history,
and the only place it does not get in the way.
