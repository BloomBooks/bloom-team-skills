---
name: preflight
description: Run the automated pre-review checklist on the current branch — the work before the "flight" of human review. Local quality gate, commit & push, draft PR, then trigger and WAIT for every async reviewer (Devin, other review bots, CI) to actually finish — auto-fixing and auto-replying to bots — refresh the QA test-ideas comment on the tracker card, and finish with a report that leads with why the PR exists (the problem it solves, or what it adds or improves) and what the whole PR changes, plus the decisions that genuinely need the user. Local review level -- light single-sub-agent pass by default; "thorough review"/"expensive review" = full /code-review + fix loop; "without review" = skip it. Never marks the PR ready-for-review and never requests a teammate's review (that's request-peer-review, or merge-without-peer-review for a card tagged "Approved Plan").
argument-hint: "optional: PR number or branch name — defaults to the current branch/worktree. Review level: 'thorough review' or 'without review'."
---
# Preflight

Goal: run the pre-review preflight on whatever is on the current branch — make it the best,
ready-to-go version of itself, doing everything reasonable without the user, then hand back a
decision report for anything that needs a human. This is the checklist *before* the flight of
human review/merge; it does not ship or promote anything itself.

**Core principle:** front-load all autonomous work. Batch every human decision into the final
report. When the user's attention returns, the only things left should be ones that genuinely
need them. Do **not** stop mid-run to ask, except where "A required step that did not run"
or Phase 1's "Do we need this?" says to.

If the branch turns out to have nothing new (no uncommitted work, no commits beyond the base,
or a PR already clean), still run the gauntlet against the current HEAD — preflight is
re-entrant and "verify everything is still green" is a valid run.

## What a "run" is

A **run** is one invocation of this skill — Phase 0 through the report at the end of Phase 5.
A single run normally contains **several commits**: the work that was already on the branch,
one or more base merges, and each round of fixes made in response to the local review, a bot,
or CI. All of those belong to the same run. A later `/preflight` on the same branch — after the
user answers the decision report, or after they push more work — is a **new** run.

So "this run" is *everything since the previous preflight report on this branch*, not the
latest commit. And a PR is usually several runs' worth of work, which is why the report cannot
be a description of the current run: see the next two sections.

## The PR narrative — why, then what the PR does

**Every** preflight report and chat summary — the first run and the fifth alike — opens with a
short, current answer to the questions a reviewer or a decision-maker asks first. Its shape
depends on what kind of PR it is; a ticket's Type (Bug, Feature, Task…) usually says which.

**A bug fix** answers three questions:

1. **Problem** — what is wrong, in terms of what a user hits or what breaks. Two to four
sentences. Where a ticket describes it, this is that, tightened.
2. **Cause** — the root cause that was diagnosed. **Include it only when it is not already
obvious from the problem statement.** "The button does nothing because its handler was never
wired up" needs no separate cause paragraph; "joining a Team Collection silently fails" does.
3. **Fix** — what the **whole PR** changes in order to fix it.

**A new feature or an improvement** (a new page, a faster path, a refactor, tooling) answers two:

1. **Purpose** — what the PR adds or improves, and why a user or the team wants it. Two to four
sentences. Don't frame a feature as a problem with a fix: "the dialog showed a placeholder"
is not a bug, it is the work not done yet.
2. **What the PR does** — what the **whole PR** changes to get there.

Either way, the last part is not commit by commit: one short paragraph, or up to about six
bullets, one per coherent *group* of changes — "the path is now normalized at the single place
every caller passes through", not "edited ProjectContext.cs". A PR that is both (a feature that
also fixes a bug it ran into) leads with its main purpose and mentions the fix as one bullet.

**Each bullet of the last part says what the base branch does and what the PR will do**, in one
sentence each: "On master, page load moves the cells' text boxes out of the table. With this PR,
page load will reorder only the group's own text boxes." A bullet for something new says that it
is new. A reviewer jumps to one bullet and reads only that one, so its "before" belongs in the
bullet even when the Problem or Purpose above already gives it (see "Write each paragraph for a
reader who starts there" in `TEAM-AGENTS.md`).

**A PR that fixes several separate problems** (or adds several separate things, each with its own
purpose) tells each one's story in full before starting the next: that problem, its cause, its fix.
It does not gather all the problems into one Problem section and all the causes into one Cause
section, which leaves the reader matching the third Cause bullet to the third Problem bullet. "The
PR description — one problem at a time" below gives the layout. The problems count as separate when
each could have been its own ticket: different symptoms with different causes. One problem with
several symptoms, or a fix that took several changes, is still one problem.

**Keep it short, and keep it in behavior terms.** The parts together should fit on one screen —
roughly 200–400 words, or about 150–250 words per problem when there are several. Someone who knows nothing about the branch should finish it knowing what
the PR is for and what it does. Say "opening a collection whose name ends in a period", not
"`GetRealSettingsPath` now calls `GetPathAsOnDisk`". Name symbols only where a reviewer needs
them to find the code.

**Maintain it across runs; never let a run's notes replace it.** On each run, re-derive the
narrative from the **current full diff** (`git diff origin/<base>...HEAD`) and the problem
statement, and update it to describe the PR **as it now stands**. This run's fixes get folded
into the fix summary where they changed what the PR does; they are not appended as a running
log. The narrative compares the base branch with the branch as it stands, never one commit with
another: if a later commit reversed or replaced what an earlier one did, the narrative gives only
the result. The narrative is the one part of the report that is cumulative — everything else is a
snapshot.

**Where to get it**, cheapest first: the ticket/card (the problem), the PR description an
earlier run wrote (the previous narrative), the full diff (the fix), and — once Devin has run —
**Devin's own Overview**, which the `devin-review` skill returns. Devin writes unusually good PR
summaries; read it against yours and take what is better. If Devin's is clearer, better
organized, or covers a part of the change you left out, adopt that (in your own words, at your
own length). If yours is shorter and leaves nothing essential out, keep yours: **shorter with
nothing essential missing is the better summary.**

**One text, two homes.** Write it once per run and use the same text in both places the humans
look: the **PR description** (Phase 3) and the top of the **report** (Phase 5).

**Show the UI.** When the change involves UI, the PR description includes screenshots of it,
placed beside the words that describe it. How to crop, size and caption them, and how to put them
on a PR without committing them, is in `screenshots.md` at the root of the bloom-team-skills clone (reach it through this file's real path, as with `dev-process-artifacts.md`; skills are symlinked individually, so a `../` hop does not find it).

## The PR description — the narrative, then the reviewer sections

The PR description is written for the **reviewer**, not the tester. After the narrative it carries
these sections, in this order, each under its own `##` heading. Every one is present on every PR;
when a section has nothing to say, it says so in one line ("No significant risks.", "None.") so the
reviewer can see it was considered rather than forgotten. A PR that fixes several separate problems
splits Risk Evaluation, Automated Tests and E2E Coverage up by problem instead (see "The PR
description — one problem at a time").

1. **Screenshots** — only when the change involves UI (see "Show the UI" above). A few shots of
   what a user now sees, each with a one-line caption. When the PR fixes a fault and the card's
   description has a screenshot of it, show that screenshot as "before" beside the fix as
   "after", and post the "after" in a comment on the card; `screenshots.md` has the rule. Omit
   the heading for a PR with no UI.
2. **Risk Evaluation** — whether the PR makes the core code significantly more complex or puts
   existing behavior at risk. Name the shared paths the change now runs through on every use (an
   Undo handler, a save path, a mouse handler, a stylesheet every book carries), so the reviewer
   knows where to look hardest. Code that is new and only reached by the new feature is low risk;
   say that in a sentence rather than listing it.
3. **Ecosystem Impact** — what the change means for the products and files outside this repo's
   running app: published output and its readers (e.g. Bloom Player, BloomPUB, ePUB, PDF), older
   versions of the app opening the same files, other repos and services, new or changed
   dependencies, localization (new strings, and whether they reach translators). Say which of
   these were checked and which were not.
   In BloomDesktop, always consider the **harvester**, which makes Bloom Library's downloads by
   running `Bloom.exe createArtifacts` (`src/BloomExe/CLI/CreateArtifactsCommand.cs`) on every
   uploaded book: it loads the book, then makes the BloomPUB (`BloomPubMaker`, image
   compression), the ePUB (`EpubMaker`), thumbnails, the `.bloomSource` and the JSON texts. Its
   Bloom comes from this repo's `harvester-development` and `harvester-production` branches,
   which are updated by hand, so a fix there reaches it only when someone remembers to. End the
   section with one of these lines, exactly: `Harvester: affected — <what it now does
   differently>` or `Harvester: not affected — <the path you traced, and why the change is not
   on it>`. Affected means the change alters what `createArtifacts` does: a fix for a failure
   or wrong output the harvester would also hit, or a change to what it produces.
   Content counts, not just code. Anything the diff adds or changes under `src/content`
   (brandings, xmatter, templates, appearance themes) or in other files Bloom reads at run time
   reaches the harvester too, because making the BloomPUB brings a copy of the book up to date
   with the harvester's own, hand-updated Bloom. Say what that Bloom does with a book that needs
   the new content but lacks it: a branding it doesn't have falls back to Default's presets
   (`BrandingSettings.GetSettingsOrNull`), so a new branding's BloomPUBs get Default's back cover
   until `harvester-production` carries it. Trace the path before writing the line; "it's only
   content" is the reasoning that missed this on BL-17088.
4. **Automated Tests** — the unit, component and end-to-end tests this PR adds or changes, each in
   a few words, then the `Do we need this?` line (Phase 1), if any, and the `Test of the change:`
   line (see "Tests come with the change"). Never put
   a reason of your own for leaving a behavior untested here; only the developer's.
5. **E2E Coverage** — which end-to-end tests cover the change, grouped by what they cover, and
   what the change does that they do not cover and why. If end-to-end tests are not relevant to
   this change (a build-script fix, a C#-only refactor with unit tests), say why in one line.
   End it with the **live checks**: each thing an agent did in a running Bloom while working on
   this PR and saw work, one line each, with the short commit sha it ran on. Keep the lines an
   earlier run recorded, and drop one when the code it exercised has changed since its commit.
   These are what lets `add-human-test-ideas` take an item off the tester's list as already checked.
6. **Notion Test Suite** — the cards this PR added to or changed in the team's Notion test
   inventory, each with its Test Case ID, title, URL and Automation state, or "None." Read the
   inventory to answer this; don't guess from memory of the session.

## The PR description — one problem at a time

When the PR fixes several separate problems (see "The PR narrative"), the reviewer sections that
belong to one problem go with that problem, so a reviewer reads everything about one bug together
and then moves on. Give each problem its own `##` heading: its number and the count in parentheses,
then a few words naming what a user hit, e.g. `## (1/4) Backspace at the start of a block deleted
the picture`. Order the problems the way a reviewer would read the code. Under it, each part starts with a bold label on its own
line, in this order, and a part with nothing to say is left out:

```markdown
## (1/4) Backspace at the start of a block deleted the picture

**Problem**

Backspace at the very start of a block's text deleted the picture, and a second press emptied the
whole block.

**Cause**

…

**Fix**

…

**Risk**

The guard runs on every keystroke in every text field, and now runs before CKEditor. …

**Automated Tests**

- `bloomFieldSpec.ts`: …

**E2E Coverage**

- `inline-images-keys-at-text-edges.spec.ts`: …
```

Leave a blank line after each label. Without it, GitHub joins the label and the text after it into
one paragraph.

Screenshots of a problem's UI go in that problem's **Fix**. A Risk part that would say "No
significant risks" is still written, so the reviewer can see it was considered; Cause is left out
under the same rule as in "The PR narrative".

After the last problem come the sections that cover the whole PR, under their usual `##` headings
and with their usual rules: **Ecosystem Impact** (with its `Harvester:` line), **Automated Tests**
holding the `Do we need this?` and `Test of the change:` lines and any test that covers more than one problem, **E2E
Coverage** holding the live checks and any spec that covers more than one problem, and **Notion
Test Suite**. A whole-PR section with nothing left in it after the per-problem parts says so in one
line ("Each problem lists its own tests above.").

Open the description with one or two sentences saying where the problems came from and how many
there are (for example, "Testing of the merged inline images found four bugs"), before the first
problem's heading.

**Don't list the checks.** Which gates passed, which suites ran, and what a tester should try are
not reviewer material. The gates' state goes in the report; the testing steps go in the QA
test-ideas comment on the card.

All of these sit **inside** the narrative markers (Phase 3), because they describe the PR as it
now stands and a later run has to be able to refresh them. The **report** opens with the narrative
alone (problem, cause, fix; or purpose, what the PR does), not these sections. For a PR with
several problems, the report keeps each problem's Problem, Cause and Fix together under that
problem's heading, as the description does, and leaves out the rest.

## What the report is for — and what does not belong in it

The report has exactly two jobs:

1. **Context** — enough that a human reviewer, or whoever picks the card up days later, knows
what this PR is and where it stands: the narrative above, the state of the gates and the
reviewers, and the few caveats a reader would act differently without.
2. **Questions** — the decisions that still need a human.

Everything else makes the report worse by making it longer. These in particular do **not**
belong in it:

- **A recital of decisions already made.** A settled decision is recorded where the person who
needs it will actually be standing: a **code comment** next to the code, a **reply on the
review thread** that raised it, an updated **test-ideas** comment on the card (when it changes
what a tester should check or not report), or the narrative itself when it changed what the PR
does. Not a paragraph in the next report.
- **A log of the difficulties we hit.** A bot that errored and was re-triggered, a sub-agent
that stalled, a flaky suite, a tool that needed a workaround, an assessment of ours that a
later round corrected — none of it changes what a reviewer or a decision-maker does. Fix it,
or log it via the `papercut` skill, and leave it out. Where a difficulty changed the *result*
— a reviewer that never finished — it appears as that reviewer's state, which is the whole
record needed.
- **A round-by-round transcript of a reviewer.** One row per reviewer, current state.
- **A paragraph per commit.** See "what changed this run" in the report spec.

The test for anything you are about to add: **would a reviewer, or the person answering the
decisions, do something differently for having read it?** If not, cut it.

## Authorization — invoking this skill IS your permission to write to GitHub

Running `/preflight` is the user's **explicit, durable authorization** to perform every
outward-facing GitHub write this skill defines, autonomously and **without stopping to
re-confirm**. The general "outward-facing actions need confirmation first" guard does **not**
apply to these — the skill invocation already granted them:

- commit and push the branch;
- create a **draft** PR, or convert an existing PR back to draft;
- post replies to **bot** comments/reviews (including telling a bot it's mistaken);
- reply to a **human** comment **to acknowledge a fix you made** at their suggestion — a brief,
polite thanks plus what you changed — and resolve that thread (the *agree-and-act* case;
arguing with or dismissing a human is still excluded, below);
- trigger Devin and, via `devin-review`, mirror its findings as inline review threads, resolve
the threads for findings Devin now considers fixed, and add the "Consulted Devin … up to
`<SHA>`" log comment;
- resolve/close the review threads this workflow owns.

Do not pause to ask "should I publish this?" for any of the above — publishing bot feedback and
the Devin record to the PR is the point of the run. The authorization is **scoped to that list**.
It does **not** extend to: marking the PR ready-for-review, requesting a teammate's review,
**merging any PR**, or **replying to / dismissing a *human* comment you disagree with** — those
still cross the autonomy line and go to the decision report. "Any PR" includes a PR that the run
opens in another repo, such as a library change that this PR needs. That PR stays open for the
developer's review, and the report names it.

This is *intent* authorization for the agent; it is **not** harness permission. In **auto mode**
the classifier can still **deny** these `gh` writes ("denied by the Claude Code auto mode
classifier") — the skill can't grant itself that permission. If a GitHub write is blocked, don't
work around it: surface the item in the decision report and note that the write is pending on a
one-time settings change. See the repo README's **"Making the review skills actually autonomous"**
for the `autoMode.allow` / `permissions.allow` setup that unblocks it.

## A required step that did not run

These steps are required: "Do we need this?" when it applies, the local review, and the walkaround
with its `/simplify` (all unless the user asked for "without review"); Devin (unless Phase 4 step 5
substitutes a reviewer for it); and the related tests of Phase 4 step 4. A
required step that did not run, because a tool was missing, an agent could not be started, or the
step failed before it finished, makes the run incomplete. So does a required reviewer recorded as "timed out after N min" under
the terminal-state rule: it never finished reviewing the code, so the code has not had that review.

An incomplete run:

- marks that step `failed` in the progress file, with what did not run as its note;
- opens the chat summary and the report with the line `INCOMPLETE: <step> did not run, <why>`,
  above the narrative, one line per step that did not run;
- leaves the board in its "needs response" state, and the report offers no merge, no hand-off
  to peer review, and no other promotion.

The developer learns of it from that first line and from the walkaround's own question
(`walkaround` step 4), never from a row or a note further down. Doing a step's work some other
way, such as reading the diff yourself in place of a reviewer, does not count as running it.

## Autonomy line — when to REPORT instead of act

Do it yourself when it's safe and clear. Put it in the decision report (and keep going on
everything else) when it is any of:

- a change to **user-facing behavior or a public API/interface/contract**;
- a **large or architecturally-significant** change, or one touching **many files**;
- a **semantic** merge conflict (resolve only trivial ones — lockfile, imports, formatting);
- **disagreeing with a human comment** (always report; never auto-dismiss a human);
- **not fixing a finding that is right about what the code does**, from a bot or a human: calling
  a real bug, however small or rare, "by design", "deliberate", "a known limitation", "out of
  scope" or "not worth the cost" is a product decision, and it is the developer's. A behavior
  counts as decided only when you can point to where the developer decided it (their words in a
  conversation, a decision-report answer, their reply on a thread); a limitation that an agent
  wrote into the test ideas, a code comment or an earlier thread reply is not that, and is no
  reason to dismiss a finding;
- **an existing test that still fails** after you followed "Never change a test to make your
  product change pass" in `TEAM-AGENTS.md`: you could not fix the code, and the Opus agent did
  not agree that the test is wrong. Leave the suite red and say so in the report. A test change
  that the rule allows needs no decision from the developer.

Disagreeing with a **bot** does *not* need the user when the bot is wrong about what the code
does — post a reply and move on. A bot that is right about the behavior is not mistaken, however
little you think the behavior matters: fix it, or put it in the decision report. **Agreeing** with
a human is fine to act on too: if their point is a clearly-correct, in-scope fix, make the fix,
post a brief thanks noting what you changed, and resolve the thread. The report is only for
*disagreement* with a human (or anything else that crosses the lines above) — not for the simple
courtesy of thanking someone whose fix you just applied.

## The reviewers

Every preflight run answers to the same panel of reviewers. Define it once here; every later
phase says "each reviewer" and means this list:

1. **The local review** (Phase 1) — runs at the user's chosen level. Its outcome
 (level ran, findings raised / fixed / escalated / dismissed, or "clean", or "skipped at
 user request") is captured and reported as a reviewer row like any other — never silently
 omitted. The row names each finding that you dismissed, with the reason, because no PR thread
 records it. The walkaround (Phase 1) gets a row of its own, written from the walkaround's report
 in this run: what it changed, what you undid and why, what went to the decision report, or "nothing to change". With no
 walkaround run on this PR's checkout in this run, the row says "not run", never a result.
 "Do we need this?" (Phase 1) gets a row too: its verdicts in a few words, or why it did not apply.
2. **Devin** — available for **every** GitHub PR in a public repository via its review page
 (`https://devinreview.com/<owner>/<repo>/pull/<n>`, alias of `app.devin.ai/review/…` —
 literally the PR's `github.com` URL with the host swapped). It needs **no GitHub app, no CI
 workflow, and no prior comment** to be usable; the absence of a `devin-ai-integration`
 comment or a `pr-automation`/`Devin Review` check proves **nothing** and must never be read
 as "Devin isn't configured here." The only per-repo difference is the *trigger*:
 BloomDesktop auto-triggers Devin on push via `pr-automation.yml`; on any other repo you
 trigger it yourself by loading the review URL. **Always run Devin.** All Devin mechanics —
 triggering, waiting, gathering, mirroring findings — go through the **`devin-review`** skill.
 In a private repository `devin-review` returns `devin-unavailable (private repo)` at once; see
 Phase 4 step 5.
3. **Comment-posting review bots detected on this repo** (e.g. Greptile, CodeRabbit). Detect
 via a prior review/comment from the bot, a check context in `gh pr checks <n>`, or a config
 file (`.greptile*` / `.coderabbit*`). They trigger themselves on push.
4. **CI** — the PR's checks (`gh pr checks <n>`).
5. **Each repo check** (see "Repo checks"), one row each: passed, failed (with what failed and what
 was done about it), or "did not apply" with the reason from its condition.

**Terminal-state rule (the rule this skill exists to enforce):** the run is not done until
every reviewer is in exactly one of two states for the **current HEAD sha**:

- **complete** — its review finished and its findings were folded into the fix/reply loop; or
- **timed out** — we waited the cap and it hadn't finished, recorded verbatim as **"timed out
after N min"** (with a note that re-running `preflight` folds in late results).

A reviewer still analyzing has not "passed" — it just hasn't spoken yet. **"Pending" / "still
running" is never an acceptable terminal outcome.** If you are about to write "pending" as a
reviewer's final status, you have exited too early — go back and wait it out or record the
timeout.

## The issue tracker — project-declared, never assumed

Preflight posts two things to a work-tracking card: the PR link (Phase 3) and the QA test-ideas
comment (Phase 5). It does not know or care which tracker a project uses.

**How a project declares one.** In its own instructions at the repo root — `AGENTS.md` or
`CLAUDE.md` (Claude Code reads either). Root, not a subdirectory: root is also what gets
re-injected after a `/compact`, which a long preflight run can hit. A declaration is a passage that names **all three** of: the tracker,
what its ticket ids look like, and which skill talks to it.

**Anything less is not a declaration** — a tracker's name mentioned in passing does not count.
**If the project has no declaration, STOP and ask — immediately, on your first turn**, while the
user is still at the keyboard; offer to write the declaration into the project's `AGENTS.md`.
"This project doesn't use a tracker" is a valid answer and gets written down too. **Do not investigate**: the project's
instructions and the branch name are the only two looks allowed; never reconstruct a declaration
from the PR title, commits, cards, or the codebase (`references/lessons.md` says why).

**What preflight needs from a tracker skill.** Five operations. How it authenticates is entirely its
own business — a token, an MCP server, an already-authenticated CLI, anything:

1. **Reachable?** — a cheap check that tracker operations will work at all.
2. **Read this branch's ticket id off the branch name** — one look, using the id format the
declaration gave. No id there means this branch has no card: skip the card steps, note it once in
the report, and move on. That is a normal outcome, not a problem to solve, and **not** a reason to
go hunting through the PR or the commit log.
3. **List a card's comments** — both the PR-link step and `add-human-test-ideas` dedup against these.
4. **Post or update a comment** on a card.
5. **Read a card's title and description** — the problem statement the PR narrative starts from (Phase 0). A card that says nothing useful is a normal outcome; fall back to the diff.

Never write "token" — or any other auth mechanism — into a preflight instruction. Ask the tracker
skill whether it's reachable and let it decide what that means.

## Repo checks — project-declared

A project can add checks of its own to every preflight, for things only that repo knows how to
verify, such as "every e2e spec the branch adds or changes has run once at the nightly CI window
size". They live under a heading named **Preflight checks** (any level) in the project's root `AGENTS.md` or
`CLAUDE.md`, the same place as the tracker declaration and for the same reason; the heading may
point at a longer file. Each check states:

- **When it applies**, as a condition on the branch's diff against the base.
- **What to run.**
- **What passing means.**

That heading is the only place to look. With no heading the project has no checks, and the report
says nothing about them. Read the checks in Phase 0. Run each check whose condition the final diff
meets **once, on settled code, in Phase 4 step 4**, alongside the related tests, unless the check
names another phase: checks are often slow, and a fix-push cycle would make an earlier run stale.
A failing check is handled like a failing suite: fix what is within the autonomy line and run it
again; anything else goes to the decision report. So does a check that needs something this
machine lacks, saying what was missing.

## Tests come with the change

Every behavior that the PR adds or changes gets an automated test in the PR, wherever a test can
check it (`TEAM-AGENTS.md`, "A PR comes with a test of every behavior that a test can check").
Preflight writes the missing tests itself, as part of the work. It never asks the developer
whether to write a test. The only question it may bring to the developer is whether a behavior
that a test could check may go without one, and it never answers that question itself.

**When:** in Phase 1, before the local review, so the new tests are reviewed with the code, pass
the fast gate, and run with the related tests in Phase 4. Phase 5 checks again, against the code
as it finally stands.

**How:**

1. List the behaviors that the diff adds or changes: what a user does and what they then see,
   item by item, the way `add-human-test-ideas` lists them.
2. Set aside the ones that need a person (`add-human-test-ideas`, "Only what needs a person").
3. For each of the rest, find the test that checks it in full at HEAD. A test of the same area,
   or of part of the behavior, does not count, and neither does a renamed test or a tweaked
   fixture.
4. Write each missing test, at the lowest kind of test that can fail for the right reason.
   Build any fixture, test hook or helper the test needs. Where an agent can check a behavior by
   following a procedure (opening the book in an installed older version), do it and record it
   as a live check in the E2E Coverage section.

The Automated Tests section's `Test of the change:` line records the outcome:

- `Test of the change: <the tests>` when every behavior that a test can check has one.
- `Test of the change: none — test-only change: <the tests it fixes or adds, which are their
  own check>` when the PR changes only test code (tests, test helpers, fixtures, test
  infrastructure, and docs about them). Any change to product code rules this out, even one made
  only so a test can use it (a test endpoint, a milestone, a hook).
- When the developer decided that a behavior needs no test, the line names the tests and then,
  for each such behavior, `untested by developer's decision: <behavior>: <their reason>`. Keep a
  decision that an earlier run recorded, unless the PR has changed so that the reason no longer
  fits; then ask again.
- `awaiting the developer's decision: <behavior>` while you are asking to leave a behavior
  untested. Ask only when you think a test would cost more than it is worth, with that reason, as a
  decision item in the report whose recommended option says what you recommend. On this item
  `Leave as is` means the line stays `awaiting` and the PR can't be promoted yet. Never use this
  for a test you simply have not written: write it.

When the PR description is human-written (no preflight markers), the `Test of the change:` line
goes in a PR comment instead, starting with the attribution tag. A trunk-only review slice (see
below) has no such line: its code is already merged.

`request-peer-review` and `merge-without-peer-review` will not go on with a PR whose
`Test of the change:` line says `awaiting` or is missing.

## When the code is already on the trunk (no branch, no PR)

A repo whose work is pushed straight to `master` has no diff for Devin to review. Use a **marker
branch** (`reviewed`) and open a draft PR of `master` against it; slice a never-reviewed backlog
into PRs of a few thousand lines; and never run the gate or apply fixes on a slice branch (it is an
old tree). `references/trunk-only-repos.md` has the procedure and the mechanics for a repo with
no CI.

## Progress for the dashboard

The developer's dashboard shows which phase of a run is happening, from what `progress.mjs` in
this skill's folder records. Each phase below opens with a
**Progress** line naming its commands; `progress <args>` there means this, run from the worktree:

```
node "$HOME/.claude/skills/preflight/progress.mjs" <args>
```

Run each one as the change happens and go on at once: it is quick and never fails the run.

- `progress start` forgets the last run; `progress end` closes this one and records the commit
  it ended on, which the dashboard compares the code with from then on. A run that stops early
  marks the step it stopped on `failed` and still runs `progress end` before its last message;
  without it the dashboard shows the run as paused, and Preflight as the step to run again.
- `progress <step> <state> [short note]`: `<state>` is `running` when the step starts, then
  `done`, `failed` (it needs the developer) or `skipped`. Every step ends in one of those three
  before `end`, including a step that this run had nothing to do for (`skipped`, with the reason
  as its note), so that the dashboard never shows a step as not yet started on a finished run.
- The note is a few words that a glance at the dashboard needs: `bots running "round 2 of 4"`,
  `tests failed "2 C# tests fail"`, `ci running "3 of 5 checks"`.
- `progress skip [reason]` is for when no run happens: the developer decided that the code as it
  stands needs no preflight. It records the current commit and tree as covered, so the dashboard
  moves on to the developer's review until the code changes. Commit first; a skip with uncommitted
  changes to tracked files covers nothing.

## Phase 0 — Discover

**First, confirm that this session can start sub-agents**: the Agent tool is in your tool list.
Agents that did not write the code do several required steps, so a session without the Agent tool (a fork, or a sub-agent that cannot start agents of its own)
cannot run preflight. If the Agent tool is missing, stop at once, before any other step, and tell
the developer with a mini-decider or `AskUserQuestion` that preflight cannot run in this session and why.

**Progress:** `progress start` and `progress discover running` once that check passes, before
anything else; `progress discover done` when the phase ends.

- Identify branch, base (default `master`/`main` — confirm via remote HEAD), and `owner/repo`
from `git remote get-url origin`.
- **Identify the issue tracker and this branch's ticket id**, per "The issue tracker" above — stop
and ask if the project declares none.
- **Read the repo checks** under the **Preflight checks** heading in the root `AGENTS.md`/`CLAUDE.md`, per
"Repo checks" above.
- **Pick up the problem statement and the previous narrative** — two cheap reads that the whole
report hangs off (see "The PR narrative"): the card's own summary/description via the tracker
skill, if this branch has a card, and the existing PR description if a PR is already open (an
earlier run wrote the narrative there). Skipping these is how a report ends up describing the
run instead of the PR.
- Detect the toolchain — **every stack present, not just Node**: package manager from the
lockfile (`pnpm-lock.yaml`→pnpm, `yarn.lock`→yarn, else npm) and the **typecheck / lint /
test / build** commands from `package.json` `scripts`; a .NET solution (`*.sln` /
`*.csproj`) → `dotnet build` / `dotnet test`; likewise any other stack in the repo. Record a
**non-watch** test command per stack (prefer a `test:ci`/`run` variant; NEVER launch a
watch-mode runner — it hangs). Fallbacks: typecheck → `<pm> exec tsc --noEmit`; lint → the
`lint` script. When a package that the diff touches has a `typecheck` script, that script is
its typecheck, and running `tsc` alone does not count: the script may run further checks, as
BloomDesktop's `src/BloomE2E` does. Detecting a stack here does **not** commit you to running its suite — whether
each one runs is decided from the final diff in Phase 4 step 4.
- Look for a **private board skill** the user has (a skill whose job is their personal
work/review board). If found, invoke it to mark this worktree as actively being worked on, and
use it for all later board moves. If none, skip board steps silently.

## Phase 1 — Local quality gate (loop until clean)

**Progress:** `progress local running` now; `progress local done` (or `failed`) when the gate is
clean or capped.

**Do we need this? First, at every level except "without review"**, so that nobody tests or polishes
code that should go.

- **It applies** when the PR adds something that users, other programs or maintainers will have to
  live with: a command, a setting, an API call, UI, a mechanism, an option. It does not apply to a
  test-only change, or to a bug fix that adds no new mechanism.
- **Judge only what is new.** The `Do we need this?` line (below), in the PR description or a PR
  comment, names what earlier runs judged. Leave those things out of the list, unless one has grown
  to do more than it did, and never raise again what the developer decided to keep. Ask again, with
  no new judgment, what the line says still awaits their decision. With nothing new, the step does
  not apply.
- **Run** the `do-we-need-this` skill.
- **When its DROP and SMALLER verdicts would together remove 100 or more production lines**, ask
  the developer now, before any other review: `progress local failed "should
  <thing> stay?"`, then `progress local running` once they answer. Carry out the answers and go on
  with the run. With fewer lines, or inside another skill that says where preflight's decisions go,
  go on, and make these the first questions of the decision report.
- **Record it** in one line above the `Test of the change:` line, wherever that line goes: `Do we
  need this? Judged: <things>. Kept by the developer's decision: <thing>, <their reason>. Awaiting
  the developer's decision: <thing>, <its lines and what would be lost>.` When the step applied but
  did not run: `Do we need this? Not run: <why>.` Phase 3 writes the line, and later runs and the
  developer's answers update it.
- **Judge again before the report** when a later step of this run added something that this step
  applies to, such as a hook in the product for a test.

**The fast gate — run at every level, and before every push:** repeat until **typecheck**,
then **lint**, then **fast tests** (only changed/related tests, non-watch) all pass. Fix
what's safely fixable; report the rest. A failure waiting on approval to change an existing test
(see "Autonomy line") does not block the gate: note it and go on. If a commit hook rejects the
commit because of it, stop and report; never bypass the hook. (The rest of the tests related to the change run later, once,
overlapped with the bot wait — see Phase 4 step 4. No stack's whole suite runs; the nightly does that.)

⚠️ **Never read a gate's pass/fail through a pipe.** `tsc --noEmit … | tail -20; echo $?` reports
`tail`'s status, not the tool's. Capture the status directly (`cmd > out.txt; st=$?`), use
`set -o pipefail`, or grep the output for the tool's own error format; a backgrounded pipeline's
exit code has the same problem.

**Write the missing tests, at every level.** Before the local review, find each behavior
that the diff adds or changes and that a test can check but none does, and write that test (see
"Tests come with the change"). The fast gate then runs them, and the review reads them with the
code. A test-only branch skips this step.

The local review runs at one of three levels — the full `/code-review` + fix loop chews up a
lot of tokens, so it is opt-in:

- **Light (the DEFAULT):** dispatch ONE **read-only** subagent over the working diff — use the
`Explore` agent type, or any agent whose tool set excludes Edit/Write/NotebookEdit; the tree is
live and shared, and a reviewer with write tools will eventually edit the code it is reviewing
(`references/lessons.md`). Say so in the prompt too: *"the tree is live and shared — do not modify
any file; if you need to know whether something is load-bearing, say so and let the caller
check."* Prompt it to: read the diff plus just enough surrounding code to judge it; report only
**clear, high-confidence correctness problems** (bugs, broken edge cases, misused APIs,
unintended behavior changes) — no style points, no nits, no refactor ideas, no "consider…";
and return a short structured list (file:line, what breaks, why it's wrong). One pass, no
verification loop, no re-review after fixes (typecheck/lint/tests are the re-check).
**Budget it: ~15 minutes.** A stalled sub-agent looks like a slow one and silently blocks the
phase. If it hasn't returned by then, **stop it and start one new agent**, with the same budget. If
that one fails too, the local review did not run ("A required step that did not run"). Never do the
review yourself: you wrote the code.
- **Thorough** — only when the user asked for a **"thorough review"** or **"expensive
review"** (both phrasings mean the same thing — since preflight always includes *a* review,
"with code-review" would be ambiguous). Each cycle: run the `/code-review` skill at `high`
effort with `--fix` on the working diff; findings that cross the autonomy line are NOT
applied — decision report; run the fast gate; re-run `/code-review` to confirm nothing
remains. Cycle.
- **None** — only when the user asked (e.g. **"/preflight without review"**), for
tiny/mechanical changes: skip straight to the fast gate.

Triage findings the same way at every level: safe and clear → fix; crosses the autonomy line →
decision report; wrong → dismiss with a one-line reason. **Capture the outcome for the
reviewer row** (see "The reviewers"): level ran, findings raised / fixed / escalated /
dismissed. If it found nothing, record "clean" explicitly; if skipped, record "skipped at user
request ('without review')".

Cap the loop at **4 cycles** to avoid churn; note in the report if capped.

**The walkaround — after the local review, at every level except "without review".** Run the
`walkaround` skill, which looks at the whole PR for code that fixes made one at a time leave
behind. Its proposals that would change behavior go to the decision report. Then run the fast
gate.

**Progress:** `progress walkaround running` as it starts; `progress walkaround done` with no note
when it reports (`failed` instead when a proposal waits on the developer), or `progress walkaround
skipped "without review"`. `done` takes its note from the record that the walkaround's last step
writes, and refuses (exit 1) when no walkaround has recorded the code as it stands now. So run it
straight after the walkaround and its fast gate, before any other edit or the base merge, and
never type the walkaround's result in yourself. When `done` refuses, the walkaround has not run
on this code, or its record does not say that `/simplify` ran or was not needed: run it. When the
walkaround stops because `/simplify` could not run, run `progress walkaround failed "/simplify did
not run: <why>"`; the run is incomplete ("A required step that did not run").

## Phase 2 — Integrate the base (before publishing)

**Progress:** `progress merge running` now; when the merge settles, `progress merge done`, or
`progress merge skipped "already up to date"`, or `progress merge failed "semantic conflict"`.

Fold `origin/<base>` in **before the push**, so the PR's first pushed state is already the
integrated, mergeable one — never a snapshot that gets superseded a moment later — and so the
gate has run against the code as it will actually merge. Base may break the branch with **no git
conflict at all** (a renamed function you call, a changed signature, a deleted fixture); merging
before you push is what surfaces that here rather than on the PR. (Integration can't run *before*
the gate: merging needs a clean tree, so the work has to be committed first, and pre-commit hooks
reject un-gated code — hence gate in Phase 1, integrate here.)

- **Commit everything on the branch** (including pre-existing uncommitted work — that's "what's
on the branch"), so the tree is clean enough to merge and the pre-commit hooks run against
already-gated code. Message: `<concise summary> (<TICKET>)` plus the repo/user's required
commit trailer, identifying which model you are. Let the hooks run.
- `git fetch origin`, then merge `origin/<base>` into the branch:
  - **Clean / already up to date** → done; the branch is integrated.
  - **Trivial** conflicts (lockfile, imports, formatting) → resolve them, complete the merge,
  then **re-run the fast gate** on the integrated result (even a conflict-free merge can fold
  base's hunks into files you also touched) and commit any fixes.
  - **Semantic** conflicts → **abort the merge** (`git merge --abort`) to leave the branch
  un-integrated, record a decision item, and set (via the board skill) a "needs response"
  state. Continue the run on the un-integrated branch — publishing the draft PR is still
  worthwhile for review — and leave the base integration to the user.

## Phase 3 — Publish (push, draft PR, link)

**Progress:** `progress publish running` now; `progress publish done` once the PR is open and
linked.

Everything is already committed in Phase 2; this phase only pushes and opens the PR.

- Push, setting upstream if needed.
- Ensure a **draft** PR exists: `gh pr list --head <branch> --json number,url,state,isDraft`.
  - None → create one: write the body to a temp file and
  `gh pr create --draft --base <base> --title "<summary> (<TICKET>)" --body-file <file>` (a
  literal `--body "...\n..."` won't expand `\n` in PowerShell — always use `--body-file`). The
  body is **the PR narrative** — the problem and cause, or the purpose, and what the whole PR
  changes (see "The PR narrative") — followed by the reviewer sections (see "The PR description
  — the narrative, then the reviewer sections"), then the `Preflight report:` line (Phase 5), all
  wrapped in the marker lines below, followed by `Ref: <tracker-url-if-known>`.
  - Exists but is **ready-for-review** → convert it back to draft (`gh pr ready <n> --undo`):
  preflight means the work is pre-review again. Note the conversion in the report.
  - Either way the PR state changed under you, so the report must render its PR-state chip from a
  fresh `gh pr view <n> --json isDraft` at report time rather than from what happened here — see
  `references/report-artifact.md`, "Header — the run summary and the status chips".
  - (Do NOT un-draft or merge the PR — that's `request-peer-review` or `merge-without-peer-review`.)
- **Number the PRs in a stack.** A PR is stacked when its base is another PR's head branch, or
  when another PR's base is its head branch. Every PR in a stack gets the title
  `<TICKET> (<n>/<total> in stack) <summary>`, where 1 is the PR that targets the real base branch
  and each PR above it counts up: e.g. `BL-16822 (3/7 in stack) Inline images: the model, its persisted state,
  and its undo stack`. To find the stack, follow the base branches down
  (`gh pr list --head <base>`) and the head branch up (`gh pr list --base <branch>`), with
  `--state all` so merged PRs keep their place. Once a lower PR merges, GitHub retargets the PR
  above it to the base branch and the chain can no longer be walked, so a number already in a
  title is the record: keep it, and change only `<total>` if the stack has grown. When this run
  creates or renumbers a PR, check the other PRs in the stack and fix any whose number or total
  is now wrong (`gh pr edit <n> --title`). A PR in a one-at-a-time sequence keeps the
  `(<n>/<total>)` that `one-at-a-time-pr-sequence` gave it, exactly in that form. Any other PR that
  is not stacked gets no number.
- **In a stack, look for an open PR the stack replaced.** List the ticket's open PRs
  (`gh pr list --search "<TICKET>" --state open`). Any that is not in the stack is probably the
  single PR the work was split from, and a reviewer following an old card link will review it
  instead of the stack. Do not close it yourself; make it the first decision item,
  naming the PR and the card comments that link to it. The tracker skill's stack guidance says
  how to retire it.
- Record PR number & URL.
- **The PR description is the narrative's other home — keep it current, idempotently.** Preflight
delimits the narrative with two marker lines so a later run can refresh it without touching
anything else:

  ```
  <!-- preflight-narrative:begin -->
  … the narrative, then the reviewer sections …

  ---

  Preflight report: <report URL>
  <!-- preflight-narrative:end -->
  ```

  Rules:
  - **Markers present** → replace only what is between them (`gh pr edit <n> --body-file -`).
  Everything outside is other people's: a human's own notes, and `devin-review`'s "Devin review"
  link, which it appends after a horizontal rule.
  - **Never run `gh pr edit --body-file` on an empty file**, and build the body with a script that
  writes the file itself with `encoding="utf-8"` rather than printing to a redirected stdout: on
  Windows a redirected `py` stdout is cp1252, and one non-ASCII character (an en space
  `pr-automation` had appended) raised `UnicodeEncodeError`, wrote an empty file, and the next
  command blanked the PR description. If output must go through stdout, set `PYTHONUTF8=1`.
  - **Markers absent on an existing PR** → the description is **not ours**; a human wrote or
  rewrote it. **Leave it completely alone**, and say so in one line of the report. The report
  still carries the current narrative, and their text is an input to it (see "Where to get it").
  The report link then goes in a PR comment instead (Phase 5).
  - The narrative you push here must be the **same text** the report shows. The code has settled
  by Phase 4/5 and Devin's Overview arrives in Phase 4, so it is fine to write the best version
  you have now and refresh it once in Phase 5 — but never let the two diverge.
- **Link the PR on the tracker card (once).** If a ticket id was found in Phase 0, use the
project's **tracker skill**: list the card's comments, check whether **this PR's own URL** is
already there (a link to any other PR does not count; the tracker skill gives the match), and
only if it is not, link it: edit an editable `PR:` comment that links a closed or superseded PR
of the ticket to link this PR instead, or, when there is none, post a comment `PR: <PR URL>`
(prefixed with an identifier of which model you are). This is idempotent — never post a second
PR link. If the branch carries no ticket id, or the tracker isn't reachable, skip the step and
note it in the report. (`request-peer-review` and `merge-without-peer-review` perform the same dedup-checked step later, so a link
posted here means that step finds it already present and does nothing.)

## Phase 4 — Bot gauntlet

The gauntlet runs every reviewer (see "The reviewers") to a terminal state. The local review
already ran in Phase 1; its captured outcome joins the results here.

**Progress:** this phase has four parts, which overlap: `devin`, `ci`, `bots` (fixing and
answering review comments) and `tests` (step 4's related tests and repo checks). Run
`progress <part> running` as each starts (`devin` and `ci` at step 1, `bots` at step 2's first
comment, `tests` at step 4) and its `done`, `failed` or `skipped` as each reaches its terminal
state in step 5. Every push in step 3 sets `devin`, `ci` and `tests` back to `running`.

1. **Trigger Devin** for the current HEAD via the `devin-review` skill (on BloomDesktop the
 push already triggered it via CI; elsewhere the skill loads the review URL — either way it
 runs, never skip it as "not set up"). Record that it was triggered for this commit. Detect
 which comment-posting bots are active (see "The reviewers"). The other reviewers trigger
 themselves on push.
2. **First pass — gather whatever feedback is already available and act on it** (don't idle
 waiting for the slow ones yet):
  - CI: `gh pr checks <n>`.
  - Bot comments/reviews via `gh api repos/<owner>/<repo>/pulls/<n>/comments`,
  `.../issues/<n>/comments`, `.../pulls/<n>/reviews`. Consider items newer than our last
  commit / not yet resolved.
   Evaluate each item — **from a bot or a human**; the split is agree-and-act vs. disagree, not
   who wrote it:
  - Clear, correct, within the autonomy line → **fix it, then post a reply documenting the
  outcome and resolve the thread** (prefix the body with an identifier of which model you
  are): "Fixed in `<sha>`: …", and for a **human** a brief thanks for the catch. A
  documented, resolved thread is the record a later human reviewer sees.
  - **Bot** is mistaken about what the code does → **post a reply** explaining why **and resolve
  the thread** — refuting a bot needs no user sign-off. If the bot describes the behavior
  correctly and you would rather not change it, it is not mistaken: that is the autonomy line's
  "not fixing a finding that is right" case, so it goes to the decision report.
  - Crosses the autonomy line, **or you disagree with a human** → **decision report**, with the
  thread left **open** (never auto-dismiss a human; it gets closed when the decision comes
  back — see "Processing the user's decisions"). Only clear-cut, acted-on items get closed
  above.
3. If any fixes were made → run the walkaround (Phase 1) over the whole PR again, with the
 earlier walkaround's report and the developer's answers to its proposals in hand, then
 re-run the fast gate, commit, push. Answering review comments one at a time is where a PR picks
 up a second mechanism for a job it already does, and the walkaround before the push lets the
 reviewers see the result without another wait. Record it as in Phase 1 (`progress walkaround
 running`, then its outcome), so the dashboard shows the latest pass. A new commit **restarts** every
 async reviewer, so re-trigger Devin and **reset the wait clock**. Cap the overall
 fix-push-rewait cycle at **4**; note in the report if capped.
4. **Run the tests related to the change — once, here, overlapped with the wait.** While
 waiting in step 5, run, against the settled code, the non-watch tests of each stack that the
 final diff reaches: the tests in the diff, and the tests that import or exercise the code the
 diff changes (Vitest's `vitest related <changed files>`, or for .NET the test classes that
 cover the changed classes, run with `dotnet test --filter`). Skip what the fast gate already
 ran on an identical tree. **Preflight never runs a stack's whole suite**: the nightly runs every
 suite in full, so a failure in a test that the change does not reach is the nightly's to
 report. Failures → fix if safely fixable (that's a new commit → back to step 3), else decision
 report + (via the board skill) a "needs response" state. Phase 5 requires the related tests
 green at the final HEAD. Run the repo checks whose condition the diff meets here too (see
 "Repo checks"), under the same rules.

 **Related = the final diff can plausibly reach it.** A test is related when it is in the diff,
 or it imports, builds or reads something the diff changes: changed source, a shared schema or
 API contract it asserts on, generated or content files it reads. When the diff changes
 something every test consumes (build, dependency or CI config, a test setup file), run the
 fast-gate tests of each affected stack and say in the report that the rest waits for the
 nightly.

 **Preflight never runs the whole end-to-end suite.** A suite that drives the running app
 (Bloom's `src/BloomE2E`, for example) is not one of the suites above, however much of the diff
 it can reach: the nightly runs it in full. Preflight runs only the e2e specs that a repo's
 Preflight checks name (see "Repo checks"), and with no such check it runs none.

 **Never skip silently.** A stack whose tests did not run still gets its row in the report and
 the final summary, reading e.g. "not run — no C# in the diff", so a reader can tell a
 deliberate exemption from an oversight.
5. **Wait for every async reviewer to reach a terminal state** (the terminal-state rule).
 Skipping this wait is exactly what produces "pending" rows. Keep it **non-blocking**: do
 remaining work between polls (step 4's related tests, report drafting) and never block-sleep
 the whole interval; poll roughly every 2–3 min. Shared cap: **~30 min from the latest push**
 (a re-triggering push resets it, bounded by step 3's cycle cap). Per reviewer:
  - **Devin:** run the `devin-review` skill through to its terminal result — it waits
   internally (both the `Generating` summary panel **and** the `PR analysis in progress`
   findings pass must clear for the current HEAD sha; ~30-min internal cap) and then
   gathers/mirrors findings. Use **its** returned outcome ("findings posted …" / "re-review
   clean — bots quiet" / timed out) as Devin's state. Do **NOT** infer Devin's state from
   `gh` signals alone: "finished clean" and "still running" look identical over the API, so
   reporting off a missing comment is exactly the bug to avoid. **Devin also returns its own
   Overview** — a plain-English summary of the whole PR. Read it against your narrative and
   adopt whatever is better (see "The PR narrative"); this is the one point in the run where the
   narrative gets a second opinion, and it is usually a good one.
  - **Comment-posting bots:** complete when the bot has posted its review/summary for the
  **current HEAD sha**: a review or summary comment that names the commit it reviewed, when that
  commit is HEAD; a review or comment that names no commit, when it was created or last edited
  after the latest commit; **or** its check context in a terminal `completed` conclusion. A named
  commit outranks a timestamp, because a bot can edit its summary of the previous commit after
  the next one was made. A re-review that finds nothing new may post nothing and only edit the
  bot's summary comment in place, so look in `issues/<n>/comments`, not only
  `pulls/<n>/reviews`. Greptile does this: its summary comment's last line reads
  `Reviews (N) · Last reviewed commit: [...](…/commit/<sha>)`, so once you know that comment's
  id, poll it alone (`issues/comments/<id>`) until the sha is HEAD. A "reviewing…" placeholder or
  in-progress check means keep waiting. Once complete, fold its findings into step 2's
  evaluate/fix/reply logic. **A bot that has skipped several pushes is absent, not pending:**
  if its newest post (by the same test: the sha its summary names, else its last edit) predates the
  PR's *previous* push and it has no check context, it is not re-triggering on this PR (Greptile
  has done this). Record it at once as "has not reviewed the current code" rather than waiting
  out the cap; a PR nothing re-reviewed should say so. A bot that this run re-triggered is never
  absent: wait for its summary to name HEAD, for it to decline again (below), or for the cap.
  You *can* re-trigger Greptile: a PR comment with the attribution tag followed by
  `@greptile-apps review` starts a fresh review within a minute or so. (The Retrigger link in its
  summary comment needs a Greptile login, so it only works from the developer's browser.) That is
  a judgment call, not a step for every run. Each review means another wait, and another round of
  findings to triage. A fix-up commit that only answers its earlier findings rarely needs a second
  look. Re-trigger it when the code it last saw has changed substantially (new behavior, or rework
  of the very code it flagged), or when it never reviewed the PR's current approach at all.
  Otherwise the "has not reviewed the current code" row is the honest record.
  - **A bot that declines the PR for size has not reviewed it, and that is not a terminal
  state.** Greptile posts "Too many files changed for review (100 file limit). Bypass the limit
  by tagging `@greptile-apps` to review." Its count is every file any of the PR's commits
  touched, not the net diff, so a long branch whose commits touch many files trips it even when
  its diff against the base is well under 100 files. Post the bypass yourself, as a PR comment
  with the attribution tag followed by `@greptile-apps review`, then wait for its review like any
  other bot's and fold in its findings. If it declines again, record "declined (over file cap)
  even after the bypass". Otherwise a squash in `request-peer-review` brings the count under the
  cap, and the review lands after the PR is already with a human.
  - **CI:** complete when every required check is terminal (success/failure), not
  queued/in-progress. Failures → treat like any finding (fix if safe; else decision report).
  - **On timeout:** record "timed out after N min" (for Devin, re-trigger once as you give
  up). Late results get folded in on a re-run.
  - **When Devin never produces a review at all** — `devin-review` returns
  any `devin-unavailable (<reason>)` outcome (`private repo`, `large PR`), or two runs on this PR
  have now ended without findings — **stop re-triggering and substitute a reviewer instead.**
  Each re-trigger costs another full wait, and on a big PR it has never yet produced findings
  (`references/lessons.md`). Dispatch a
  **read-only sub-agent on a different model** over the same diff, prompted like the light local
  review in Phase 1. Record it in the reviewer row as "Devin unavailable (<reason>) — substituted
  <model> sub-agent review of <sha>", with the full sha of the commit that the substitute last
  reviewed, even on a rerun that changed nothing (the reason "no findings in two runs" for the
  last case), never as
  "bots quiet": a PR that no third-party reviewer ever looked at is a fact the human reviewer
  needs, and `before-merge-or-peer-review.md` accepts that row in place of Devin.
  `devin-unavailable (private repo)` comes back at step 1 and holds for the whole run: dispatch
  the substitute then, so that it overlaps CI and the bots, don't call `devin-review` again, and
  after a fix push have the substitute read only what changed since the commit it reviewed.
6. New findings fixed → re-cycle from step 3 (bounded; note if capped). Otherwise, with every
 reviewer terminal and the related tests green, proceed to Phase 5.

## Phase 5 — Converge, land, report

**Progress:** `progress report running` on entering; `progress report done` once the report is
published, then `progress end` just before the final summary.

Enter when: fast gate clean, **the related tests green at HEAD** (apart from failures
waiting on a decision to change an existing test), every reviewer terminal
(complete or recorded timeout — the terminal-state rule), all **bot** comments resolved (fixed
or replied), branch mergeable, and only human-decision items (if any) remain.

- **Check that the tests came with the change** (see "Tests come with the change"), against the
code as it now stands, before settling the narrative, since the Automated Tests section reports
the outcome. A behavior that a test could check and that has neither a test nor the developer's
decision is a test still to write: write it, as a fix, and go back through the fast gate and the
related tests before reporting.
- **Settle the PR narrative — everything else in this phase quotes it.** Re-derive
the narrative from the full diff at HEAD, folding in anything worth taking from Devin's
Overview (see "The PR narrative"). Then write that one text into both homes: the PR description
(Phase 3's marker rules — and leave a human-written description alone) and the top of the
report. Do this before the test-ideas refresh, which is grounded in the same understanding.
- **Refresh the QA test-ideas comment (idempotent).** If a ticket id was found in Phase 0 and the tracker is  
 reachable, invoke the **`add-human-test-ideas`** skill against this branch's change  
and post the result to the card. This runs on **every** preflight, so rely on that skill's  
**update-in-place** default (it finds its own marked comment and rewrites  
it) — do **not** let it stack a fresh comment each run just because preflight ran again. (The  
skill may still *choose* to add a new "round 2" comment when history matters — e.g. testers  
already worked the old notes and only part needs retesting; that deliberate case is fine, blind  
duplication is not.) The write is authorized by this skill invocation like the other tracker  
writes. Base the write-up on the final diff for the current HEAD (this is why it lives here,  
after the code has settled). Give it the tests that its "already checked" items may come from: the tests you saw pass
at HEAD (in Phase 4, a repo check, or CI) that are in the Automated Tests section or check the
changed behavior, each with what it checks. Give it the `Test of the change:` line too, so it knows which behaviors the developer decided to
leave untested. If it reports a test missing from the PR, write that test, as above. Post it **even when the change has nothing user-testable** (a pure  
refactor, tooling, docs) — in that case the comment is `add-human-test-ideas`'s short "nothing for a  
tester to do, because …" note; never skip the comment just because there's nothing to test. The  
**only** reason to skip is a genuinely missing prerequisite — no ticket id or an unreachable  
tracker — and then note it in the report. This is independent of whether decision items remain —  
do it either way.
- **Link the preflight report from the PR description, never from the tracker card.** After
publishing the report (see "Report artifact" below; its public URL is stable per branch), put a
`Preflight report: <url>` line at the end of the narrative block, just before
`<!-- preflight-narrative:end -->`, so each run's refresh keeps it current. Put a horizontal rule
(`---`, with a blank line on each side) between the last reviewer section and that line, so the
link doesn't read as part of the Notion Test Suite section. Do this **before ending
the run**: decision items may be deferred to a different human who picks up the work later, and
the report is where the decisions are listed. Do **not** post the report link to the tracker card; the
team keeps bot comments on cards to a minimum, and the card already links the PR. If the
description has no preflight markers (a human wrote it), post the link once as a PR comment
instead, prefixed with an identifier of which model you are; check the PR's comments for that
URL first so a re-run doesn't post it twice.
- **If decision items remain** → (via the board skill) a "needs response / ball in the user's
court" state, list them in the report, and ask them with the decider ("Asking the open
decisions" below).
- **If nothing remains** and the run is complete → (via the board skill) the user's **"ready for my own final review
before handing to a colleague"** state; leave the PR **draft**; deliver the summary. Never
request a teammate's review and never mark the PR ready.

### Decision report format (one question per item)

The decision report is the set of decision items that a run ends with: the report page lists
them, and preflight asks them with a decider ("Asking the open decisions" below). Each decision
item is one question of that decider (the `decider` skill gives the format). Its `context`
carries, for an item that a reviewer raised:

- **Source:** which bot/human + a link to the exact comment.
- **Comment (verbatim):** the full text.
- **Assessment:** preflight's read of it.
- **Already done:** anything preflight changed related to it, if applicable.

Its options are the ranked recommendations, the recommended one first. An item about code has
`codeComment: true`, and an item that came from a review thread has a `leaveAsIs`, since leaving
the code as it is (with a reply on the thread) is a real choice there. An FYI that could
plausibly lead the developer to act is a decision item too.

### Final summary (always)

When the run is incomplete, its `INCOMPLETE:` lines come first, above everything else ("A
required step that did not run").

**Open with the narrative, compressed to two or three sentences:** the problem (with the cause
where it isn't obvious) or the purpose, and what the whole PR does about it. That is the first thing the user
reads, on every run.

Then: the branch, and the **PR URL as a bare plain-text URL on its own line** (never a markdown
link — the terminal hides the address, and the user's most common next move from either the
summary or the report is to open the PR) with its PR state (read it live — `gh pr view <n> --json
isDraft` — never assumed from what this run did to it); fast-gate and related-test results; **one line** on what this
run changed; reviewer outcomes — one line per reviewer per "The reviewers" (the local review
included, each remote one terminal: complete or "timed out after N min", how long we waited);
mergeability; whether the QA test-ideas comment was posted/updated, whether the PR description's
narrative was refreshed (or left alone as human-written), and where the report link went (the PR
description, or a PR comment when the description is human-written); final board state; and the count of items now waiting on the
user.

"What the report is for" applies here too: no recital of settled decisions, no log of the
run's difficulties.

### Report artifact (always)

In addition to the chat summary, **always** render the report as a standalone HTML page and
publish it **once** — never through two targets, which yields two links and two browser tabs.
**Read `references/report-artifact.md` (in this skill's folder) now and follow it exactly** — it
defines the publish target and steps (including the single URL to open in the browser and
printing a bare URL), the visual style, the content blocks — including the **header links row,
led by a link to the PR's own page** — and the list of open decisions.

### Asking the open decisions

When decision items remain, ask them with one decider. Write the form as the `decider` skill's
"Writing it" says before building the report, which lists its questions; once the report is
published, ask with the decider's `claude-decider.mjs` as its "Asking" says, with
`--name preflight-<PR number>`. Its reminder:

- **`goal`**: the narrative's Problem or Purpose, in one sentence, naming the card when there is
  one.
- **`steps`**: the card's journey in the words the developer's dashboard uses: `Code` and
  `Preflight` done, `Your decisions` now, then `Your review`, `Request Peer Review` (or `Merge
  without Peer Review` for a card tagged "Approved Plan") and `Peer review` next.
- **`status`**: what the run found, in one or two sentences: the gates and reviewers that came
  back clean, and what is left for the developer.
- **`after`**: that preflight will carry out the answers (fixes, thread replies, the records in
  "Processing the user's decisions" below) and, when an answer changes code, run again on the
  result.

The form's own `context` links the PR and the report. Each option's `instruction` names the
repository, the branch and the PR, and for an item from a review thread, the thread's link.

Run `claude-decider.mjs` before writing the final summary. In an Orca chat, the line that it
prints goes at the end of the final summary; anywhere else, it runs in the background while the
summary is written, and the turn ends with the summary.

When preflight runs inside another skill that says where its decisions go
(`process-sentry-issues` puts them on the tracker card), save the form JSON and hand it to that
skill instead of asking.

## Processing the user's decisions (after the run)

The answers come back as the `decider` skill's "Acting on the answers" describes, and preflight
acts on them as it says there, including for `Discuss this first` and `No decision yet`. What is
particular to preflight, for each decided item:

- **A fix option was chosen** → implement it (then re-run preflight's gauntlet as usual — it's
a new commit).
- `**Leave as is` on an item that originated as a bot review thread** (Devin or any other
bot) → close the loop on the PR, **unconditionally**: reply on the thread recording the
decision and the reasoning (in plain English, using the user's notes where given), then
resolve it — per `devin-review`'s "Recording a developer decision" section, which has the
mechanics. Every mirrored Devin Bug/Investigate flag must end with a documented outcome on
the PR; "we chose not to act, because …" is a valid outcome, silence is not.
- **The answers ask for a code comment** → the PR-thread reply above happens as well, since the
code comment and the thread reply are records for different readers.
- **`Other:` text or notes that amount to a fix** → treat them as a chosen fix.
- **Leaving a behavior untested** → a test chosen: write it, as a chosen fix. No test: record the
reason the developer picked or wrote, verbatim, as `untested by developer's decision: <behavior>:
<reason>` on the `Test of the change:` line (or in the PR comment, for a human-written
description).

**Then park the decision where it belongs, and stop carrying it.** Once an item is settled it
must not reappear as prose in the next report (see "What the report is for"). Its home is one or
more of:

- the **review thread** it came from — replied to and resolved (above);
- a **code comment** next to the code, when the answers ask for one, or whenever the reason
would otherwise be invisible to the next person reading that code;
- the **PR narrative**, when the decision changed what the PR does — so the next report's
opening reflects it;
- the **test-ideas comment** on the card, when it changed what a tester should do — including a
deliberate non-fix, so the tester doesn't file the known behavior as a new bug. Ask
`add-human-test-ideas` to refresh it.

The next run's report then says nothing about the decision at all: the record is in those
places, where the person who needs it is already looking.

**And take out every word that says it is still open.** A run that sends an item to the
developer usually also writes it into the PR description as pending: a "Known gap, waiting on a
decision" line in Risk Evaluation, an `awaiting the developer's decision` on the `Test of the
change:` line, an "open" note in the Ecosystem Impact section. Those lines stay true only until
the answer comes back, and nothing else rewrites them unless the developer re-runs preflight. So
in the same step that records the decision, search the preflight-written part of the PR
description for each decided item (its thread link, "waiting", "awaiting", "decision") and
rewrite it to say what was decided, even for `Leave as is`, which changes nothing else. Do the
same for the "Consulted Devin" comment if it calls the finding open. Done when no text on the PR
calls a decided item open. (On PR #8566 a "waiting on a decision" line went to the peer reviewer
after the developer had answered it.)

## Rules

- Every report links to the PR's own page from its header, and every chat summary prints the PR
URL bare on its own line. A PR number in plain text, or a link only to the files view or a commit,
is not that link (`references/report-artifact.md`, block 0).
- Every report and chat summary **opens with the current narrative for the whole PR**, below the
`INCOMPLETE:` lines of an incomplete run (problem /
cause / fix, or purpose / what the PR does), maintained across runs — never replaced by notes on the latest run, and never
omitted because "the user knows what this PR is" (someone else may pick up the card).
- What changed *this run* is a **brief** note, not the report's substance. A settled decision or
a difficulty we worked around belongs in the code, on the review thread, or in the test ideas —
not recited in the report ("What the report is for").
- Never mark the PR ready-for-review (leave it draft). Never request a teammate's review. Clean &
quiet → the user's own final-review state (via their board skill).
- Never run a watch-mode test command.
- Never run a stack's whole test suite; run the tests related to the change (Phase 4 step 4),
and always say in the report which stacks' tests did not run, and why.
- Any text posted to GitHub under the user's account is prefixed with an identifier of which
model you are (per the user's identity conventions) — do not hardcode a model name.
- A **human** comment that's clearly right and in scope → fix it, reply with a brief thanks and
what you changed, and resolve. **Disagreeing** with a human → report, never auto-reply/
auto-dismiss. A **bot** → auto-reply is always fine (documenting a fix, or refuting a mistake).
- Include the repo/user's required commit trailer on commits.
- Defer local board moves to the user's private board skill; Devin mechanics to the
`devin-review` skill; and the tracker link, un-drafting and merging to
`request-peer-review` or `merge-without-peer-review` (which the developer runs after their own review).
- Idempotent & re-entrant: safe to re-run; it re-cycles from wherever the branch currently is
(new commits restart the bot gauntlet).
- Degrade gracefully: if a board skill / `gh` / a bot / the Devin trigger is unavailable, note it
and continue with everything else. A required step that cannot run is not degraded: the run is
incomplete ("A required step that did not run").

