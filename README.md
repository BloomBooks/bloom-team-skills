# bloom-team-skills

Agent skills for the Bloom team's development workflow, used across various repositories.

## /preflight

The Bloom Team development process with `preflight`:

1. When you're done coding, run /preflight, then step away and work on something else.
2. Come back in half an hour to a draft PR—one that's as solid as repeated loops through all the tools, tests, and bots can make it.
3. Review the draft PR yourself, looping back to step 1 until you're happy with it.
4. Mark the PR "Ready for Review" and get a peer review.
5. Loop back to step 1 until a human merges it.

### The Preflight Process

<img width="600" alt="image" src="https://github.com/user-attachments/assets/55ffd9ad-dad6-4ced-8c03-b250a589fc3a" />

When you're done with a fix or feature, run `/preflight`. If the PR adds something new, it first runs `do-we-need-this`, and stops to ask you if a large part could go. Then it will:

1. **Typecheck, lint, and run the affected tests**, fixing what's safely fixable.
2. Do a **local code review** and loop until the only issues left need your input (but it won't ask yet). By default that's a light single-pass review by an agent that did not write the code; ask for a "thorough review" to get the full `/code-review` + fix loop, or "without review" to skip it.
3. **Integrate the base branch first** — commit the work, then merge the base in so the code is tested and pushed _as it will actually merge_ (this catches breakage from base changes even when there's no git conflict). Trivial conflicts it resolves itself; semantic ones go in your report.
4. **Push and create a draft PR** if it isn't already there, with a description that says what problem the PR solves and what it changes to fix it (kept up to date on later runs).
5. Find the related issue in the issue tracker (we use YouTrack) and add a **comment with the PR URL** if it isn't already there.
6. **Trigger Devin** and start watching for other **review-bot feedback** and **CI** on the PR.
7. Run the front- and back-end **tests related to the change**, overlapped with the wait; failures are fixed if safe, else reported. The nightly runs every suite in full.
8. **Poll until every reviewer is done or timed out** — findings that are safe and clear it just fixes (re-running the gate and re-triggering the bots on each new commit); the rest are saved for your report. Every finding it acts on — bot or human — gets a reply on the PR documenting what it did and has its thread resolved, so human reviewers can see it was dealt with. (Devin's findings are mirrored onto the PR as inline review threads first.) The ones it escalates to your report keep their threads open until you decide.
9. On the issue (YouTrack), add or update **a small report for testers** — an overview of what changed plus a set of manual testing ideas: normal cases, boundary cases, how it might interact with other parts of the Bloom ecosystem ([example](https://issues.bloomlibrary.org/youtrack/issue/BL-16548/UI-Tweaks-to-collections-dialog#focus=Comments-102-73983.0-0)).
10. Hand back a preflight report:

### The preflight report

Preflight's final gift is a single report, auto-opened in your browser, that is easy to scan. Live examples: [Simple](https://claude.ai/code/artifact/cf50955d-f453-4be3-8dba-463441d83f22?org=0fe551b1-bdb7-47b7-8485-186bf7fec15e), [Complex](https://claude.ai/code/artifact/a9e185bf-3367-4933-ac22-e3ddbe60806a?org=0fe551b1-bdb7-47b7-8485-186bf7fec15e) (Sorry, Anthropic limits our artifacts to SIL Global subscribers — the screenshot below shows the gist).

![A preflight report: header with status chips, a quality-gate table and "what changed" list on the left, and the decision items on the right.](preflight/references/preflight-report-sample.png)

 It has these parts:
- **Header** — a one-line summary of the run and a row of status chips (PR state — draft or ready for review, read live and corrected in place when `request-peer-review` un-drafts the PR or `merge-without-peer-review` merges it — mergeability, bots clean, how many items are waiting on you).
- **What this PR is about** — the first thing on the page, on every run: the problem the PR set out to solve, the cause that was diagnosed (when that isn't obvious from the problem), and what the **whole PR** changes to fix it. Kept up to date run after run rather than replaced by notes on the latest one — so a reviewer, or a colleague who picks the card up next week, can read the report cold. The same text goes in the PR description.
- **Quality gate** — a table of typecheck, lint, and merge-cleanliness, with **tests broken out one row per language/runner** (TS/vitest, C#/dotnet, …) so nothing looks silently skipped; each row shows pass / fail / N/A with detail.
- **What changed this run** — deliberately brief: a few lines on what this run did to the branch (a run being one `/preflight`, usually several commits), plus links to the commits. Not a paragraph per commit.
- **Reviewer outcomes** — one row per reviewer, **local review first** (labeled with the level that ran and what it found), then the walkaround and "Do we need this?", then each remote bot, Devin, and CI. Every row is in a **terminal state** — "complete" with its findings, or "timed out after N min" — never "pending."
- **Decision items** — the things that need you, each written for a reader with zero context: what the situation is, why it happens, and why it may or may not matter, with its options and the recommended one marked. The page lists them to read; preflight asks them with a `decider` form, in your Claude chat in Orca or on a browser page elsewhere, and acts on your answers.

## Other skills in this repo

| Skill                      | What it does                                                                                                                                                                            |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `request-peer-review`      | Step 3 of the pipeline: after preflight and your own review, verify clean, link YouTrack, un-draft the PR (correcting the published report's "draft" chip), move boards.                                                                 |
| `merge-without-peer-review` | Step 3 instead of peer review, for a card tagged "Approved Plan": the same checks and card cleanup, then merge the PR and move the card to Waiting for build, or close it when the PR changed only tests.                                                                 |
| `devin-review`             | Single source of truth for operating Devin (devinreview.com / app.devin.ai): trigger, read signals, post findings to GitHub.                                                            |
| `reviewable-replies`       | Reply to Reviewable.io review discussions per-thread via the `reviewable` CLI.                                                                                                          |
| `reviewable-mark-viewed`   | Mark the files that the developer need not read as viewed in Reviewable, in Chrome as the developer.                                                                                    |
| `bloom-services`           | Reach YouTrack, Sentry, Slack history, Notion, Cloudflare, Mixpanel and Supabase with no token of your own, through the team's tool server, signed in with your GitHub login; and how to change Azure, Supabase or Sentry settings with your own account. |
| `youtrack-api`             | Low-level: access and REST conventions for our YouTrack (`issues.bloomlibrary.org`).                                                                                                      |
| `youtrack-fix`             | Fix an issue given a `BL-xxxxx` id: plan, branch, implement, commit.                                                                                                                    |
| `youtrack-create-issue`    | File a new bug/task/card on the right board in the right state.                                                                                                                         |
| `bloom-youtrack-reporting` | Query and report across YouTrack issues.                                                                                                                                                |
| `release-readiness`        | What holds up publishing the next beta and release: the changes waiting in TeamCity for every live Beta Publish and Release Publish config, which of their cards aren't resolved, and the version's open cards whose code isn't in yet. |
| `one-at-a-time-pr-sequence` | Split a large PR into a sequence of PRs, each based on master and merged before the next is cut, with master working after each merge. |
| `walkaround`               | Look at a whole PR and ask whether its code is something we'd be proud of: one job done in one place, names and comments that fit the final version, no dead code. Refactors without changing behavior, fixes the bugs that a test or a run shows, and asks about the rest. A fresh agent does it, not the session that wrote the code. Preflight runs it at the start and again after fixes for review comments. |
| `do-we-need-this`          | Have an agent that did not work on a change ask whether each thing it adds should exist, or whether documentation, something we already have, or nothing would do. Works on a plan, before anything is built, and on a PR; preflight runs it first. |
| `papercut`                 | Log small dev/agent/tooling friction to a per-repo `PAPERCUTS.md` without derailing the task; trim mode triages the backlog.                                                            |
| `add-human-test-ideas`     | Write the test ideas that need a human tester (nothing an automated test can check): leads with a plain-language explanation of how the feature works, then do-this-expect-that ideas, then the risky parts to watch. |
| `upload-bloom-book`        | Upload a book or a collection to Bloom Library from the command line (`Bloom.exe login` and `Bloom.exe upload`), on dev unless the developer asks for production. |
| `write-manual-test`        | Write or rewrite a manual test case in Notion: exact steps, "Verify" checkboxes, a screenshot under every verification, and a prepared test book hosted on dev.bloomlibrary.org. |
| `decider`                  | How sessions ask you things. "Make a decider": ask for decisions with one form that reminds you what the work is for and where it stands, then gives each question its context, its options with their risk and lines of code, and a recommended pick. In an Orca chat it shows in the reply and your answers come back to the session by themselves; elsewhere it opens in your browser. For a question that needs no explaining, a mini-decider: a small box in the Orca chat (on Windows) with a button for each answer and a field to type in. |
| `interactive-dashboard`    | A live steering board for a long multi-agent run: every work item's state and log, drag-to-reorder priority, per-item pause, the workers' questions answered with a click, and a note box, all flowing back to the controlling agent through the page's database. |
| `card-sorter`              | A local app for sorting a release board's YouTrack cards (stay, next release, Issues We'll Live With, close), with an analysis of each card; Synchronize pulls the board and pushes the confirmed decisions and card order back to YouTrack. |
| `work-on-youtrack`         | `/work-on-youtrack BL-16627`, or "I want to work on issue BL16627": open the card's Orca worktree with Claude running in it, or create one (on the card's PR branch, or a new `<card>-<words>` branch whose words Claude suggests). The logic is in `work-on-youtrack.mjs`, so a browser extension can run it too. |
| `update-team-skills`       | Pull the latest bloom-team-skills and symlink any newly added skill into `~/.claude/skills`. Run `/update-team-skills` after someone adds a skill; replaces the manual re-link chore.   |
| `process-sentry-issues`    | "ProcessSentryIssues N": pick off the top N unprocessed Sentry issues for the repo you run it from, triage each, file an attributed YouTrack card, fix fixable ones on a branch + preflight, and land every card in Ready For Work. Repo-agnostic (BloomDesktop, BloomPlayer, …). |
| `diagnose-frozen-bloom`    | Capture evidence from a frozen or CPU-spinning `Bloom.exe` while it is still stuck: managed and native stacks, the spinning thread, the WebView2 console backlog. Capture first, theorize after. |
| `crowdin-api`              | Talk to Bloom's Crowdin projects from a script: get new English strings to translators ahead of the code, upload translations and screenshots, post comments and issues, find and message a language's translators. Covers every Bloom product that localizes through Crowdin, and insists every write go in as SILCrowdinBot rather than a developer. |
| `email-translators`        | Write the emails asking each language's volunteer translators to approve the suggested translations before a release: finds who maintains each language and their addresses, counts what is left, and leaves one draft per language in the developer's Gmail with links that open just the unapproved strings. |
| `windows-agent-gotchas`    | The full account of the Windows / Claude Code tooling traps that present as code bugs (a subprocess that "can't find" its own file, `node -e` printing nothing, heredoc escaping, browser tools timing out). `TEAM-AGENTS.md` carries the one-line symptom index that points here. |
| `bloom-docs`               | Write, edit or review pages on docs.bloomlibrary.org. The pages live in Notion and docu-notion publishes them, so the skill covers the Notion ids, the Database's properties, docu-notion's Outline rules, the style rules, and `notion_docs.py`, which writes a page from a markdown file. |
| `pr-attach`                | Upload a screenshot or short video to GitHub's attachment storage and print an embed for a PR description or comment, without committing the file anywhere. How to crop, size and caption screenshots is in [`screenshots.md`](screenshots.md). |

## Publishing artifacts publicly

Several skills produce HTML/asset artifacts (decider forms, preflight reports, PR screenshots).
The Anthropic Artifact tool hosts those privately — readable only by the developer who created
them (SIL Global subscribers). When a link must be readable by anyone (a YouTrack card, a PR, a
teammate, or a zero-context agent resuming later), commit it to the public
`BloomBooks/dev-process-artifacts` repo and serve it via its GitHub Pages URL (first-party,
~1 min deploy), with githack as the instant-but-third-party alternative. The convention — repo
layout, naming, the commit/push step, the deterministic URL, Pages-vs-githack, and the
public-vs-private tradeoff —
lives in [`dev-process-artifacts.md`](dev-process-artifacts.md); `decider`, `preflight`, and
`process-sentry-issues` reference it.

## Installation

### Prerequisites — tools

Install these once so the skills have everything they reach for. Not every skill needs every
tool; the "for" column says which ones.

| Tool                                                 | For                                               | Notes                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [\*\*GitHub CLI](https://cli.github.com/) (`gh`)\*\* | `preflight`, `request-peer-review`, `merge-without-peer-review`, `devin-review` | Authenticate once with `gh auth login`.                                                                                                                                                                                                                                                                                                                                                    |
| `**reviewable` CLI\*\*                               | `reviewable-replies`                              | Install globally: `npm install -g reviewable`. See the [Reviewable agent/CLI docs](https://docs.reviewable.io/agents).                                                                                                                                                                                                                                                                     |
| **`jq`**                                             | `devin-review`, `add-human-test-ideas`                  | JSON parsing in shell snippets. `winget install jqlang.jq` on Windows. `gh api --jq` covers the GitHub calls without it. |
| **`sentry` CLI**                                     | `process-sentry-issues`                           | Authenticate once with `sentry auth login`.                                                                              |
| **Python 3** (`py`)                                  | `write-manual-test`, `bloom-docs`                 | Runs `notion.py` and `notion_docs.py`. (BloomDesktop's `game-theme-preview` and `improve-test-automation-coverage` skills need it too.)        |
| **`dotnet-stack`, WinDbg (`cdb`)**                   | `diagnose-frozen-bloom`                           | The skill has the one-time install commands.                                                                             |

### Prerequisites — environment variables

Set these in your user environment (never commit them — see [Ground rules](#ground-rules)).

| Variable                   | What                                | How to get it                                                                                                                   |
| -------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `**REVIEWABLE_API_TOKEN**` | Reviewable agent token (`rvbl_…`)   | In Reviewable: **Account settings** → **Provision new agent** → choose the **Author** agent type. Used by `reviewable-replies`. |
| `**REVIEWABLE_URL**`       | `https://reviewable.io`             | Constant. Used by `reviewable-replies`.                                                                                         |
| `**SIL_BLOOM_DOCS_NOTION_TOKEN**` | Your own Notion personal access token, for `bloom-docs` | https://app.notion.com/developers → **Personal access tokens** → **New token**. It sees what you can see in Notion, so no page needs sharing with it. |

### Set up the skills

Agents discover skills from your personal `~/.claude/skills` directory, so each skill folder here
needs a symlink there. You don't have to do that by hand — **let the `update-team-skills` skill do
it.**

1. **Clone the repo** wherever you keep repos:

   ```bash
   git clone https://github.com/BloomBooks/bloom-team-skills
   ```

2. **Open Claude Code in that folder and ask it to set up the skills** — e.g.:

   > Read `update-team-skills/SKILL.md` and follow it to set up the team skills.

   It finds the clone from that file's own location, then links every skill folder (including
   itself) into `~/.claude/skills` — a symlink on macOS/Linux, a junction on Windows (no
   Developer Mode or elevation needed). It also adds a SessionStart hook to
   `~/.claude/settings.json` that keeps the clone current (see below).

3. **Restart Claude Code** so the newly linked skills are discovered.

After that, the first Claude Code session each day pulls the latest in the background
(`update-team-skills/auto-update.mjs`) and links any newly added skill; a running session picks
both up within seconds. When your clone is on a branch other than `main` (you are working on a
skill), it merges `main` into that branch instead, without pushing, so your other skills stay
current. When that merge would conflict, it is not made, nor tried again until the next day, and the
dashboard's Service indicator shows the conflict until you merge `main` yourself. The pull happens only when the clone has no uncommitted changes to tracked files, so skill
edits in progress are never touched; each run is logged to
`~/.claude/bloom-team-skills-update.log`. `/update-team-skills` still does the same thing on demand,
and installs the hook on a machine set up before it existed.

<details>
<summary>Prefer to link them by hand (no Claude)?</summary>

Run the equivalent loop yourself after cloning — it only links folders that contain a `SKILL.md`,
leaving docs and other root files alone.

**Windows (PowerShell):**

```powershell
$repo = (Resolve-Path .).Path   # run from inside the clone
New-Item -ItemType Directory -Force -Path "$HOME\.claude\skills" | Out-Null
Get-ChildItem $repo -Directory | Where-Object { Test-Path "$($_.FullName)\SKILL.md" } | ForEach-Object {
  New-Item -ItemType Junction -Path "$HOME\.claude\skills\$($_.Name)" -Target $_.FullName
}
```

**macOS / Linux (run from inside the clone):**

```bash
repo="$PWD"
mkdir -p ~/.claude/skills
for d in "$repo"/*/; do
  [ -f "$d/SKILL.md" ] && ln -s "$d" ~/.claude/skills/"$(basename "$d")"
done
```

(Existing links keep working since they point at folders. Skills for other agent tools that read a
different directory can be linked the same way.)

</details>

### The dashboard service and its Orca plugin

The dashboard is a service that runs on your machine while Orca does, from your clone, so
pulls update it. Orca's Bloom plugin starts it, and it exits once Orca has quit. It serves the dashboard page at http://127.0.0.1:47600/ and one Orca
plugin, both in [`orca-bloom-dashboard-plugin/`](orca-bloom-dashboard-plugin):

- **Bloom Dashboard button**, in Orca's status bar. Pressing it shows the dashboard window. It
  also says how many cards wait for you.
- **Worktree panel**, a tab in Orca's right sidebar. It shows the dashboard's row for the worktree
  that Orca has focused (card, PR, Process steps with the next step's button, where the work
  stands), then the checkout's git state, its Claude session, and your last three prompts in that
  session.

[`orca-bloom-dashboard-plugin/README.md`](orca-bloom-dashboard-plugin/README.md) says how it works.

`/update-team-skills` sets it up and asks you to approve the access the plugin needs. The daily
auto-update sets it up too, and leaves the approval to you. To do it yourself:

```bash
node <your clone>/orca-bloom-dashboard-plugin/install.mjs              # hooks, the service, the plugin
node <your clone>/orca-bloom-dashboard-plugin/install.mjs --approve    # the same, and approve the plugin's access
node <your clone>/orca-bloom-dashboard-plugin/install.mjs --uninstall  # take the hooks and the plugin out, stop the service
```

The service's Claude Code hooks run in every Claude session on the machine (on a Greenhouse-only
machine, only in the Greenhouse Worker's; see below). While the service is not running they do
nothing and show nothing. After `--uninstall`, the daily auto-update and `/update-team-skills` go
on updating the skills but leave the dashboard out, until you run `install.mjs` yourself again.

The button may read your workspaces, open them, type into the terminal that it starts, and keep
its own storage. The panel may read your focused workspace and its agents' status; its worker runs
git, `gh`, `orca` and YouTrack calls as you, and types `/preflight` (or the review skills) into the
worktree's Claude when you press those buttons. Orca asks again only when a pull changes a
plugin's access, its button or its panel.

### Greenhouse only: running a Greenhouse Worker without developing Bloom

Someone who runs a Greenhouse Worker but does not develop Bloom can keep the team's setup out of
their own Claude sessions. `/update-team-skills` asks once, "Do you develop Bloom, or only run a
Greenhouse Worker?", and keeps the answer in `~/.claude/bloom-team-skills-setup.json`. A machine
with no answer is set up as a Bloom developer's. To change the answer later, either way:

```bash
node <your clone>/update-team-skills/auto-update.mjs --use greenhouse-only   # or bloom-developer
node <your clone>/update-team-skills/auto-update.mjs --use                   # prints the answer
```

On a Greenhouse-only machine only the Greenhouse Worker's sessions get the dashboard's hooks,
`TEAM-AGENTS.md` (copied into the worker's folder, `~/.orca/bots/<folder>/.claude/rules/`) and the
team skills. The skills stay linked in `~/.claude/skills`, because several of them run their
scripts from there, but each is turned off in `~/.claude/settings.json` (`skillOverrides`) and on
in the worker's `.claude/settings.json`. `update-team-skills` stays on everywhere, and the clone
still updates itself each day through its SessionStart hook, which prints nothing. Claude's
attribution setting in your own settings is left alone; the worker's commits still carry no
co-author line, from its own settings. Switching takes out only what the setup itself put in,
never a skill override or a CLAUDE.md line of your own. The one setting that it cannot tell apart
from your own is `attribution`: an update before this choice existed may have written it, and the
output says so when it leaves it.

What the worker loses: the gate that lets it work only while you are away no longer sees the
prompts of your own sessions, only the keyboard and mouse, which it reads only on Windows. On
Windows that misses only a prompt sent without this machine's keyboard, such as one from a phone.
On macOS and Linux nothing tells the gate that you are working, so the worker may run during the
hours that you give it on My Worker while you use Claude yourself; choosing Greenhouse only there
says so.

### Load the team-wide agent rules

This repo also carries [`TEAM-AGENTS.md`](TEAM-AGENTS.md) — the few rules that should be
active in **every** repo and session (currently: proactively logging papercuts). Skills only
activate when a request matches them; always-on behavior has to live in context that's loaded
each session. `update-team-skills` (and its daily auto-update) wires it up for you: when no line
in your personal global `~/.claude/CLAUDE.md` imports a `TEAM-AGENTS.md`, it adds one pointing at
your clone, such as:

```
@C:/dev/bloom-team-skills/TEAM-AGENTS.md
```

This import reaches Claude Code only; agents that don't read your global CLAUDE.md (Copilot,
Devin, …) get the same guidance from per-repo `AGENTS.md` rules where those exist.
On a Greenhouse-only machine (above) the update takes that import out again, if it pointed at your
clone, and gives the worker a copy of `TEAM-AGENTS.md` instead.

## Making the review skills actually autonomous (auto-mode setup)

`preflight` and `devin-review` say "invoking this skill IS your permission" to write to GitHub.
That is **intent** authorization — it tells the _agent_ not to stop and ask "should I publish
this?". It is **not** the same as **harness** permission, and a skill cannot grant itself the
latter. If you run in **auto mode** (`permissions.defaultMode: "auto"`), the auto-mode
_classifier_ is a separate safety gate that will still **deny** the outward-facing `gh` writes
these skills depend on — posting PR comments/reviews, resolving review threads, the "Consulted
Devin …" log comment — with a message like _"denied by the Claude Code auto mode classifier."_
When that happens the skill can't finish the job autonomously: it surfaces the finding in its
report and waits for you instead.

To let these run unattended, add one of the following to your **user** settings
(`~/.claude/settings.json`). Both are personal setup, so they live in your own settings, not in
this repo.

**Option A — teach the classifier (recommended; keeps the guard).** The classifier still runs
and still scrutinizes genuinely dangerous `gh` calls (a `DELETE`, deleting a release/repo); it
just stops denying PR-comment/review writes:

```json
"autoMode": {
  "allow": [
    "$defaults",
    "gh commands that post comments or reviews to GitHub pull requests (gh pr comment, gh pr review, gh api .../pulls/.../comments), and gh api graphql calls that resolve review threads"
  ]
}
```

**Option B — allow-list the commands (more deterministic, broader).** With
`autoMode.classifyAllShell` at its default (`false`), commands matching a `permissions.allow`
rule skip the classifier entirely:

```json
"permissions": {
  "allow": [
    "Bash(gh pr comment:*)",
    "Bash(gh pr review:*)",
    "Bash(gh api repos/BloomBooks/BloomDesktop/:*)",
    "Bash(gh api graphql:*)"
  ]
}
```

Notes:

- A settings change may need a **reload** to take effect — open `/hooks` once (that reloads
  config) or restart the agent if the next write is still blocked.
- If you _don't_ run in auto mode, you don't need this: you'll simply get a normal permission
  prompt to approve each write. This setup only matters for unattended / auto-mode runs.
- `git commit`/`git push` are generally allowed already; the gap in practice is the GitHub
  **API/PR-comment** writes above.

## Ground rules

- **Never commit a token or secret here** — this repo is public. Skills reference tokens only
  by environment variable name (`REVIEWABLE_API_TOKEN`, …). The shared services' tokens
  (YouTrack's Bot, Sentry, Slack, Notion, …) are held by the team's tool server, which
  `bloom-services` signs in to with your GitHub login, so no developer holds them.
- Repo-specific skills (build quirks, XLF strings, etc.) stay in that repo's
  `.github/skills/`; this repo is for cross-repo team workflow.
- Skills that touch a developer's _personal_ setup (e.g. a private board) stay in that
  developer's own `~/.claude/skills` — these skills only reference such a skill by name
  (`personal-board`) and degrade gracefully when it's absent.
