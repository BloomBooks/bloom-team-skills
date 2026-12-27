# The Bloom dashboard, an Orca plugin

One process on each developer's machine, the dashboard service, holds every fact, computes every
row and does what every button asks. The dashboard page and Orca's Worktree panel draw what it
computed. The developer reaches both from Orca: the Bloom Dashboard button in the status bar shows
the page, and the Worktree tab in the right sidebar is the panel. This folder is the plugin that
Orca loads, with everything it needs, and it is no skill: no command opens the dashboard.

| Folder | Holds |
| --- | --- |
| this one | what Orca loads (`orca-plugin.json`, `worker.ts`, `panel.html`, `panel.js`, `panel-facts.mjs`), and what sets it up (`install.mjs`, `orca-plugins.mjs`) |
| `server/` | the dashboard service, which the worker starts and which exits once Orca has quit |
| `page/` | the dashboard page, and the drawing code and styles that the panel shares with it |
| `report/` | `progress.mjs` and `tell.mjs`, which skills run to report to the service. Each skill that does has a short script of its own that imports one of them (`preflight/progress.mjs`, `request-peer-review/tell-dashboard.mjs`, `merge-without-peer-review/tell-dashboard.mjs`) |

## When the developer asks about it

- **Why a row says what it says**: each row has a "Why?" under "Where it stands", with the rule that
  put the card in its state, each fact with its source and age, and the latest events in its
  worktree. `GET /state` with the header `x-bloom-key` (the content of
  `~/.claude/bloom-dashboard/service.key`) returns the same rows as JSON, and
  `~/.claude/bloom-dashboard/service-events.jsonl` holds every event.
- **No button in Orca, or the Service indicator says that no hooks arrive or that the plugin is not
  connected**: run `node install.mjs` in this folder. Exit code 3 means that Orca has not approved
  the plugin, and the output lists the access it asks for. Show the developer that list and ask
  whether to approve it; on a yes, run it again with `--approve`. The approval is the developer's
  to give, since the plugin runs code under their account.
- **The service did not start**: read the last lines of `~/.claude/bloom-dashboard/service.log`.

```mermaid
flowchart TB
  Svc["The dashboard service<br/>server/service.mjs, 127.0.0.1:47600"]
  Hooks["Claude Code hooks<br/>in every session"]
  Skills["report/progress.mjs, report/tell.mjs<br/>run by the skills"]
  Plugin["The Bloom plugin's worker<br/>worker.ts, in Orca"]
  Panel["Worktree panel"]
  Page["Dashboard window"]
  Git["Each row's worktree"]
  Out["GitHub, YouTrack, Reviewable"]
  LLM["claude -p, for prose"]
  Hooks -->|"prompt, skill began, turn ended, session ended"| Svc
  Skills -->|"preflight's phases and end; a card or PR changed"| Svc
  Plugin -->|"an agent's status changed"| Svc
  Svc -->|"rows"| Plugin --> Panel
  Svc -->|"rows, as a stream"| Page
  Page -->|"actions"| Svc
  Panel -->|"actions, through the worker"| Svc
  Git -->|"file watch"| Svc
  Svc -->|"polls, only while a page or panel shows"| Out
  Svc -->|"when a card's facts change"| LLM
```

## Who decides what

| File | Decides |
| --- | --- |
| `server/rows.mjs` | a card's state in the process, the Process column's steps, which buttons are enabled and why, the group, the "Why?" (`stateOf`, `computeRow`, `allowAction`). The only place with these rules |
| `server/runs.mjs` | the sessions and the runs of the process skills in them, from hooks, progress records and Orca |
| `server/service.mjs` | when each source is read, the HTTP endpoints, the actions, restarting onto changed code |
| `server/git.mjs`, `server/gather.mjs`, `server/own-review.mjs`, `server/pr-comments.mjs` | reading git, YouTrack and GitHub, the developer's review marks, the comments that wait |
| `server/prose.mjs` | the three pieces of prose that a model writes |
| `server/deciders.mjs` | the decider forms that wait for answers |
| `page/row.js`, `page/dashboard.css` | drawing a row. The page and the panel both load them, and they hold no rule |
| `worker.ts`, `panel-facts.mjs`, `panel.js` | Orca's side: the worker relays, `panel-facts.mjs` reads what only Orca knows, `panel.js` draws |
| `server/greenhouse-needs.mjs` | the count of work items that wait for a person's help on the Greenhouse, the work items its workers hold now, and which changes a Greenhouse frame may have the service send (`helpPath`) |
| `server/blocking.mjs` | which PRs block something, such as the nightly (it cannot pass without them), from the Greenhouse's `GET /api/blocking` with no filter, read with each full gather: each PR line and each row's PR among them shows 🚧, with a tooltip line for each thing it blocks, such as "Blocks the nightly: it cannot pass without this" and the Greenhouse's reason, and "Review up for grabs" puts them first among the workers' PRs, after the PRs that people opened. When the Greenhouse cannot be read, or answers 404, no PR is marked |
| `server/nightly.mjs` | the Nightly tab, for the nightlies of the repos in `NIGHTLIES` (Bloom Desktop, Bloom Player, Bloom Library, Bloom Reader): each one's streak of failed runs (`streakOf`: hand-started runs count, and a Bloom Desktop run with BloomE2E unticked or a cancelled run neither ends nor extends it), the jobs that ran no tests, which cards hold a nightly up, which nightly each card failed in (`reposOf`: the runs that the card's description and comments link, or Bloom Desktop's when they link none), each card's fix state, who claimed its open PR for review and when, whose answer it waits on (a card in Has Comments assigned to a person, not to the Greenhouse's worker account) and since when it was assigned to them, who holds a blocker in any other State (its assignee, when that is a person: `holderOf`) and since when, whether anybody is on it (the Greenhouse's worker account is no person), how many nights in a row it failed, and their order (`nightlyLines`). The nightly's blockers are read only through `readBlockers` in `server/blocking.mjs` |
| `server/claims.mjs` | claimed reviews and their age. A claim is the latest request for a person's review that the person made themselves (Claim under "Review up for grabs"), while GitHub still asks them and they have submitted no review since; a request that the author made for a named person is never a claim. Its age counts weekday hours only (Saturday and Sunday left out, on this machine's clock), and after 18 of them it is stale (`claimAge`). The service ages the claims each time it sends the state (`claimAges`): a stale claim of the developer's goes to the top of "Yours to review" and onto My Work's "Reviews you claimed", and a PR that others claimed shows on "Review up for grabs" only once every claim on it is stale, in its usual place, marked "⏳ claimed by" with a Take over button. Nothing removes a claimer's request |
| `server/greenhouse-worker-plan.mjs` | how much of the developer's Claude plan the Greenhouse worker may use (`plan`), and which settings are valid (`cleanSettings`) |

`rows.mjs` and `runs.mjs` are plain functions of their arguments, tested in `server/*.test.mjs`.

## Where each fact comes from

| Fact | From | How | When |
| --- | --- | --- | --- |
| A session's prompt began (the "working for 12 min" clock) | `UserPromptSubmit` hook | pushed | each prompt |
| A session began a process skill | `UserPromptExpansion` (typed `/preflight`), `PreToolUse` on `Skill` (the model called it), or `progress.mjs start` | pushed | each start |
| A turn ended, and what is still in flight | `Stop` hook (`background_tasks`, `session_crons`), `StopFailure` | pushed | each turn |
| A session ended | `SessionEnd` hook; or its process is gone | pushed; checked every 15 s in the service's own process | |
| Preflight's phases, and its end with the commit and tree | `progress.mjs` (a file in `progress/`, then a nudge) | pushed | each step |
| An agent is working, asks a question, was interrupted | Orca: the plugin pushes `agent.status.changed`, then one `orca worktree ps` | pushed | each change; every 5 min as a check; every 5 s while visible with no plugin connected |
| HEAD, tree, uncommitted files, ahead and behind | git | file watch on the worktree's git folder; after a tool call in a session there | each change; every 60 s while visible |
| Cards, PRs (draft, mergeable, CI, report), worktrees, PRs that ask the developer by name for a review, and PRs assigned to them that are their turn by the rules of "Back with you for review" (`review-requests.mjs`) | `gather.mjs --core` | polled | every 60 s while visible; at once on Refresh, on `tell.mjs`, on becoming visible |
| On Refresh, first: the shown cards' and PRs' States, the developer's open PRs, their review requests and their unresolved cards, put into the last gather (`server/quick-check.mjs`) | one YouTrack search by id and one by assignee; one GitHub GraphQL query (the shown PRs by id, a search of `author:` in the gathered repos); `review-requests.mjs` | read on Refresh, in about a second | Refresh's button waits for it; the core gather and then the full one follow, and the page shows each as it ends. A gather that began before the quick check ended has the quick check's facts put back over its own |
| A one-at-a-time PR sequence's plan, `SEQUENCE-PLAN.md` (`git.mjs`, `readSequencePlan`) | the worktree's files | read with the git state | with the git state |
| The developer's last 50 merged PRs whose titles have a place in a one-at-a-time PR sequence (`gather.mjs`, `mergedSequencePrs`) | `gather.mjs --core` | polled | with the cards and PRs |
| History, "Back with you for review", "Review up for grabs", worktrees of resolved cards | `gather.mjs` | polled | every 15 min while visible; Refresh |
| The developer's review marks; comments waiting | GitHub and Reviewable, one request at a time | polled | every 60 s while visible for a PR whose step depends on it, otherwise every 5 min; at once when the window gains focus |
| The Charts tab: BloomBooks' open PRs over two weeks, PRs merged each month over five years, bug reports by end users per Bloom version, split into release and beta (`server/charts.mjs`) | GitHub search; YouTrack, cards in BL with reporter `auto_report_creator`, leaving out the team's addresses (`TEAM_ADDRESSES`) and anyone who sent a report from a build made from source | read when the page asks (`GET /charts/<name>`) | only once the developer opens the Charts tab, and on its "Refresh Charts" |
| The Nightly tab (`server/nightly.mjs`) | GitHub: each repo's runs of "Nightly Build and Test" on master, and the jobs of Bloom Desktop's hand-started ones and of each repo's newest finished one (kept once read); the Greenhouse: the triages of each repo's triage order, 9, 14, 17 and 18 (`nightly-runs/newest`, `nightly-runs?after=`), `GET /api/blocking?what=nightly`, and the work items of every card-fixing order (`GET /api/orders`, then `GET /api/orders/<id>/cards` for each order of the kind `fix_youtrack_cards`; the nightly-fix order 3's item wins); YouTrack: the cards the triages name and the unresolved cards tagged "Nightly Failure", with their comments, and the activities of each such card that waits on a person's answer or is a blocker that a person holds; GitHub: the fixes' PRs | polled | every 15 min while visible; Refresh |
| Prose | `claude -p` | computed | when the facts it describes have changed and stayed so for 2 min |
| To-do items | the developer | `tasks.json` | the one file that nothing can work out again |

"Visible" means a dashboard page whose window shows, or a Worktree panel that asked in the last 45
seconds. With nothing visible and no skill running, the service starts no process.

A source whose last read failed keeps its last good value, and the row says so ("GitHub could not
be read; showing what it said 12 min ago"). A fact that could not be read is never shown as a
default: git that cannot be read makes Preflight the next step with "cannot tell whether the code
changed", and a review that cannot be read offers the review and Request Peer Review together.

## A card's state

`stateOf` in `server/rows.mjs` runs these rules in order; the first that matches decides.

| State | When | On offer |
| --- | --- | --- |
| `peer-review` | the card is in Ready For Code Review | Process PR Comments when comments wait, which moves the card to In Progress |
| `preflight-running`, `comments-running`, `handoff-running` | a run of that skill is working or waiting in the worktree | nothing |
| `no-worktree` | no worktree and no PR | create a worktree |
| `comments` | an unresolved discussion ends with a person's comment | Process PR Comments; the review stays offered |
| `code` | no PR and no preflight run | Code; Preflight too once the worktree holds commits or changes |
| `preflight-stopped` | the last preflight run paused or ended before finishing | Preflight |
| `preflight-needed` | no finished run, or the tree differs from the one it ended on, or tracked files are changed, or the PR conflicts, or CI fails | Preflight, with the reason under it |
| `decision` | the finished run's report lists decisions and the code has not moved | the report |
| `review` | preflight is valid and files are left to review | the PR in Reviewable |
| `handoff-ready` | nothing is left | Request Peer Review, and Merge without Peer Review with the "Approved Plan" tag |

```mermaid
stateDiagram-v2
  direction LR
  [*] --> code: card In Progress
  code --> preflight_running: run began
  preflight_needed --> preflight_running: run began
  preflight_stopped --> preflight_running: run began
  preflight_running --> preflight_stopped: paused, or its session ended
  preflight_running --> decision: finished with decisions
  preflight_running --> review: finished
  decision --> review: decisions answered
  decision --> preflight_needed: an answer made a commit
  review --> handoff_ready: no files left
  handoff_ready --> handoff_running: hand-off skill began
  handoff_running --> peer_review: card in Ready For Code Review
  handoff_running --> preflight_needed: sent back
  review --> preflight_needed: code changed, conflict, CI failed
  handoff_ready --> preflight_needed: code changed, conflict, CI failed
  review --> comments: a person's comment waits
  handoff_ready --> comments: a person's comment waits
  comments --> comments_running: Process PR Comments
  peer_review --> comments_running: Process PR Comments, card to In Progress
  comments_running --> preflight_needed: answered with commits
  comments_running --> peer_review: answered without changing code, card to Ready For Code Review
  peer_review --> preflight_needed: PR back to draft
```

Preflight is valid when a run finished, the worktree's tree is the one that run ended on (so a
squash or rebase that keeps the content changes nothing), no tracked file is changed, the PR does
not conflict and CI has not failed. Nothing stores "the next step": it is computed from these each
time a fact changes.

A working agent, or a question in its terminal, is drawn over the state: a working agent shows on
the step of the run that is open in its worktree, or on Code when none is, and either one disables
the row's buttons.

When Process PR Comments begins on a card in Ready For Code Review or Has Comments, the service
moves the card to In Progress, so the card leaves "In peer review" while the agent works. When
the run finishes with HEAD and the uncommitted changes as they were (the agent only replied), the
service moves the card to Ready For Code Review. A run that changed code, or ended before it
finished, leaves the card In Progress until Request Peer Review (`server/comment-runs.mjs`).

`allowAction` gives each button its enabled state, and the service runs it again
on what Orca says at that moment before it acts, so a button and its action cannot disagree.

## A one-at-a-time PR sequence

A card split by the `one-at-a-time-pr-sequence` skill has one PR open at a time, each based on
master, titled `<card-id> (<n>/<total>) <what it does>`, while the work not yet in a PR waits on the
card's original branch. `sequenceOf` in `server/rows.mjs` works out where the sequence stands from
the `(<n>/<total>)` in the titles of the card's open PRs and of the developer's merged ones: the PRs
before the open one count as merged, the total comes from the latest PR split off, and the worktree
branch that is the head of none of the PRs is the one that still holds the rest. A stack's
`(<n>/<total> in stack)` has no place, and open PRs that target each other's branches are a stack,
not a sequence. The row shows a numbered box for each PR (merged blue with a tick, the current one
filled and ringed, the next to split off dashed orange, the rest dashed grey) and a line such as "PR 2 of
4 in review; 1 merged; 3–4 not split off yet (still on BL-17178-insert-table)". Between a merge and the
next split-off, with no PR open, the card's row shows the next PR as the current one.

The sequence's plan, `SEQUENCE-PLAN.md`, adds to what the titles say. `readSequencePlan` in
`server/git.mjs` looks for it in each folder under the worktree's `docs/`, then in `docs/` and the
worktree's root, committed or not, and `parseSequencePlan` in `server/rows.mjs` reads its
`## PR <n>: <what it adds>` headings. It is read with the rest of the worktree's git state, so an
edit to an uncommitted plan shows after the next read (a tool call in a session there, or the 60 s
timer), not at once: the file watch sees only the git folder. The plan of the first of the card's
worktrees that holds one counts. With a plan and no PR split off yet, the card's rows show a box for
each PR of the plan, PR 1 next to split off, and "Sequence planned: PR 1 of 4 is next to split off
(docs/insert-table/SEQUENCE-PLAN.md)". With PRs too, the total is the plan's unless a PR's title says
more, and each box's tooltip gives the plan's heading for that PR and the PR's title. The "Why?"
panel names the plan's file and lists its PRs.

The worktree that holds the plan is on the card's original branch (`originalBranch`). Another
worktree of the card, on a branch that is the head of none of the card's PRs, is the next PR being
split off (`splittingWorktree`): its box is filled orange. A card in a sequence has one row
(`cardRows`): its current PR's, or else the original PR's while that is still open, or else one on
the original branch's worktree. The original PR gets no row of its own; "Where it stands" says that it
holds the work not yet split off and closes when PR 1 opens.

Each box is a button. Selecting one switches the row's links, Process and "Where it stands" to that
PR (`sequenceViews`); the selection starts on the current PR and is kept per card by each page,
across redraws. A merged PR shows every step done and when it merged; an open PR, its own row; the
PR being split off, its worktree's commits, push state and agent, with Split off as the step in hand
until preflight runs there, when preflight's progress shows; the next PR, a **Split off PR n**
button; a later PR, the PR it waits for. Split off PR n (`splitOffCheck`, then `allowAction`) is
enabled only for the next PR, when every earlier PR has merged and none is open, with a worktree on
the original branch and no agent working or asking there. The service then starts Claude in that
worktree with `orca agent launch --prompt` (`launchClaude`) and the brief from `splitOffBrief`, and
records the launch like a skill button's.

## A run's state

A run is one invocation of `preflight`, `request-peer-review`, `merge-without-peer-review` or the
Process PR Comments prompt in one session (`server/runs.mjs`).

```mermaid
stateDiagram-v2
  [*] --> working: the skill was invoked
  working --> waiting: Stop hook lists tasks in flight
  waiting --> working: a new turn
  working --> paused: turn ended with nothing in flight, interrupt, API failure
  paused --> working: a new prompt in the session
  working --> finished: progress end (preflight), turn ended (the others)
  waiting --> finished: progress end
  paused --> finished: progress end
  working --> ended: SessionEnd, or the session's process is gone
  waiting --> ended: SessionEnd, or the session's process is gone
  paused --> ended: SessionEnd, or the session's process is gone
```

- No state comes from the text of a prompt, apart from the Process PR Comments prompt, which the
  dashboard itself types.
- Claude Code runs no `Stop` hook when the developer interrupts a turn, so an interrupt comes from
  Orca (`mainAgent.outcome` of `interruption`).
- The `SessionStart` hook is a command (`server/hook-session.mjs`) so that it can send the
  session's process id, which the HTTP hooks cannot carry. A session that began before the hooks
  were installed has none; it ends when Orca shows no agent in its worktree.
- A phase that preflight never reported has no state on the stepper. Nothing but the stepper
  depends on phase reports.

## The buttons

A click posts `{ action, path or card }` to `/action`. For a skill, the service asks Orca for the
agents in the worktree, checks `allowAction`, types the skill into the session
(`../../orca-worktrees.mjs`), and marks the step "Starting…". The hook that reports the run beginning
confirms it. When none arrives within 30 seconds, the row says "Typed Preflight at 14:02, but the
session did not start it" for ten minutes. A refused action shows its reason beside the page's top
note; a disabled button's tooltip gives the same reason beforehand.

Each line that offers the developer a review has an Orca button: every line under "Review
Requested" and "Review up for grabs", and the lines under "Back with you for review" whose next step
is the developer's own work on the PR ("Author responded", "New PR to review", and a PR they
approved that is not merged). It posts `review-pr` with the PR. The service
acts only on a PR that one of those lines offers (`reviewLine` in `server/rows.mjs`) and then runs
`openPrWorktree` (`../../orca-worktrees.mjs`). When Orca has no worktree of the PR's repo on the
PR's branch, it makes one there (`createWorktree`), with Claude in it. Otherwise it fetches the
branch, fast-forwards the worktree to the PR's latest commit, and starts a new Claude there. A
worktree with changed tracked files, or with commits that the PR lacks, stays as it is, and the new
Claude's first message tells the developer why. A PR from a fork is refused, as for a card's PR.

Approving a PR takes away GitHub's request for the developer's review, so the PR leaves "Yours to
review". When the developer's latest review of an open PR approved it and its author has not
responded since, its line under "Back with you for review" has the follow-up `approved`
(`cardFollowUps` in `server/reviewed.mjs`), and it shows again on My Work under "Approved by you, not
merged". Its label comes from GitHub's `mergeStateStatus`: when that lets the PR merge now
(`readyToMerge`), the line has a Merge button, which posts `merge-pr`. The service merges only a PR
that such a line offers (`mergeRefusal` in `server/rows.mjs`), with `gh pr merge --merge`.

A card in Ready For Code Review whose last PR the developer merged, with no PR still open (the
follow-up `merged`), is listed under "Merged by you" at the top of the PRs tab, not under "Back
with you for review". Its line has the card and PR links, a Bloom button that runs the branch that
the PR merged into (see below), and a flask button that posts `ready-for-testing` with the card.
The developer either tests the change with the Bloom button and then moves the card to Closed or
Has Comments in YouTrack, or hands it to the testers untested with the flask.
The service moves only a card that such a line offers, and that YouTrack, read at the click, still
has in Ready For Code Review (`readyForTestingRefusal` in `server/rows.mjs`), to Ready For Testing,
which takes the card off the list. A card that a teammate has moved since the gather stays where
they put it. A card whose PR the developer merged without commenting or reviewing is listed here
too, but never under "Back with you for review" (`cardsUnderReview` and `backFollowUps` in
`server/reviewed.mjs`).

A PR leaves "Review up for grabs" when someone takes on its review (`took` in `prFacts`,
`server/reviewed.mjs`): they claim it, are asked by name, approve it or ask for changes. Someone who
only commented has not, so the PR stays there for everyone else, marked "<login> commented", and the
commenter has it under "Back with you for review".

"Back with you for review" and "Merged by you" come from the full gather, which finds the developer's
reviews through GitHub's search and by reading the PRs of every card in Ready For Code Review
(`handledInReview` in `server/reviewed.mjs`), because the search can leave out a PR that the developer
commented on, and merges are searched only as far back as History. The search also can take minutes to learn of a review just submitted. So the
service keeps the PRs that the developer has just reviewed or merged (`handled` in
`server/service.mjs`): a PR that leaves "Yours to review" (`leftReviewRequests`), a PR claimed from
the dashboard that GitHub never listed as a request before the developer reviewed it, and a PR
merged with the Merge button. Each full gather for the next 30 minutes reads those PRs by URL
(`gather.mjs --known`, `addJustHandled` in `server/reviewed.mjs`) and judges their cards from all
their PRs, as it judges every card. Until the gather that follows has done so, the service
carries a line for each such PR, judged from that PR alone (`somePrs` and `leftLine` in
`server/reviewed.mjs`): `withCarried` in `server/rows.mjs` adds the carried lines to the list, and
`keptCarried` drops each one at the first full gather that began after it was carried. A claim ends
once its PR is back with you (`claimShown`). So a PR that the developer approves and merges on
GitHub moves within a minute from "Yours to review" to "Merged by you", without a gap. The flask
does not act on a carried line, which knows nothing of the card's other PRs; it says to try again
in a minute.

A reviewer can also run a PR. The service lists, in the state's `testBuilds`, each BloomDesktop PR
that a line under "Yours to review" or "Back with you for review" offers (`runnableLines` and
`shownBuilds` in `server/rows.mjs`), and the page draws a Bloom button on those lines. A line whose
PR has merged runs the branch that the PR merged into instead, usually master (`runTarget`): its
button is labelled with the branch, and its build target is the branch's URL on GitHub
(`baseTarget` in `../../orca-worktrees.mjs`), such as
`https://github.com/BloomBooks/BloomDesktop/tree/master`. The branch is built in an Orca worktree
that the dashboard keeps for it, `test-build-master` (`ensureBranchWorktree`), made with no agent
in it when Orca has none. Each click fetches the branch and moves that worktree to its latest
commit (`updateToBranch`), keeping uncommitted changes that the move does not touch; a worktree with
commits of its own, or with changes that the move would overwrite, stays where it is, and the
click's message says why. A build that is still running keeps its button; a finished build of a
target that no line offers any more (a PR that merged, say) does not. A PR under "Review up for grabs" gets
the button once the developer claims it, because the claim moves its line to "Yours to review". The
Bloom button posts `test-pr`, and the service decides what the click does (`testPr` in
`server/service.mjs`). While the PR's test build runs, it shows the build's terminal tab with
`orca terminal switch`. Otherwise it brings the PR's worktree up to the PR's latest commit on GitHub,
making the worktree when Orca has none (`ensurePrWorktree` in `../../orca-worktrees.mjs`, which the
Orca button uses too). Then it runs the PR's build when that is ready and is of the code that the
worktree holds (`runsBuild` in `server/test-build.mjs`), and otherwise starts a build. So a PR with
new commits is built again and not run, and so is a worktree that is on another commit or whose
uncommitted changes differ from the ones that were built (`checkoutNow` in `server/git.mjs`, which
covers edits to untracked files too). A worktree that cannot move up to the PR's latest commit keeps
its build, and the service's answer says why in its message, which the page shows in its top
note. The service handles one click per PR at a time, so two windows cannot start two builds in
one worktree.

A test build (`startTestBuild` in `server/service.mjs`) runs `server/test-build.mjs` in a new Git
Bash terminal tab of the PR's worktree, named "Test build". The script runs the setup command that
Orca holds for the repo (`bash ./init.sh` when it holds none), then
`dotnet build src/BloomExe/BloomExe.csproj -c Release`. A new worktree is made with `--setup skip`,
because the script runs the setup command itself: every later build of the worktree needs it again,
to install what the PR's new commits depend on and to build the front end again. Making a worktree
starts Claude in it, as the Orca button does; a worktree that exists gets no new Claude. The script
refuses to build while the worktree's `output/Release/AnyCPU/Bloom.exe` is running, because a
running Bloom locks the files that the build writes.

The script records each step in a status file, `test-builds/<owner>-<repo>-<number>.json` in the data
folder, with the Orca handle of its own tab, and the service watches that folder and sends the page
each build's state (`buildView`). With no build, the Bloom button is a grey outline with a sparkle on
its corner. While a build runs, its icon is dimmed under a spinning ring. When Bloom is ready to run,
it is solid orange. After a failed build it is red with a dashed border and a "!" on its corner, with
the failed step and the reason in its tooltip. A build whose tab was closed before it finished shows
as failed. The status file of a worktree that has been removed is deleted. The service runs Bloom
with `FEEDBACK=off`, so that a reviewer's test run stays out of Bloom's analytics, and with
`--label` naming the PR's card, the PR and the summary that the dashboard shows for it
(`bloomLabel`), so that Bloom's window title reads, for example, "Bloom BL-17226 PR 9017: Save a
page while its Motion preview plays". It also passes `--automation` (`bloomArgs`), which lets the test
build start while another Bloom runs, where Bloom otherwise quits because another Bloom holds its
single-instance token. Bloom then shows its ports in the window title too. Because Bloom obeys
`BLOOM_AUTOMATION_MONITOR` in any run with `--automation`, the service leaves that variable out of
Bloom's environment (`bloomEnv`), so that a developer who set it to keep e2e windows out of sight
still sees the test build's window.

The board picker in the page's top bar lists each Kanban Board that holds one of the developer's
unresolved cards or a card that one of their worktrees names, and "every board". The count beside a
board leaves out resolved cards and cards in Ready For Testing or Waiting for build
(`boardCounts` in `gather.mjs`). A choice posts `set-board`, which the service
writes to `board.json` and keeps until the next choice. With no `board.json` (a first run), the
gather picks the unarchived `Bloom <version>` board with the most cards updated in the last 14
days, and the service writes that down as the choice.

The choice also picks the PRs under "Yours to review", "Back with you for review", "Merged by you"
and "Review up for grabs": those whose card is on the board, and those with no board, because they
name no card or their card has none (`linesOnBoard` in `rows.mjs`). The service keeps the review
requests and the "Back with you" lines of every board, so a PR that the choice hides is never taken
for one that left its list. The picker also lists each board that only such a PR is on
(`boardsWithLines`).

The panel's buttons go to the session the panel shows (`paneKey`); a session that has closed is an
error, never another session.

## The service's life

- **Install**: `install.mjs` merges the hooks into `~/.claude/settings.json` (keeping a
  copy as `settings.before-hooks.json`), starts the service when Orca is running, and loads the
  Orca plugin. Run again, it replaces what it made.
- **With Orca**: the plugin's worker starts the service whenever it does not answer, and nothing
  starts it at login. Each of the worker's requests for the state names Orca's process, and every
  15 seconds the service checks that the process is alive. With no process named, or once it is
  gone, the service reads the process list (at most once a minute) and exits when no Orca app is
  in it, first telling the open pages to close their windows. `server/start.mjs` starts nothing while Orca is not running.
- **One at a time**: the port is the lock. A second service finds it taken and exits.
- **Its environment**: `server/env.mjs` builds it from the registry whoever started the service,
  since Orca starts processes without the user's Path and tokens.
- **Changed code**: the service watches this checkout. A changed `.mjs` file restarts it onto the
  new code, after `service.mjs --check-only` shows that the code loads; when it does not load, the
  service keeps running and the indicator says so. A changed page file reloads the open pages, and
  a changed plugin file has Orca reload the plugin. This is how a daily pull takes effect. While a
  merge or rebase that stopped on conflicts is under way in the checkout (git's `MERGE_HEAD`,
  `rebase-merge` or `rebase-apply`), its files hold conflict markers, so each of these waits until
  it is settled or aborted, and the indicator says so. A page whose own script fails to load (a
  syntax error, a script file that could not be fetched) says so and reloads itself after 5 s
  (`server/page-guard.mjs`).
- **Killed**: the Orca plugin starts it again after three failed requests. Run records are on
  disk, and the first check after a start ends the runs whose sessions have gone.
- **The Service indicator** in the page's top bar is green when every source answered its last
  read, amber when one did not, new code does not load, a merge holds up new code, or the day's
  update of this clone could not merge main into its branch; red when the page has lost the service.
  Pressing it lists each source with the age of its last read, the branch, commit and folder of
  the code that runs, hook and plugin traffic, the prose model with today's calls and tokens, and
  Restart service.

- **A second copy, to try a change**: `BLOOM_DASHBOARD_PORT` gives it another port and
  `BLOOM_DASHBOARD_DATA` another data folder, and `BLOOM_DASHBOARD_TRIAL=1` stops it doing what only
  the developer's own service may do (`TRIAL` in `server/env.mjs`): it starts no session of the
  Greenhouse worker, shuts no machine down, answers the worker's gate with no, saves nothing to the
  developer's settings on the Greenhouse, reads nothing of the worker's on a timer, pulls no update
  of bloom-team-skills, runs no `claude -p` for prose, and has Orca reload no plugin. Hooks, skills
  and the Orca plugin keep talking to the developer's own service on 47600. Its page's buttons that
  act on the developer's worktrees, Orca sessions, cards or GitHub answer "this is a trial copy"
  (`trialRefusal`), and so do the Tools' Merge buttons; Refresh, the board picker, the to-do items,
  opening VS Code and the Tools' Check buttons still work.

  ```powershell
  $env:BLOOM_DASHBOARD_PORT='47611'; $env:BLOOM_DASHBOARD_DATA="$HOME\.claude\bloom-dashboard-trial"; $env:BLOOM_DASHBOARD_TRIAL='1'; node orca-bloom-dashboard-plugin\server\service.mjs
  ```

Its files in `~/.claude/bloom-dashboard/` are listed at the top of `server/env.mjs`.

## Prose

A model writes three things and nothing else: one sentence on where the work has got to, on a card
in Has Comments what the reviewers asked for, and a "Next:" note for something outside the normal
process. The page shows what the service computed until the prose arrives, dims prose that is
older than the facts, and drops a "Next:" that only names a step of the process.

The model is `claude-haiku-5-5`, through `claude -p`, which uses the developer's own sign-in. The
job is to put a dozen given facts into a sentence, so the smallest model does it; a call takes
about five seconds and costs about a quarter of a cent. `config.json` in the data folder changes
it: `{ "model": "claude-sonnet-5-5" }`, or `{ "prose": false }` for none.

## Deciders

`decider/claude-decider.mjs` hands its form to the service and waits. The service serves the form
at `/decide/<id>`, lists it under "Waiting for your answers" and on its card's row as "Needs your
decision", and gives the answers to the waiting process, which prints them for its session. Forms
are files, so one that waits through a restart of the service is still answered. With no service
running, the decider serves its form itself.

A decider shown inline in an Orca chat has no page here. The page in the chat cannot reach the
service, so its Send button puts the answers block on the clipboard, and the watcher
(`decider/watcher.mjs`, one process for every chat) sends the block into the chat.
`claude-decider.mjs` starts the watcher, and while a decider is pending and no watcher runs, as
after Windows was shut down, the service starts it within five seconds. The watcher registers the
decider with `POST /decider` with no `html` and a `chat` of `{ orcaSession, title }`, keeps it alive by waiting on `GET /decider/<id>/wait` like a
served form's process, and ends it with `POST /decider/<id>/done` when it has delivered the
answers or stops waiting. So its card's row says "Needs your decision" and "Waiting for your
answers" lists it, with the chat it is in ("In the chat '<title>' of <worktree>"). Orca has no
command that shows one chat, so the decider's button (the `show-decider` action) brings the
chat's worktree forward with `orca worktree activate`, which starts nothing, and the answer names
the chat to open. A folder workspace cannot be activated from the CLI; then the answer only names
the chat.

## The Orca plugin

`orca-plugin.json` describes one plugin: the Bloom Dashboard button in the status bar, which also
says how many cards wait for the developer, and the Worktree panel. Orca lets a panel load only
files inside its plugin's folder, which is why `page/row.js` and `page/dashboard.css` live in this
one. `orca-plugins.mjs` loads the plugin, and first takes out of Orca the two plugins that the
`dashboard/` folder used to hold.

## The rail

A rail down the left of the dashboard page chooses what it shows. Its top items are the board, split
in three, the Tools, the Nightly and the Charts:

| Item | Shows | Pill |
| --- | --- | --- |
| **My Work** | the rows of cards with their stacks and groups, "Waiting for your answers", "Yours to review" (the same list as under PRs), "Approved by you, not merged" (the lines of "Back with you for review" whose PR the developer approved), "Reviews you claimed" (the developer's claims that are more than 18 weekday hours old with no review, above the cards), "Yours to start", "Work up for grabs", "In peer review", "Worktrees you can probably remove" | the developer's cards in progress or with comments |
| **To Do / Done** | the to-do items and History | the to-do items not done |
| **PRs** | "Back with you for review", "Yours to review", "Review up for grabs" | the PRs that wait on the developer's review (every one under "Yours to review", the developer's stale claims among them, and the ones under "Back with you for review" whose author responded or that are new to them); then the item is bold and its pill is in the "needs you" orange. With none, the PRs in the three lists |
| **Tools** | Update harvester and Release readiness | |
| **Nightly** | a block for each of Bloom Desktop, Bloom Player, Bloom Library and Bloom Reader: its newest nightly run, its streak of failures, its jobs that ran no tests, and the Greenhouse's triage and its note, folded into one line while the nightly passed and nothing about it needs a look (`isClean`); a line for each card that holds a nightly up, with the name of the nightly that it failed in, 🚧 for a blocker, its fix state from its work item in the Greenhouse's card-fixing orders (the nightly-fix order 3 first), who claimed its open PR for review and how many weekday hours ago (orange once the claim is stale), its assignee while it is In Progress and the assignee is a person, not the Greenhouse's worker account, and whose answer it waits on while it is in Has Comments assigned to a person. A 🚧 line in any other State that is assigned to a person names that person as holding it, with how long they have been assigned ("John Thomson has held it for 5 days"). A card that waits on or is held by a person has someone on it. The 🚧 lines come first, then the rest; within each, the cards with nobody on them first, then the cards that have failed the most nights in a row, then by card id | the cards with nobody on them; the item is red while any nightly's newest finished run failed |
| **Charts** | Open PRs over time, PRs merged, Bug reports by version (by end users), read only once the item is chosen | |

At the foot of the rail, under "Greenhouse" and in its green, each item shows a page of the
Greenhouse's own app in a frame, chosen by `bloom-window` in its address: **Status**
(`status-page#/`), **Needs Help** (`needs#/needs-help`), **Workstreams** (`orders`),
**Data** (`data`) and **How Greenhouse Works** (`how#/how-it-works`). **My Worker**, first among them, frames this
service's `/greenhouse?only=worker`: the worker page of `page/greenhouse.html` alone, without the
Greenhouse's app. Each frame is made the first time its item is chosen and kept, hidden, after.
`?app=http://localhost:<port>` frames an app served on this machine.

The item shown is in the address (`#work`, `#todos`, `#prs`, `#tools`, `#nightly`, `#worker`, `#status`,
`#needs`, `#orders`, `#data`, `#how`), so the browser's Back works, and the page always opens on My
Work, whatever the address says.

Needs Help has a pill with how many work items wait for a person's help, and is tinted while any do.
Status has a small bar with a blue square for each work item that a Greenhouse worker holds now,
like the blocks under a workstream in the Greenhouse's own rail; its tooltip lists their summaries.
The bar holds six squares, so seven or more show as five squares and a count. The service takes
them from the `active` list of the Greenhouse's `GET /api/dashboard`, the read that every page of
the Greenhouse's app makes, which the Greenhouse answers from a copy it keeps for each change of its
data.
My Worker has a small bar of "This week so far": what the developer, the Greenhouse Supervisor and
the worker used of the plan's week, and what is not used yet. Its tooltip adds what the worker may
still use (`workerWeekLeft` in `server/greenhouse-worker-plan.mjs`): its share of the week less what
it used, and never more than what is left of the week; while it may use the rest of the week, what
is left less the share the developer keeps. The service works that out from the usage and the
Greenhouse's answer that it last read, and reads the worker's state once when it has neither. The
page asks the service for both (`GET /greenhouse-needs`) when it opens, when it shows again and
after it passed a change on, never on a timer, since every read of the Greenhouse counts against
its database's daily limit. The service reads the Greenhouse's `GET /api/help` and `GET
/api/dashboard` each with the ETag of its last answer, so an unchanged answer costs a 304
(`server/greenhouse-needs.mjs`).

A Greenhouse frame sends each change as a message to the dashboard page, which accepts it only from
one of its Greenhouse frames and the Greenhouse's origin and posts it to `POST
/greenhouse-needs/change`. The service sends it to the Greenhouse with the developer's
`gh auth token`, only for a path under `/api/help/` (`helpPath`), and the page posts the answer, or
the Greenhouse's error, back to the frame that sent it.

## The Greenhouse worker's page

`page/greenhouse.html`, served at `/greenhouse`, is filled by the Greenhouse's own app, from `GREENHOUSE_URL` or else the address that
bloom-bot's tool server gives (`GET /greenhouse`), as the greenhouse repository's `greenhouse.mjs`
does. "My Greenhouse worker", first in the app's rail, shows the developer's settings for the
worker. The first bar, Allocation, is the worker's share of each week, which the developer drags; it
starts at 0%, and with 0% the worker does not run (except to use the rest of the week, below). Under
it, a bar shows what the developer and the worker used this week. The developer also sets the hours when the worker may have
this machine (days, and a start and end that may run past midnight), whether to wake the machine
from sleep when those hours begin, whether to shut it down after the worker, whether it may run
while they use the machine and after how many minutes they count as away, how careful it is with their 5-hour limit, and how many sessions of the worker may be at work at once (1 to 4, 2 unless they change it). Their work week (days and hours) decides which
5-hour ceiling applies: a period that is still running when their work hours begin gets the lower
one. The worker runs at no other time, and only on
AC power, which no setting changes. The page saves each change to `greenhouse-worker.json` in the data folder.

The Greenhouse worker, an Orca bot, follows these settings through the service
(`greenhouse-worker.mjs`):

- **The gate.** Before each claim, and every 10 minutes during a work item, the worker runs
  `greenhouse.mjs gate <developer>` from the greenhouse repository, which asks
  `GET /greenhouse-worker/gate`. `workerGate` in `greenhouse-worker-plan.mjs` says no outside the
  worker's hours, on battery, while the developer is at the machine (keyboard
  or mouse input, or a prompt, within the minutes before they count as away, unless the worker may
  run while they use it), with a share of 0% or nothing of the week left, or with the 5-hour period
  at its ceiling; and `stopNow` at the 5-hour hard stop. `presence.ps1` reads the input and power
  state. When the gate says yes, `greenhouse.mjs` sets the developer's offer in the Greenhouse to the
  worker's share of the week (`weekShare`), or to what the worker has used plus what is left of the
  week when that is less.
- **The Greenhouse Supervisor's share.** On a machine whose worker uses the plan that the Greenhouse
  Supervisor runs on (the Greenhouse's read of the worker answers `supervisor: true`), the Allocation
  bar has three parts, You, Supervisor and Worker, with a handle between each two. The Supervisor's
  handle sets its share of each week (5% unless changed), saved when the handle is let go in the
  plan's settings on the Greenhouse (`supervisorShare`, through `PUT /api/plans/<login>/settings`).
  The Greenhouse starts no Supervisor run once the Supervisor's runs this week have used that share.
  The worker's share is at most what the Supervisor's leaves. "This week so far" shows what the
  Supervisor's runs used (`supervisorUsed` in the same read) after the developer's own use. On every
  other machine the window has no Supervisor's part.
- **Using the rest of the week.** Under the Allocation bar ("Also, starting …"), the developer can let the worker use the rest of
  every week from a weekday and time, even with 0% allocated, keeping a share of the week for themselves (2% unless they
  change it). It stays on from week to week until they turn it off. The page saves both in the settings of the developer's plan on the Greenhouse
  (`PUT /api/plans/<login>/settings`, with their `gh` token), so they can change it from any of
  their machines and the workers on all of them follow it. While the worker on a machine is on (it has a share of the week there, or the plan's
  settings as last read let it use the rest of the week), its service asks the Greenhouse every 15 minutes what the worker holds and could take
  (`GET /api/workers/<login>/<machine>`, a read of a few rows that brings the plan's settings and offer too), so a change reaches that machine
  within that time. A machine whose worker is Off asks nothing on its own, and learns of a change when My Worker is next opened on the dashboard there. `restWindow` works out each week's start: the last time that weekday and time come before
  the week resets, in the worker machine's time zone (without a saved weekday, the day before the
  reset). From then until the reset, the gate lets the worker
  work outside its hours and use all of what is left of the week but the share kept; `greenhouse.mjs`
  then sets the offer to what the worker has used plus that. Battery, the developer at the
  machine and the 5-hour ceilings still stop it, and the machine is not shut down.
- **Keeping the worker's machine up to date.** On the same 15-minute check, the service runs
  `update-team-skills/auto-update.mjs --if-behind`: when the clone is on main with no uncommitted
  changes and main has new commits, it pulls, links new skills and installs the worker's
  instructions again, with git and node and no Claude session. A pull that changes the service's
  code restarts the service. A clone on another branch keeps the once-a-day update.
- **The start.** Each session of the worker does one work item and ends; the service starts every
  session. Once a minute, at the first check after the worker's hours begin (`hoursBegan`) or after
  the time to use the rest of the week (`restBegan`), and 5 seconds after the page last saved a
  change to the settings, `startDecision` in `greenhouse-worker-plan.mjs` says whether to start one,
  from what the service already has and with no read of the Greenhouse of its own:
  - fewer sessions at work than the developer allows (one, while the installed worker's
    `greenhouse.mjs` cannot count its tokens by session). A session is at work while Orca shows its
    chat at work, or while it holds a work item and its transcript changed in the last hour;
  - something to take in the last dashboard answer (`workToTake`): a ready work item of an open order,
    or one that the worker holds on this machine and no session is at, less the sessions started since;
  - the offer not used up, no start in the last 2 minutes, no gate "no" in the last 5, and no wake in
    the last 25 minutes from a sleep that sessions were at work in, so that they write again first;
  - after a claim that found nothing or found the offer used up (`greenhouse.mjs` notes it in
    `~/.claude/greenhouse-claim-miss.json`), or a start that led to no claim at all, nothing for an
    hour unless the dashboard shows a work item that was not ready before.
  Then what the gate checks before the plan's usage, then the gate. A yes hands the bot named
  "Greenhouse Worker" a run, through an Orca automation named "Greenhouse worker's hours" and the
  time, that runs once (`orca automations create --once`) in a chat of its own, on Opus 5.5 at medium
  effort whatever the machine's own Claude Code settings say. Orca keeps it after
  the run, so each start removes the ones whose runs have ended. The service log says why it did not
  start a session, each time the reason changes.
- **Waking the machine, and keeping it awake.** While "Wake it when these hours begin" is on and
  the worker has a share of the week, the service keeps a task of the developer's in Task Scheduler,
  "Bloom Greenhouse worker wake", with "Wake the computer to run this task" (`wake-timer.mjs`,
  `wake-timer.ps1`; no administrator needed). Its weekly trigger, from `wakeSchedule` in
  `greenhouse-worker-plan.mjs`, runs on the worker's days at the start of its hours and then every 2
  hours until 30 minutes before their end, so that a work item that became ready after the start is
  taken the same night. Windows runs it whether or not the service is running. Right after it sets
  the task, the service keeps a hash of the task's triggers, actions, settings and account as Task Scheduler
  holds them, in `wake-timer.json`; it reads the task back every 15 minutes and when the settings
  change, sets it again when it is missing or no longer matches that hash (disabled, or changed by
  hand) or the settings ask for another, and removes it when the setting goes off. Uninstalling the dashboard removes
  it too. The task runs `keep-awake.ps1` with no
  console window, which writes "the wake timer ran" to the service log and holds a system and
  display power request for 10 minutes, long enough for the service to read the Greenhouse and
  start a session. After a tick that finds that the machine slept, the service reads the Greenhouse
  at once, and for the next 15 minutes tries again at each tick a read that failed (the network may
  not be back yet). While a session of the worker holds a work item, or one that the service started
  has not claimed one yet, the service holds a system power request through `keep-awake.ps1`
  ("Bloom Greenhouse worker: a session is at work" in `powercfg /requests`), whatever the wake
  setting, so that the machine does not sleep in the middle of a work item. Windows wakes the
  machine only when "Allow wake timers" is Enable for AC power in the power plan; the service reads
  it with `powercfg /q`, and the window says so under the setting when it is not. The window shows
  the next wake (`nextWake`).
- **The shutdown.** With "Shut the machine down" chosen and a share of the week above 0%, the service runs
  Windows' `shutdown /s /t 300` when the worker's hours end, or when a session of the bot ends a
  turn inside those hours and, a minute later, no session is at work and `startDecision` says that
  the worker is done (nothing to take, or the offer used up). It does not when the developer sent a
  prompt or used the keyboard or mouse in the last 20 minutes, or when the machine wakes more than 5
  minutes after the hours ended.
`shutDownReason` in `greenhouse-worker-plan.mjs` decides; `shutdown /a` cancels in the 5 minutes
of warning.

The history is `greenhouse-history.jsonl` in the data folder: the time of each prompt from the
hooks, for the minutes before the developer counts as away, and the times when an Orca bot's session
(a folder under `~/.orca/bots`) was at work. Lines older than 60 days
are dropped.

`plan` in `server/greenhouse-worker-plan.mjs` turns the settings and the plan's usage into what
the page draws:

```
allocatable = the smaller of weekShare and (1 - usage)
```

The worker's hours are not work hours, so a 5-hour period that ends inside them gets the higher
ceiling. The usage comes from
`~/.config/claude-usage/claude-usage.mjs`, which the greenhouse repository's `set-claude-token.mjs`
installs; one read is a one-token request to Claude. The page reads it when it opens, when it
shows again, and every five minutes while it shows.

## Tests

```sh
node --test "*.test.mjs" "orca-bloom-dashboard-plugin/**/*.test.mjs"
```

from the clone's root; CI runs the same (`.github/workflows/test.yml`).
