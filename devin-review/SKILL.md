---
name: devin-review
description: Kick off a Devin AI code review for a GitHub PR, wait for it, then post unresolved Bugs and Investigate flags as GitHub inline review-thread comments, and resolve the threads for findings Devin now considers fixed or that we assessed as non-issues. Every finding's thread ends with a documented outcome — including recording a developer's later "leave as is" decision as a reply before resolving. Devin does NOT post to GitHub automatically — this skill bridges that gap.
argument-hint: "PR URL or number, e.g. BloomBooks/BloomDesktop#7949"
---

# Devin Review Skill

## The deal with Devin — read this first

Unlike other review bots we have wired up (Greptile, CodeRabbit, …), **Devin never pushes its
findings or fixes to the PR for us** — that is a paid feature we don't have. Everything Devin
produces lives only on its website. It doesn't even *begin* a review until we ask for one, and
"asking" means loading the review URL. So it is **always our job** to:

1. **trigger the review** by navigating to the review page for the PR (see "Triggering a
   review" — in BloomDesktop, `pr-automation.yml` does this on every push by loading that URL
   from a CI runner; without some such visit, no review ever runs),
2. wait for the analysis to finish,
3. go back to the review page and gather the findings, and
4. mirror them to the PR as review comments (Procedure §3–§5).

If nobody does that, the review might as well not have happened — none of it is visible on
GitHub. That gathering-and-mirroring job is what this skill is.

**No finding disappears silently.** Every current (current-commit, non-Informational) Bug and
Investigate flag ends up as a PR review thread with a **documented outcome**, one of:
- **fixed** — Devin marks it Resolved; we reply and resolve the thread (step 6);
- **not an issue / false positive** — we checked, and Devin is wrong about what the code does;
  reply with the reasoning, then resolve (step 6);
- **already decided by the developer** — Devin is right, and the developer has already agreed to
  leave this behavior as it is, understanding it the way Devin describes it. Reply quoting or
  linking where they decided it, then resolve; there is no need to ask them again. A limitation
  that only an agent wrote down (in the test ideas, a code comment, an earlier thread reply) does
  not count, however settled it reads: the known limitations listed in a card's test ideas are
  often an agent's own call. When Devin is right and you cannot point to such a decision, ask the
  developer (next outcome) rather than dismissing it, even when it seems minor or rare;
- **decided by the developer** — it went to the developer (e.g. via `preflight`'s decision
  report); the thread stays **open** until the decision comes back, then it gets a reply
  recording the decision and is resolved (see "Recording a developer decision" below).

A thread that just gets resolved with no reply, or a finding that never reaches the PR at all,
loses the record of *why* we didn't act — that record is the point.

## Authorization — invoking this skill IS your permission to post to GitHub
Running this skill (directly, or via `preflight`'s bot gauntlet) is the user's **explicit
authorization** to make the GitHub writes it defines: posting Devin's unresolved Bugs and
Investigate flags as inline review-thread comments, resolving the threads for findings Devin now
considers fixed, and adding the "Consulted Devin … up to `<SHA>`" log comment. Do **not** stop to
re-confirm before mirroring findings — the general "outward-facing actions need confirmation
first" guard does not apply here, because mirroring Devin's findings to GitHub is the entire
purpose of the skill. (This does not authorize posting any `@devin` mention — see the warning in
Procedure — nor any write beyond the ones listed here.)

This authorizes the *agent's intent*; it does not grant *harness* permission. In **auto mode**
the classifier may still **deny** the `gh` posts/thread-resolves this skill makes ("denied by the
Claude Code auto mode classifier"). If so, don't try to route around it — report the findings
back to the caller (or the developer) as pending, and point them at the one-time settings change
in the bloom-team-skills repo README, **"Making the review skills actually autonomous"**
(`autoMode.allow` / `permissions.allow`).

## When To Use

- When a new PR is created or a new commit pushed, as part of the bot-wait phase before human review.
- Invoked by `preflight` during its bot gauntlet; consulted by `request-peer-review` and `merge-without-peer-review` for their "has Devin run?" verification.
- When the user explicitly wants a Devin review run and reported.

This skill is the **single source of truth for operating Devin** (devinreview.com /
app.devin.ai). Other skills should reference it rather than restating trigger/read mechanics.

## URLs

Given `owner/repo` and PR number (e.g. `BloomBooks/BloomDesktop` / `7949`):

- **Results page**: `https://app.devin.ai/review/<owner>/<repo>/pull/<number>`

Navigating to the results page both triggers a review (if none exists yet) and shows results once complete. The `devinreview.com/<owner>/<repo>/pull/<number>` URL is an alias for the same page.

**This works for _any_ public GitHub PR — Devin is not per-repo "installed."** The mnemonic: take
the PR's `github.com/<owner>/<repo>/pull/<n>` URL and swap the host to `devinreview.com` — that is
the review page. A repo does **not** need a Devin GitHub app, a CI workflow, or any prior Devin
comment for this to work. So Devin should **never** be reported as "not configured / not installed
/ not available" for a public repo — if it has a GitHub PR, it has a Devin review page. The only
thing that varies per repo is how the review gets *triggered* (next section). A private repo is
the one exception: see Procedure §0.

## Triggering a review

- **Automatic — every push.** BloomDesktop's `.github/workflows/pr-automation.yml` runs on
  `pull_request: [opened, synchronize]` and loads the review URL from a clean CI runner, which
  kicks off a Devin review of that commit. So every pushed commit already has a review
  triggered — "did we trigger Devin?" is almost always yes; the useful questions are *did it
  finish* and *did it find anything*.
- **Manual (re-)trigger — use the proven CI path, not a browser:**
  ```bash
  # find the latest pr-automation run for the branch, then re-run it (re-loads the trigger URL)
  gh run list --workflow pr-automation.yml --branch <branch> --limit 1 --json databaseId
  gh run rerun <databaseId>
  ```
  The trigger is idempotent per commit — when in doubt, re-triggering is cheap.
- Navigating to the results page (Procedure §1) also triggers a review if none exists — but
  opening it in a normal *interactive* browser may just hit the auth wall (`auth.devin.ai`)
  and is not a reliable trigger. Use the CI re-run, or the one-shot headless load from
  Procedure §1.

## Reading Devin state without the browser (gh signals)

**These gh signals only exist where BloomDesktop's `pr-automation.yml` runs.** On a repo without
that workflow there is no `pr-automation` check and (unless someone posted one) no
`devin-ai-integration` comment — that means Devin was not *auto-triggered on push* and hasn't been
mirrored, **not** that Devin is unavailable. There you trigger it yourself (navigate the review
URL / run the browser Procedure) rather than reading it from `gh`.

For callers that only need to know *whether* Devin has run (board syncs, promotion checks) —
no login and no browser required:

```bash
gh pr view <n> --json state,mergedAt,commits,reviews,comments,statusCheckRollup
```

- **Triggered for HEAD?** A `pr-automation` check run whose head SHA == the PR HEAD ⇒ Devin
  was triggered for the latest commit. (It almost always is.)
- **Finished with findings?** A `devin-ai-integration` review/comment (badge marker
  `<!-- devin-review-badge-begin`) dated **after** the latest commit ⇒ Devin finished and had
  findings — treat those as review comments to weigh. But remember the mental model above:
  at most this is a badge/summary — the actionable findings still have to be gathered from
  the website and mirrored by this skill. And **no** such post proves nothing: still running
  or finished-clean look identical from the API.
- A `Devin Review` *status context* in `statusCheckRollup` is unreliable / often absent — do
  **not** depend on it. Devin reports via the review **comment**, not a status check.
- Because "finished but clean" and "still running" look identical from the API, durable memory
  of consultations matters: this skill's own record is the "Consulted Devin …" PR comment
  (Procedure §7). A caller may keep its own marker too (e.g. the `personal-board` skill stamps
  a `devin: <sha> <state>` note on the worktree).

## Reading the review: the job-result API (the ONLY reliable read)

⚠️ **Do not scrape the page DOM or text for findings.** The unauthenticated review page no
longer renders findings sections at all — no Info tab, no "View results" gate, no Bugs/Flags
blocks — so DOM/text greps read **"0 findings" even when findings exist**
(`references/lessons.md`). Navigating the page is still how a review gets *triggered*
(Procedure §1), but all review *state* is read from the page's own JSON API, with plain `curl`
(next section):

- **Jobs list** — which reviews exist and whether they're done:
  `GET /api/pr-review/jobs?pr_path=github.com%2F<owner>%2F<repo>%2Fpull%2F<n>`
  → `jobs[]`, each with `job_id`, `status`, `commit_sha`, `versions[]` (use the **last**
  entry's `id`), `error_message` and `skip_reason`. A job is done only when its `status` is
  `completed` and `versions[]` has an entry: a new job can sit in `pending` (or another
  status that is not `running`) with `versions[]` empty or missing, and its job result then
  answers `{"detail":"Version null not found"}`. A job that Devin gave up on or skipped has
  `error_message` or `skip_reason` set. Never fetch a job result without a version id.
  The job whose `commit_sha` equals the PR HEAD
  is the one you care about; jobs for older commits are the superseded ("Outdated") reviews —
  never post from them.
- **Job result** — the findings themselves:
  `GET /api/pr-review/job-result/<job_id>/<version_id>?pr_path=<same>`
  → `lifeguard_status` (`complete` when the findings pass is done) and `lifeguard_result`:
  - `head_sha` — must equal the PR HEAD you expect (freshness check);
  - `bugs[]` — the **Bugs**. Full description is in the entry (inspect the fields; there is
    no separate click-to-expand step). Check each entry for a resolved/fixed marker field and
    treat marked ones as the old "• Resolved" state (reconcile in step 6, don't post).
  - `analyses[]` — the **Flags**: `{id, title, analysis, file_path, start_line, end_line,
    side, needs_investigation}`. `needs_investigation: true` = **Investigate** (post);
    `false` = **Informational** (skip, but count them in the consultation log — never report
    them as absent).
- **`sections[]` — Devin's own write-up of the PR** (a sibling of `lifeguard_result`, not inside
  it). Each entry is `{title, text, changes[]}`. The **first entry is titled `Overview`** and its
  `text` is a plain-English summary of the whole PR: what it fixes, why the bug happened, and the
  change groups that address it. The remaining sections are one per change group (`"1. Add
  MiscUtils.GetPathAsOnDisk utility"`, …) with the same shape.
- **`pr_metadata`** — `title`, `description` (the PR description as Devin read it), `head_sha`,
  `base_sha`, `head_ref`, `base_ref`. Useful for confirming which description Devin was working
  from.

If the API shape ever changes, do not assume the logged-out page shows findings — it may
render none at all; fix the endpoint usage instead.

### Reading it with plain `curl` (no browser needed)

Both endpoints answer **unauthenticated `curl`**, so this is how the skill reads them. It
consumes no credits and needs no browser:

```bash
PRPATH="github.com%2F<owner>%2F<repo>%2Fpull%2F<number>"
curl -s --compressed "https://app.devin.ai/api/pr-review/jobs?pr_path=$PRPATH"
curl -s --compressed "https://app.devin.ai/api/pr-review/job-result/<job_id>/<version_id>?pr_path=$PRPATH"
```

⚠️ **`--compressed` is not optional** — without it the response comes back gzipped and parses as
binary garbage.

⚠️ **Parse the responses with `jq`, never grep/regex — and never `py -c` inside a
heredoc.** The job objects contain *nested* objects (`versions:[{...}]`), so a brace-matching
regex can never match the job that carries your sha. `jq` takes a plain file path and needs no
escaping.

```bash
jq -r '.jobs[] | select(.commit_sha=="'"$HEAD_SHA"'") | "\(.job_id) \(.status) \((.versions // []) | last | .id // "none")"' jobs.json
```

**`jq` may not be installed** (it is not on every Windows machine). Do not fall back to grep:
write the response to a file and parse it with a small script **file** — Node (`node parse.mjs
jobs.json`) or Python (`py parse.py jobs.json`) — never an inline `node -e` / `py -c` snippet.
For the GitHub calls, `gh api --jq` has its own jq engine and needs nothing installed.

A `py -c "..."` snippet inside a Bash heredoc is two layers of escaping; one lost backslash killed
every iteration of a 23-minute poll loop (`references/lessons.md`).

Two rules for the poll loop itself:

- **A parse failure is fatal — stop, don't sleep and retry.** A loop that cannot parse the
  response will never succeed, so retrying only hides it. Exit with the error.
- **Every exit path prints a state line** ("COMPLETED: ..." / "FAILED OR SKIPPED: ..." /
  "PARSE FAILED: ..." / "TIMED OUT after N min"). A loop whose timeout exits silently with empty output is indistinguishable from one that never found
  the job, and nobody notices Devin finished. A loop printing the *same* error every iteration is
  the same failure wearing a different coat, which is what the rule above catches.

What curl **cannot** do is *trigger* a review: only loading the review page in a browser that
runs its JavaScript does that (Procedure §1), or the CI re-run in "Triggering a review".

## Devin's Overview — hand it back, it is a good PR summary

Devin's `sections[0]` ("Overview") is consistently one of the best short descriptions of a PR
anyone produces: it states the problem, the mechanism behind it, and the change groups that
address it, in plain English, in a few hundred words. Callers need it — `preflight` opens every
report and every PR description with exactly that kind of summary (see its "The PR narrative").

So **always return the Overview text verbatim to the caller** (step 8), alongside the findings.
It is free — the same job-result fetch you already made — and it costs one extra field in the
report. Do not paraphrase it or fold it into the findings prose; the caller compares it against
its own summary and decides what to take.

Two cautions to pass along with it:

- It describes the commit its job ran against. On a re-review after fixes, an older job's
  Overview describes superseded code — take it from the job whose `commit_sha` is the PR HEAD,
  the same job you read findings from.
- It is written from the diff, so it is strong on *what changed* and only as good as the PR
  description on *why it matters to a user*. It is an input to a summary, not automatically a
  better one.

## Write for a human reader (not a log dump)

Everything this skill posts to GitHub is read by an engineer skimming the PR, so write it in
plain English for a normal engineer — not a dense status line that reads like assembly code.

- **One finding per thread, shaped as a post + a reply.** The **post** says, in plain terms,
  what Devin flagged and why it might matter. The **reply** says what we decided —
  fixed / not an issue / false positive — and *why*. Don't cram several findings, their
  reasoning, and commit SHAs into a single paragraph; give each its own resolvable thread. This
  applies to **Investigate** flags we assessed as non-issues too: post the flag, reply with the
  reasoning, resolve — rather than dismissing them all in prose in the consultation log.
- **Translate code-speak into what it means for a user or reviewer.** Say "pressing Esc still
  closes the dialog" not "onCancel is wired"; "the button has a screen-reader label" not
  "aria-label is set"; "translations are matched by the string's key, not its English text" not
  "keyed by trans-unit id". Name the human-visible behavior, not the symbol.
- **Keep the consultation log (step 7) short.** Its job is only to record what was run and point
  to the per-finding threads — it is *not* where findings get explained. A few plain sentences:
  what ran, the handful of things it raised each with a one-line outcome and a link to its
  thread, and that CI/other bots were clean.

## Procedure

> ⚠️ **Do NOT post `@devin review` (or any `@devin` mention) to GitHub.** That is *not* how this skill triggers Devin, and this repo has no Devin GitHub app to respond to it — the mention goes nowhere and no review runs. Devin is triggered **only** by loading the `app.devin.ai` results page (step 1, or the CI re-run). If all you have done is post a `@devin review` comment, you have **not** run this skill.

### 0. Check that the repository is public

```bash
gh repo view <owner>/<repo> --json visibility --jq .visibility
```

In a private repository (BloomBooks/greenhouse, for one) the unauthenticated review page says "Log
in to view this pull request ... is in a private repository", and the jobs API stays
`{"jobs":[]}`: no review ever starts, and logging in would spend on-demand credits. So when this
prints anything but `PUBLIC`, stop here: load no page, poll nothing, post nothing to the PR (no
"Consulted Devin" comment and no "Devin review" link, since there is no review to point at).
Return the outcome **`devin-unavailable (private repo)`**, with the visibility that `gh`
printed, so that the caller substitutes a different reviewer (see `preflight`) rather than
believing the bots were quiet.

### 1. Navigate to the Review Page

Load the page once in a **headless** Chrome with a **fresh, throwaway profile**. Headless means no
window appears on the developer's screen; the fresh profile means the load is unauthenticated,
which is critical, because navigating while logged in to Devin consumes on-demand credits. Chrome
runs the page's JavaScript (which is what registers the review), dumps the DOM, and exits by
itself, so there is no tab or browser left to close:

```bash
CHROME="/c/Program Files/Google/Chrome/Application/chrome.exe"   # macOS: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
PROFILE=$(mktemp -d)
"$CHROME" --headless=new --disable-gpu --user-data-dir="$PROFILE" --virtual-time-budget=20000 \
  --dump-dom "https://app.devin.ai/review/<owner>/<repo>/pull/<number>" >/dev/null 2>&1
rm -rf "$PROFILE"
```

It takes under ten seconds. Do not use the `chrome-devtools` CLI or a visible browser for this:
the CLI's daemon opens a visible Chrome window that it never closes.

### 2. Wait for the review job for the current commit (via the jobs API)

**a. Know the commit you expect.** Capture the PR head SHA up front (also reused in steps 5–7):

```bash
HEAD_SHA=$(gh pr view <number> --repo <owner>/<repo> --json headRefOid --jq .headRefOid)
```

**b. Completion = the jobs API says so — never the page text.** Poll the jobs endpoint until
the job whose `commit_sha == $HEAD_SHA` is `completed` and has at least one entry in
`versions`, or until Devin says that the job failed or was skipped (parse with `jq`, or a
script file where `jq` is missing; see "Reading it with plain `curl`"). Any other state is
still waiting, since a `pending` job with no version is not a finished review (see "Jobs list"
above).

```bash
PRPATH="github.com%2F<owner>%2F<repo>%2Fpull%2F<number>"
JOBS="<scratch>/devin-jobs.json"
# poll until the HEAD-sha job is completed with a version, or failed/skipped; max ~30 min
DONE=
for i in $(seq 1 60); do
  curl -s --compressed "https://app.devin.ai/api/pr-review/jobs?pr_path=$PRPATH" > "$JOBS"
  RES=$(jq -r '[.jobs[] | select(.commit_sha=="'"$HEAD_SHA"'")
      | "\(.job_id)|\(.status)|\((.versions // []) | last | .id // "none")|\(.error_message // .skip_reason // "")"][0] // "nojob"' "$JOBS") \
    || { echo "PARSE FAILED: $(head -c 300 "$JOBS")"; DONE=1; break; }
  IFS='|' read -r JOB_ID STATUS VERSION_ID WHY <<< "$RES"
  [ -n "$WHY" ] && { echo "FAILED OR SKIPPED: $RES"; DONE=1; break; }
  [ "$STATUS" = "completed" ] && [ "$VERSION_ID" != "none" ] && { echo "COMPLETED: $RES"; DONE=1; break; }
  sleep 25
done
[ -n "$DONE" ] || echo "TIMED OUT after 30 min: $RES"   # ends with status 0 when the loop finished
```

- `nojob` on the first minute or two → the load may not have registered the trigger yet;
  run the §1 load once more and keep polling. `nojob` persisting past ~3 min → re-trigger (§
  "Triggering a review").
- `COMPLETED` → proceed to §3, using the captured `JOB_ID` and `VERSION_ID` (the latest
  version).
- `FAILED OR SKIPPED` → Devin set the job's `error_message` or `skip_reason`: there is no
  review for this commit. Report that, with Devin's words, as the outcome; never as a clean
  review.
- Not `COMPLETED` at the **30 min** cap (still `running`, `pending`, or `completed` with no
  version yet) → record the timeout with the last status (the caller reports it verbatim).

**c. The large-PR failure: `completed` but never `complete`.** A distinct outcome, not a slow
review — the job reaches `status: "completed"` while the job-result's `lifeguard_status` stays
`"pending"` forever, so there are no findings and no Overview, ever; sometimes no job appears for
the head sha at all. PR size is the suspected cause and it is not transient, so waiting longer
does not help (`references/lessons.md`).

Handle it as its own named outcome, **`devin-unavailable (large PR)`**, not as a plain timeout:

- Once the job is `completed`, give `lifeguard_status` about **10 minutes** to reach `complete`.
  If it hasn't, stop.
- **Once this has happened twice on the same PR, cap every later wait on that PR at ~10 minutes
  total** rather than 30 — including after a re-trigger. Re-triggering a PR with this problem
  costs the whole wait again and has never yet produced findings.
- Report the outcome explicitly, with the PR size and the number of shas tried, so the caller can
  substitute a different reviewer (see `preflight`) rather than believing the bots were quiet.

Rules that keep this loop honest (the incidents behind each are in `references/lessons.md`):

- Make the **first** check ~30 s after the trigger and don't gate on ever *observing* a `running`
  state; the job for `$HEAD_SHA` being `completed` is sufficient evidence.
- Jobs for **older commits** in the list are the superseded reviews (what the old UI showed as
  `Outdated`); ignore them entirely.

### 3. Enumerate Findings (from the job-result JSON)

Fetch the result for the `job_id`/`version_id` captured in §2 into a file:

```bash
RESULT="<scratch>/devin-result.json"
curl -s --compressed "https://app.devin.ai/api/pr-review/job-result/<job_id>/<version_id>?pr_path=$PRPATH" > "$RESULT"
jq '{status: .lifeguard_status, headSha: .lifeguard_result.head_sha, bugs: (.lifeguard_result.bugs // [] | length), flags: (.lifeguard_result.analyses // [] | length)}' "$RESULT"
```

Sanity checks before trusting it: `status` must be `complete`, `headSha` must equal
`$HEAD_SHA`, and the finding `file_path`s must belong to *this* repo (a `build.gradle` finding
on a TypeScript-only PR means you fetched the wrong PR, not that Devin hallucinated).
Keeping the JSON in `$RESULT` lets later `jq` calls slice out individual findings without
re-fetching.

Collect from `lifeguard_result`:

- **Bugs** (`bugs[]`): post each (step 5) **unless** the entry carries a resolved/fixed marker
  field — those are the old UI's "• Resolved" bugs, meaning Devin confirmed the PR already
  fixes them: record their titles for reconciliation (step 6), do NOT post.
- **Investigate flags** (`analyses[]` with `needs_investigation: true`): post (step 5).
- **Informational flags** (`analyses[]` with `needs_investigation: false`): do NOT post as
  review threads (low signal) — but **assess them** (occasionally one deserves a cheap fix or
  a clarifying comment) and **count them in the consultation log** (step 7). Never report
  them as absent just because they aren't mirrored.

Also grab, from the top level of the same JSON (not from `lifeguard_result`), **`sections[0].text`
— Devin's Overview of the PR**. Keep it verbatim for the step-8 report; see "Devin's Overview".

If `bugs` and the Investigate subset are both empty, the review is **clean** — post nothing
(still do step 6 for any resolved bugs, and step 7 logging).

### 3b. On a re-review, screen the findings against the commit you already fixed

A re-review's findings are **not self-certifying**. A fresh job on a new head sha routinely
re-reports findings that the very commit it reviewed already fixes, and points at lines that have
since moved. The `head_sha` freshness check in §2 does not catch this — the sha is correct; the
finding is stale (`references/lessons.md` has the cases).

The tell is `lifeguard_result.incremental` — when it reads
`{"detected": false, "reason": "change_too_large"}` (or is otherwise not `detected`), Devin
re-reviewed the whole diff from scratch instead of diffing against the previous round, which is
exactly when repeats appear.

So, for every round after the first, before posting a finding in step 5:

1. Compare the finding set against the previous round's (the prior job's result is still in the
   jobs list). Anything whose title matches one you already mirrored is a **repeat**, not a new
   find.
2. For each repeat, check the reviewed head for the fix:
   `git show <head_sha>:<path>` — read the code the finding describes. If the fix is there, the
   finding is stale: **do not post it**, and reconcile it in step 6 as already fixed.
3. Also check the line it names still holds the code it describes. A repeat pointing at a line
   whose code has moved or changed is stale for the same reason.

Repeats cannot be dismissed wholesale — the same rounds that repeat six stale findings also turn
up real new bugs — so screen them one at a time, not as a batch.

### 4. Full Descriptions

No extra extraction step: the JSON already carries the full text — `analysis` on each flag,
and the description field(s) on each bug entry. Use title + full text when posting; the title
alone is not enough for a useful GitHub comment.

### 5. Post Findings to GitHub as Inline Review Threads

Post each finding as an **inline review comment anchored to its diff line**, so it becomes a *resolvable* GitHub review thread. (Top-level PR comments have no "Resolve" affordance, so we can never close the loop on them — that is why we prefer review threads.) The "Post to GitHub" button on the Devin page is not functional — always post via `gh`.

**Gather the existing Devin threads once.** This one query serves both dedup (this step) and resolution (step 6): it returns each thread's GraphQL id (to resolve), its first comment's REST id (to reply), the body (to match by title), and whether it is already resolved.

```bash
gh api graphql -f owner=<owner> -f repo=<repo> -F number=<number> -f query='
query($owner:String!,$repo:String!,$number:Int!){
  repository(owner:$owner,name:$repo){
    pullRequest(number:$number){
      reviewThreads(first:100){ nodes{
        id isResolved
        comments(first:1){ nodes{ databaseId body } }
      }}
    }
  }
}' --jq '.data.repository.pullRequest.reviewThreads.nodes[]
  | select(.comments.nodes[0].body | test("(^|\\n)\\[Devin\\] "))
  | {threadId:.id, isResolved, commentId:.comments.nodes[0].databaseId, body:.comments.nodes[0].body}'
```

The query matches `[Devin] ` at the start of any line, since the attribution tag comes first.

A finding is **already posted** if one of those thread bodies contains the same finding title. Skip posting it again. (Also glance at legacy top-level comments: `gh api repos/<owner>/<repo>/issues/<number>/comments --jq '.[].body' | grep "\[Devin\]"`.)

**Snap the line to the diff first.** Devin's line number is frequently a line or two off from the actual diff hunk (it points at the logical location, not always a changed/context line). Anchoring the raw number then over-triggers the fallback. Before posting, compute the file's commentable RIGHT-side lines and, if Devin's line isn't one of them, snap to the nearest within a small window (±3):

```bash
# RIGHT-side line numbers that accept an inline comment, for <file>
commentable_lines() {
  gh api repos/<owner>/<repo>/pulls/<number>/files --paginate \
    --jq '.[] | select(.filename=="'"$1"'") | .patch' \
  | awk '
      /^@@/ { match($0, /\+([0-9]+)/, m); ln = m[1]; next }  # RIGHT start of hunk
      /^-/  { next }                                          # deleted line: no RIGHT number
      { print ln; ln++ }                                      # context/added: commentable
    '
}
```

Snap rule: if `<line>` ∈ `commentable_lines <file>`, use it as-is; else snap to the nearest within ±3 (ties → the lower line); else skip straight to the file-level rung below. For a range finding, snap `start_line` and `line` independently; if only one endpoint lands in the diff, post a single-line comment on it.

**Post with a fallback ladder** — line → file-level → top-level, stopping at the first that succeeds. GitHub only accepts a line-anchored comment when the line is part of the diff (else HTTP 422, common for Investigate flags on unchanged context lines). The first two rungs both create *resolvable* threads that step 6 can close; only the last does not.

```bash
# Body (Bug shown; use "**Investigate**" for flags). Keep file:line in the body
# so it's still legible if we fall back. The attribution tag (TEAM-AGENTS.md)
# comes first, on a line of its own; the [Devin] marker starts the line after
# the blank line, where the step-5 query looks for it.
BODY=$(cat <<'EOF'
<attribution tag>

[Devin] **Bug**: <Title>

<Full description>
EOF
)

# 1) line-anchored on the snapped line
#    range: also pass -F start_line=<start> -f start_side="RIGHT" and set line=<end>
gh api repos/<owner>/<repo>/pulls/<number>/comments \
  -f commit_id="$HEAD_SHA" -f path="<file>" -F line=<line> -f side="RIGHT" -f body="$BODY" \
  || \
# 2) file-level review comment — still a resolvable thread (appears in the step-5 query)
gh api repos/<owner>/<repo>/pulls/<number>/comments \
  -f commit_id="$HEAD_SHA" -f path="<file>" -f subject_type=file -f body="$BODY" \
  || \
# 3) last resort: top-level issue comment (NOT resolvable) — tag it so step 6 recognizes it
gh pr comment <number> --repo <owner>/<repo> --body "<attribution tag>

[Devin] **Bug**: <Title> (\`<file>:<line>\` — outside diff, not resolvable as a thread)

<Full description>"
```

Record which findings fell through to rung 3 (top-level) — those cannot be natively resolved later; step 6 edits them instead.

**Keep the left side of each `||` free of anything that can fail after the write succeeds.** A
`--jq` expression is part of `gh api`'s exit status: `--jq '.id + " line-anchored "'` dies with
`cannot add: number and string` *after* GitHub has created the comment, the `||` fires, and the
finding is posted a second time at file level (five duplicates on one PR, deleted by id). Post
with no `--jq`, capture the JSON, and read the ids from it afterwards.

### 6. Reconcile Outcomes

Two kinds of findings get their thread replied-to and resolved in this step: bugs **Devin** now
considers fixed, and findings **we** assessed as not-an-issue during this run.

**a. Findings we assessed as not an issue / false positive.** For each posted finding the
caller judged mistaken or not worth acting on *on its own authority* (a clear-cut call that
doesn't need the developer — see the caller's autonomy rules): reply on its thread in plain
English with the reasoning ("Not an issue: pressing Esc still closes the dialog because …"),
then resolve the thread (same `gh` commands as below). The documented, resolved thread is the
record. Findings that need the **developer's** decision are NOT resolved here — leave the
thread open and let the decision come back later (see "Recording a developer decision").

**b. Bugs Devin now marks • Resolved** (collected in step 3) — match each by title against the Devin threads gathered in step 5:

- **We posted it before and its thread is still unresolved** → reply to document why, then resolve the thread. (This covers both line-anchored and file-level threads — both appear in the step-5 query.)

  ```bash
  # Reply on the thread (needs the REST comment id from the query above)
  gh api repos/<owner>/<repo>/pulls/<number>/comments \
    -F in_reply_to=<commentId> \
    -f body="$(printf '%s\n\n%s' "<attribution tag>" \
      "[Devin] ✅ Devin now considers this fixed (as of \`$HEAD_SHA\`). Resolving.")"

  # Resolve the thread (needs the GraphQL thread id)
  gh api graphql -f threadId=<threadId> -f query='
  mutation($threadId:ID!){ resolveReviewThread(input:{threadId:$threadId}){ thread{ id isResolved } } }'
  ```

- **We posted it before only as a top-level fallback comment** (rung 3, no thread) → it cannot be natively resolved; edit that comment to prepend a `✅ Resolved (<SHA>)` marker so a human sees it is closed.
- **We never posted it** → no action; it was fixed before we ever flagged it.
- **Its thread is already `isResolved: true`** → no action.

Note: Investigate flags have no "Resolved" state in Devin — when Devin stops flagging one, it simply disappears from the re-review's `analyses[]` (only the prior commit's job still lists it). Do **not** auto-resolve threads for vanished flags (no reliable signal); leave those for the human reviewer.

### 7. Log that Devin was run — even if it found no issues

Because it is quite expensive to consult Devin, it's important that we can avoid consulting it if we know that we have not committed anything since the last time we consulted it. For this reason, whenever a consultation with Devin is finished, add a comment to the PR: "Consulted Devin on (date time) up to commit (SHA)". Of course it is vital that we actually gave Devin sufficient time to do the check (step 2) before we decide it has no new findings.

### 7b. Ensure the PR description links the Devin review

Add a link to the Devin review page to the **PR description** (not a comment), so a human on
the PR can jump straight to it. Make it the **last item** in the description, after a horizontal
rule. **Skip if it's already there** — this is idempotent, never add a second one.

```bash
BODY=$(gh pr view <number> --repo <owner>/<repo> --json body --jq .body)
# already linked? (match the review URL or the "Devin review" label) → do nothing
echo "$BODY" | grep -qiE 'devinreview\.com|app\.devin\.ai/review|\[Devin review\]' || {
  printf '%s\n\n---\n[Devin review](https://app.devin.ai/review/<owner>/<repo>/pull/<number>)\n' "$BODY" \
    | gh pr edit <number> --repo <owner>/<repo> --body-file -
}
```

The link text is **`Devin review`**. The URL is the results page
(`https://app.devin.ai/review/<owner>/<repo>/pull/<number>`, per "URLs"). A `devinreview.com`
link that Reviewable's bot or `pr-automation.yml` already appended counts as present.

**Run that snippet in Bash, not Windows PowerShell.** In PowerShell 5.1 the `$(gh pr view …)`
capture is an array of lines, and interpolating it joins them with single spaces, so every
newline in the description is lost and the narrative becomes one paragraph. If you must use
PowerShell: `gh pr view … --json body --jq .body > body.md`, read it back with
`[IO.File]::ReadAllText`, append the link, and write with `[IO.File]::WriteAllText` (no BOM)
before `gh pr edit --body-file body.md`.

### 8. Report

Return a summary:

- **Devin's Overview** — the `sections[0].text` of the HEAD-sha job, returned **verbatim** (see
  "Devin's Overview"). The caller uses it as a second opinion on its own PR summary.
- N unresolved Bugs found — N posted, N skipped (already posted), N fell back to file-level, N fell back to top-level (line not in diff)
- N Resolved Bugs — N threads resolved, N fallback comments marked, N no-action (never posted / already resolved)
- N Investigate flags found — N posted, N skipped
- N Informational items found (not posted — low signal)
- N findings assessed not-an-issue — replied & resolved (step 6a)
- If this was a re-review and the current commit's job has no bugs and no Investigate flags: report **"re-review clean — bots quiet."** (Include the informational count.)
- Whether any findings need developer attention before moving to human review — these are the
  threads deliberately left **open**, awaiting a decision (see next section)
- Whether the "Devin review" link was added to the PR description (or was already present)

## Recording a developer decision ("leave as is")

Findings that crossed the caller's autonomy line go to the developer (e.g. via `preflight`'s
decision report) with their thread left **open**. When the decision comes back (typically as the
answers to preflight's decider form) whoever processes it closes the
loop **in that same session**, per finding:

1. Find the finding's thread: the step-5 GraphQL query, matched by title (the decision-report
   item links the exact comment, which is faster still).
2. **Reply on the thread** in plain English recording the decision and the reasoning — e.g.
   "Decided not to act on this: the dialog is only reachable from the admin screen, so the
   extra guard isn't worth the complexity." Include the developer's own words/notes where
   given. Prefix with the model identifier per the user's identity conventions.
3. **Resolve the thread** (same mutation as step 6). If the finding only exists as a rung-3
   top-level comment, edit it to prepend a `Decided: leave as is — <one-line reason>` marker
   instead.

This reply-and-resolve is **unconditional** — it happens for every decided finding, whatever
the decision. (If the answers also ask for the decision to be recorded as a code comment, that
additionally means a **code comment in the repo** near the relevant code — the
caller handles that; it is separate from, not instead of, the thread reply.)

## Worked examples

`references/lessons.md` walks through a first review (PR #7949: which bugs and flags were
posted, skipped, or fell back to file level) and a clean re-review after a fix commit.

## Notes

- Devin does **not** post its findings to GitHub automatically — that is why this skill exists.
- Findings are posted as **inline review-thread comments** (anchored to the diff line, or file-level when the line isn't in the diff), not top-level PR comments, specifically so they can be resolved later. Top-level is only the last-resort rung.
- On a **re-review** (new commit), a **new job** is created; the prior commit's job (and its findings) remains in the jobs list — never post from a job whose `commit_sha` isn't the PR HEAD. Judge completeness by that job's `status` and the job-result's `lifeguard_status`/`head_sha` (see step 2), never by page text.
- Never conclude "no findings" from the rendered page — the unauthenticated layout renders none even when they exist; only the job-result JSON is trustworthy (see "Reading the review").
- A Resolved bug means Devin confirmed the PR already fixes what it found. If we **never posted** it, no GitHub action is needed. If we **did post** it in a prior run, resolve that thread now (step 6) so the comment we created doesn't linger looking unaddressed.
- Titles are the matching key between a Devin finding and the GitHub thread we posted for it, both for dedup (step 5) and resolution (step 6). Keep the `[Devin] **Bug**: <Title>` / `[Devin] **Investigate**: <Title>` format stable.
- Informational items are observations, not action items. Skip them.
- The only browser this skill uses is the one-shot headless Chrome in §1, with a fresh profile: no visible window, nothing left open. Not the `chrome-devtools` CLI (its daemon leaves a visible Chrome window open), not the MCP plugin (spawns zombie node processes), and not the Orca browser. Everything else is `curl`.
- Never load a Devin page while logged in: that consumes on-demand credits. The fresh profile is unauthenticated, and the API still returns all findings.
