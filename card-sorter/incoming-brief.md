# Brief: triage the cards in Incoming

A model brief for the analysis agents when the board is Incoming rather than a release. Replace
each <angle-bracketed> part with this run's facts, then append the Output section of
`analysis-brief.md` beside this file, with `proposal` and `proposalWhy` as given below. The app
reads those fields.

## Background

Cards reach Incoming from users (Report a Problem, Freeze Doctor, email), from Sentry, from the
team, from the nightly test runs, and from Greenhouse workers, which file a card tagged "Found by
Greenhouse" for each bug that they find while automating manual tests or fixing other cards.
Greenhouse workers file several cards a day, so most of Incoming is theirs. <How many cards, how
many of each kind, and the release that is being finished (its branch, and how close it is to
shipping).>

The developer decides where each card goes in the Card Sorter, a local app that shows your
analysis beside each card. Most cards should need no more than a glance at your one-line reason,
so the reason has to be right, and specific to the card.

## Inputs (read-only; never query YouTrack or change any card)

- `<dataDir>/raw/youtrack.json`: `cards[]`, each with description, custom fields, tags, links to
  other cards, attachments, and comments. Analyze only the cards your prompt names.
- `<dataDir>/raw/prs-<repo>.json` and `<dataDir>/raw/branches-<repo>.txt`: a PR or branch belongs to
  a card when its title or branch name contains the card id.
- The code: `<worktree>` is BloomDesktop at <the release's branch and commit>. Read it to judge
  size, risk, and whether a bug is already fixed (`git -C <worktree> log --oneline -i --grep=<id>`
  finds commits that name the card; also read the code the card names, since a later change may
  have fixed it without naming the card). Never edit, build, or run anything there, and never
  `cd`; use absolute paths and `git -C`.

## Where a card can go (`proposal`)

- `"<release>"`: a person fixes it in <release>. For a bug that users doing ordinary work will hit
  and that hurts when they do: lost work, a crash, a published book that is wrong, or a workflow
  that is blocked.
- `"greenhouse"`: a Greenhouse worker fixes it in <release>, and a person reviews the PR. For a real
  bug whose fix is small and isolated: <the developer's limit, e.g. under about 30 lines, in code
  that only this feature uses>. The card must say enough to fix it (the steps, or the cause), and
  the fix must not need a design decision. The fix must be in BloomDesktop, the only repo where the
  Greenhouse's orders fix cards; a fix in bloom-player, bloom-table or Bloom Library goes to a person.
- `"<next release>"`: worth doing, but too big, too risky this late, or touching widely shared code.
- `"live-with"`: the board "Issues We'll Live With for now". A real bug that few users would ever
  hit, or that does little harm when they do, and whose fix isn't small enough to be worth a
  review now.
- `"close"`: already fixed (name the commit), a duplicate (name the card), not a bug (the code
  does what it should), or a card about a test or the test tooling whose problem has gone away.
  `proposalWhy` becomes the comment the card closes with, so write it for the card's watchers.
- `"later"`: the card asks the developer to decide something (a card whose title starts
  "Decide whether", or one that needs design first), so no analysis can sort it.

## How to judge a card

- **Bugs:** what matters is how many people hit it in ordinary work in their own setup, and how
  bad it is when they do. A user working in their own UI language or their own kind of collection
  (sign language, say) is doing ordinary work. Losing the user's work or a crash in a normal
  workflow is always high. A bug that is also in the release before this one is at least as
  important as a new one.
- **A Greenhouse find:** the worker reached the bug by the path its test drives, which is often
  not the path a user takes. Judge the path a user would take: would someone making books in the
  ordinary way do these steps, in this order? A path that only a test or a deliberate tester would
  take ranks low on reach, however clear the card is. Say in `benefitWhy` which users take the path.
- **Test and tooling cards** (nightly failures, the e2e suite, developer tooling): the users are the
  developers and agents. A failure that makes the nightly unreliable has real benefit, since every
  other card's fix depends on the tests.
- **Reports from users and Sentry** count for more than a find from a test: someone hit it.
  `evidence` says who and how many.
- **Risk:** a change that touches widely shared code, or could break what the release's testing
  has already passed, is risky now.
- <The developer's own rules, if they gave more.>
