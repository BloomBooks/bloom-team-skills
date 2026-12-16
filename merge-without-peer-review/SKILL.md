---
name: merge-without-peer-review
description: Merge a preflighted, self-reviewed PR without peer review, for a card whose plan was approved (YouTrack tag "Approved Plan"). The alternative to request-peer-review at step 3 of the review sequence — (1) run preflight, (2) the developer reviews the work themselves, (3) the developer runs this. Runs the same checks, squash and card cleanup as request-peer-review, then marks the PR ready, merges it, and moves the card to Waiting for build (or closes it, when the PR changed only tests). Refuses when the card lacks the tag or the PR is stacked on another PR, and bounces to preflight when anything is not clean.
argument-hint: "optional: PR number or branch name — defaults to current worktree"
---

# Merge Without Peer Review

## Where this fits

This is the other **step 3** of the review sequence, beside `request-peer-review`:

1. **`preflight`** lands the work in a draft PR for the developer's own review.
2. **The developer personally reviews the work.**
3. **This skill**, when the card's plan was approved in advance: a card with YouTrack's
   "Approved Plan" tag needs no peer review, so the developer's own review is the last one. The
   developer invoking this skill *is* the explicit command to merge.

## Stage 0 — May this PR be merged without peer review?

Check both before touching anything. Either failing → stop, say why, and point the developer at
`request-peer-review`.

- **The card has the "Approved Plan" tag.** Read the card's `tags(name)` through the tracker skill
  (`youtrack-api`). The tag is the team's record that peer review is optional; never infer it from
  comments or from what the developer seems to want.
- **The PR targets a real base branch, not another PR's branch.** If `baseRefName` is the head
  branch of another open PR, this PR is stacked, and merging it would land it on that branch
  instead of master. Say which PR lies beneath and stop.

## Stages 1–3 — Verify, squash, make the card accurate

Follow `before-merge-or-peer-review.md` at the root of the bloom-team-skills clone (reached via
this file's real path, not a `../` hop): Step 1 (verify the PR is clean, or bounce to
preflight), Step 2 (squash), and Step 3 (make the card accurate).

## Stage 4 — Merge

1. **Mark the PR ready**: `gh pr ready <n>`, unless it already is. Then **wait for the review
   bots that leaving draft wakes**, as "Taking the PR out of draft wakes the review bots" in
   `before-merge-or-peer-review.md` describes. Merging straight away would land code that a bot
   is reviewing at that moment, and its findings would arrive on a merged PR.
2. **Merge it**: `gh pr merge <n> --merge`. The team lands PRs with a merge commit. Do not pass
   `--delete-branch`: the worktree still has the branch checked out. Then confirm
   `gh pr view <n> --json state,mergeCommit` reports `MERGED`. If GitHub refuses, report its
   message and stop; never use `--admin` to get past a branch rule.
   Then retarget each PR stacked on this branch (`gh pr list --base <branch> --state open`) to
   the merged PR's base: `gh pr edit <m> --base <base>`. GitHub does that by itself only when the
   branch is deleted, and this skill keeps the branch.
3. **Say on the PR why nobody reviewed it**: a PR comment, starting with the attribution tag,
   saying it was merged without peer review because `<TICKET>` has the "Approved Plan" tag. A
   later reader of the PR otherwise sees a merge that nobody approved.
4. **Move the card on**, through the tracker skill. No ticket id → skip and note it. Read the
   card's State first: a card that is already closed, or in a State that the tracker skill leaves to
   people (in Bloom's YouTrack, `Waiting for publish`), stays there with no comment. Otherwise, where
   it goes depends on whether the PR changes only tests:

   - **Decide from the PR's file list**: `gh pr diff <n> --name-only`. The PR is *test-only*
     when every file is a test, a test helper or a test fixture: nothing that ships in the
     product, its build or its installer. Test files are those named as tests (`*.test.*`,
     `*.spec.*`, `*Tests.cs`) or living in a test project or folder (such as `src/BloomTests/`
     or `src/BloomE2E/`), and the helpers, fixtures and test configuration that only those tests
     use. Any other file — product code, a build or CI script, a dependency or lockfile change,
     a shared config that the product also reads — makes the PR *not* test-only. When you can't
     tell whether a file ships, it is not test-only.
   - **Test-only → Closed.** A tester has nothing to do with it. First add a comment to the card,
     starting with the attribution tag (`youtrack-api` gives the form), that links the PR and says
     it changed only tests, so there is nothing to test by hand. Then set the card's State to the
     project's closed state (in Bloom's YouTrack, `Closed`).
   - **Anything else → ready for testing**: the project's "ready for testing" state, asked for
     *semantically* (in Bloom's YouTrack, `Waiting for build`).

   Either way, confirm the tracker echoes the new state back, and never move the card backwards
   (`before-merge-or-peer-review.md`, Step 3). Then run
   `node "$HOME/.claude/skills/merge-without-peer-review/tell-dashboard.mjs" card-changed`, so the
   developer's dashboard drops the card's row at once.
5. **Correct the published preflight report's PR-state chip** to `merged`, as
   `before-merge-or-peer-review.md` describes.
6. **Personal board**: if a `personal-board` skill is available, invoke it to record that the work
   is merged. Skip silently if unavailable.
7. **Report**: "PR #<n> is merged into <base>; the card is in <its State now>. PR: <URL>"
   (when this run closed the card, "…; it changed only tests, so the card is closed. PR: <URL>"),
   plus whether the report's chip was updated (with its URL), which stacked PRs were
   reconnected and retargeted, and anything skipped.

## Rules

- Never merge without the "Approved Plan" tag on the card, and never merge a stacked PR into
  the PR beneath it.
- Never merge with failing CI, unanswered bot comments, without Devin having run (or the
  substitute that `before-merge-or-peer-review.md` accepts), without a
  finished walkaround of the code as it stands (`record.mjs --check`), or without the
  tests that came with the change — bounce to preflight instead. No exceptions except an explicit user override
  ("skip the checks, merge anyway"), which must be noted in the report and in the PR comment.
- Anything posted under the user's account (the tracker or GitHub) starts with an identifier of
  which model you are.
- Always check for duplicate comments on the card before posting.
