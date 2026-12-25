---
name: youtrack-create-issue
description: create a new YouTrack issue/bug/card in the Bloom tracker when asked (e.g. "make a youtrack bug for ...", "file a youtrack issue", "create a card on the 6.5 board")
---

Use this skill when the user asks you to **create** a new YouTrack issue (a bug, task, or card)
in the Bloom tracker at `https://issues.bloomlibrary.org/youtrack`. For *fixing* an existing
issue see `youtrack-fix`; for *querying/reporting* on issues see `bloom-youtrack-reporting`.

For authentication, the base URL, and request conventions (headers, `fields=`), use the
**`youtrack-api`** skill — this skill only covers what's specific to *creating* an issue.

## 1. Look for a card that already covers it

Search project BL before you create anything, closed cards included (a query with no `State:`
returns them). `yt` is the command in `youtrack-api`, §1:

```bash
yt /issues 'query=project: BL "picture-only page" "Import Recording"' fields=idReadable,summary,resolved '$top=20'
```

Every quoted phrase must match, so when a search finds nothing, try fewer phrases or other words.
For a failing test, run one search for each of these: words from the test's title, its spec file
(or C# class), and its `"[Test Case ID 813]"`. Leave out any tag filter, so that the search covers
ordinary bugs as well as the cards tagged Nightly Failure, which the nightly triage files with a
`**Test:**` line naming the spec file and title.

Read the description and comments of each likely match, not only its summary. Then:

- **An open card clearly covers it:** add what is new as a comment there (`youtrack-api`, "Post a
  comment"), make no new card, and tell the requester which card it is.
- **Only a closed card covers it, or you are unsure of the match:** tell the requester, and let
  them decide. If a new card is made, link the related one in its description. An agent working
  unattended makes the new card, with that link.

When the workflow that sent you here has its own rule for a card that it finds (`nightly-triage`
reopens a closed one), follow that rule.

## 2. Choose the initial state — ASK

Unless the requester already named a state, **ask the user** (with your tool for asking
questions, a mini-decider or `AskUserQuestion`) where the new issue should start. Offer exactly these options
(header e.g. "Initial state"):

- **Ready For Work** — *(Recommended / default)* triaged and ready to be picked up.
- **Incoming** — not yet triaged.
- **Open** — open but not specifically queued for work.

Use the chosen value as the `State` field below.

## 3. Gather the content

- **Summary**: one concise line.
- **Description**: Markdown. For code-found bugs include where (`file:line`), the root cause, any
  compiler warning id, where it's consumed, and a suggested fix.
- **Type**: usually `Bug` (use `Task`/`Feature` if appropriate).
- **Board/version**: which release board the user wants (e.g. "6.5"). This maps to the
  **Kanban Board** version field / agile sprint — see below.
- **Screenshots / video / a repro book**: when the fault shows on screen and you can reach it,
  take a screenshot of it yourself, because the PR that fixes the card shows it as the "before"
  (`screenshots.md` at the root of the bloom-team-skills clone). Attach them *and* **embed the images in the
  description** where they're discussed — see `youtrack-api`'s "Uploading an image or video is
  only half the job". GIFs get attached but not embedded (they loop distractingly).
- **Repro steps**: run them yourself in the state a *tester* will be in — cold app, freshly
  opened book — before writing them down, and state what is **not** required, because a reader
  assumes every detail of your setup is load-bearing. If you couldn't verify a step, say so in
  the card rather than asserting it.

## 4. Create via the REST API

Calls go through the **`youtrack-api`** skill's `yt` command, as the Bot account. Creating an
issue and setting its fields are **writes**, so start the issue **description** with the
attribution tag from `youtrack-api` §1
(e.g. `[Claude Opus 4.8 from Hatton's machine during youtrack-create-issue]`).

The commands below are `yt` (`youtrack-api`, §1): `yt <path> [name=value...]` for a GET, and
`yt POST <path> [name=value...] @<body file>` with a body.

**Look IDs up dynamically — do not trust the cached values, they change every release:**

- Project: `yt /admin/projects fields=id,shortName,name query=Bloom` → "Bloom" is shortName
  `BL` (currently id `77-0`).
- Board + sprint for the target version: the board is **"Bloom Kanban"** (`yt /agiles fields=id,name` →
  currently agile id `89-5`), and each release is a **sprint** on it
  (`yt /agiles/<agileId>/sprints fields=id,name,archived '$top=200'` → find the one named like
  `Bloom 6.6`). The issue's version field is the **`Kanban Board`** single-version custom field.
- **Never create a card on an archived board.** A finished release's sprint stays in that list with
  `archived: true` (e.g. `Bloom 6.5`); a card put there is off every board anyone is working from.
  If the requested board's sprint is archived, do not create the issue: stop and ask which current
  board it belongs on, offering the non-archived sprints from the same list.
- State / Type values: `yt /admin/projects/<projectId>/customFields 'fields=field(name),bundle(values(name))' '$top=200'`.

**Order matters (workflow rule):** there is a rule *"Set Kanban Board before leaving Incoming."*
So set the board/sprint **before** setting State to anything other than `Incoming`, or the State
command returns HTTP 400.

Recommended sequence:

1. **Create** the issue (no state yet):
   `POST /issues?fields=id,idReadable` with body
   `{"project":{"id":"<projectId>"},"summary":"...","description":"..."}`
   → capture `idReadable` (e.g. `BL-16428`) and `id` (e.g. `83-50346`).
2. **Type**: `POST /commands` with `{"query":"Type Bug","issues":[{"idReadable":"<idReadable>"}]}`.
3. **Board/sprint** (do this before State): add the issue to the release sprint —
   `POST /agiles/<agileId>/sprints/<sprintId>/issues` with `{"id":"<numericId>"}`.
4. **State**: `POST /commands` with
   `{"query":"State <Chosen State>","issues":[{"idReadable":"<idReadable>"}]}`
   (e.g. `State Ready For Work`). If you set State to `Incoming`, step 3 isn't strictly required.
5. **Assignee** (only if the requester asked for one, e.g. "assigned to me"): follow
   `youtrack-api` §3 "Set an issue's Assignee". Look the login up first; it is not derivable from a
   name or email, so do not guess plausible logins.
6. **Verify**:
   `GET /issues/<idReadable>?fields=idReadable,summary,customFields(name,value(name))`
   and confirm Type, Kanban Board, State, and any Assignee are what was requested (add `login`
   to the `value(...)` fields to read the Assignee).

## 5. Report back

Give the user the readable id and a clickable link:
`https://issues.bloomlibrary.org/youtrack/issue/<idReadable>`, and note the final Type / board /
state. The reporter will be the **Bot** account (every `yt` call is made as the Bot); the
attribution tag in the description records which model/developer actually filed it. Do not push
code or change anything else
unless separately asked.
