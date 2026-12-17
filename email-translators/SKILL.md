---
name: email-translators
description: Write the emails that ask Bloom's volunteer translators on Crowdin to review and approve suggested translations before a release, one draft per language in the developer's Gmail. Use when asked to email, write to or ask the translators or maintainers of a language.
---

# Emailing the translators

Before a release, the developer asks the volunteers who keep up a language on Crowdin to approve
the suggestions that the bot added (`crowdin-api`, "Making sure a Bloom release has a translation
for every string"). This skill covers what those emails must carry and how to get each part
right. The wording is written fresh each time, for this release and these people: a letter that
reads like a form gets treated like one. The emails go out under the developer's name, so the
result is a set of **drafts** in their Gmail; sending is the developer's step.

## Steps

1. **Draft the shared part with the developer** before writing anything per language: what the
   emails will say, the target date, and who signs. Done when the developer agrees it.
2. **Find the maintainers** of each language from Crowdin's top-members report over the last two
   years (`crowdin-api`, "Who translates a language, and how to reach them"). Leave out
   SILCrowdinBot, the project owner and the Bloom team's managers. Note who has approval rights:
   a translator without them cannot approve. Done when each language has its names, or the
   developer has heard that a language has nobody who approves.
3. **Find their addresses in the developer's Gmail**, since Crowdin gives none. The best source
   is the last email to the same people about Crowdin (search the subject for `CrowdIn Strings
   for <language>`): it shows who was addressed, who was copied, which addresses bounced
   ("Address not found") and which one the person replied from. Use the address that replied,
   and copy anyone a translator copied in on a reply. Read what that email promised them too, so
   the new one doesn't contradict it. Done when every name has an address, or the developer knows
   which have none.
4. **Count what each language has left**: strings and words not yet approved, per file, from
   `/languages/<id>/progress` limited to the product's files. Count on the day you write, since
   volunteers approve as you go.
5. **Write one draft per language** in Gmail (see "Making the drafts").
6. **Check each draft** by opening it again from the Drafts folder: the recipients, including any
   Cc, the AI line at the top, the links, and the closing. One check found that a draft had lost
   its first line after a later edit. Done when all of them match.
7. **Report** to the developer: who each draft is addressed to and why, the count in each, and
   anything you could not confirm (an address that has never had a reply, a recipient Gmail shows
   only as "1 more").

## What each email carries

- **Why we're writing.** Bloom shows only approved translations, so until someone approves the
  suggestions, users see English. Say what the bot did: every string the release uses now has a
  suggestion, written by an AI and added by SILCrowdinBot, none approved.
- **The size of the job and a date.** The number of strings and of words waiting in their
  language, rounded ("about 390 strings, or about 3,300 words"), and a date to finish by. A
  volunteer decides whether to take it on from these two.
- **A clear request, asked politely.** "Could you go through them by &lt;date&gt;?" landed well.
  Softening it into "if you have time, any amount helps, even a few minutes" went too far; a bare
  list of instructions was too blunt.
- **A way to say no.** If they won't have time, they reply, and the developer has the suggestions
  approved without review (the bot can approve a language's suggestions; users get them at the
  next Crowdin merge into the release branch). Ask for that reply early, while there is time to
  act on it.
- **Links that open their work** (below).
- **The corrections**, for a language where the bot changed an approved translation (below).
- **Anything particular to the language** that bears on reviewing it: the regional variety the
  suggestions were written in (`crowdin-api`, "Which regional variety to write"), the paired
  Brazilian and European suggestions in Portuguese, a language whose strings are mostly short
  labels.
- **"The Bloom UI"**, not just "Bloom", so the reader knows which product is meant.
- **The AI line at the top**, `[AI-generated message to translators]`, because an agent drafted
  text that goes out under the developer's name. The developer may drop it once the text is their
  own.

Leave out advice on how to translate ("check in" means, keep the braces, short labels). It
belongs in the notes and comments on the strings, where the translator meets it.

## Links

- **To the unapproved strings:** one link per file that has any, each opening that file in the
  editor with only the unapproved strings showing, with the count beside it (`crowdin-api`,
  "Pointing translators at just the strings you mean"). A language with many small files gets
  links to the main ones and a sentence giving the count in the rest. There is no single link
  for "this product's unapproved strings": the all-files view takes in every product in the
  project.
- **To one string:** `https://crowdin.com/editor/sil-bloom/<fileId>/en-<editorCode>#<stringId>`.
  The editor code is not the language id (`crowdin-api`, "Project constants").
- Earlier emails used `?q=` links, which Crowdin ignores. Don't copy links from an old email.

## Corrections

When the bot has corrected and approved over a volunteer's approved translation, the email lists
each one, so the maintainer hears it from us before finding it. For each correction give:

- the English, linked to the string;
- what the approved translation said, with a gloss in English when the mistake is in its meaning
  ("Registre-se para mudar o e-mail", register to change your email);
- why that was wrong, in terms of what users saw or how Bloom uses the string (Bloom shows the
  word in braces as a link, so readers saw the English "here");
- what it says now.

Then say that each one carries a comment on Crowdin explaining the change, and that the earlier
translation is still there for them to approve again if they disagree. Get the before and after
texts from Crowdin on the day (`/translations` and `/approvals` for the string), since a later
change may have replaced the first correction.

## Writing it

Write the way a person writes to a colleague: say what happens, plainly. "Until someone approves
these suggestions, users will see English instead" is how a person says it. "A suggestion that
nobody approves will stay invisible" turns the same fact into a maxim, and the developer
recognised it at once as machine writing. Read every sentence for that and rewrite the ones that
sound like a saying. Keep it short; the developer's Gmail signature closes it.

## Making the drafts

The developer's Gmail is open in Chrome (the `claude-in-chrome` tools); the drafts are written
there, not sent.

- **Search** by setting `location.hash` to `#search/<query>` and reading the rows
  (`tr.zA`) of the visible `div[role="main"]`; `span[email]` carries each address. Keep each
  `javascript_tool` call to a few searches: a long loop times out.
- **Open a compose window** by clicking the Compose button, then fill it from the page:
  recipients by focusing `input[aria-label="To recipients"]` (or the Cc one, after clicking
  "Cc") and calling `document.execCommand("insertText", false, "<address>,")`; the subject the
  same way in `input[name="subjectbox"]`; and the body by inserting HTML at the top of
  `div[aria-label="Message Body"]`, above the signature.
- **Gmail refuses a plain `innerHTML`** ("This document requires 'TrustedHTML' assignment").
  Create a policy with `trustedTypes.createPolicy(<unique name>, { createHTML: s => s })` and
  assign through it.
- **Save** with the window's `[aria-label="Save & close"]` button. Navigating to `?compose=new`
  leaves an extra empty compose window open; close it.
- **A tool result with a URL in it may come back as "[BLOCKED: Cookie/query string data]".** The
  script still ran: check the draft itself rather than running the edit again.
