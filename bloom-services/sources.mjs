// The commands that read and write the team's web services: YouTrack, Sentry, Slack, Notion,
// Cloudflare, Crowdin, Mixpanel, Contentful, Supabase, Bloom Library's books and Parse
// server, the community forum, TeamCity and the status pages. tools.mjs beside this file runs them
// for a developer's Claude; the Bloom bot's bot-tools.mjs (in the private BloomBooks/bloom-bot repo) runs the same ones for the bot. Each
// command takes its arguments and the text of its @<file> body, and returns the text to print.
//
// A service that needs a token is called through `callService`, which sends the request to the
// tool server, a Cloudflare Worker that holds the tokens and adds the right one. The Worker lets
// in the bot (by its own token) and any member of the BloomBooks GitHub organization (by their
// `gh auth token`), and passes each request on as it is, with the token added (bloom-bot's
// worker/src/services.js). Public services (the forum, Bloom Library, TeamCity as a guest, the
// status pages, Contentful's read-only APIs) are called directly.
//
//   youtrack [GET|POST|DELETE] <api path> [<name>=<value>...] [@<file>]
//                                                        YouTrack's REST API as the Bot account; each
//                                                        name=value is a query parameter
//   youtrack-worker [GET|POST|DELETE] <api path> [<name>=<value>...] [@<file>]
//                                                        the same as the Greenhouse Worker account
//                                                        (the Greenhouse's workers only), or as the
//                                                        Bot while the tool server lacks its token
//   attachment <issue id> <name> [<path>]                saves the attachment to ./.card/<name>, or to
//                                                        <path> inside the working directory, such
//                                                        as a file a test in a checkout reads
//   youtrack-upload <issue id> <file> [<file>...]        attaches files (pictures, videos) to a card,
//                                                        each up to 100 MB, and names any it could not
//   attach <issue id> <file> [comment id]                uploads a file from the working directory to
//                                                        the card, or to one of its comments
//   sentry <api path>                                    a GET on Sentry's API
//   sentry-status                                        what https://status.sentry.io/ reports now
//   sentry-write <PUT|POST|DELETE> <api path> [@<file>]  changes Sentry (the bot only)
//   slack-history <channel id> [days] [words...]         a Slack channel's messages over the last days
//                                                        (30 by default), only those with every word
//   slack-thread <channel id> <message ts>               one Slack thread
//   slack-post <channel id> [thread ts] [--as <name>] [--icon <image URL>] [--file <image>]... @<file>
//                                                        posts the file's Markdown to a Slack channel as
//                                                        the bot, or as a reply in that thread; --as and
//                                                        --icon show that name and picture instead, and
//                                                        each --file image shows inside the message
//   slack-upload <channel id> <file> [thread ts]         puts a file from the working directory in a
//                                                        Slack channel, or in that thread, as the bot
//   slack-delete <channel id> <message ts>               deletes one of the bot's own Slack messages
//   book <Bloom Library link or book id>                 saves a public book's files under ./.book/<title>/
//   problem-book <card id>                               saves the book that Report a Problem uploaded
//                                                        for the card, unzipped, under
//                                                        ./.problem-book/<card id>/, or in the
//                                                        folder that it prints when it can't
//                                                        replace that one
//   community <path>                                     a GET on the community forum's JSON
//                                                        (https://community.software.sil.org), e.g.
//                                                        /c/bloom/5.json, /t/<topic id>.json, /search.json?q=...
//   notion <api path> [@<file>]                          a GET on Notion's API, or a POST to /search or
//                                                        /databases/<id>/query; search and query
//                                                        results print one line each
//   notion-text <page id>                                a Notion page's content as plain text
//   teamcity <api path>                                  a GET on TeamCity's REST API, as a guest
//   cloudflare <api path>                                a GET on Cloudflare's API (/zones, ...)
//   cloudflare-status                                    what https://www.cloudflarestatus.com/ reports now
//   crowdin <api path>                                   a GET on Crowdin's API v2 (/projects/261564/...),
//                                                        with a read-only token
//   mixpanel-projects                                    the Mixpanel projects the service account can read
//   mixpanel <project id> <api path>                     a GET on Mixpanel's Query API for one project
//   parse-public <api path>                              a GET on Bloom Library's Parse server with its
//                                                        public application id (/classes/books?...)
//   parse <api path>                                     the same as parse-public, under its old name,
//                                                        kept for now
//   parse-readonly [--env prod|dev|unittest] <api path> [<name>=<value>...]
//                                                        a GET on one of Bloom Library's Parse servers
//                                                        (production unless --env says otherwise) with
//                                                        its read-only master key: every class and
//                                                        field, past ACLs (/classes/apiAccount, /schemas);
//                                                        each name=value is a query parameter
//   supabase-logs [--env prod|staging] [--function <name>] [--since <time>] [--until <time>]
//                 [--errors] [--search <text>] [--limit <n>]
//                                                        what the Edge Functions logged (production
//                                                        unless --env says otherwise), newest first:
//                                                        each request with its status, the functions'
//                                                        console output, and why and with how much CPU
//                                                        and memory each worker shut down. A time is
//                                                        UTC, or a time ago (30m, 6h, 1d). By default,
//                                                        the 100 newest rows of the last hour; 24 hours
//                                                        at most. --errors keeps responses of 500 and
//                                                        over, console errors, crashes, and workers
//                                                        stopped for using too much CPU or memory
//   supabase-logs [--env prod|staging] [--since <time>] [--until <time>] --sql <query or @<file>>
//                                                        your own ClickHouse SQL on the table `logs`,
//                                                        as JSON; SKILL.md says what it holds
//   supabase [--env prod|staging] <api path> [<name>=<value>...]
//                                                        a GET on Supabase's Management API, the path
//                                                        under /v1/projects/<Bloom's project>
//                                                        (/functions, /advisors/security); each
//                                                        name=value is a query parameter. SKILL.md
//                                                        lists the paths
//   supabase-sql [--env prod|staging] <query or @<file>> runs read-only Postgres SQL on the project's
//                                                        database and prints the rows as JSON
//   supabase-org                                         the plan and spend cap of the Supabase
//                                                        organization, and each quota with how much of
//                                                        it this billing cycle has used, fullest first
//   contentful <api path>                                a GET on Contentful's Delivery API (published
//                                                        content) in Bloom Library's space, master
//   contentful-preview <api path>                        the same on the Preview API: drafts as well
//   contentful-management <api path>                     a GET on the Content Management API, the path
//                                                        under /spaces/<Bloom Library's space>
//   contentful-model [content type id]                   the content types with their fields,
//                                                        validations and editors' help text

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import zlib from "node:zlib";

// Where the tool server runs: the Worker on Cloudflare (bloom-bot's worker/README.md), so that
// developers need to set nothing. BLOOM_BOT_WORKER_URL, when set, points elsewhere, such as a copy
// run with `wrangler dev` while changing it.
const DEFAULT_WORKER_URL = "https://bloom-bot-tools.sil-language-technology.workers.dev";

const YOUTRACK = "https://issues.bloomlibrary.org/youtrack";
const SLACK_MAX_MESSAGES = 1000;
// The most text that one Slack markdown block takes.
const SLACK_MARKDOWN_MAX_CHARS = 12_000;
// The files that a Slack image block shows.
const SLACK_IMAGE_TYPES = [".png", ".jpg", ".jpeg", ".gif"];
const BOOK_MAX_BYTES = 300 * 1024 * 1024;
// Cloudflare, in front of the tool server, answers HTTP 413 to a request body over 100 MB, so a
// file to attach must fit in one request with the multipart framing around it.
const UPLOAD_MAX_BYTES = 100_000_000;
// The S3 bucket that Bloom uploads Bloom Library's books to (BloomS3Client.cs's
// ProductionBucketName), the only one that `book` downloads from.
const BOOK_BUCKETS = ["BloomLibraryBooks"];
const MAX_PRINT_CHARS = 40_000;
const PARSE = "https://server.bloomlibrary.org/parse";
// Bloom Library's public Parse application id, the one its website sends (BloomLibrary2's
// ParseConnectionConfig.ts). It reads only what anyone may read.
const PARSE_APP_ID = "R6qNTeumQXjJCMutAJYAwPtip1qBulkFyLefkCE5";
// The tool server's services that reach each Parse server with its read-only master key.
const PARSE_READONLY_SERVICES = { prod: "parse", dev: "parse-dev", unittest: "parse-unittest" };
// The tool server's services that read each Supabase project.
const SUPABASE_SERVICES = { prod: "supabase", staging: "supabase-staging" };
const HOUR_MS = 60 * 60 * 1000;
// Supabase refuses a logs query over a longer time than this.
const SUPABASE_LOGS_MAX_MS = 24 * HOUR_MS;
// The most rows that Supabase's own command-line tool asks for at once.
const SUPABASE_LOGS_MAX_ROWS = 1000;
const TEAMCITY_URL = "https://build.palaso.org";
// Bloom Library's Contentful space and the two read-only keys that its website sends
// (BloomLibrary2's src/ContentfulContext.tsx): one reads published content, the other drafts too.
const CONTENTFUL_SPACE = "72i7e2mqidxz";
const CONTENTFUL_DELIVERY_KEY = "XPudkny5JX74w0dxrwqS_WY3GUBA5xO_AzFR7fwO2aE";
const CONTENTFUL_PREVIEW_KEY = "2WiMEBo1hKnLwRjXTzGSX5Zid-UfUcIfJd_JaR43Irs";

/** How callService reaches the services; set by configure(). */
let settings = {};

/**
 * Tells callService how to reach the services. `workerUrl` is the tool server's address (by
 * default BLOOM_BOT_WORKER_URL, then the Worker's address on Cloudflare). `token` is what the
 * caller signs in to it with: the bot passes its own; anyone else is signed in with their GitHub
 * login (`gh auth token`). `direct`, which only the bot passes, sends a request straight to the
 * service with the bot's own tokens when it has no tool server: it takes the request and returns
 * a Promise of the service's Response. `filesInCwdOnly`, which the bot sets, refuses a body or
 * upload file outside the working directory, so a command can't send one of its own files, such
 * as its tokens, to a service.
 */
export function configure({ workerUrl, token, direct, filesInCwdOnly = false } = {}) {
    settings = { workerUrl, token, direct, filesInCwdOnly };
}

/** The tool server's address, or an error that says how to get one. */
function workerUrl() {
    const url = settings.workerUrl || process.env.BLOOM_BOT_WORKER_URL || DEFAULT_WORKER_URL;
    if (!url) {
        throw new Error("The tool server that holds the team's service tokens isn't on Cloudflare yet, so it has no address to call. "
            + "Until it is, set BLOOM_BOT_WORKER_URL to the address of one that is running (see bloom-bot's worker/README.md).");
    }
    return url;
}

let githubToken;
/** The token the caller signs in to the tool server with. */
function signInToken() {
    if (settings.token) return settings.token;
    if (githubToken === undefined) {
        try {
            githubToken = execFileSync("gh", ["auth", "token"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
        } catch (error) {
            throw new Error(`The tool server signs you in with your GitHub login, and \`gh auth token\` failed: ${String(error.stderr || error.message).trim()}\nRun \`gh auth login\` once.`);
        }
    }
    return githubToken;
}

/** Fails loudly on a non-2xx status. A 5xx says that the service is down, so the caller doesn't
 * take it for a problem with its request. `where` names the request in the message. */
async function check(response, where, host = new URL(where).host) {
    if (response.status >= 500) throw new Error(`${host} is down: HTTP ${response.status} (a server error on their side) from ${where}`);
    if (!response.ok) throw new Error(`${response.status} from ${where}: ${(await response.text()).slice(0, 500)}`);
    return response;
}

/** Fetches with a timeout; a timeout says that the host is down. */
async function fetchWithTimeout(url, init = {}, timeoutMs = 120_000) {
    try {
        return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
        if (error.name === "TimeoutError") throw new Error(`${new URL(url).host} is down: no reply within ${timeoutMs / 1000} s to ${url}`);
        throw error;
    }
}

/** Whether requests go straight to the services through `direct`, not through the tool server. */
const callsDirectly = () => Boolean(settings.direct && !settings.workerUrl && !process.env.BLOOM_BOT_WORKER_URL);

/** Sends a request to one of the tool server's services ("youtrack", "sentry", "slack", "notion",
 * "cloudflare", "contentful", "mixpanel", "parse", "supabase") and returns the checked Response. Scripts in the team skills and the
 * bot's jobs call it too, for the services they use themselves. */
export async function callService(service, apiPath, { method = "GET", body, bodyBytes, contentType, accept = "application/json" } = {}) {
    // The tool server passes the request on as it is, so the body goes as text or as bytes, such as
    // a file upload, and the headers here are the ones the service sees.
    const sent = bodyBytes ?? body;
    const headers = { Accept: accept };
    if (sent !== undefined) headers["Content-Type"] = contentType || "application/json";
    const where = `${service} ${method} ${apiPath}`;
    if (callsDirectly()) {
        return check(await settings.direct({ service, method, path: apiPath, headers, body: sent }), where, service);
    }
    const server = workerUrl();
    let response;
    try {
        response = await fetch(`${server.replace(/\/$/, "")}/${service}${apiPath}`, {
            method,
            signal: AbortSignal.timeout(150_000),
            headers: { ...headers, Authorization: `Bearer ${signInToken()}` },
            body: sent,
        });
    } catch (error) {
        throw new Error(`the tool server (${server}) is down: ${error.name === "TimeoutError" ? "no reply within 150 s" : error.cause?.message ?? error.message}`);
    }
    if (response.headers.get("Bloom-Bot-Forwarded") === "yes") return check(response, where, service);
    // The tool server's own answer: no such service, a missing token, or the service couldn't be reached.
    const text = await response.text();
    let error;
    try {
        error = JSON.parse(text).error;
    } catch {
        error = undefined;
    }
    if (response.status === 413) throw new Error(`the tool server takes no request over ${UPLOAD_MAX_BYTES / 1_000_000} MB (Cloudflare answered HTTP 413 to ${where})`);
    throw new Error(error ?? `the tool server (${server}) answered HTTP ${response.status}: ${text.slice(0, 300)}`);
}

/** Parses a reply as JSON, or returns its text when it isn't JSON. */
async function parsed(response) {
    const text = await response.text();
    try {
        return JSON.parse(text);
    } catch {
        return text;
    }
}

const serviceJson = async (service, apiPath, options) => parsed(await callService(service, apiPath, options));
const publicJson = async (url, headers = {}) => parsed(await check(await fetchWithTimeout(url, { headers: { Accept: "application/json", ...headers } }), url));

/** Git Bash on Windows turns an argument such as "/pages" into "C:/Program Files/Git/pages", and one
 * such as "/c/bloom/5.json" into "C:/bloom/5.json", before node sees it; this turns it back.
 * MINGW_PREFIX, which Git Bash sets, is Git's folder plus "/mingw64". */
function undoGitBashPath(p) {
    const prefix = process.env.MSYSTEM && process.env.MINGW_PREFIX;
    if (!prefix || typeof p !== "string") return p;
    const root = prefix.replace(/\\/g, "/").replace(/\/[^/]+$/, "");
    const slashed = p.replace(/\\/g, "/");
    if (slashed.toLowerCase().startsWith(`${root.toLowerCase()}/`)) return slashed.slice(root.length);
    const drive = /^([A-Za-z]):\/(.*)$/s.exec(slashed);
    return drive ? `/${drive[1].toLowerCase()}/${drive[2]}` : p;
}

/** Rejects anything but an API path, so a caller can't point a request at another host. */
function apiPath(p) {
    p = undoGitBashPath(p);
    if (!p || !p.startsWith("/") || p.startsWith("//")) throw new Error(`expected an API path starting with /, got ${p}`);
    return p;
}

/**
 * Adds query parameters, each given as its own "name=value" argument, to an API path, encoding
 * them, so that no "&" or "%" has to pass through the shell (youtrack-api's SKILL.md, §1, says why).
 */
export function withQueryParameters(p, parameters) {
    if (parameters.length === 0) return p;
    const pairs = parameters.map((parameter) => {
        const equals = parameter.indexOf("=");
        if (equals < 1) throw new Error(`expected a query parameter as name=value, got ${parameter}`);
        return [parameter.slice(0, equals), parameter.slice(equals + 1)];
    });
    return `${p}${p.includes("?") ? "&" : "?"}${new URLSearchParams(pairs)}`;
}

const json = (data) => {
    const text = typeof data === "string" ? data : JSON.stringify(data, null, 1);
    return text.length > MAX_PRINT_CHARS ? `${text.slice(0, MAX_PRINT_CHARS)}\n... cut at ${MAX_PRINT_CHARS} characters; ask for less` : text;
};

/** The full path of a file that a command sends to a service; see `filesInCwdOnly` in configure(). */
function sendableFile(name) {
    const file = fs.realpathSync(path.resolve(name));
    const root = fs.realpathSync(process.cwd());
    if (settings.filesInCwdOnly) {
        if (!file.startsWith(root + path.sep)) throw new Error(`the file must be inside ${root}, not ${file}`);
        if (file.slice(root.length).split(path.sep).includes(".git")) throw new Error("files inside a .git folder can't be sent");
    }
    return file;
}

/** Resolves a path that a command will write, refusing one outside the working directory or inside
 * a .git folder. The bot's run may Edit only its own folder, and a command must not reach further. */
export function pathInWorkingDirectory(p, cwd = process.cwd()) {
    const root = fs.realpathSync(cwd);
    let file = path.resolve(root, p);
    // A link inside the folder could point out of it, so check the real path of the deepest part
    // that already exists.
    let existing = file;
    while (!fs.existsSync(existing)) existing = path.dirname(existing);
    file = path.join(fs.realpathSync(existing), path.relative(existing, file));
    if (!file.startsWith(root + path.sep)) throw new Error(`the path must be inside ${root}, not ${file}`);
    if (file.slice(root.length).split(path.sep).includes(".git")) throw new Error("can't write inside a .git folder");
    return file;
}

/** Reads a request body from "@<file>". The bot's bot-tools.mjs reads its github-comment bodies
 * with this too, so one check decides which files a command may send. */
export function requestBody(arg) {
    if (arg === undefined) return undefined;
    if (!arg.startsWith("@")) throw new Error(`expected the body as @<file>, got ${arg.slice(0, 80)}`);
    return fs.readFileSync(sendableFile(arg.slice(1)), "utf8");
}

/** A query given as it is, or as @<file>. */
const queryText = (argument) => (argument?.startsWith("@") ? requestBody(argument) : argument);

// What YouTrack is told each uploaded file is, by its extension.
const UPLOAD_TYPES = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
    ".svg": "image/svg+xml", ".mp4": "video/mp4", ".webm": "video/webm", ".pdf": "application/pdf", ".txt": "text/plain", ".log": "text/plain",
    ".zip": "application/zip", ".json": "application/json", ".html": "text/html" };

// The commands that take an "@<file>" request body, always as their last argument.
const TAKES_BODY = ["youtrack", "youtrack-worker", "notion", "sentry-write", "slack-post"];

/** Splits a command's arguments from its "@<file>" body, which it reads; returns [args, body]. */
export function splitBody(command, args) {
    const last = args[args.length - 1];
    return TAKES_BODY.includes(command) && last?.startsWith("@") ? [args.slice(0, -1), requestBody(last)] : [args, undefined];
}

/** Calls a Slack Web API method through the tool server; Slack's own errors become exceptions. */
export async function slack(method, params) {
    const data = await serviceJson("slack", `/${method}`, { method: "POST", body: new URLSearchParams(params).toString(), contentType: "application/x-www-form-urlencoded" });
    if (!data.ok) throw new Error(`Slack ${method}: ${data.error}${data.error === "not_in_channel" ? " (the bot must be added to that channel)" : ""}`);
    return data;
}

/** Returns the channel id, or throws when it isn't one. */
function slackChannelId(channel) {
    if (!/^[CG][A-Z0-9]+$/.test(channel ?? "")) throw new Error(`expected a Slack channel id such as C0CE75BEJTU, got ${channel}`);
    return channel;
}

/** Returns the thread's ts, or throws when it isn't one. Undefined stays undefined. */
function slackThreadTs(ts) {
    if (ts !== undefined && !/^\d+\.\d+$/.test(ts)) throw new Error(`expected a message ts such as 1762700000.123456, got ${ts}`);
    return ts;
}

/** Uploads a file to Slack as the bot and returns its id. With `share` (channel_id and maybe
 * thread_ts), Slack also posts it there, as the bot's message; without, it is shared nowhere until a
 * message's image block shows it. Slack takes a file in three steps: it gives a one-time upload
 * address, the bytes go there (that address needs no token), and then the upload is completed. */
async function uploadToSlack(file, share = {}) {
    const bytes = fs.readFileSync(file);
    const name = path.basename(file);
    const target = await slack("files.getUploadURLExternal", { filename: name, length: String(bytes.length) });
    await check(await fetchWithTimeout(target.upload_url, { method: "POST", body: bytes }), target.upload_url.split("?")[0]);
    await slack("files.completeUploadExternal", { files: JSON.stringify([{ id: target.file_id, title: name }]), ...share });
    return target.file_id;
}

/** Posts a message. When it shows files that were just uploaded, Slack may refuse it with
 * invalid_blocks until it has finished processing them, so this tries again a few times, waiting
 * longer each time, before giving up with Slack's error. */
async function postWhenFilesAreReady(message, hasFiles) {
    const waits = hasFiles ? [1, 2, 4, 8, 16] : [];
    for (let attempt = 0; ; attempt++) {
        try {
            return await slack("chat.postMessage", message);
        } catch (error) {
            if (attempt >= waits.length || !/invalid_blocks/.test(error.message)) throw error;
            await new Promise((resolve) => setTimeout(resolve, waits[attempt] * 1000));
        }
    }
}

/** Attaches one file to a card, or to one of its comments, and returns a line saying so. A request
 * too big for the tool server is refused before it is sent, and a file that is too big on its own
 * before it is even read into memory. */
async function attachFile(issueId, name, commentId) {
    const file = sendableFile(name);
    const refuseOver = (bytes, what) => {
        if (!callsDirectly() && bytes > UPLOAD_MAX_BYTES) {
            throw new Error(`${what} is ${(bytes / 1_000_000).toFixed(1)} MB, and the tool server takes no request over ${UPLOAD_MAX_BYTES / 1_000_000} MB`
                + " (youtrack-api's SKILL.md says where a bigger file goes)");
        }
    };
    refuseOver(fs.statSync(file).size, "the file");
    // A multipart/form-data body, the way YouTrack takes attachments. YouTrack shows an image inline
    // only when the upload says it is one.
    const form = new FormData();
    const type = UPLOAD_TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream";
    form.append("file", new Blob([fs.readFileSync(file)], { type }), path.basename(file));
    // Response serializes the form as multipart/form-data and names its boundary in the type.
    const multipart = new Response(form);
    const bodyBytes = new Uint8Array(await multipart.arrayBuffer());
    refuseOver(bodyBytes.length, "the request, with the file's multipart framing,");
    const target = `/issues/${encodeURIComponent(issueId)}${commentId ? `/comments/${encodeURIComponent(commentId)}` : ""}/attachments?fields=id,name`;
    const added = await serviceJson("youtrack", target, { method: "POST", bodyBytes, contentType: multipart.headers.get("Content-Type") });
    return (Array.isArray(added) ? added : [added]).map((a) => `attached ${a.name} (id ${a.id}) to ${issueId}${commentId ? ` comment ${commentId}` : ""}`).join("\n");
}

/** Renders Slack messages as "time | ts | who | text" lines, naming each person once looked up. */
async function slackLines(messages) {
    const names = new Map();
    const lines = [];
    for (const m of messages) {
        let who = m.bot_profile?.name || m.username || "a bot";
        if (m.user) {
            if (!names.has(m.user)) {
                const { user } = await slack("users.info", { user: m.user });
                names.set(m.user, user.real_name || user.name);
            }
            who = names.get(m.user);
        }
        const replies = m.reply_count ? ` [thread ts ${m.ts}, ${m.reply_count} replies]` : "";
        lines.push(`${new Date(Number(m.ts) * 1000).toISOString()} | ts ${m.ts} | ${who} | ${(m.text || "").replace(/\n/g, " ")}${replies}`);
    }
    return lines.join("\n") || "no messages";
}

/** The Parse book id in a Bloom Library link (…/book/<id>, …/player/<id>, …/readBook/<id>) or
 * a bare id. */
function bookId(arg) {
    const match = /(?:book|player|readBook)\/([A-Za-z0-9]{8,12})/.exec(arg ?? "") ?? /^([A-Za-z0-9]{8,12})$/.exec(arg ?? "");
    if (!match) throw new Error(`expected a Bloom Library book link or id, got ${arg}`);
    return match[1];
}

const xmlText = (s) => s.replace(/&(lt|gt|quot|apos|amp);/g, (_, e) => ({ lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" })[e]);

/**
 * The files in one page of an S3 ListObjectsV2 response, and the token for the next page when
 * the listing is truncated. Key and Size are read from each <Contents> element on their own,
 * because S3 adds elements (such as ChecksumAlgorithm) between them.
 */
export function s3Listing(xml) {
    const files = [...xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)]
        .map(([, entry]) => ({ key: xmlText(/<Key>([^<]*)<\/Key>/.exec(entry)?.[1] ?? ""), size: Number(/<Size>(\d+)<\/Size>/.exec(entry)?.[1] ?? 0) }))
        .filter((f) => f.key);
    const token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? /<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(xml)?.[1] : undefined;
    return { files, nextToken: token && xmlText(token) };
}

/** A folder name for a book's title, keeping letters, marks and digits in any script. */
export function bookFolderName(title) {
    return title.replace(/[^\p{L}\p{M}\p{N} .-]+/gu, "_");
}

/** Saves a public Bloom Library book's uploaded files under ./.book/<title>/. */
async function downloadBook(arg) {
    const id = bookId(arg);
    const book = await publicJson(`${PARSE}/classes/books/${id}?keys=title,baseUrl,inCirculation,harvestState,uploader`, { "X-Parse-Application-Id": PARSE_APP_ID });
    const match = /^https:\/\/s3\.amazonaws\.com\/([^/]+)\/(.+)$/.exec(book.baseUrl ?? "");
    if (!match) throw new Error(`book ${id} has no files on S3 (baseUrl ${book.baseUrl})`);
    const [, bucket, encodedPrefix] = match;
    if (!BOOK_BUCKETS.includes(bucket)) throw new Error(`book ${id}'s files are in the S3 bucket ${bucket}, which is not one of Bloom's (${BOOK_BUCKETS.join(", ")})`);
    const prefix = decodeURIComponent(encodedPrefix.replace(/\+/g, " "));
    // S3 lists at most 1,000 files a page; a longer listing ends with a token for the next page.
    const keys = [];
    let token;
    do {
        const listing = String(await publicJson(`https://s3.amazonaws.com/${bucket}?list-type=2&prefix=${encodeURIComponent(prefix)}${token ? `&continuation-token=${encodeURIComponent(token)}` : ""}`));
        const page = s3Listing(listing);
        keys.push(...page.files);
        token = page.nextToken;
    } while (token);
    if (!keys.length) throw new Error(`S3 listed no files for book ${id} under ${bucket}/${prefix}`);
    const total = keys.reduce((sum, k) => sum + k.size, 0);
    if (total > BOOK_MAX_BYTES) throw new Error(`book ${id} is ${Math.round(total / 1024 / 1024)} MB, over the ${BOOK_MAX_BYTES / 1024 / 1024} MB limit`);
    const dir = pathInWorkingDirectory(path.join(".book", bookFolderName(book.title || id)));
    for (const { key } of keys) {
        const relative = key.slice(prefix.length);
        if (!relative || relative.includes("..")) continue;
        const file = path.join(dir, relative);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const response = await fetchWithTimeout(`https://s3.amazonaws.com/${bucket}/${key.split("/").map(encodeURIComponent).join("/")}`);
        if (!response.ok) throw new Error(`${response.status} downloading ${key}`);
        fs.writeFileSync(file, Buffer.from(await response.arrayBuffer()));
    }
    return `${book.title} (${book.inCirculation === false ? "not in circulation" : "in circulation"}, harvest ${book.harvestState}): ${keys.length} files, ${Math.round(total / 1024)} KB, in ${dir}`;
}

/**
 * Saves the book that Bloom's Report a Problem dialog uploaded for a card, unzipped, under
 * ./.problem-book/<card id>/. Bloom puts it in the public bucket that BloomS3Client.cs names
 * ProblemBookUploadsBucketName, as <card id>.BloomProblemBook, a zip of the book's folder.
 */
async function downloadProblemBook(arg) {
    const id = /^[A-Z]+-\d+$/.exec(arg ?? "")?.[0];
    if (!id) throw new Error(`expected a card id such as BL-17219, got ${arg}`);
    const url = `https://s3.amazonaws.com/bloom-problem-books/${id}.BloomProblemBook`;
    const response = await fetchWithTimeout(url, {}, 600_000);
    if (response.status === 403 || response.status === 404) throw new Error(`${id} has no problem book (${url} answered ${response.status})`);
    await check(response, url);
    const size = Number(response.headers.get("content-length"));
    if (size > BOOK_MAX_BYTES) throw new Error(`${id}'s problem book is ${Math.round(size / 1024 / 1024)} MB, over the ${BOOK_MAX_BYTES / 1024 / 1024} MB limit`);
    const zip = Buffer.from(await response.arrayBuffer());
    // Unpacked into a folder of this call's own, which then replaces the card's folder, so a failed
    // unpack leaves an earlier copy as it was and two downloads of one card can't mix their files.
    // When the replacing fails (another download of the card got there first, or Windows has a file
    // in the folder open), the book stays in this call's folder, which the result names. Removing
    // and renaming act on the card folder's name, so if it is a link, the link goes and not its target.
    const parent = pathInWorkingDirectory(".problem-book");
    fs.mkdirSync(parent, { recursive: true });
    const fresh = fs.mkdtempSync(path.join(parent, `${id}.new-`));
    let files;
    try {
        files = unzip(zip, fresh);
    } catch (error) {
        fs.rmSync(fresh, { recursive: true, force: true });
        throw error;
    }
    let dir = path.join(parent, id);
    try {
        fs.rmSync(dir, { recursive: true, force: true });
        fs.renameSync(fresh, dir);
    } catch {
        dir = fresh;
    }
    const pages = files.filter((f) => /\.html?$/i.test(f));
    return `${id}'s problem book: ${files.length} files in ${dir}${pages.length ? `; its HTML: ${pages.join(", ")}` : ""}`;
}

/**
 * Writes each file in the zip into dir and returns their paths relative to dir, refusing a zip
 * whose files come to more than maxBytes once unpacked. Names are read as UTF-8, as Bloom writes
 * them; tar on Windows converts them to the system code page and skips any file whose name has a
 * letter outside it, such as ə. Handles stored and deflated files, not ZIP64.
 */
export function unzip(zip, dir, maxBytes = BOOK_MAX_BYTES) {
    const tooBig = () => new Error(`the zip unpacks to more than ${maxBytes / 1024 / 1024} MB`);
    const inflate = (data, limit) => {
        try {
            return zlib.inflateRawSync(data, { maxOutputLength: limit });
        } catch (error) {
            throw error.code === "ERR_BUFFER_TOO_LARGE" ? tooBig() : error;
        }
    };
    fs.mkdirSync(dir, { recursive: true });
    let room = maxBytes;
    const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (end < 0) throw new Error("not a zip file");
    const count = zip.readUInt16LE(end + 10);
    let at = zip.readUInt32LE(end + 16);
    if (count === 0xffff || at === 0xffffffff) throw new Error("the zip is in ZIP64 form, which this does not read");
    const written = [];
    for (let i = 0; i < count; i++) {
        if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error(`the zip's directory is damaged at entry ${i}`);
        const method = zip.readUInt16LE(at + 10);
        const crc = zip.readUInt32LE(at + 16);
        const compressedSize = zip.readUInt32LE(at + 20);
        const size = zip.readUInt32LE(at + 24);
        const nameLength = zip.readUInt16LE(at + 28);
        const local = zip.readUInt32LE(at + 42);
        const name = zip.toString("utf8", at + 46, at + 46 + nameLength).replace(/\\/g, "/");
        at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
        if (name.endsWith("/")) continue;
        if (method !== 0 && method !== 8) throw new Error(`${name} is compressed with method ${method}, which this does not read`);
        const file = pathInWorkingDirectory(name, dir);
        const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
        const data = zip.subarray(start, start + compressedSize);
        // inflateRawSync takes a limit of at least 1 byte; a file that fills it leaves room below 0.
        const content = method === 8 ? inflate(data, Math.max(room, 1)) : data;
        room -= content.length;
        if (room < 0) throw tooBig();
        if (content.length !== size || zlib.crc32(content) !== crc) throw new Error(`${name} in the zip is damaged`);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, content);
        written.push(path.relative(dir, file));
    }
    return written;
}

const plain = (rich) => (rich ?? []).map((t) => t.plain_text).join("");

/** One line for a Notion page or database: kind | title | id | link, then a page's other
 * properties in short form (selects, numbers, dates, short text). */
function notionLine(r) {
    if (r.object === "database") return `database | ${plain(r.title)} | ${r.id} | ${r.url}`;
    const props = Object.entries(r.properties ?? {});
    const title = plain(props.find(([, v]) => v.type === "title")?.[1].title);
    const short = props.map(([name, v]) => {
        const value = v.select?.name ?? v.status?.name ?? v.multi_select?.map((s) => s.name).join(", ")
            ?? (typeof v.number === "number" ? v.number : undefined) ?? v.date?.start
            ?? (v.type === "rich_text" ? plain(v.rich_text).slice(0, 80) : undefined);
        return value === undefined || value === "" ? null : `${name}: ${value}`;
    }).filter(Boolean);
    return `page | ${title} | ${r.id} | ${r.url}${short.length ? ` | ${short.join("; ")}` : ""}`;
}

/** A Notion page's content as plain text, one block per line, with child pages and databases
 * named by id so they can be read next. Goes one level down into toggles, lists and columns. */
async function notionText(id, depth = 0) {
    if (!/^[0-9a-f-]{32,36}$/i.test(id ?? "")) throw new Error(`expected a Notion page id, got ${id}`);
    const lines = [];
    let cursor;
    do {
        const page = await serviceJson("notion", `/blocks/${id}/children?page_size=100${cursor ? `&start_cursor=${cursor}` : ""}`);
        for (const b of page.results) {
            const indent = "  ".repeat(depth);
            if (b.type === "child_page") lines.push(`${indent}[page] ${b.child_page.title} (${b.id})`);
            else if (b.type === "child_database") lines.push(`${indent}[database] ${b.child_database.title} (${b.id})`);
            else {
                const text = plain(b[b.type]?.rich_text);
                const mark = b.type.startsWith("heading") ? "# " : b.type === "to_do" ? (b.to_do.checked ? "[x] " : "[ ] ") : b.type.includes("list_item") ? "- " : "";
                if (text) lines.push(`${indent}${mark}${text}`);
                else if (b.type === "link_to_page") lines.push(`${indent}[link] ${b.link_to_page.page_id ?? b.link_to_page.database_id}`);
            }
            if (b.has_children && depth < 1 && !["child_page", "child_database"].includes(b.type)) lines.push(await notionText(b.id, depth + 1));
        }
        cursor = page.has_more ? page.next_cursor : null;
    } while (cursor);
    return lines.join("\n");
}

/** Summarizes an Atlassian Statuspage (status.sentry.io and cloudflarestatus.com both are one). */
async function statusSummary(url) {
    const response = await fetchWithTimeout(url, {}, 60_000);
    if (!response.ok) throw new Error(`${new URL(url).host} answered HTTP ${response.status}`);
    return response.json();
}

/** Calls YouTrack's REST API through `service`, which names the account it goes in as. */
async function youtrackAs(service, args, body) {
    const [method, pathArg, ...parameters] = /^(GET|POST|DELETE)$/.test(args[0]) ? args : ["GET", ...args];
    const p = withQueryParameters(apiPath(pathArg), parameters);
    if (body !== undefined) JSON.parse(body);
    let response;
    try {
        response = await callService(service, p, { method, body });
    } catch (error) {
        // Until the tool server holds the Greenhouse Worker's token, its writes go in as the Bot.
        // The tool server refuses before it reaches YouTrack, so nothing is written twice.
        if (service !== "youtrack-worker" || !/no service youtrack-worker|YOUTRACK_GREENHOUSE_WORKER is not among/.test(error.message)) throw error;
        response = await callService("youtrack", p, { method, body });
    }
    // A DELETE answers with no body.
    const text = await response.text();
    return text ? JSON.stringify(JSON.parse(text), null, 1) : `${method} ${p}: HTTP ${response.status}`;
}

export const sourceCommands = {
    youtrack: (args, body) => youtrackAs("youtrack", args, body),
    "youtrack-worker": (args, body) => youtrackAs("youtrack-worker", args, body),
    async attachment(args) {
        const [issueId, name, destination] = args;
        const list = await serviceJson("youtrack", `/issues/${encodeURIComponent(issueId)}/attachments?fields=name,url,size&$top=200`);
        const attachment = list.find((a) => a.name === name);
        if (!attachment) throw new Error(`${issueId} has no attachment named ${name}`);
        const file = pathInWorkingDirectory(destination ?? path.join(".card", path.basename(name)));
        fs.mkdirSync(path.dirname(file), { recursive: true });
        // attachment.url starts with /youtrack/api/files/ and carries a signature that lets it load
        // without a login. With YOUTRACK in front, the doubled /youtrack would return YouTrack's web
        // app page as HTML, still with status 200.
        const url = new URL(attachment.url, YOUTRACK).href;
        const response = await check(await fetchWithTimeout(url), url.split("?")[0]);
        fs.writeFileSync(file, Buffer.from(await response.arrayBuffer()));
        return `saved ${file} (${attachment.size} bytes)`;
    },
    async "youtrack-upload"(args) {
        const [issueId, ...names] = args;
        if (!/^[A-Z]+-\d+$/.test(issueId ?? "") || names.length === 0) throw new Error("usage: youtrack-upload <issue id> <file> [<file>...]");
        // Each file goes in a request of its own, so a file that the tool server refuses (too big, or
        // missing) keeps none of the others off the card.
        const lines = [];
        let refused = false;
        for (const name of names) {
            try {
                lines.push(await attachFile(issueId, name));
            } catch (error) {
                lines.push(`${name} was not attached: ${error.message}`);
                refused = true;
            }
        }
        if (refused) throw new Error(lines.join("\n"));
        return lines.join("\n");
    },
    async attach(args) {
        const [issueId, fileArg, commentId] = args;
        if (!/^[A-Z]+-\d+$/.test(issueId ?? "")) throw new Error(`expected a card id such as BL-1234, got ${issueId}`);
        if (!fileArg) throw new Error("usage: attach <issue id> <file> [comment id]");
        if (commentId !== undefined && !/^[\w.-]+$/.test(commentId)) throw new Error(`expected a comment id such as 4-12345, got ${commentId}`);
        return attachFile(issueId, fileArg, commentId);
    },
    async sentry(args) {
        const data = await serviceJson("sentry", apiPath(args[0]));
        // Sentry's issue objects run to kilobytes each, so a caller that truncates the output sees
        // only the first one. Print issue lists as one line per issue.
        if (Array.isArray(data) && data.every((issue) => issue.shortId)) {
            const lines = data.map((issue) => [issue.shortId, issue.status, `count ${issue.count}`, `users ${issue.userCount}`,
                `first ${issue.firstSeen}`, `last ${issue.lastSeen}`, issue.permalink, issue.title].join(" | "));
            return lines.join("\n") || "no issues";
        }
        return JSON.stringify(data, null, 1);
    },
    async "sentry-status"() {
        const summary = await statusSummary("https://status.sentry.io/api/v2/summary.json");
        const lines = [`overall: ${summary.status.description} (https://status.sentry.io/)`];
        const troubled = summary.components.filter((component) => component.status !== "operational");
        for (const component of troubled) lines.push(`component: ${component.name} | ${component.status} since ${component.updated_at}`);
        if (troubled.length === 0) lines.push("every component is operational");
        for (const incident of summary.incidents) {
            const latest = incident.incident_updates[0];
            lines.push(`incident: ${incident.name} | ${incident.status} | started ${incident.started_at} | ${incident.shortlink}`);
            if (latest) lines.push(`  latest update ${latest.created_at}: ${latest.body}`);
        }
        if (summary.incidents.length === 0) lines.push("no open incidents");
        return lines.join("\n");
    },
    async "sentry-write"(args, body) {
        const [method, p] = args;
        if (!["PUT", "POST", "DELETE"].includes(method)) throw new Error("sentry-write takes PUT, POST or DELETE");
        const data = await serviceJson("sentry", apiPath(p), { method, body }).catch((error) => {
            if (/^403 /.test(error.message)) throw new Error(`${error.message}\nThe bot's Sentry token can only read; the maintainer replaces SENTRY_BOT_TOKEN with one that has event:write.`);
            throw error;
        });
        return json(data);
    },
    async "slack-history"(args) {
        const [channel, days = "30", ...words] = args;
        if (!/^[CG][A-Z0-9]+$/.test(channel ?? "")) throw new Error("expected a Slack channel id such as C0CE75BEJTU");
        const oldest = String(Date.now() / 1000 - Number(days) * 24 * 60 * 60);
        const messages = [];
        let cursor;
        do {
            const page = await slack("conversations.history", { channel, oldest, limit: "200", ...(cursor ? { cursor } : {}) });
            messages.push(...page.messages);
            cursor = page.response_metadata?.next_cursor;
        } while (cursor && messages.length < SLACK_MAX_MESSAGES);
        const wanted = words.map((w) => w.toLowerCase());
        const kept = messages.filter((m) => wanted.every((w) => (m.text || "").toLowerCase().includes(w))).reverse();
        return json(await slackLines(kept));
    },
    async "slack-thread"(args) {
        const [channel, ts] = args;
        const messages = [];
        let cursor;
        do {
            const page = await slack("conversations.replies", { channel, ts, limit: "200", ...(cursor ? { cursor } : {}) });
            messages.push(...page.messages);
            cursor = page.response_metadata?.next_cursor;
        } while (cursor && messages.length < SLACK_MAX_MESSAGES);
        return json(await slackLines(messages));
    },
    async "slack-post"(args, body) {
        const usage = "usage: slack-post <channel id> [thread ts] [--as <name>] [--icon <image URL>] [--file <image>]... @<file>, with the message's Markdown in the file";
        const positional = [];
        const options = { "--file": [] };
        for (let i = 0; i < args.length; i++) {
            if (["--as", "--icon", "--file"].includes(args[i])) {
                if (args[i + 1] === undefined) throw new Error(usage);
                if (args[i] === "--file") options["--file"].push(args[++i]);
                else options[args[i]] = args[++i];
            } else positional.push(args[i]);
        }
        const channel = slackChannelId(positional[0]);
        const threadTs = slackThreadTs(positional[1]);
        const images = options["--file"].map(sendableFile);
        if (!body?.trim() && images.length === 0) throw new Error(usage);
        if ((body ?? "").length > SLACK_MARKDOWN_MAX_CHARS) throw new Error(`the message is ${body.length} characters; Slack takes ${SLACK_MARKDOWN_MAX_CHARS} at most`);
        if (options["--icon"] !== undefined && !/^https:\/\/\S+$/.test(options["--icon"])) throw new Error(`--icon takes an https URL of an image, got ${options["--icon"]}`);
        for (const image of images) {
            if (!SLACK_IMAGE_TYPES.includes(path.extname(image).toLowerCase())) {
                throw new Error(`--file takes images (${SLACK_IMAGE_TYPES.join(", ")}), which show inside the message; put ${path.basename(image)} in with slack-upload`);
            }
        }
        // Uploaded but not shared anywhere, so each one shows only where the image block below puts it.
        const imageBlocks = [];
        for (const image of images) {
            const name = path.basename(image);
            imageBlocks.push({ type: "image", slack_file: { id: await uploadToSlack(image) }, alt_text: name });
        }
        const text = body?.trim() ? body : images.map((image) => path.basename(image)).join(", ");
        // A markdown block renders ordinary Markdown; `text` is what a notification shows. `username`
        // and `icon_url` show another name and picture in place of the bot's (the app's
        // chat:write.customize scope); Slack still labels the message as an app's.
        const message = {
            channel, text, blocks: JSON.stringify([...(body?.trim() ? [{ type: "markdown", text: body }] : []), ...imageBlocks]),
            unfurl_links: "false", unfurl_media: "false", ...(threadTs ? { thread_ts: threadTs } : {}),
            ...(options["--as"] ? { username: options["--as"] } : {}),
            ...(options["--icon"] ? { icon_url: options["--icon"] } : {}),
        };
        const { ts } = await postWhenFilesAreReady(message, imageBlocks.length > 0);
        const { permalink } = await slack("chat.getPermalink", { channel, message_ts: ts });
        return `posted ts ${ts} ${permalink}`;
    },
    async "slack-upload"(args) {
        const [channelArg, fileArg, threadArg] = args;
        const channel = slackChannelId(channelArg);
        const threadTs = slackThreadTs(threadArg);
        if (!fileArg) throw new Error("usage: slack-upload <channel id> <file> [thread ts]");
        const file = sendableFile(fileArg);
        await uploadToSlack(file, { channel_id: channel, ...(threadTs ? { thread_ts: threadTs } : {}) });
        return `uploaded ${path.basename(file)} to ${channel}${threadTs ? ` in thread ${threadTs}` : ""}`;
    },
    async "slack-delete"(args) {
        const [channelArg, tsArg] = args;
        const channel = slackChannelId(channelArg);
        const ts = slackThreadTs(tsArg);
        if (!ts) throw new Error("usage: slack-delete <channel id> <message ts>");
        await slack("chat.delete", { channel, ts });
        return `deleted ts ${ts} in ${channel}`;
    },
    async book(args) {
        return downloadBook(args[0]);
    },
    async "problem-book"(args) {
        return downloadProblemBook(args[0]);
    },
    async community(args) {
        return json(await publicJson(`https://community.software.sil.org${apiPath(args[0])}`));
    },
    async notion(args, body) {
        const data = await serviceJson("notion", apiPath(args[0]), body === undefined ? {} : { method: "POST", body });
        // Search and query results as one line each; a page or a block list as full JSON.
        if (data.object === "list" && data.results.every((r) => r.object === "page" || r.object === "database")) {
            const lines = data.results.map(notionLine);
            if (data.has_more) lines.push(`... more: pass "start_cursor": "${data.next_cursor}"`);
            return lines.join("\n") || "no results";
        }
        return json(data);
    },
    async "notion-text"(args) {
        return json(await notionText(args[0]));
    },
    async teamcity(args) {
        // build.palaso.org lets guests read the Bloom project's builds under /guestAuth, so this
        // needs no token.
        const p = apiPath(args[0]);
        return json(await publicJson(`${TEAMCITY_URL}${p.startsWith("/guestAuth/") ? p : `/guestAuth${p}`}`));
    },
    async cloudflare(args) {
        return json(await serviceJson("cloudflare", apiPath(args[0])));
    },
    async crowdin(args) {
        return json(await serviceJson("crowdin", apiPath(args[0])));
    },
    async "cloudflare-status"() {
        const summary = await statusSummary("https://www.cloudflarestatus.com/api/v2/summary.json");
        const troubled = summary.components.filter((c) => c.status !== "operational").map((c) => `component: ${c.name} | ${c.status}`);
        const incidents = summary.incidents.map((i) => `incident: ${i.name} | ${i.status} | started ${i.started_at} | ${i.shortlink}`);
        return [`overall: ${summary.status.description}`, ...troubled, ...incidents].join("\n");
    },
    async mixpanel(args) {
        const [project, rawPath] = args;
        if (!/^\d+$/.test(project ?? "")) throw new Error("usage: mixpanel <project id> <api path>; mixpanel-projects lists the project ids");
        const p = apiPath(rawPath);
        return json(await serviceJson("mixpanel", `/query${p}${p.includes("?") ? "&" : "?"}project_id=${project}`));
    },
    async "mixpanel-projects"() {
        const me = await serviceJson("mixpanel", "/app/me");
        const projects = Object.entries(me.results?.projects ?? {});
        return projects.map(([id, p]) => `${id} | ${p.name} | ${p.domain ?? ""}`).join("\n") || "the service account sees no projects";
    },
    async "parse-public"(args) {
        return json(await publicJson(`${PARSE}${apiPath(args[0])}`, { "X-Parse-Application-Id": PARSE_APP_ID }));
    },
    parse: (args) => sourceCommands["parse-public"](args),
    async "parse-readonly"(args) {
        const { service, path: p } = parseReadonlyTarget(args);
        return json(await serviceJson(service, p));
    },
    async "supabase-logs"(args) {
        return supabaseLogs(args);
    },
    async supabase(args) {
        const { service, path: p } = supabaseTarget(args);
        // A function's source comes as text only when asked for as form data; otherwise it comes as
        // one compiled bundle.
        const accept = /^\/functions\/[^/]+\/body$/.test(p) ? "multipart/form-data" : undefined;
        return json(await serviceJson(service, p, { accept }));
    },
    async "supabase-sql"(args) {
        const { service, rest } = environmentService(SUPABASE_SERVICES, args);
        if (!service || rest.length !== 1) throw new Error("usage: supabase-sql [--env prod|staging] <query or @<file>>");
        // Supabase lifts the database's time limit on a query unless told not to.
        const body = JSON.stringify({ query: queryText(rest[0]), disable_statement_timeout: false });
        return json(await serviceJson(service, "/database/query/read-only", { method: "POST", body }));
    },
    async "supabase-org"(args) {
        if (args.length) throw new Error("usage: supabase-org");
        return supabaseOrg();
    },
    async contentful(args) {
        return json(await contentfulPublic("cdn.contentful.com", CONTENTFUL_DELIVERY_KEY, args[0]));
    },
    async "contentful-preview"(args) {
        return json(await contentfulPublic("preview.contentful.com", CONTENTFUL_PREVIEW_KEY, args[0]));
    },
    async "contentful-management"(args) {
        return json(await serviceJson("contentful", apiPath(args[0])));
    },
    async "contentful-model"(args) {
        return contentfulModel(args[0]);
    },
};

/** The one of `services` that `--env`, when it comes first, names (prod otherwise; undefined when
 * there is no such environment), and the arguments after it. */
function environmentService(services, args) {
    const [environment, ...rest] = args[0] === "--env" ? args.slice(1) : ["prod", ...args];
    return { service: Object.hasOwn(services, environment) ? services[environment] : undefined, rest };
}

/** The tool server's service and the API path that a command's arguments ask for:
 * [--env <environment>] <api path> [<name>=<value>...]. */
function environmentTarget(services, args, usage) {
    const { service, rest: [p, ...parameters] } = environmentService(services, args);
    if (!service || p === undefined) throw new Error(usage);
    return { service, path: withQueryParameters(apiPath(p), parameters) };
}

export const parseReadonlyTarget = (args) => environmentTarget(PARSE_READONLY_SERVICES, args,
    "usage: parse-readonly [--env prod|dev|unittest] <api path> [<name>=<value>...]");
export const supabaseTarget = (args) => environmentTarget(SUPABASE_SERVICES, args,
    "usage: supabase [--env prod|staging] <api path> [<name>=<value>...]");

const SUPABASE_LOGS_USAGE = "usage: supabase-logs [--env prod|staging] [--since <time>] [--until <time>] "
    + "[--function <name>] [--errors] [--search <text>] [--limit <n>], or --sql <query or @<file>> in place of the last four";

/** A point in time from "30m", "6h" or "1d" (that long before `now`), or from an ISO date or time,
 * which is UTC unless it names a zone, because the times that the logs show are UTC. */
function logTime(text, now) {
    const ago = /^(\d+)([mhd])$/.exec(text);
    if (ago) return now - Number(ago[1]) * { m: HOUR_MS / 60, h: HOUR_MS, d: 24 * HOUR_MS }[ago[2]];
    const iso = text.replace(" ", "T");
    const namesNoZone = /T[\d:.]+$/.test(iso);
    const time = /^\d{4}-\d\d-\d\d(T\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)?)?$/.test(iso) ? Date.parse(namesNoZone ? `${iso}Z` : iso) : NaN;
    if (Number.isNaN(time)) throw new Error(`expected a time such as 30m, 6h, 1d or 2026-12-15T22:40Z, got ${text}`);
    return time;
}

/** A ClickHouse string. Supabase refuses a query with a backslash or two apostrophes together in a
 * string, however they are escaped. */
function clickHouseString(text) {
    if (/\\|''/.test(text)) throw new Error(`Supabase's logs can't be searched for a backslash or for two apostrophes together: ${text}`);
    return `'${text.replaceAll("'", "''")}'`;
}

/** What `supabase-logs`'s arguments ask for: the tool server's `service`, the time range as
 * `start` and `end`, and either the caller's own `sql` or the filters of the usual query. */
export function supabaseLogsRequest(args, now = Date.now()) {
    let values;
    try {
        ({ values } = parseArgs({ args, options: {
            env: { type: "string", default: "prod" }, since: { type: "string" }, until: { type: "string" },
            function: { type: "string" }, errors: { type: "boolean" }, search: { type: "string" }, limit: { type: "string" },
            sql: { type: "string" },
        } }));
    } catch (error) {
        throw new Error(`${error.message}\n${SUPABASE_LOGS_USAGE}`);
    }
    const { env, since, until, function: functionName, errors = false, search, limit = "100", sql } = values;
    const filtered = functionName !== undefined || errors || search !== undefined || values.limit !== undefined;
    if (!Object.hasOwn(SUPABASE_SERVICES, env) || (sql !== undefined && filtered) || !/^[1-9]\d*$/.test(limit)) throw new Error(SUPABASE_LOGS_USAGE);
    if (Number(limit) > SUPABASE_LOGS_MAX_ROWS) throw new Error(`--limit can be at most ${SUPABASE_LOGS_MAX_ROWS}; for older rows, give an earlier --until`);
    const end = until === undefined ? now : logTime(until, now);
    const start = since === undefined ? end - HOUR_MS : logTime(since, now);
    if (start >= end) throw new Error("--since must be before --until");
    if (end - start > SUPABASE_LOGS_MAX_MS) throw new Error("Supabase reads at most 24 hours of logs at a time; give a --since and an --until that are closer together");
    return { service: SUPABASE_SERVICES[env], start, end, functionName, errors, search: undoGitBashPath(search), limit: Number(limit), sql: queryText(sql) };
}

/** The rows that a ClickHouse query finds in a Supabase project's logs of that time. */
async function supabaseLogRows(service, start, end, sql) {
    const query = new URLSearchParams({ sql, iso_timestamp_start: new Date(start).toISOString(), iso_timestamp_end: new Date(end).toISOString() });
    const reply = await serviceJson(service, `/analytics/endpoints/logs?${query}`);
    // Supabase reports a query that it can't run in the reply, with status 200.
    if (reply.error) throw new Error(`Supabase could not run the query: ${typeof reply.error === "string" ? reply.error : reply.error.message}`);
    return reply.result ?? [];
}

/** The name of each Edge Function, by its id, that had a request in the 24 hours before `end`.
 * The console output in the logs has only the function's id; the requests have its path too. */
async function edgeFunctionNames(service, end) {
    const rows = await supabaseLogRows(service, end - SUPABASE_LOGS_MAX_MS, end, `select log_attributes['function_id'] as function_id, min(log_attributes['request.pathname']) as pathname
from logs where source = 'function_edge_logs' group by function_id limit 1000`);
    return new Map(rows.map((row) => [row.function_id, /^\/functions\/v1\/([^/]+)/.exec(row.pathname)?.[1] ?? row.pathname]));
}

/** One line of `supabase-logs`: time | function | level | status | message. */
function supabaseLogLine(row, functionNames) {
    const megabytes = (bytes) => `${(Number(bytes) / 1_000_000).toFixed(1)} MB`;
    let message = row.event_message.trim().replace(/\s*\n\s*/g, " ");
    if (row.event_type === "Shutdown") {
        message += `: reason ${row.reason}, cpu_time_used ${row.cpu_time_used} ms, memory_used ${megabytes(row.memory_total)} (heap ${megabytes(row.memory_heap)}, external ${megabytes(row.memory_external)})`;
    }
    return [`${row.timestamp.slice(0, 23)}Z`, functionNames.get(row.function_id) ?? row.function_id, row.level || "-", row.status || "-", message].join(" | ");
}

/** Runs `supabase-logs`. */
async function supabaseLogs(args) {
    const { service, start, end, functionName, errors, search, limit, sql } = supabaseLogsRequest(args);
    if (sql !== undefined) return json(await supabaseLogRows(service, start, end, sql));

    const conditions = ["source in ('function_edge_logs', 'function_logs')"];
    if (errors) {
        conditions.push(`(toInt32OrZero(log_attributes['response.status_code']) >= 500 or lower(log_attributes['level']) in ('error', 'fatal')
  or log_attributes['event_type'] in ('UncaughtException', 'BootFailure') or log_attributes['reason'] in ('CPUTime', 'Memory'))`);
    }
    // Not ilike, in which a % or _ of the text would match anything.
    if (search !== undefined) conditions.push(`positionCaseInsensitiveUTF8(event_message, ${clickHouseString(search)}) > 0`);
    const namesQuery = edgeFunctionNames(service, end);
    if (functionName !== undefined) {
        const functionNames = await namesQuery;
        const ids = [...functionNames].filter(([, name]) => name === functionName).map(([id]) => id);
        if (ids.length === 0) {
            throw new Error(`no request reached an Edge Function named ${functionName} in the 24 hours before ${new Date(end).toISOString()}, so its logs can't be found by name; `
                + `the functions that had requests: ${[...new Set(functionNames.values())].sort().join(", ") || "none"}`);
        }
        conditions.push(`log_attributes['function_id'] in (${ids.map(clickHouseString).join(", ")})`);
    }
    const rowsQuery = supabaseLogRows(service, start, end, `select timestamp, event_message, log_attributes['function_id'] as function_id, log_attributes['level'] as level,
  log_attributes['response.status_code'] as status, log_attributes['event_type'] as event_type, log_attributes['reason'] as reason,
  log_attributes['cpu_time_used'] as cpu_time_used, log_attributes['memory_used.total'] as memory_total,
  log_attributes['memory_used.heap'] as memory_heap, log_attributes['memory_used.external'] as memory_external
from logs where ${conditions.join("\n  and ")}
order by timestamp desc limit ${limit}`);
    const [rows, functionNames] = await Promise.all([rowsQuery, namesQuery]);
    const range = `between ${new Date(start).toISOString()} and ${new Date(end).toISOString()}`;
    if (rows.length === 0) return `no log rows ${range}`;
    const lines = rows.map((row) => supabaseLogLine(row, functionNames));
    // Before the rows, because json() cuts the end off a long text.
    if (rows.length >= limit) lines.unshift(`only the ${limit} newest rows ${range}; for older ones, give a larger --limit (at most ${SUPABASE_LOGS_MAX_ROWS}) or an earlier --until`);
    return json(lines.join("\n"));
}

// The meters that record a level every hour. Supabase adds the hours up, in GB-hours for example.
const SUPABASE_HOURLY_LEVELS = ["disk_size_provisioned", "disk_iops_provisioned", "disk_throughput_provisioned", "database_size", "storage_size"];
// What Supabase does when usage passes a quota, by its name for it.
const SUPABASE_OVERAGES = {
    billed: "billed",
    billed_in_future: "not billed yet",
    fair_use: "that feature is restricted",
    service_restriction: "projects are restricted",
};

/** The quantity in one of the usage replies. Without this check, a reply that changed shape would
 * read as nothing used. */
function supabaseQuantity(quantity, meter) {
    if (!Number.isFinite(quantity)) throw new Error(`Supabase's reply gives no quantity for ${meter}`);
    return quantity;
}

/** How much of one quota (`rate`, from the subscription) has been used from `start` to `end`. For a
 * quota that each project has, that is the use of the project that used the most. `share` is the
 * used part of the quota, or undefined when the two are in different units. */
async function supabaseQuotaUse(rate, start, end) {
    const { meter, variant, included } = rate;
    const window = [`start_at=${start}`, `end_at=${end}`, ...(variant ? [`variants=${variant}`] : [])];
    const read = async (p, parameters = []) => (await serviceJson("supabase-org", withQueryParameters(`/usage/meters/${meter}${p}`, [...window, ...parameters]))).data;
    const [{ attributes: { aggregation, summary } }, projects] = await Promise.all([
        read(""),
        included.scope === "project" ? read("/top-projects", ["page[size]=1"]) : undefined,
    ]);
    const used = supabaseQuantity(projects?.length ? projects[0].attributes.quantity : summary.quantity, meter);
    if (SUPABASE_HOURLY_LEVELS.includes(meter) && (aggregation === "sum") !== /hour/i.test(rate.unit.name)) return { rate, used };
    return { rate, used, share: used === 0 ? 0 : used / included.quantity };
}

/** Describes the Supabase organization's plan and spend cap, and each quota with what this billing
 * cycle has used of it, the fullest first. */
async function supabaseOrg() {
    const now = new Date();
    const { plan, billing_cycle: cycle, rates } = (await serviceJson("supabase-org", "/billing/subscription")).data.attributes;
    // Supabase gives a quota of nothing as no `included`. It matters where any use at all is restricted.
    const restricts = (rate) => ["service_restriction", "fair_use"].includes(rate.overage_behaviour);
    const quotas = rates
        .filter((rate) => (rate.included || restricts(rate)) && (!rate.effective_to || new Date(rate.effective_to) > now))
        .map((rate) => ({ ...rate, included: rate.included ?? { quantity: 0, scope: "organization" } }));
    if (quotas.length === 0) throw new Error("Supabase's reply gives no quotas for the organization");
    const uses = await Promise.all(quotas.map((rate) => supabaseQuotaUse(rate, cycle.start, now.toISOString())));
    // One that can't be compared comes first, so that it isn't taken for one with room to spare.
    uses.sort((a, b) => (b.share ?? Infinity) - (a.share ?? Infinity));
    // The subscription has no field for the spend cap. With the cap on, passing a quota restricts
    // the projects; with it off, Supabase bills for the extra use.
    const capped = quotas.some((rate) => rate.overage_behaviour === "service_restriction");
    const elapsed = (now - new Date(cycle.start)) / (new Date(cycle.end) - new Date(cycle.start));
    const lines = uses.map(({ rate: { display_name: name, unit, included, overage_behaviour: overage }, used, share }) => {
        const amount = (quantity) => (quantity / unit.base_units).toLocaleString("en-US", { maximumFractionDigits: 3 });
        const percent = share === undefined ? "? (used and quota are in different units)" : share === Infinity ? "over" : `${(share * 100).toFixed(1)}%`;
        return [name, amount(used), `${amount(included.quantity)} ${unit.name}${included.scope === "project" ? " per project" : ""}`, percent, SUPABASE_OVERAGES[overage] ?? overage].join(" | ");
    });
    return json([
        `plan: ${plan.name}`,
        `spend cap: ${plan.id === "free" ? "none on the free plan" : capped ? "on" : "off"}`,
        `billing cycle: ${cycle.start.slice(0, 10)} to ${cycle.end.slice(0, 10)}, ${(elapsed * 100).toFixed(0)}% elapsed`,
        "",
        "metric | used | quota | percent | past the quota",
        ...lines,
    ].join("\n"));
}

/** A GET on one of Contentful's read-only APIs (Delivery or Preview) in Bloom Library's space and
 * its master environment. */
async function contentfulPublic(host, key, p) {
    return publicJson(`https://${host}/spaces/${CONTENTFUL_SPACE}/environments/master${apiPath(p)}`, { Authorization: `Bearer ${key}` });
}

/** Describes Bloom Library's content types, or the one named: each field's id, name, type, whether
 * it is required, its validations, and the help text that editors see beside it. The help text is
 * only in the Content Management API, in the content type's editor interface. */
async function contentfulModel(only) {
    const env = "/environments/master";
    const types = (await serviceJson("contentful", `${env}/content_types?limit=1000`)).items
        .filter((t) => only === undefined || t.sys.id === only);
    if (!types.length) throw new Error(`Bloom Library's Contentful space has no content type ${only}`);
    const lines = [];
    for (const t of types) {
        const editor = await serviceJson("contentful", `${env}/content_types/${t.sys.id}/editor_interface`);
        const help = Object.fromEntries((editor.controls ?? []).map((c) => [c.fieldId, c.settings?.helpText]));
        lines.push(`${t.sys.id} | ${t.name}${t.sys.publishedVersion ? "" : " | not published"}${t.description ? ` | ${t.description}` : ""}`);
        for (const f of t.fields) {
            const type = f.type === "Array" ? `Array of ${f.items.linkType ?? f.items.type}` : f.type === "Link" ? `Link to ${f.linkType}` : f.type;
            const flags = [type, f.required && "required", f.localized && "localized", f.disabled && "hidden from editors", f.omitted && "left out of the Delivery API"].filter(Boolean);
            const validations = [...(f.validations ?? []), ...(f.items?.validations ?? [])];
            lines.push(`  ${f.id} "${f.name}" (${flags.join(", ")})${help[f.id] ? `: ${help[f.id]}` : ""}`);
            if (validations.length) lines.push(`    validations: ${JSON.stringify(validations)}`);
        }
    }
    return json(lines.join("\n"));
}
