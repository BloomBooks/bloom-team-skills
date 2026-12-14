---
name: bloom-services
description: Reach the Bloom team's services with no token of your own, through the team's tool server, signed in by your GitHub login. Use to read YouTrack cards (and comment or change them as the Bot), Sentry issues, Slack channel history, Notion (the roadmap, the docs site's pages, the manual test cases in Test Case Runs), Cloudflare, Crowdin (reading), Mixpanel, Bloom Library's Contentful content and Parse server, the community forum, TeamCity builds or a Bloom Library book; and before changing Azure, Supabase or Sentry settings with your own account.
---

# The team's services

Run the commands in `tools.mjs` beside this file:

```
node <this skill's folder>/tools.mjs <command> [arguments] [@<body file>]
```

They need Node 22.2 or later (`problem-book` uses `zlib.crc32`).

The commands, their arguments and what they print are listed at the top of `sources.mjs`, beside
this file. Some that come up often:

- `youtrack /issues/BL-17064 fields=idReadable,summary,description` reads a card (YouTrack's REST
  API; the `youtrack-api` skill covers its fields and queries, and why each query parameter is
  its own `name=value` argument).
- `sentry "/organizations/bloom-app/issues/?query=is:unresolved&limit=10"` lists Sentry issues,
  one line each.
- `slack-history C0CE75BEJTU 7 crash` lists the last 7 days of #bloom-team-developers that mention
  "crash" (the bot reads only channels it has been added to).
- `notion /databases/<id>/query @query.json` queries a Notion database; the body file makes it a
  POST, so the command takes no method. `notion-text <page id>` prints a page. Where the roadmap,
  the docs and the test cases are: [notion.md](notion.md).
- `book <Bloom Library link>` saves a public book's files under `./.book/`.
- `problem-book BL-17219` saves the book that Report a Problem uploaded for that card, unzipped,
  under `./.problem-book/BL-17219/`, or in the folder that its result names when another download
  of that card got there first.

A request body goes in a file under the working directory, passed as `@<file>`.

For the big picture (Bloom's parts, how books move between them, and which outside services the
team uses and pays for), read `ARCHITECTURE.md` in the private bloom-bot repo, which the Bloom bot
keeps up to date:

```
gh api repos/BloomBooks/bloom-bot/contents/ARCHITECTURE.md -H "Accept: application/vnd.github.raw"
```

## What goes through here, and what doesn't

The tool server holds each service's token and adds it. It lets in any member of the BloomBooks
GitHub organization, signed in with `gh auth token`, so `gh auth login` is the only setup. It
records each call with your GitHub login. It passes a request on as it is: it doesn't check what
you ask for, so the rules below are yours to keep.

- **Reads** go through here, except Sentry events and other Sentry data about users (their email
  and IP addresses, feedback, replays, attachments). For those, use your own Sentry login.
- **YouTrack writes** go through here, as the shared Bot account: `youtrack POST <api path>
  @<file>`. Start every comment and card description with the attribution line (TEAM-AGENTS.md),
  which is the only thing on YouTrack that says who asked for it. `youtrack-worker` takes the same
  arguments and writes as the Greenhouse Worker account, or as the Bot while the tool server lacks
  that account's token; only a Greenhouse worker uses it, for what it writes on a card that it is
  fixing or triaging.
- **Notion writes** are made as yourself, through Notion's own MCP server: [notion.md](notion.md).
- **Changing Azure, Supabase or Sentry** (settings, functions, resources, resolving Sentry issues)
  is done with your own account in that service: [own-logins.md](own-logins.md).
- **Slack posts** (`slack-post`, `slack-upload`, `slack-delete`) are for the bot, and for the
  Greenhouse Supervisor's precheck, which posts what a triage of a nightly run found in the thread
  of the nightly's report. Don't post as the bot from your own session, and never open Slack's Socket Mode connection (`slack-connect`): a
  second connection takes some of the bot's messages away from it.
- **Contentful** changes are made in Contentful's own web app. Through here every Contentful command
  only reads: `contentful-model` and `contentful-management` use a token of a user whose role in
  the space only reads, and `contentful` and `contentful-preview` use Contentful's public APIs.
- **Bloom Library's Parse servers**: `parse-public <api path>` reads production with the public
  application id, so it sees only what Bloom Library's website may see (`parse` is the same
  command under its old name, kept for now). `parse-readonly [--env
  prod|dev|unittest] <api path> [<name>=<value>...]` reads production, dev or unit-test with that
  server's read-only master key, past ACLs and class permissions: every class, users' email
  addresses included. The tool server passes only GETs to Parse, and Parse refuses that key for any
  write, so a change to Parse data can't go through here. Give each query parameter as its own
  `name=value` argument, as for `youtrack`: `parse-readonly --env dev /classes/apiAccount
  limit=1 keys=objectId`.
- **Crowdin** reads go through here (`crowdin /projects/261564/...`); the token is read-only. A write
  goes in as SILCrowdinBot, never as you: the `crowdin-api` skill.

## When a command fails

- "the tool server ... is down": it runs at the address in `DEFAULT_WORKER_URL` in `sources.mjs`;
  `BLOOM_BOT_WORKER_URL` points elsewhere when set.
- "GitHub doesn't accept that token" or "not a member of BloomBooks": run `gh auth login`, or ask
  to be added to the BloomBooks organization.
- "<NAME> is not among the bot's service tokens yet": the tool server doesn't hold that service's
  token. Say so; the bot's maintainer adds it.
- "the tool server takes no request over 100 MB": Cloudflare, in front of the tool server, refuses
  a bigger request body. Send less; for a file to attach to a card, youtrack-api's SKILL.md says
  where a bigger one goes.
