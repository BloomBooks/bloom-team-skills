---
name: add-human-test-ideas
description: Write the test ideas that need a human tester for a feature or change, aimed at a product-savvy but semi-technical tester, and post them on the tracker card. Only what an automated test cannot check goes in. Use when asked to "add test ideas", "write manual testing ideas", "make a test plan for QA", or to put testing notes on a tracker card. Leads with a plain-language explanation of how the feature works, then what the tester should try, then the risky parts to watch.
argument-hint: "optional: a ticket id or PR/branch to base the test ideas on — defaults to the current branch's change"
---

# Writing test ideas for a human tester

Use this when someone asks for manual **test ideas**, a **test plan**, or **QA notes** for a
feature or change — often to post as a comment on the tracker card. The goal is a document a
human tester can actually follow.

**This is only about what a person has to check.** Anything an automated test can check belongs
in an automated test in the PR (`TEAM-AGENTS.md`, "A PR comes with a test of every behavior that
a test can check"), never in these notes. The notes are not a list of tests still to be written,
and they are not where a missing test gets recorded.

The single most important thing: **start by explaining how the feature works**, in plain
language, before you list anything to test. A tester who understands what the feature is *for*
and how it's *supposed* to behave will test it far better than one handed a bare checklist. That
explanation is the backbone of the whole write-up.

## Who you're writing for

A tester who **knows the product well but is only semi-technical** — in Bloom's case, someone at
home in Collection Settings, the Book Making tab, editing books, Team Collections, languages, and
publishing. They do **not** think in code. So:

- Write **whole sentences**, not terse checklist fragments.
- Describe **what the tester does and what they should see**, in the words of the product's own UI.
- **No developer jargon.** Never mention code-level things like class names, DOM attributes,
  file internals, threads, endpoints, or data structures. Translate every such idea into what a
  user does or sees. Some common translations:

  | Don't write (dev-speak)                     | Do write (tester-speak)                                   |
  | ------------------------------------------- | -------------------------------------------------------- |
  | "a bloom-editable" / "the data-div"         | "a text box in the book"                                 |
  | "the resolution cascade / the resolver"     | "how Bloom decides which keyboard (etc.) to use"         |
  | "blocks the UI thread"                      | "Bloom freezes / hangs for a few seconds"                |
  | "canvas element"                            | "a text box added on top of a picture (an overlay)"      |
  | "inspect the .htm / the saved attributes"   | "save, close, and reopen the book; check it looks right" |
  | "the API returns an empty array"            | "the list comes up empty (but doesn't error)"            |

  If you truly must name a file or folder the tester has to find (e.g. a cache folder to
  delete), name it plainly and say where it is — that's fine; deep code internals are not.

## Structure of a good test-ideas write-up

Two sections are **always present**: the plain-language explanation at the top and the "watch
these especially" summary at the bottom. Between them is a **menu of dimensions** — run through
*every* one so nothing gets missed, but only include the ones this change actually touches. Do
**not** pad the write-up with empty "Migration: N/A" sections; a dimension you leave out reads as
"not relevant here," which is what you want. Order the ones you include roughly the way a tester
would meet the feature.

**Always, at the top:**

1. **What this does and how it works (lead with this).** A short, plain-language summary, from
   the *user's* point of view, of what the feature does and how it behaves. Include any mental
   model the tester needs up front — for example "the first time you use it you need to be online,
   but after that it works offline," or "this setting only takes effect after a restart." This
   section is what makes the rest make sense; spend real effort on it.

   If the caller hands you a written problem/cause/fix summary for the change (`preflight` does —
   its "PR narrative"), start from that rather than re-deriving the story from the diff: it is
   the same understanding, already checked. Translate it into the tester's language, and drop
   the cause unless a tester needs it to know what to try.

**The middle — a menu of dimensions (include each only when the change touches it):**

2. **Setup / where to find it.** What the tester needs before they can even see the feature: a
   particular kind of collection or book, a certain subscription tier, a setting turned on, a
   feature flag, being online. Save them the guesswork of reproducing the starting state.

3. **Normal use (the happy path).** The main flows a typical user runs, as *do this → expect
   that*. Prefer real, specific examples ("try Thai and Myanmar", "a collection with only two
   languages") over abstract ones.

4. **Boundaries and edge cases.** The extremes: empty / none / one / many / very large; the
   first-ever run vs. later; minimum and maximum; long names, special characters, right-to-left
   and complex scripts; a language or option that isn't there.

5. **Error and failure situations.** What happens when things go wrong — offline, a missing or
   moved file, no permission, a disk full, the operation cancelled halfway, invalid input, two
   things happening at once. The point is usually "does Bloom fail *gracefully* (a clear message,
   nothing lost) rather than crash or corrupt?"

6. **Interactions with other Bloom features.** Other parts of Bloom that touch the same data or
   area and could be knocked over by this change — e.g. spreadsheet import/export, Team
   Collections (sync/checkout), publishing, duplicating a book, other editing tabs, undo/redo.
   Ask the tester to exercise the feature and then use these to confirm nothing downstream broke.

7. **Interactions across the Bloom ecosystem.** Whether the change carries correctly into the
   *other products*: Bloom Reader, Bloom Library (upload/download and the harvester), BloomPUB and
   BloomPUBViewer, the Bloom apps, and ePUB. Especially anything that changes what gets saved into
   or published from a book.

8. **Migration and backward compatibility.** Round-tripping across Bloom versions: an older book
   or collection opened in *this* build (does it upgrade cleanly?), and — where it matters — a book
   made in this build opened in an *older* Bloom (does it survive, or at least fail safely?).
   Anything that rewrites a saved format belongs here.

9. **Subscription / tier behavior.** Where behavior depends on the subscription level: what a
   lower tier sees vs. a higher one, gated features, and what happens right at the boundary (a
   book using a feature the current tier doesn't include).

   When the change adds or alters a gated feature, this dimension is **mandatory and detailed**,
   not one bullet. Subscribers make books; the people who reuse them, above all to translate them
   into their own languages, very often have no subscription, and the Bloom project treats any
   obstacle to that reuse as a high-priority bug. So spell out, for a tester working *without* the
   subscription: make a derivative of a subscriber's book that uses the feature and confirm every
   text can be translated, pictures replaced, audio recorded and the book published; list exactly
   which affordances are frozen (add, delete, restructure, duplicate, the palette icon, Add Page
   entries) and that each is absent or shows the subscription dialog; confirm the original book's
   Publish tab shows the block and the derivative's does not. The expected behaviour for each of
   these is a product decision: if the code or the card does not say what a non-subscriber should
   be able to do, ask the developer before writing it down, and never infer it.

10. **Performance and scale.** Large collections and books, many pages / images / languages,
    responsiveness under load — Bloom shouldn't freeze, hang, or balloon in memory. Give a
    concrete "big" case to try.

11. **Platform and environment differences.** Where the result depends on the environment:
    Windows vs. Linux, different machines, the UI in a non-English language, screen size / zoom.
    Ask them to try the combinations that matter here.

**Always, at the bottom:**

12. **Watch these especially — the risky parts.** This is not a peer section; it's the closing
    summary that points a time-limited tester at where to spend their attention. Call out the
    items from above that are most likely to be wrong or worst if they were: brand-new or reworked
    logic, anything about data being saved / synced / lost, and anything that used to be broken and
    was just fixed (say what the old broken behavior was, so they can confirm it's gone).

Keep bullets to one idea each, but let each bullet be a full sentence or two. It's a document to
read, not a spec to parse.

Where the write-up is a list of concrete things to *try* (the normal-use, boundary, and error
sections especially), prefer **Markdown checkbox items** — `- [ ] do this → expect that` — so the
tester can tick each one off as they go and see at a glance what's left. Use them wherever a bullet
is an action the tester performs; keep plain prose for the explanatory parts (the "how it works"
lead-in, and the reasoning inside "watch these especially"), where a checkbox would make no sense.
Don't force everything into checkboxes — they're for the do-this items, not for narrative.

### Only what needs a person

A person's testing time is the scarcest thing in the team's process, so an item goes to the tester
only when it needs a person. An automated test in the PR checks every other item. An item needs a
person when it is one of these:

- **Judgment.** Whether something looks right, reads clearly, or feels fast enough.
- **Out of the automated suites' reach.** Code that only runs on a real device or a deployed
  service, antivirus software, a shared folder used from two computers, a printer, a microphone or
  camera, the installer. Decide this by which code produces the result, and never by where a
  person would go to look. Which languages a published book shows is decided by Bloom Player, and
  the Publish tab's BloomPUB preview runs Bloom Player, so a test can check it there; Bloom
  Reader on a phone is needed only for what Bloom Reader's own code does, such as supplying
  fonts. Read the repo's own list of what its suites cannot drive (in BloomDesktop,
  `src/BloomE2E/AUTOMATION-DEBT.md` and the helpers in `src/BloomE2E/README.md`) before you
  decide that something is out of reach.

  When nothing reaches the code yet and something could (a test hook, a fixture, a procedure
  that an agent can follow, such as opening the book in an installed older Bloom), the PR builds
  what the test needs, or the agent does the procedure. It goes to a person only when no test and
  no agent can reach it.
- **A real keyboard, pointer or window focus.** Switching to another program with Alt+Tab; keys
  that must pass through the operating system to show the bug.
- **Exploration of a new feature.** One item that asks the tester to use the riskiest part of
  the feature freely for a stated time, such as ten minutes. A bug fix gets no such item.

A behavior that a test could check but that the developer decided to leave without one (the
PR description's `Test of the change:` line names each such decision) is checked by a person, so it
goes to the tester like any other item that needs a person.

Then put every item in one of two places:

1. **For the tester.** The items that need a person, as checkboxes, in the sections above.
2. **Already checked.** Items that a passing test checks, and items of the second or third kind
   above that an agent did in a running app, as plain bullets with no checkboxes under a
   `### Already checked: nothing for you to do` heading at the very end of the comment. Each
   bullet says what was checked and ends with `(automated test)` or `(an AI agent did this in a
   running Bloom)`. Nothing else goes on the line: no test names and no commit.

**An item that a test could check, that no test checks, and that the developer has not decided
to leave untested goes in neither place.** It is a test missing from the PR. Do not post it to the
card. Tell the caller which items these are: `preflight` writes the tests (its "Tests come with
the change"). Run on your own, tell the developer that the PR lacks those tests.

A judgment item stays with the tester even when an agent did its steps: the agent saw that it
works, and the tester decides whether it is good.

An item is "already checked" only when the check covers it in full:

- **A test** counts when it ran and passed at the final HEAD, does the same thing and checks the
  same expected result. A test of the same area, or of part of the item, leaves the item where it
  was. `preflight` gives you the list of tests it saw pass at HEAD, each with what it checks. Run
  by hand, use only tests you can see passed at HEAD, such as the PR's green CI run of their
  suite or, for code already merged, the nightly's run on the base branch.
- **An agent's run** counts only from the live checks at the end of the PR description's E2E
  Coverage section, each with the commit it ran on. Driving the app's UI and seeing the result
  counts; reading the code or calling an API does not. When the code that the item exercises has
  changed since that commit, the item goes back to the tester.

"Watch these especially" covers only the tester's items.

### When there's nothing for a tester to do

Some changes have no user-observable behavior to exercise — a pure internal refactor, a
build/CI/tooling change, dependency bumps, comments or developer docs. **Still post the comment;
never silently skip it.** A tester (or the developer) needs to see that testing was *considered*
and deliberately found unnecessary — an absent comment is ambiguous (was it forgotten?), an
explicit one is a decision.

In that case the whole body is a short, plain-language note: state that there's nothing here for a
manual tester to do and **why** in the user's terms (e.g. "this only reorganizes code behind the
scenes — nothing a user sees, opens, or saves changes"). Keep the marker line so it still updates
in place. If you're not certain the change is truly invisible to users, don't claim it is — pick
the one or two things worth a sanity check ("just confirm the affected screen still opens and looks
normal") instead of declaring nothing to test.

A change to **tests only** (test files, test helpers and test fixtures, nothing that ships) is the
commonest such case, and its card belongs in Closed once the PR merges, not in Ready For Testing;
`merge-without-peer-review` closes it, with a comment that says why. So:

- **The card is already Closed** (read its State through the tracker skill): post nothing. The
  closing comment already says there is nothing to test, and a second note only adds noise. An
  existing marked test-ideas comment stays as it is.
- **Otherwise**, the note says the change touched only tests and that the card can be closed once
  the PR is merged, instead of going to Ready For Testing.

## Earn every item — is there a plausible way *this change* breaks it?

Choosing the right *dimensions* is only half the job. Within a dimension you're including, every
individual item still has to **earn its place**, and most bad test notes fail here: they list
things that are *true and worth knowing* but that **this particular change has no plausible way of
breaking**. A tester's attention is finite. Every can't-really-break item you list dilutes the
ones that can, and quietly trains the tester to skim.

So before you write down any item, apply this filter — **name the mechanism**:

> "By what concrete mechanism could *this change* make this fail?"

If you can name a plausible mechanism (even an unlikely one), keep the item. If the outcome is
**guaranteed by how Bloom already works, independent of this change**, cut it — you are not
testing the change, you are re-testing Bloom.

Two moves make this concrete:

- **Trace it to the change, not to the feature in the abstract.** Ask what the change actually
  *does* (adds a hidden folder, writes a new attribute, adds a new save/exclusion path, new
  matching logic) and whether *that* touches the thing you're about to ask the tester to confirm.
  If the path from the change to the failure doesn't exist, there's nothing to test.

- **Watch for "it's just a normal X now" items.** When a change produces something that
  afterward behaves as an ordinary, pre-existing kind of thing (an ordinary book image, an
  ordinary text box), confirming that the *ordinary* thing still does ordinary things is almost
  always a can't-break item — the ordinary behavior was never in the change's path.

Worked examples, from a real run on the AI Image Editor:

- ❌ *Cut.* "A book that already contains AI-edited pictures, opened in a lower-tier collection:
  the pictures still display fine (they don't disappear)." — Once committed, an AI-edited picture
  **is** an ordinary book image. Nothing in the change alters how ordinary images render, and tier
  gating controls whether you can *make new* edits, not whether existing images display. There is
  no mechanism by which they could "disappear." Not a test.
- ❌ *Cut.* "A book edited with AI opened in an older Bloom shows the pictures as ordinary images
  and is fine." — Same reasoning: the older Bloom is reading ordinary `<img>`s and ignoring an
  unknown hidden folder. No path from the change to a failure.
- ✅ *Keep.* "Upload / publish / Team-Collection / `.bloomSource` all exclude the hidden
  `.ai-image-editor` folder but still carry the edited images." — The change added a **new,
  narrow exclusion in the packaging code**; that code genuinely can get the boundary wrong. Real
  mechanism, real test.
- ✅ *Keep.* "Replace two identical pictures on one page with different results; each lands on the
  right slot." — The change added **new matching logic** to pair results with slots. It can
  plausibly mis-pair. Real test.

This filter is not a licence to trim the scary items. Data-loss, new logic, and just-fixed bugs
have obvious mechanisms and stay. The point is to spend the tester's checkboxes only where the
change could actually go wrong.

## Deciding what's risky

You usually know the change (you or another agent just made it, or it's on the card/PR). Flag as
risky the things that match:

- **New or substantially reworked behavior** — the core of what the card added.
- **Anything touching saved data or syncing** — could silently lose or corrupt a user's work.
- **Edge cases and failure paths** — offline, missing files, no matching option, a language that
  isn't there, the first-ever run.
- **Just-fixed bugs** — re-verify the specific thing that was broken; describe the old symptom.
- **Cross-machine / cross-OS differences** — where the result depends on the environment.

If you're unsure how something behaves, don't guess in the write-up — either read enough of the
code/PR to be sure, or phrase it as a question for the tester ("confirm whether …").

## Known, deliberate limits — write them down so they aren't filed as bugs

When the developer has decided to *not* fix something — a rough edge left alone because it wasn't
worth the complexity, a case declared out of scope, a message that stays imperfect — the test
notes are one of the right places for that to live. Only the developer's decisions go here: a
limitation that an agent chose on its own is a bug a tester should find, and once it is written
here a later agent will cite it as decided. A tester who meets it with no warning files
it as a new bug, and someone spends an hour rediscovering a decision that was already made.

So include a short **"known and deliberate"** note (a couple of bullets, near the bottom, before
or inside "watch these especially") for anything a tester will plausibly run into that we
consciously chose to leave. Say what they'll see and that it's expected — in the user's terms,
without the deliberation:

> - If a collection name ends with a space, Bloom quietly drops the space. That's intentional;
>   no need to report it.

This is also how a refresh earns its keep: when the developer answers preflight's decisions with
"leave as is" on something a tester could hit, that answer belongs here on the next update. Don't
list decisions the tester can't observe — internal design choices are not their business.

## Screenshots

When the change involves UI, put screenshots in the write-up, each next to the check or
explanation it illustrates, so the tester knows what they are looking for. How to crop, size and
caption them, and how to attach them to a card, is in `screenshots.md` at the root of the bloom-team-skills clone (reach it through this file's real path, as with `dev-process-artifacts.md`; skills are symlinked individually, so a `../` hop does not find it).

## Where it goes

- Usually a **comment on the work-tracking card.** Post it with the project's **tracker skill** —
  the one its `AGENTS.md`/`CLAUDE.md` names (for Bloom repos, `youtrack-api`); that skill owns
  authentication and the request mechanics. For a body with headings/quotes, avoid quoting hell by
  writing the Markdown to a file and JSON-encoding it (`jq -Rs '{text: .}' body.md > body.json`).
- **Prefix the comment** with the team attribution tag (`TEAM-AGENTS.md`, "Attribution"):
  `[<model name> from <developer-name>'s machine during add-human-test-ideas]`, or naming the calling
  skill (e.g. `preflight`) when one drove it.
- If it's wanted somewhere else (a doc, a PR comment, a message), same content, same voice.

### Update in place (the default) — don't stack duplicates blindly

The normal case is **one live test-ideas comment per card**, refreshed in place. Each run should
find that comment and rewrite it rather than pile on a new one every time (preflight, in
particular, calls this repeatedly as a PR evolves). A stable marker makes it findable:

- **Marker.** Make the marker the *first line of the body*, on its own:
  `<!-- test-ideas -->`. Put the identity prefix and the human title on the next lines.
  Include it regardless of whether the tracker renders HTML comments visibly — a stray marker line
  showing in the text is a fine price for reliable find-again.
- **Find-or-create.** Before posting, list the card's comments (with their ids) via the tracker
  skill and look for the ones whose text, after any leading whitespace, **starts with** a marker
  line: `<!-- test-ideas -->`, or the older `<!-- bloom-test-ideas -->`, so that cards from before
  the rename are still found and get the new marker when refreshed. (Not a substring match: a
  later reply that mentions the test-ideas comment would match too, and as the most recent match
  it would be the one overwritten.)
  - **Found →** update the **most recent** marked comment in place, with the new full body (marker
    line included).
  - **None →** create a new comment (marker line included).
- Always write the **complete** refreshed body, not a diff — the update replaces the whole text.

**Re-derive from the current code — never just touch up the old text.** When you refresh an
existing comment, treat its content as **possibly describing superseded behavior**, not as a
trustworthy base to lightly edit. A branch evolves, and a later commit can *change or outright
reverse* what an earlier one did (real case, BL-16569: an early commit dropped per-computer grid
layout persistence and the notes said so; a later commit **brought it back** in a new form and
added a Reset button — but the comment still described the dropped-persistence design and had
"fallen behind"). The failure mode is regenerating the notes by reading the *old comment* instead
of the *current code*, which silently carries the reversed claim forward and sends the tester to
verify behavior that no longer exists. So when updating in place:

- **Re-read the current diff/code for HEAD and re-ground every claim in it.** Diff against the
  base branch (`git diff <base>...HEAD`), not just the last commit, so a mid-branch reversal is
  visible. If the caller (e.g. preflight) says "base the write-up on the final diff," that is
  exactly why.
- **Verify each sentence you keep from the old body still matches the code** — especially any
  statement of the form "X now happens" / "Y is no longer remembered" / "the default is now Z."
  Those are the ones a reversal invalidates. If a claim no longer holds, rewrite it to the current
  behavior and flag the flip in "watch these especially" (a reversed design is a genuinely risky
  spot: the old behavior can resurface as a regression).
- The safest habit is to write the refreshed body **from the code**, then check the old comment
  only to preserve voice and any still-accurate framing — not the other way around.

### When a *new* comment is the right call instead

Updating in place is the default, but it isn't a hard rule — before you overwrite, pause and ask
whether replacing the old text would erase context a reader still needs. The overwrite is right
when the write-up is simply the current, best plan for testing this change and nobody has acted on
the old one yet. A **new** comment can be the better choice when the history matters — most often:

- **Testers have already worked from the previous notes**, found bugs, and now there's a fresh
  round of changes. Overwriting would silently discard what they already checked. A new comment
  can say, in plain terms, **what changed since last time and so what needs *re*-testing** — and,
  just as usefully, **what does *not* need retesting** — rather than making them re-run everything.
- Any time the previous comment is a record worth keeping (e.g. the tester ticked boxes or replied
  to it) and a clean "round 2" is clearer than an edit that loses that trail.

This is a judgment call, not a formula — it will be rare. When you do add a new comment, still give
it the marker (so future runs update *it*, the most recent, and leave the earlier ones as history),
and open it by orienting the reader ("Round 2 — since the testing above, X and Y changed; please
re-test A and B; C is unaffected"). When unsure, prefer the in-place update; only branch to a new
comment when you can name what would be lost by overwriting.

## Quality bar before you post

- Does it **open with how the feature works**, in user language?
- Could a semi-technical tester **follow every step** without asking a developer what a
  word means?
- Is every item **do-this → expect-that**, with specific examples?
- Does **every item have a plausible failure mechanism tied to this change**? Cut any
  "can't-really-break" confirmations (especially "it's just a normal X now" items) — they dilute
  the tester's attention.
- Is there a clear **"watch these especially"** for the risky/just-fixed/data-affecting parts?
- Does every checkbox for the tester need a person, for one of the four reasons in "Only what
  needs a person", or because the developer decided to leave it without a test? Is every other
  item already checked, and is each "already checked" bullet covered in full and still current?
  Did you tell the caller about every item that is a test missing from the PR, instead of posting
  it?
- Does it name the **known, deliberate limits** a tester will run into, so they don't file a
  settled decision as a new bug?
- Did you prompt them to try the relevant **conditions** (online/offline, different computers,
  first run vs. later) where they matter?
- If you're **updating an existing comment**, did you re-derive it from the **current** diff/code
  rather than lightly editing the old text — and confirm no claim carried over from the previous
  version has since been changed or reversed by a later commit on the branch?
