---
name: one-at-a-time-pr-sequence
description: Split one large PR into a sequence of smaller PRs, each based on master and reviewed and merged before the next is split off, with master working after each merge. Use when asked to split, stack or break up a PR for review, or to carry on with a sequence already started.
---

# Splitting a PR into a one-at-a-time sequence

A large PR is split so that a reviewer reads a few hundred lines that do one thing, instead of
thousands. The sequence is made from code that has already been through preflight. Each PR is
based on master and goes through the whole review and merges before the next one is split off.

This differs from a stack, where all the PRs are open at once and each is based on the one
before (preflight's "Number the PRs in a stack" and `youtrack-api`'s "Guide a reviewer through a
stack of PRs" describe that kind). Use their retirement procedure, not their numbering or base
branches.

This skill is young. Add what you learn while doing a sequence to "Lessons" at the end, and fold
a lesson into the steps once it has proved itself.

## Why one PR at a time

Opening every PR at once looks faster and goes badly. Devin and human reviewers review the later
PRs while the early ones are still changing, so every fix to PR 1 has to be rebased through all
the PRs after it, and the reviews of those PRs no longer match their code. Split off, review and merge
one PR, then split off the next from what is left:

- each PR is reviewed against the real master, and its fixes land in that PR alone;
- the rest of the work stays on the original branch, rebased onto master after each merge.
  Code that review left alone rebases cleanly; only code that review changed conflicts, and it
  is resolved in one place;
- each PR's tests are written against code that has settled.

## Steps

1. **Plan the whole split before splitting off any PR.** Write it as `SEQUENCE-PLAN.md` in the
   repo's plan folder (in BloomDesktop, `docs/<slug>/SEQUENCE-PLAN.md`), in the card's worktree,
   for the agents doing the work. Give each PR a heading of exactly the form
   `## PR <n>: <what it adds>`, in merge order: the Bloom dashboard finds the file by its name and
   reads those headings to show the sequence before any PR exists. Under each heading, its files (or the functions, in a file several PRs share), the behaviors it adds,
   and the tests it carries. Done when every line of the original diff belongs to exactly one PR,
   and no PR depends on code from a later one. Map the dependencies from the code (imports and
   calls between hunks), not from file names; a subagent can do that mapping read-only.
2. **Order the PRs so that master works after every merge.** No user may reach a half-working
   feature on master:
   - the command, menu entry or button that lets a user reach the feature comes in the **last**
     PR;
   - code that does nothing until the feature exists (helpers, handling in other tools for
     content the feature will create) comes first;
   - check the other ways a user could meet the feature's content before its entry point
     merges: a paste, a template, a book made by a newer build. Each must behave on master as
     well as it did before.
3. **Give each PR the tests for the behaviors it adds** (`TEAM-AGENTS.md`, "A PR comes with a
   test of every behavior that a test can check"). An e2e test in an early PR cannot click a
   command that only a later PR adds; it starts from a fixture (for example a book that already
   holds the content) instead.
4. **Split off PR 1** onto a new branch from `master`, named for the card (`<card-id>-<words>`), with
   only its part of the code and its tests. Run the fast checks and its tests: it must pass
   alone, on master.
5. **Retire the original PR in the same step as opening PR 1** (`TEAM-AGENTS.md`, "Splitting a
   PR into a stack retires the original"; the procedure is `youtrack-api`, "Guide a reviewer
   through a stack of PRs"). The original branch stays, holding the work not yet in a PR; the card
   says so.
6. **Take PR 1 through the whole review to merge**: `preflight`, the developer's review, and
   `request-peer-review` or `merge-without-peer-review`.
7. **After it merges,** rebase the original branch onto master, resolve what review changed, and
   go back to step 4 for the next PR. Update the plan when review moved code between PRs.

## Each PR's title and description

- **Title:** `<card-id> (<n>/<total>) <what this PR does>`, with nothing else inside the
  brackets. The Bloom dashboard recognises a sequence by that form (a stack's titles say
  `(<n>/<total> in stack)`), and preflight keeps it. Raise `<total>` in the next PR's title if the
  plan grows.
- **Branch:** split off each PR into its own worktree, named like its branch. The dashboard reads a PR's
  git and preflight state from the worktree of the PR's branch, and falls back to the card's
  first worktree, which may hold the original branch.
- **Description:** preflight's narrative and reviewer sections for this PR's own diff, and a
  short numbered list of the whole sequence near the top: one line per PR saying what it adds,
  with this PR marked. Reviewers read only this PR's diff, so link no other PR's code and no
  diff of the whole feature.

## Lessons

- A stack opened all at once, on an earlier card, ended in a mess: Devin's reviews of the early
  PRs forced changes that then had to be carried through the later ones. That is why this skill
  merges one PR before splitting off the next.
- BL-17178 (tables in text): the obvious entry point was the Insert Table command, but pasting
  after the table menu's existing Copy Table also created a table in text. Find every code path
  that creates the feature's content (search for the functions that build it, not for the menu
  items), and put them all in the last PR.
- BL-17178: every e2e test created its content through the entry point, so none could run in
  an earlier PR. The first PR adds a test helper that creates the content without the UI
  command, so each PR's e2e tests can start from it.
- BL-17178: a module of shared constants and selectors is imported by nearly every PR, so it
  goes in the first. A callback that only a later PR supplies (here, giving new ids to a table
  that comes back) becomes an optional parameter, passed from that later PR on.
- BL-17178: the dependency map turned up a behavior change for ordinary content (a shared key
  check rewritten for the feature) that the original PR's reviews had not singled out. Ask the
  mapping agent whether the first PR is truly inert for content without the feature; it finds
  such changes.
- BL-17178: the first version of PR 1's e2e spec passed on master too, so it guarded nothing.
  Run each PR's new e2e tests once against master's product code (a throwaway worktree with only
  the test files copied in, and its own `pnpm install --frozen-lockfile`: removing it deletes the
  real packages of a `node_modules` shared into it, as `windows-agent-gotchas` says) and keep at least one
  that fails there.
- BL-17178: the card's test ideas for a human tester describe the whole feature, which a tester
  can reach only once the last PR merges. Earlier PRs' preflights leave that comment alone.
