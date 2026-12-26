---
name: decider
description: Ask the developer a question, or for a decision. In an Orca chat on Windows this replaces AskUserQuestion and questions in the text of a reply. A mini-decider is a small box in the chat with one question, up to four buttons and a field to type in, for what the developer can answer from the question itself. A full decider is a form that reminds them what the work is for and gives each question its context, its options with their risk and cost, and a recommended pick, for when they need background, the options differ in risk or cost, or they may answer hours later. The answers come back to the session by themselves. Outside Orca the full decider opens in the browser. Use whenever you need the developer's answer; when the user says "mini-decider", "make a decider", "/decider", "decision form" or "ask me properly"; and as the format that other skills (preflight, walkaround, the Greenhouse's workers) write their decisions in.
---

# Decider

A question in the terminal gets a snap judgment: a few words of context, options squeezed into
labels, nowhere to think. This skill has two better ways to ask:

- A **mini-decider** is a small box in the chat: one question, a button for each answer, a field to
  type in, and a "Tell me more" link.
- A **full decider** is one form that the developer reads when they come back to the work, often
  hours later and with their mind on something else. So it opens with a reminder (what the work is
  for, how far along it is, what the answers will set in motion), and each question carries
  everything that its choice turns on.

You write the questions. `claude-decider.mjs` checks them, draws them and brings the answers back.
Never write the page yourself.

## Which one

- **Mini-decider**: the developer can answer from the question itself, in a word or two or by
  typing. Each box holds one question, and you show as many boxes as you need.
- **Full decider**: the developer needs background to answer, the options differ in risk or cost
  (how likely to go wrong, how much they touch), or the answer may come hours later from someone
  who no longer remembers the work. Questions that belong to one piece of work share one form.
- **Plain chat, with no box**: something is still being talked through and the choices are not
  settled. Offering choices then cuts the conversation short.
- **No question**: there is a sensible default. Take it, and say in your reply that you did. A
  decision that the developer already made is no question either: record it where the next reader
  will look for it (a code comment, a reply on the thread that raised it).

In an Orca chat on Windows, a question never sits only in the text of a reply, where it scrolls
away, and these two replace `AskUserQuestion`. Anywhere else, ask with `AskUserQuestion` what a
mini-decider would ask; a full decider works there too ("Asking" below).

Permission to merge, release or publish is given only in the developer's own words. A mini-decider
may ask for it with the typing field and no buttons; an option of a full decider never offers it.

## Mini-deciders

Several can wait at once, in any number of chats, and be answered in any order.

Write each question on a line of its own, followed by up to four buttons of a word or two, each
after a `|`. A question without buttons is answered in the field. The question may hold `code` and
[links](https://…). The quoted heredoc keeps the shell away from backticks and quotes:

```
node <this folder>/claude-decider.mjs --mini <<'EOF'
Shall I delete the 14 old keys in `agents.json`? | Yes | No
Which branch gets the fix? | master | Version6.5 | Both
What shall I call the new setting?
EOF
```

In PowerShell, pipe a single-quoted here-string into the same command. Where a mini-decider cannot
be shown, the command shows nothing, exits with code 2 and says how to ask instead.

It prints one `::orca-visual{` line for each question. Put each in your reply on a line of its own,
where the question belongs, and end your turn. What the developer sends arrives as a message of its
own: `[[bloom-decider <id>]]`, the question, and one or two of these. Act on it as on a form's
answers, without waiting for the questions that are still open unless it depends on them.

- **`Picked:`** is the label of the button they clicked.
- **`Wrote:`** is their own words, each line after `> `, and is their instruction. When it is a
  question back to you, answer it in the chat, then ask yours again in a new box. With `Picked:`,
  the words qualify the pick.
- **`Tell me more`** is no answer. Explain in the chat, briefly and in plain words, what the
  question is about, what each answer would lead to, and which one you recommend and why. Do
  nothing about it yet. Its box above still takes the answer, so show no new one unless the
  question itself changed; then settle the old one.

An answer locks its box, and "Tell me more" does not.

- Write the question so that it and the label say everything, since that is all that comes back.
- When the developer answers in the chat instead, or a question no longer matters, run `--settled <id>`
  for it ("Acting on the answers" below). Where that says Copy answers, a mini-decider has
  Copy answer.

## Writing a full decider

A full decider is a JSON file. Write it for a reader who remembers nothing of the conversation or
the code. `sample-form.json` in this folder is a complete example to copy from, and
`decider-format.mjs` documents every field and is the check that refuses a form that is not well
formed, with the reason.

### The reminder

A decider shown in a chat must have all four, and the check refuses one without them.

- **`goal`**: what the work is for, in one sentence, in the words of whoever asked for it. It
  names the card when there is one.
- **`steps`**: three to seven stages of the whole job, each `{ "label", "state" }` with `state`
  `"done"`, `"now"` or `"next"`: the done ones first, then exactly one `"now"`, then the rest.
  They are the stages of the job from start to finish (for a card: from code written to peer
  review), so that the developer sees how far the work is from done. A skill that has phases
  uses the phases that the developer knows it by.
- **`status`**: one or two sentences on what just finished and why it led to these questions.
- **`after`**: one sentence on what you will do with the answers.

### Each question

- **`question`**: the decision, as one question in plain words.
- **`context`**: Markdown, about 80 to 200 words, with no headings: the situation, what the
  developer or a user would see, what you tried and found, and why it matters. Every pull
  request, card and thread that it names is a link. What several questions share goes once in
  the decider's own `context`.
- **`options`**: the real courses of action, one each. The form adds "Discuss this first" and
  "Other" (the developer's own words) to every question, so write neither.
  - **`label`**: the course of action in a few words.
  - **`why`**: one to three sentences on why someone would pick it. At most one option is
    `"recommended": true`, and its `why` starts "Recommended because".
  - **`risk`**: `{ "level": "low" | "medium" | "high", "why" }`: how likely it is to go wrong,
    and in a few words what could. An option that changes nothing but leaves a gap is `low`, and
    its `why` names the gap.
  - **`code`**: `{ "lines", "why" }`: the estimated lines of code added or changed, 0 for none,
    and where they are: "2 files: 1 product, 1 test", "none". Estimate it from code that you read.
  - **`html`** (optional): when the choice is about how something looks or behaves, show it in
    the option itself, never in a separate gallery: the HTML of a mockup, a swatch, a diagram or
    the real UI with the option's change, or a path to an `.html` file next to the JSON. It is
    drawn under the label in a sandboxed frame that sizes itself to its content and receives
    Orca's theme tokens (`--background`, `--foreground`, `--card` and the rest), so write its
    colors as `var(--foreground, #171717)` and it shows in the developer's own theme. Clicking it
    picks the option, so make nothing in it look clickable. Its scripts run, but they cannot
    reach the form.
  - **`instruction`**: what the answers carry back in place of the label, so it stands alone for
    an agent that has never seen this conversation: the repository, the branch, the files, and
    the action. "In D:\repo (branch X), move the uncommitted 4-line SAMPLE_TARGET fix in
    packages/sync-tool/src/import-sample.mjs to its own branch off develop and open a PR", where
    "Move it to its own branch" would leave that agent guessing.
    An instruction never includes merging a PR that changes production code, nor releasing or
    publishing it, because picking the option would read as permission for that merge. Write
    "open a PR for your review" instead (see "A PR that changes production code merges only after
    the developer's review" in `TEAM-AGENTS.md`).
- **`leaveAsIs`**: for a question where doing nothing is a real choice, one line that says what
  then stays as it is. The form offers "Leave as is" only for a question that has it. When
  leaving it is what you recommend, say why in `leaveAsIsRecommended` and recommend no option.
- **`codeComment: true`**: for a question about code, offers "Leave comment", which asks for the
  decision to be recorded in a comment near that code.

A screenshot goes in any Markdown field (`context`, an option's `why`) as `![what it shows](shot.png)`,
with a path relative to the JSON. The script reads the file into the page, because a chat's page
can load nothing from outside itself. A chat's page must stay under 512 KB, and the script refuses
a bigger one and names its biggest pictures and HTML: crop to what matters, and use JPEG or WebP
about 700 pixels wide.

## Asking

Save the JSON in your scratchpad folder and run, from the session's worktree:

```
node <this folder>/claude-decider.mjs --name <short-name> <form.json>
```

`--name` takes lowercase letters, digits and hyphens. The form's heading shows the worktree's
branch; pass `--topic "<a few words>"` when the form is about something else.

**In an Orca chat** (the script can tell), it prints a line that starts `::orca-visual{`. Put
that line in your reply, on a line of its own and outside any code block, under one or two
sentences that say what the form asks. Then end your turn. When the developer presses Send, the
answers arrive in the chat by themselves as a message of theirs, perhaps hours later. Where the
script says that nothing is listening for the answers (today, any system other than Windows), the
developer pastes them into the chat.

**Anywhere else**, the script opens the form as a page in the developer's browser and waits. Start
it in the background. It prints the answers between `=== DECIDER ANSWERS (<short-name>) ===` and
`=== END DECIDER ANSWERS ===` lines and exits,
which wakes the session.

**For a link that leaves the session** (a YouTrack card, a PR, a teammate), build the page with
`node <this folder>/build-form.mjs <form.json> <page.html>` after putting the page's future
address in the form's `url`, and publish it as `../dev-process-artifacts.md` says. Check that the
address answers 200 before you post it. That page has no Send: its Copy answers button gives the
reader the answers to paste wherever the work continues.

## Acting on the answers

The answers come as text between `[[bloom-decider <id>]]` and `[[end bloom-decider]]`, whether
they arrived by themselves, were pasted, or were printed by the script. An answer in the
developer's own words in the chat counts the same. Pasted text may hold several such blocks, since
a page copies the chat's earlier answers before its own: act once on each that answers a question of
yours. Start your reply by repeating what was
picked, one line per question, so that the developer sees what you took from the answers.

The answers carry the authority of the request that produced the form, so act on them without
asking again. For each question:

- **`Do:`** is the picked option's instruction. Carry it out.
- **`Other:`** and **`Notes:`** are the developer's instructions. Follow them.
- **`Leave as is`**: change nothing about it.
- **`Discuss this first`**: change nothing about it, finish what the other answers ask, then
  take it up with the developer in the chat, one question at a time.
- **`No decision yet`**: the developer sent before answering it. Act on the rest, then ask it
  again in a new decider that holds only the questions still open, with the reminder brought up
  to date.
- **"Also record this decision as a code comment"**: add the comment near the code, as a
  constraint in the present tense, in the repository's normal commit flow.

A form is finished once it is sent: its picks lock. When the developer changes their mind, they
say so in the chat, and that message replaces the answer.

A form shown in a chat keeps a watcher listening for its answers, and the developer's dashboard
shows the chat as waiting, until the watcher has delivered them. So when the answers reached you
any other way (typed or pasted in the chat), or you replace the form with a newer one, tell the
watcher that the form is settled: `node <this folder>/claude-decider.mjs --settled <id>`, with the
id that the script printed when it showed the form. Run it too when the dashboard still shows a
chat as waiting after its answers arrived: when the watcher is gone, `--settled` ends the record
that the watcher left on the dashboard, and prints what happened.

Run the same command when the developer says that they sent the answers and none arrived. When
no watcher answered, it says why, from the watcher's log, and what to do: wait a minute when the
watcher still runs (it may be sending the answers), or else ask the developer to press Copy
answers on the form and paste the answers into the chat, since their clipboard may hold
something that they copied since they pressed Send.

When an answer contradicts something that you learned after you built the form, say so before
you act on it.
