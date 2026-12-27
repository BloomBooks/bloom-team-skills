---
name: reviewable-mark-viewed
description: Mark files of a PR as already viewed (reviewed) in Reviewable for the developer, so that only the files that they want to read are left. Use when the developer asks to mark files as viewed or reviewed in Reviewable, or to hide tests, skills, docs or generated files from a review.
argument-hint: "PR (e.g. BloomBooks/BloomDesktop#9492) and which files to leave, or which kinds to mark"
---

# Mark files as viewed in Reviewable

**Do it in Chrome, on the page where the developer is signed in.** The `reviewable` CLI has
`review files mark-reviewed`, but it is signed in as the developer's agent ("Agent … for …"), and
Reviewable keeps marks for each person. Marks made there leave the developer's own list as it was.

## 1. Settle which files stay

Get the paths from `gh pr diff <number> --name-only`, or from `git diff --name-only <base>...HEAD`
for a PR of more than 300 files. Sort them by what the developer said: "no tests or skills" means
those kinds go, and nothing else. A list of what to read in the PR description is its author's
opinion: use it only when the developer says so. Leave a file that you are unsure of, and name it in
your report. Marking a file says that the developer has
seen it, so never mark one that they did not mean.

## 2. Mark the others

1. Open `https://reviewable.io/reviews/<owner>/<repo>/<number>` in a new tab (`claude-in-chrome`
   skill) and wait some 8 seconds. When it asks to sign in, stop and ask the developer to do so.
2. Put the paths that stay into `keep` in [mark-viewed.js](mark-viewed.js), and run it with the
   `javascript_tool`. With `dryRun = true` it only counts. Go on when `toMark` is the number that
   you expect and `keepNotInTheReview` is empty: a path there is misspelled or renamed, and its
   file would be marked.
3. Run it again with `dryRun = false`. It returns at once and works at about three files a second.
   Read `JSON.stringify(window.markViewed)` until `done` is true. If it has an `error`, only some
   files are marked: find out why, and run it again. `stillOpen` must be your list.
4. Reload the page. The tab's title says how many are left ("37 to review"). That is a few more
   than your list, because the commit list and some other entries count too.

## What the page shows

- A green eye beside a file: this developer has marked it. A red one: still to read.
- "292 unreviewed files" at the top counts what no *other* person has reviewed. In the developer's
  own PR it does not go down.
- When a later push changes a file, Reviewable opens it again. Run this skill again after such a push.

**Do not press Publish.** The marks are drafts that only the developer sees, and that is enough
for their list. Publishing sends all their drafts, and tells everybody that they reviewed files
that they did not read. Leave the tab open for them.

When the script finds no files, press "Show all files" on the page and run it again. If it still finds
none, Reviewable has changed its page. It relies on `table.files`,
`.file-name`, `i.reviewed` and `.review.toggle`: look at a row, and correct the script here.
