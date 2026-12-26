---
name: do-we-need-this
description: Ask a fresh agent whether each thing that a plan or a PR adds should exist at all, or whether documentation, something that already exists, or nothing would do. Use on a plan before it is built, when preflight reaches this step, or when asked whether we need something.
argument-hint: "a plan, or a PR or branch; default: the current branch"
---

# Do we need this?

Other reviews ask whether code is right and tidy. This one asks whether we should have it. An
agent that worked on a change defends it, so a fresh one judges, from a plain list of what the
change adds. A plan is the best time to ask: dropping an idea costs least before it is built.

## Steps

1. **Write the input**, in this form:

   ```
   Product: <what it is, who uses it, who maintains it>
   Goal: <what a person will be able to do, in the words of whoever asked for it>
   Repo: <path>. State to read: <the commit, "the working tree", or, for a plan, the commit it starts from>. Base: <commit>.
   What the change adds (about <total> lines of code, <total> of text and data, without tests):
   - <thing> (<lines>): <what it does>
   ```

   List each command, setting, API call, piece of UI, mechanism and option that would be worth a
   question of its own, with its lines; about right is enough. The list is neutral: it says what
   each thing does, and leaves out why it was added and any doubt that you have about it. Leave out
   plain bug fixes and moved code. Done when the list covers most of the change's other lines.

2. **Start one agent that has not worked on the change** (never a fork), on your session's model or
   the strongest one that the developer's rules allow. Its whole prompt is "Read `<this
   folder>/reviewer.md` and follow it", then the input. It takes a few minutes. Split a change too
   large for one agent to search (more than about 10,000 lines) into parts with one agent each, and
   tell each what the others cover.

3. **Check the facts under each DROP and SMALLER** yourself: that an existing tool does this, and
   that nothing more would be lost than the reviewer says. Withdraw a verdict whose facts are
   wrong. When you know a fact that the reviewer could not (a user's request, a failure that
   happened, that the developer asked for the thing themselves), give it with its source beside the
   verdict. Do not argue for the change: the developer weighs it.

4. **Pass on what is left**, with verdicts of under about 15 lines grouped or left out. Inside `preflight`, its "Do we need this?" step says how. On its own,
   ask with a full decider (the `decider` skill), one question for each DROP or SMALLER, which says
   how many lines would go and exactly what would be lost, with the reviewer's verdict as the
   recommended option and keeping it as another. When everything earns its place, say so in a line.

The reviewer only recommends: remove nothing without the developer's answer.
