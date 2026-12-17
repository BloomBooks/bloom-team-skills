// Uploads drafted translations to Crowdin as unapproved suggestions by SILCrowdinBot:
//
//   BOT_TOKEN=... node upload-suggestions.mjs <language id> <drafts.json> [--upload]
//
// The drafts are an object keyed by Crowdin string id:
//
//   { "90725": { "t": "translation", "alt": "second suggestion", "c": "how the two differ" } }
//
// "alt" and "c" are optional; "c" becomes a comment on the string in that language. Without --upload
// it changes nothing and prints what it would do. It skips a suggestion or comment that is already
// there, so it is safe to run again after a failure.

import { readFileSync } from "node:fs";

const [language, draftsPath, flag] = process.argv.slice(2);
const token = process.env.BOT_TOKEN;
if (!draftsPath || !token) {
    console.error("usage: BOT_TOKEN=... node upload-suggestions.mjs <language id> <drafts.json> [--upload]");
    process.exit(1);
}
const uploading = flag === "--upload";
const project = "/projects/261564";
const aiTag = "[AI-generated message to translators]";

/** One call to Crowdin, retried when Crowdin is busy; returns the reply's data. */
async function call(method, path, body) {
    for (let attempt = 0; ; attempt++) {
        const reply = await fetch(`https://api.crowdin.com/api/v2${path}`, {
            method,
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
            body: body && JSON.stringify(body),
        });
        if (reply.ok) return reply.status === 204 ? undefined : (await reply.json()).data;
        if ((reply.status !== 429 && reply.status < 500) || attempt === 4)
            throw new Error(`${method} ${path}: ${reply.status} ${await reply.text()}`);
        await new Promise((resolve) => setTimeout(resolve, 2000 * (attempt + 1)));
    }
}

const items = (data) => data.map((item) => item.data);

/**
 * The translation as Crowdin stores it. Crowdin trims a string and keeps XML entities as literal
 * text, so a character is written as an entity wherever the source string writes it as one.
 */
function asStored(translation, source) {
    let text = translation.trim();
    if (source.includes("&amp;")) text = text.replace(/&(?!amp;)/g, "&amp;");
    if (source.includes("&lt;")) text = text.replace(/<(?!\/?[gx][\s>/])/g, "&lt;");
    if (source.includes("&gt;")) text = source.includes("<") ? text : text.replace(/>/g, "&gt;");
    return text;
}

/** The placeholders, tags and entities of a text, for comparing a translation with its source. */
const markup = (text) =>
    (text.match(/\{\w*\}|%\d|<[^>]+>|\]\([^)]+\)|\*\*|&\w+;/g) ?? []).sort().join(" ");

const me = await call("GET", "/user");
if (me.username !== "SILCrowdinBot") throw new Error(`This token belongs to ${me.username}, not SILCrowdinBot`);

const drafts = Object.entries(JSON.parse(readFileSync(draftsPath, "utf8")));
const count = { suggestions: 0, comments: 0, alreadyThere: 0, hidden: 0, failed: 0 };

/** Uploads what one string still lacks. */
async function uploadOne([id, draft]) {
    const string = await call("GET", `${project}/strings/${id}`);
    if (string.isHidden) return void count.hidden++;
    const present = items(
        await call("GET", `${project}/translations?stringId=${id}&languageId=${language}&limit=500`),
    ).map((translation) => translation.text);
    for (const draftText of [draft.t, draft.alt].filter(Boolean)) {
        const text = asStored(draftText, string.text);
        if (present.includes(text)) {
            count.alreadyThere++;
            continue;
        }
        if (markup(text) !== markup(string.text))
            console.log(`markup differs: ${id} ${string.identifier}\n  ${string.text}\n  ${text}`);
        if (uploading)
            await call("POST", `${project}/translations`, { stringId: Number(id), languageId: language, text });
        count.suggestions++;
    }
    if (draft.alt && draft.c) {
        const text = `${aiTag}\n\nThere are two suggestions here: "${draft.t.trim()}" and "${draft.alt.trim()}". ${draft.c}`;
        const comments = items(await call("GET", `${project}/comments?stringId=${id}&limit=500`));
        if (comments.some((comment) => comment.languageId === language && comment.text === text)) return;
        if (uploading)
            await call("POST", `${project}/comments`, {
                stringId: Number(id),
                targetLanguageId: language,
                type: "comment",
                text,
            });
        count.comments++;
    }
}

const queue = [...drafts];
await Promise.all(
    [...Array(8)].map(async () => {
        for (let draft = queue.shift(); draft; draft = queue.shift()) {
            try {
                await uploadOne(draft);
            } catch (error) {
                count.failed++;
                console.error(`FAILED ${draft[0]}: ${error.message}`);
            }
        }
    }),
);
console.log(`${uploading ? "uploaded" : "would upload"} ${language}:`, JSON.stringify(count));
if (count.failed) process.exitCode = 1;
