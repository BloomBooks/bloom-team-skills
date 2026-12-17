// Lists the strings of a BloomDesktop release that have no translation, not even an unapproved
// suggestion, on Crowdin:
//
//   node find-gaps.mjs <BloomDesktop checkout> <ref, such as origin/Version6.5> <output folder> [language ids]
//
// The languages default to fr es-ES id pt-PT. It only reads, through the bloom-services tool server.
// It writes, for each language, todo-<language>.json (the strings to translate) and
// existing-<language>.tsv (id, English, current translation: the terminology to match), and
// not-on-crowdin.json (strings of the release that Crowdin cannot offer to translators).

import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { configure, sourceCommands, splitBody } from "../bloom-services/sources.mjs";

const [repo, ref, out, ...chosen] = process.argv.slice(2);
if (!out) {
    console.error("usage: node find-gaps.mjs <BloomDesktop checkout> <ref> <output folder> [language ids]");
    process.exit(1);
}
const languages = chosen.length ? chosen : ["fr", "es-ES", "id", "pt-PT"];
const project = "/projects/261564";
configure();

/** One GET, retried; null when the tool server cut the reply short because it was too long. */
async function get(path) {
    for (let attempt = 0; ; attempt++) {
        try {
            const [args, body] = splitBody("crowdin", [path]);
            const reply = await sourceCommands.crowdin(args, body);
            const text = typeof reply === "string" ? reply : JSON.stringify(reply);
            return /cut at \d+ characters/.test(text.slice(-100)) ? null : JSON.parse(text);
        } catch (error) {
            if (attempt === 3) throw error;
            await new Promise((resolve) => setTimeout(resolve, 3000));
        }
    }
}

/** The items from offset, asking for them in halves when the reply is too long. */
async function getPage(path, offset, limit) {
    const reply = await get(`${path}${path.includes("?") ? "&" : "?"}limit=${limit}&offset=${offset}`);
    if (reply) return reply.data.map((item) => item.data);
    if (limit === 1) throw new Error(`One item is too long to read: ${path} at ${offset}`);
    const half = Math.floor(limit / 2);
    return [
        ...(await getPage(path, offset, half)),
        ...(await getPage(path, offset + half, limit - half)),
    ];
}

/** Every item of a listing, eight pages at a time. */
async function getAll(path) {
    const limit = 32;
    const items = [];
    for (let offset = 0; ; offset += limit * 8) {
        const pages = await Promise.all(
            [...Array(8).keys()].map((i) => getPage(path, offset + i * limit, limit)),
        );
        items.push(...pages.flat());
        if (pages.at(-1).length < limit) return items;
    }
}

const decode = (text) =>
    text
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&apos;|&#39;/g, "'")
        .replace(/&amp;/g, "&");

/** The strings that the release's English file offers to translators, by id. */
function readEnglish(path) {
    const xlf = execFileSync("git", ["-C", repo, "show", `${ref}:${path}`], { encoding: "utf8", maxBuffer: 1e9 });
    const strings = new Map();
    // Bloom keeps strings that are not ready for translators inside XML comments.
    for (const [, attributes, content] of xlf
        .replace(/<!--[\s\S]*?-->/g, "")
        .matchAll(/<trans-unit\b([^>]*)>([\s\S]*?)<\/trans-unit>/g)) {
        const notes = [...content.matchAll(/<note[^>]*>([\s\S]*?)<\/note>/g)].map((note) => decode(note[1]));
        if (/translate="no"/.test(attributes) || notes.some((note) => /obsolete/i.test(note))) continue;
        strings.set(decode(/\bid="([^"]*)"/.exec(attributes)[1]), {
            en: decode(/<source[^>]*>([\s\S]*?)<\/source>/.exec(content)[1]),
            notes: notes.filter((note) => !note.startsWith("ID:")),
        });
    }
    return strings;
}

mkdirSync(out, { recursive: true });
const todo = Object.fromEntries(languages.map((language) => [language, []]));
const existing = Object.fromEntries(languages.map((language) => [language, []]));
const notOnCrowdin = [];
let total = 0;
const files = (await getAll(`${project}/files`)).filter((file) => file.path.startsWith("/master/DistFiles/"));
for (const file of files) {
    const path = file.path.replace("/master/", "");
    const english = readEnglish(path);
    total += english.size;
    const onCrowdin = await getAll(`${project}/strings?fileId=${file.id}`);
    const byId = new Map(onCrowdin.map((string) => [decode(string.identifier), string]));
    for (const [id, { en }] of english) {
        const string = byId.get(id);
        if (!string || string.isHidden)
            notOnCrowdin.push({ path, id, en, why: string ? "hidden on Crowdin" : "absent" });
    }
    for (const language of languages) {
        const translations = new Map();
        for (const translation of await getAll(
            `${project}/languages/${language}/translations?fileId=${file.id}`,
        ))
            if (!translations.has(translation.stringId)) translations.set(translation.stringId, translation.text);
        for (const string of onCrowdin)
            if (translations.has(string.id))
                existing[language].push(
                    [string.identifier, string.text, translations.get(string.id)]
                        .map((cell) => String(cell).replace(/\s*\n\s*/g, "\\n"))
                        .join("\t"),
                );
        for (const [id, { en, notes }] of english) {
            const string = byId.get(id);
            if (string && !string.isHidden && !translations.has(string.id))
                todo[language].push({ sid: string.id, fileId: file.id, id, en, notes });
        }
    }
}

const lines = (items) => `[\n${items.map((item) => JSON.stringify(item)).join(",\n")}\n]\n`;
console.log(`${ref}: ${total} strings for translators; ${notOnCrowdin.length} of them not on Crowdin or hidden there`);
writeFileSync(`${out}/not-on-crowdin.json`, lines(notOnCrowdin));
const fileIds = new Set(files.map((file) => file.id));
for (const language of languages) {
    writeFileSync(`${out}/todo-${language}.json`, lines(todo[language]));
    writeFileSync(`${out}/existing-${language}.tsv`, existing[language].join("\n"));
    const progress = (await getAll(`${project}/languages/${language}/progress`)).filter((file) => fileIds.has(file.fileId));
    const sum = (field) => progress.reduce((count, file) => count + file.phrases[field], 0);
    console.log(
        `${language}: ${todo[language].length} without a suggestion; on Crowdin, ${sum("approved")} of ${sum("total")} approved`,
    );
}
