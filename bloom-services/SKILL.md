---
name: bloom-services
description: Reach the Bloom team's services with no token of your own, through the team's tool server, signed in by your GitHub login. Use to read YouTrack cards (and comment or change them as the Bot), Sentry issues, Slack channel history, Notion (the roadmap, the docs site's pages, the manual test cases in Test Case Runs), Cloudflare, Crowdin (reading), Mixpanel, Bloom Library's Contentful content and Parse server, Bloom's Supabase projects (the Edge Functions and their logs, the database), the community forum, TeamCity builds or a Bloom Library book; and before changing Azure, Supabase or Sentry settings with your own account.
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
records each call with your GitHub login. It passes a request on as it is: except for Parse and
Supabase, it doesn't check what you ask for, so the rules below are yours to keep.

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
- **Supabase** reads go through here, for the production and staging projects: [Supabase](#supabase)
  below. The tool server passes on only the reads listed there, so nothing can be changed this way,
  and Supabase's own lists of API keys, function secrets and signing keys can't be read.
- **Crowdin** reads go through here (`crowdin /projects/261564/...`); the token is read-only. A write
  goes in as SILCrowdinBot, never as you: the `crowdin-api` skill.

## Supabase

Three commands read Bloom's Supabase projects, production unless `--env staging` comes first:
`supabase-logs` for the logs, `supabase-sql` for the database, and `supabase` for the rest. A
fourth, `supabase-org`, reads the plan and the quotas of the organization that holds them.

```
supabase /functions
supabase --env staging /functions/opds/body
supabase /health services=db,auth,storage
supabase-sql "select schemaname, relname, n_live_tup from pg_stat_user_tables order by 1, 2"
```

`supabase` takes these paths of the Management API (https://supabase.com/docs/reference/api):

- Functions: `/functions`, `/functions/<name>`, `/functions/<name>/body` (the deployed source)
- Health and use: `/health` (name the `services`, as above), `/advisors/performance`, `/advisors/security`,
  `/analytics/endpoints/usage.api-counts`, `/analytics/endpoints/usage.api-requests-count`,
  `/analytics/endpoints/functions.combined-stats`
- Database: `/database/migrations`, `/database/migrations/<version>`, `/database/backups`,
  `/database/backups/schedule`, `/upgrade/eligibility`, `/upgrade/status`
- Settings: `/config/database/postgres`, `/config/database/pooler`, `/config/storage`,
  `/config/realtime`, `/storage/buckets`
- Action runs: `/actions`, `/actions/<id>`, `/actions/<id>/logs`

`supabase-sql` takes one Postgres query, or `@<file>`, and prints the rows as JSON. Name each table
with its schema (`public.books`), and give a `limit`: on production, the query runs on the live
database. It runs as a user that reads every table, past row-level security, and can't write. So it
can show users' personal data and sign-in sessions: select only the columns that you need, and don't
copy such data to a card or a PR.

### The quotas

`supabase-org` takes no arguments. It prints the organization's plan, its spend cap and how much of
the billing cycle has gone by, then one line for each quota, the fullest first:
`metric | used | quota | percent | past the quota`. The last column says what Supabase does when that
quota runs out. `projects are restricted` is the one that takes Bloom's services down: once the
organization's grace period is over, the projects answer HTTP 402.

- The quotas cover every project in the organization together. Where a quota is `per project`, the
  line shows the project that used the most.
- A `?` in place of the percent means that Supabase gave the usage and the quota in different units
  (GB-hours and GB), so check that one on the organization's Usage page.
- Supabase's API doesn't state the spend cap. The command works it out from what happens past the
  quotas: with the cap on, the projects are restricted; with it off, the extra use is billed.
- It reads Supabase's v2 Management API, which Supabase calls alpha. HTTP 403 with
  "This endpoint is not available yet" means that Supabase hasn't opened it to Bloom's
  organization; until it does, read the quotas on the organization's Usage page in the dashboard.

### The logs

`supabase-logs` prints what the Edge Functions logged, newest first, one line each:
`time (UTC) | function | level | status | message`. A request's line has its status, a function's
console output has its level, and a `shutdown` line says why the worker stopped (`reason`) and the
`cpu_time_used` and `memory_used` that it ended with.

```
supabase-logs --env staging --function opds --since 3h
supabase-logs --errors --since 1d
supabase-logs --function fs --since 2026-12-15T22:40Z --until 2026-12-15T23:10Z --search "timed out"
```

- It reads production unless `--env staging` says otherwise, the last hour unless `--since` and
  `--until` do, and at most the 100 newest rows unless `--limit` (up to 1000) does. Supabase reads no more than
  24 hours at a time, and keeps logs only for some days.
- `--errors` keeps responses of 500 and over, console errors, crashes, and workers that were stopped
  for using too much CPU or memory (`CPUTime`, `Memory`). A 4xx response is not one of them.
- `--function` finds a function by the requests that it had in the 24 hours before `--until`, because
  the console output names a function only by an id.
- `--sql` takes a query of your own, or `@<file>`, and prints the rows as JSON. It is ClickHouse SQL
  on one table, `logs`, with the columns `timestamp`, `id`, `source`, `event_message`,
  `severity_text` and `log_attributes`, a map whose values are all strings. Pick a `source`
  (`function_edge_logs`, `function_logs`, `edge_logs`, `postgres_logs`, ...), and give a `limit`.
  Supabase refuses `select *`, `count(*)` (use `count()`) and a backslash in a string. The fields of
  each source: https://supabase.com/docs/guides/observability/log-field-reference.

  ```
  supabase-logs --since 6h --sql "select log_attributes['response.status_code'] as status, count() as n from logs where source = 'function_edge_logs' group by status limit 50"
  ```

The logs hold users' email and IP addresses, and the callers' whole OPDS keys
(`key=<user name>:<secret>`) in request addresses: don't copy those to a card or a PR.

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
