---
name: youtrack-api
description: How to talk to the Bloom YouTrack tracker over REST — access, base URL, and common operations (read an issue, find an issue id, list/post/edit comments, a card's guide to a stack of PRs, set an issue's State, assign an issue, attachments). Bloom's implementation of the "tracker skill" that preflight, request-peer-review and merge-without-peer-review ask for, and the shared low-level building block the other youtrack-* skills rely on.
---

# Using the Bloom YouTrack REST API

This is the **shared, low-level** skill for interacting with the Bloom YouTrack tracker
(`https://issues.bloomlibrary.org/youtrack`). Use it whenever a task needs to authenticate to
YouTrack or perform a basic operation (read an issue, comment, look something up).

It is referenced by the higher-level YouTrack skills — use those for their specific jobs:

- **`youtrack-fix`** — fix an existing issue (`BL-xxxxx`): branch, plan, commit.
- **`youtrack-create-issue`** — create a new issue/bug/card.
- **`bloom-youtrack-reporting`** — query/report across issues.

If you only need to *read* one issue, the REST calls below are all you need.

## This skill is Bloom's "tracker skill"

`preflight` (and `add-human-test-ideas`, which it calls) never name a tracker: they use whichever tracker
skill the project's `AGENTS.md`/`CLAUDE.md` declares, and ask it for five operations. This skill is
that implementation for Bloom repos — the mapping is:

| The operation preflight asks for | Here |
| --- | --- |
| Is the tracker reachable? | the `users/me` check in §1 — a 200 with the Bot's login |
| Read this branch's ticket id | §3 "Find the issue id" — a `BL-XXXXX` prefix on the branch name |
| List a card's comments | §3 "List an issue's comments" |
| Post or update a comment | §3 "Post a comment" |
| Read a card's title and description (the problem statement) | §3 "Read an issue" — the `summary` and `description` fields |
| Move a card to "ready for peer review" (`request-peer-review` only) | §3 "Set an issue's State" — for Bloom that state is **`Ready For Code Review`** |
| Move a card to "ready for testing" (`merge-without-peer-review` only) | §3 "Set an issue's State" — for Bloom that state is **`Waiting for build`** |
| Close a card whose merged PR changed only tests (`merge-without-peer-review` only) | §3 "Set an issue's State" — for Bloom that state is **`Closed`** |
| Read a card's tags (`merge-without-peer-review` checks for "Approved Plan") | §3 "Read an issue" — the `tags(name)` field |

Auth is this skill's business alone; callers must not reason about tokens. A team adopting
`preflight` for a different tracker writes their own skill covering those five operations, however
their tracker authenticates, and declares it in their repo's `AGENTS.md`.

## 1. Access — the `bloom-services` commands, as the shared Bot account

**Every** call, read or write, goes through the team's tool server (the `bloom-services` skill),
which makes it as the shared **Bloom "Bot"** account. You need no token: the tool server signs you
in with your GitHub login (`gh auth login`, once). The examples below write the command as `yt`,
short for:

```
node ~/.claude/skills/bloom-services/tools.mjs youtrack
```

It takes `[GET|POST|DELETE] <api path> [<name>=<value>...] [@<body file>]`, where the path is what
follows `/youtrack/api`. A POST's JSON body goes in a file, passed as `@<file>`.

**Give each query parameter as its own `name=value` argument, never joined with `&`:**

```bash
yt /agiles/89-5/sprints fields=id,name,archived '$top=200'
yt /issues 'query=project: BL tag: {Found by Greenhouse}' fields=idReadable,summary
```

The command encodes each value, so write the query as you would type it in YouTrack and quote an
argument holding a space, `$`, braces or parentheses. Never put `&` or a `%` escape on the command
line: on Windows, Volta's `node.exe` shim runs it through cmd.exe, which splits it at an `&` even
inside quotes (`'$top' is not recognized as an internal or external command`, and YouTrack answers
with its defaults, such as only the first 42 sprints) and expands `%NAME%`.

**Never authenticate as a human.** Ignore any personal YouTrack token (`$YOUTRACK`) you find in the
environment or in older docs — do not use it for reads, and not for writes, where it would make an
automated change look like it came from the human at the keyboard, which is exactly what the Bot
account exists to avoid. If the tool server can't be reached, do **not** fall back to it; see §4.

The Bot looks users up, searches by `Assignee:`, and sets the `Assignee` field through YouTrack's
**Read User Basic Role**, which must be granted to the Bot **globally**: granted only on a project,
its permission has no effect, and every login fails with `"Assignee expected: …"` or
`The value "<login>" isn't used for the Assignee field`. If you see either error for a login that
exists, tell the user the Bot has lost that global role.

### Attribution — every comment/issue the Bot posts must say who really wrote it

Because the author YouTrack shows is now just *Bot*, the **text** you post is the only provenance
a reader gets. Start the body of every comment, and every issue description you create, with a
bracketed tag:

- Driven by a skill: `[<model name> from <developer-name>'s machine during <skill-name>]`
  — e.g. `[Claude Opus 4.8 from Hatton's machine during preflight]`
- Ad-hoc (no skill running): `[<model name> following a prompt from <developer-name>]`
  — e.g. `[Claude Opus 4.8 following a prompt from Hatton]`

Get `<developer-name>` from `git config user.name`. This is the YouTrack-specific form of the
team-wide attribution rule in `TEAM-AGENTS.md`.

The tag goes on a line of its own, followed by a blank line (`\n\n` in the JSON), and the text
starts after that.

Check that YouTrack is reachable before doing real work:
```bash
# should report the BOT's login:
yt "/users/me?fields=login,name"
```
The Bot's login confirms it works.

## 2. Conventions

- **Base URL:** `https://issues.bloomlibrary.org/youtrack/api`
- **Headers and token:** the tool server adds them (see §1); `yt` takes the path after the base URL.
- **Fields:** YouTrack returns nothing unless you ask — always pass a `fields=` query param
  listing what you want (e.g. `fields=idReadable,summary,description`).
- **Web URL is a SPA:** `https://issues.bloomlibrary.org/youtrack/issue/BL-xxxxx` is a
  JavaScript app and returns blank to an anonymous WebFetch. Always use the REST API for data.

## 3. Common operations

### Read an issue
```bash
yt "/issues/BL-16467?fields=idReadable,summary,description,customFields(name,value(name))"
```

### Find the issue id for the current work
Read a `BL-XXXXX` id off the **branch name** (`git rev-parse --abbrev-ref HEAD`). That's the whole
check: our branches carry the id, so no id in the branch name means no card for this branch. (The
naming rule this depends on — `<TICKET-ID>-<1–3 words>`, and create the card *before* the branch —
is in `TEAM-AGENTS.md` under "Branch and worktree names start with the ticket id".)

The PR title and recent commit messages (`git log --oneline -20`) are fallbacks for when a **human
asks you to track down** which card some work belongs to. An automated caller like `preflight` must
not escalate to them on its own — one look at the branch name, then report "no ticket id" and move
on.

### List an issue's comments
```bash
yt "/issues/<issue-id>/comments?fields=text"
```

### Post a comment
Start the text with the attribution tag from §1 (the tool server refuses a comment without one).
Write the JSON to a file, then post it:
```bash
# comment.json: {"text": "[Claude Opus 4.8 from Hatton's machine during preflight]\n\nyour comment text"}
yt POST "/issues/<issue-id>/comments" fields=id @comment.json
```
Judge a write by `yt`'s exit status: it exits 0 when the write landed, and prints the error and
exits 1 when YouTrack refused it. The reply holds only `id`, `$type` and the fields that
`fields=` names (see §2), so it has no `text`: a check such as `grep text` on it reads a posted
comment as a failure, and a retry posts it a second time. Never retry a write that exited 0. An
exit 1 for a timeout or a lost connection leaves the result unknown, since YouTrack may have
saved the write before the reply was lost: read the card before you retry.

Before posting, list existing comments and check you are not creating a duplicate. For a PR
link, look for that PR's own URL, never for any PR link, since comments often mention other PRs
in passing. End the match at the number, so that `pull/89` does not match `pull/8927`:
```bash
yt /issues/<issue-id>/comments fields=text | grep -iE "github\.com/<owner>/<repo>/pull/<n>([^0-9]|$)"
```

**Name another card as plain `BL-12345`, never as a Markdown link or a URL.** YouTrack turns a
bare id into a link on its own, and it also records the mention on the other card, which then
lists it under "inward mentions". A `[BL-12345](https://…/issue/BL-12345)` link, or the card's
URL, gets neither of those, so the other card never learns that this one mentions it. This holds
everywhere text is written on a card: comments, descriptions, and the summary. (Links to
anything else, such as PRs and decider pages, stay ordinary Markdown links.)

To retract a comment the Bot posted, mark it deleted: `POST .../issues/<issue-id>/comments/<comment-id>`
with `{"deleted": true}`. A hard `DELETE` returns 403, and so does either kind of delete, or an
edit, of a comment posted under a human's account.

To edit a comment the Bot posted, `POST .../issues/<issue-id>/comments/<comment-id>?fields=text`
with `{"text": "…"}`. The whole text is replaced, so send the full new body, attribution tag
included. List comments with `fields=id,text` to get the id.

### Guide a reviewer through a stack of PRs

When one card's work is split into a stack of PRs (each PR's base branch is the previous PR's
branch), the PR titles carry the order and one card comment lists the stack for reviewers.

**PR titles:** numbered as preflight's "Number the PRs in a stack" says:
`<card-id> (<n>/<total> in stack) <what this PR does>`.

**Retire the PR the stack replaces, in the same step as opening the stack.** A reviewer who
follows an old link from the card into the original PR reviews it for hours, unaware that the
stack exists. So, before the work counts as split:

1. Close the original PR (`gh pr close <n> --comment "…"`), with a comment that links to the
   stack's 1/N PR and starts with the attribution tag from §1.
2. List the card's comments (`fields=id,text`) and find every one that links to the original
   PR: preflight's `PR:` comment, a preflight report comment, the test-ideas comment. Edit each
   one the Bot posted so it links to the stack instead (see "Post a comment" above). A link in
   a comment a human posted can't be edited; name it in your report.
3. Check the card's description the same way, and update it if it links to the original PR.

Done means: the only open PRs for the card are the stack's, and every PR link on the card leads
to the stack. The same holds the other way: when a stack is folded back into one PR, close the
stack's PRs and repoint the card at the one PR.

**The card comment:** one comment, posted once and then edited in place (see "Post a comment"
above) whenever a title, the order, or a draft state changes. Each PR is one line: an unchecked
checkbox for the reviewer to tick, then the PR's current title as a link to the PR. Group the
lines by readiness, in stack order:

```markdown
[Claude Opus 5.5 following a prompt from Hatton]

This work is split into a stack of PRs, each built on the one before. Reviewers: please check each one off as you finish reviewing it.

## Ready

* [ ] [BL-16822 (1/7 in stack) Extract the canvas control menu rendering from the canvas component](https://github.com/BloomBooks/BloomDesktop/pull/8318)
* [ ] [BL-16822 (2/7 in stack) Book CSS for inline (Word-style) images, and a layout suite for it](https://github.com/BloomBooks/BloomDesktop/pull/8319)

## Still in Draft

* [ ] [BL-16822 (3/7 in stack) Inline images: the model, its persisted state, and its undo stack](https://github.com/BloomBooks/BloomDesktop/pull/8320)
```

The link text is the PR's title exactly as GitHub shows it now, so re-read the titles before
writing the comment. Leave out the "Still in Draft" heading when nothing is a draft. A box a
reviewer has already ticked stays ticked when you edit the comment.

### Set an issue's State

The value name must match exactly, including capitalization:

```bash
# state.json: {"customFields":[{"name":"State","$type":"StateIssueCustomField","value":{"name":"Ready For Code Review"}}]}
yt POST "/issues/<issue-id>?fields=customFields(name,value(name))" @state.json
```

The response echoes the new State — read it back rather than assuming the write took. Bloom's
workflow order runs roughly `Ready For Work` → `In Progress` → `Ready For Code Review` →
`Waiting for build` → `Ready For Testing` → `Waiting for publish` → `Closed`, so a card already at
or past the state you're setting should be left alone (callers treat moving a card backwards as a
bug).

Two of these States wait for something outside the card:

- **`Waiting for build`**: the card's PRs are merged, but no build that a tester can install or open
  has them yet. A merged card that needs testing goes here, never straight to `Ready For Testing`.
  The Bloom bot (`move-built-cards.mjs` in the private bloom-bot repo) moves it to `Ready For
  Testing`, with a comment that gives the build's version, once a build has every PR that is linked
  in the card's comments and names the card in its title, body or branch. With no such link, the
  card never moves. A card that has been in `Ready For Testing` before is left for a person to
  move, with a comment that says so.
- **`Waiting for publish`**: the fix is tested, and a customer who is waiting for it must be told
  once it is published. YouTrack counts this State as resolved, so `#Unresolved` leaves these cards
  out. Only people move a card into it, or from it to `Closed`: an agent that closed one would lose
  the reminder to tell the customer.

### Set an issue's Assignee

Pass the **login**, not the display name. Logins are not derivable from a person's name or email
(an `a_b@…` address can pair with an `a-b` login), so look it up first. `users/me` answers for the
Bot, not for the developer, so search the user list:

```bash
yt /users fields=id,login,name '$top=500'
```

Then set it:

```bash
# assign.json: {"query":"Assignee <login>","issues":[{"idReadable":"<issue-id>"}]}
yt POST "/commands" @assign.json
```

Success returns `{}`, so read the field back:

```bash
yt "/issues/<issue-id>?fields=customFields(name,value(name,login))"
```

A failure here means the Bot's global role is missing (§1).

### List an issue's attachments
```bash
yt "/issues/<issue-id>/attachments?fields=name,url,size"
```

### Download an attachment
`node ~/.claude/skills/bloom-services/tools.mjs attachment <issue-id> <name>` saves one to
`./.card/<name>`. To fetch one yourself: the `url` that the listing returns already starts with `/youtrack/api/files/…?sign=…`, so put only
the host in front of it:

```bash
curl -s -o image.png "https://issues.bloomlibrary.org<url>"
```

Prefixing it with the API base (`https://issues.bloomlibrary.org/youtrack`) doubles the
`/youtrack` and returns YouTrack's web app page as HTML, still with status 200, so the saved file
starts with `<!doctype html>`. The `sign` parameter authorizes the request; no header is needed.

### Upload an attachment
```bash
node ~/.claude/skills/bloom-services/tools.mjs youtrack-upload <issue-id> screenshot.png
```
It takes several files at once, sends each in a request of its own, and prints a line for each
file that it attached. Cloudflare, in front of the tool server, refuses a request over 100 MB, so
`youtrack-upload` sends no file over 100 MB. It attaches the others, names each file that it could
not attach, with the reason, and exits with code 1.

A Playwright trace of an e2e run often passes 100 MB. Such a trace does not go on the card.
Instead, attach the small files that show the failure (the screenshot, `error-context.md`, the
run's log), and say on the card where the trace is: for a run on GitHub Actions, link the run's
artifact that holds it; for a run on your machine, give the trace's path and the machine, so that
a developer can ask for it.

### Uploading an image or video is only half the job — INLINE it

**An attachment nobody can see in context might as well not be there.** Whenever you add a
screenshot or a video to an issue, also embed it at the point in the **description or comment**
where it is being discussed, so a reader meets the picture where the words explain it instead of
having to hunt through the attachments list. Markdown, referencing the attachment by its file
name:

```markdown
![The title page during the flash: every block is outlined in red](red-state-title-page.png)
```

Give the alt text real content — describe what the reader is meant to notice, not "screenshot".
YouTrack does not display alt text, so a caption the reader should see goes in the text above or
below the image. Set the image's width in pixels (`{width=450px}`) so its text matches the text
around it; `screenshots.md` at the root of the bloom-team-skills clone (reach it through this file's real path, as with `dev-process-artifacts.md`; skills are symlinked individually, so a `../` hop does not find it) has the rule for choosing it and the rest of the team's screenshot
guidance.
For a video, embed it the same way if the format renders inline; otherwise name the file in the
prose and say what it shows.

**GIFs are the exception: attach, but do not embed.** An embedded GIF loops forever next to text
someone is trying to read. Reference it by name, note that it's attached, and say what speed it
plays at — e.g. slowed to half speed with the real timing stated, since a bug that flashes past
in 300 ms is unwatchable at true speed.

When you update a description to add media, fetch the current `description`, edit it, and POST it
back whole (`yt POST /issues/<issue-id> @file.json`) — there is no partial-update; anchor your replacement on unique
existing text and assert the anchor was found before writing, so a failed match can't silently
blank a section.

## 4. If the tool server refuses or can't be reached

Its message says why; the `bloom-services` skill's "When a command fails" covers each case. You
have no YouTrack access without it — and you must **not** substitute some other token, including
`$YOUTRACK`. Tell the user plainly what the message said. For a low-stakes write (a PR-link
comment) note that it's skipped and continue with the rest of the task; otherwise let the user
fix the access or do the YouTrack step manually.
