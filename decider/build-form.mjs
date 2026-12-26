// Builds a decider's page from its JSON (see SKILL.md) and form.html, for one of three places:
//
//   "chat"    shown inline in an Orca chat: paged, with the reminder; Send copies the answers block.
//   "served"  a browser page whose server sets window.DECIDER_ENDPOINT: stacked; Send posts there.
//   "static"  a published page with nowhere to send: stacked; Copy answers is the way back.
//
//   node build-form.mjs <form.json> <page.html> [--chat]     (static unless --chat)
//
// The page is one self-contained file: the text of decider-format.mjs and decider-view.mjs goes
// into its script, with their import line and `export` keywords removed. The page of a mini-decider
// (mini.html) is built the same way, with mini-view.mjs's text as well.
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { isMain } from "../is-main.mjs";
import { deciderOr, miniOr } from "./decider-format.mjs";
import { DECIDER_CSS, withoutTags } from "./decider-view.mjs";
// The same version that form.html loads, so that both read Markdown alike.
import { lexer, walkTokens } from "./vendor/marked.esm.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MODES = ["chat", "served", "static"];

/**
 * The decider as it is kept (decider-format.mjs's deciderOr), with an `id` (the form's own, or 8
 * random hex characters) and a `date` (the form's own, or today as YYYY-MM-DD). Throws an Error
 * whose message is the refusal when the form is not well formed. `chat: true` requires the
 * reminder, and its id always ends in 8 random hex characters: a watcher picks a form's answers
 * off the clipboard by that id, so no two forms shown in chats may share one.
 */
export function prepare(form, { chat = false } = {}) {
  const decider = deciderOr(form, { chat });
  if (typeof decider === "string") throw new Error(decider);
  const random = randomBytes(4).toString("hex");
  const id = chat ? (decider.id ? `${decider.id}-${random}` : random) : decider.id || random;
  return { ...decider, id, date: decider.date || new Date().toLocaleDateString("en-CA") };
}

/** The mini-deciders in `lines` (decider-format.mjs's miniOr), each with an `id` of its own. Throws the refusal. */
export function prepareMini(lines) {
  const questions = miniOr(lines);
  if (typeof questions === "string") throw new Error(questions);
  return questions.map(q => ({ id: "mini-" + randomBytes(4).toString("hex"), ...q }));
}

const IMAGE_TYPES = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".svg": "image/svg+xml" };
/** The most that a chat page may weigh: Orca shows nothing larger. */
export const CHAT_PAGE_LIMIT = 512 * 1024;

/**
 * `markdown` with each picture, ![alt](src), replaced by what `replace(whole, alt, src)` returns.
 * Picture syntax inside code (a fenced or indented code block, or a code span) is an example to
 * show, so it stays as it is. Which addresses are pictures is decided by the lexer of marked, the
 * library that the page renders Markdown with, run on the text that the page gives it
 * (decider-view.mjs's withoutTags), so this agrees with what the page will draw. A picture is
 * matched by its address, because marked changes the rest of its text in a table or a list. So
 * picture syntax inside code that names the same address as a real picture is replaced too: the
 * file exists, since the picture names it, and a real picture is never left out. Alt text holds no
 * "[" unless a backslash escapes it, so that a "![" shown as code cannot swallow the picture after it.
 */
export function eachPicture(markdown, replace) {
  const real = new Set();
  walkTokens(lexer(withoutTags(markdown)), token => { if (token.type === "image") real.add(token.href); });
  // marked's address has its backslash escapes removed, as in shots\_before.png.
  const isReal = src => real.has(src) || real.has(src.replace(/\\([!-/:-@[-`{-~])/g, "$1"));
  return markdown.replace(/!\[((?:\\.|[^[\]\\])*)\]\(([^)\s]+)\)/g, (whole, alt, src) => isReal(src) ? replace(whole, alt, src) : whole);
}

/**
 * The form with the files that it names read in, from paths relative to `dir` (the folder of its
 * JSON): each Markdown picture, ![alt](shot.png), becomes a `data:` URL, and an option's `html`
 * that is a path to an .html file becomes that file's text. Addresses that are already `data:` or
 * http(s) stay as they are. Throws an Error that names the question and the file it cannot read.
 */
export function readFiles(form, dir) {
  if (!form || typeof form !== "object") return form;
  const read = (file, where) => {
    const full = path.resolve(dir, file);
    try { return fs.readFileSync(full); }
    catch { throw new Error(`${where} names ${file}, and there is no such file at ${full}`); }
  };
  const pictures = (markdown, where) => typeof markdown !== "string" ? markdown
    : eachPicture(markdown, (whole, alt, src) => {
      if (/^(data:|https?:)/i.test(src)) return whole;
      const type = IMAGE_TYPES[path.extname(src).toLowerCase()];
      if (!type) throw new Error(`${where} has a picture, ${src}, that is not PNG, JPEG, WebP, GIF or SVG`);
      return `![${alt}](data:${type};base64,${read(src, where).toString("base64")})`;
    });
  const question = (q, at) => {
    if (!q || typeof q !== "object") return q;
    const out = {
      ...q,
      context: pictures(q.context, at),
      leaveAsIsRecommended: pictures(q.leaveAsIsRecommended, at),
      options: Array.isArray(q.options) ? q.options.map((o, k) => {
        if (!o || typeof o !== "object") return o;
        const where = `${at}, option ${k + 1}`;
        const html = typeof o.html === "string" && !o.html.includes("<") && /\.html?$/i.test(o.html.trim()) ? read(o.html.trim(), where).toString("utf8") : o.html;
        return { ...o, why: pictures(o.why, where), ...(html !== undefined ? { html } : {}) };
      }) : q.options,
    };
    // A field that the form did not have stays out of it.
    for (const key of ["context", "leaveAsIsRecommended", "options"]) if (out[key] === undefined) delete out[key];
    return out;
  };
  // A form may be one question by itself (decider-format.mjs's deciderOr takes that shape too).
  if (form.questions === undefined) return question(form, "the question");
  const out = { ...form, context: pictures(form.context, "the form's context") };
  if (Array.isArray(form.questions)) out.questions = form.questions.map((q, n) => question(q, `question ${n + 1}`));
  if (out.context === undefined) delete out.context;
  return out;
}

/**
 * Throws when a chat page is too big for Orca to show, naming the pictures and option HTML that
 * weigh the most, so that the agent can shrink them.
 */
export function checkChatSize(page, decider) {
  const size = Buffer.byteLength(page);
  if (size < CHAT_PAGE_LIMIT) return;
  const parts = [];
  const pictures = (markdown, where) => { for (const m of String(markdown ?? "").matchAll(/!\[[^\]]*\]\((data:[^)]+)\)/g)) parts.push([m[1].length, `a picture in ${where}`]); };
  pictures(decider.context, "the form's context");
  decider.questions.forEach((q, n) => {
    pictures(q.context, `question ${n + 1}`);
    q.options.forEach((o, k) => {
      pictures(o.why, `question ${n + 1}, option ${k + 1}`);
      if (o.html) parts.push([o.html.length, `the html of question ${n + 1}, option ${k + 1}`]);
    });
  });
  const biggest = parts.sort((a, b) => b[0] - a[0]).slice(0, 5).map(([bytes, what]) => `${what} (${Math.round(bytes / 1024)} KB)`);
  throw new Error(`the chat page would be ${Math.round(size / 1024)} KB, and Orca shows a page only under ${CHAT_PAGE_LIMIT / 1024} KB. ` +
    (biggest.length ? `The biggest parts: ${biggest.join(", ")}. Make the pictures smaller (narrower, or JPEG or WebP), or split the form.` : "Split the form."));
}

/** The text of a module of this folder as plain script: no import lines, no `export` keywords. */
const scriptOf = file => fs.readFileSync(path.join(HERE, file), "utf8").replace(/^import .*$/gm, "").replace(/^export (?=(const|function|async function) )/gm, "");

/** JSON that is safe inside a <script> element: every "<" is escaped as a JSON unicode escape. */
export const scriptJson = value => JSON.stringify(value).replace(/</g, "\\u003c");

/**
 * The page's HTML for a prepared decider. `mode` is "chat" (shown inline in an Orca chat),
 * "served" (a browser page whose server sets window.DECIDER_ENDPOINT) or "static" (a published
 * page with nowhere to send). `watcher` matters in a chat only: whether a process is listening for
 * the answers on the clipboard.
 */
export function buildPage(decider, { mode, watcher = false } = {}) {
  if (!MODES.includes(mode)) throw new Error(`buildPage: mode is one of ${MODES.join(", ")}, not ${JSON.stringify(mode)}`);
  const code = scriptOf("decider-format.mjs") + "\n" + scriptOf("decider-view.mjs");
  if (/<\/script|<!--/i.test(code + DECIDER_CSS)) throw new Error("decider-format.mjs or decider-view.mjs holds text that would end the page's script or style");
  const fill = {
    MODE: mode,
    DECIDER_CSS,
    FORM: scriptJson(decider),
    PAGE: scriptJson({ watcher: !!watcher }),
    DECIDER_CODE: code,
  };
  return fs.readFileSync(path.join(HERE, "form.html"), "utf8")
    // Each /*if <modes>*/ … /*end*/ block of the page's script is kept only for the modes it names.
    .replace(/\/\*if ([a-z ]+)\*\/\n?([\s\S]*?)\/\*end\*\/\n?/g, (_, modes, body) => (modes.split(" ").includes(mode) ? body : ""))
    .replace(/\/\*(MODE|DECIDER_CSS|FORM|PAGE|DECIDER_CODE)\*\//g, (_, key) => fill[key]);
}

/** The page's HTML for one mini-decider from prepareMini, shown inline in an Orca chat. */
export function buildMiniPage(mini) {
  const fill = {
    FORM: scriptJson(mini),
    CODE: ["decider-format.mjs", "decider-view.mjs", "mini-view.mjs"].map(scriptOf).join("\n"),
  };
  return fs.readFileSync(path.join(HERE, "mini.html"), "utf8").replace(/\/\*(FORM|CODE)\*\//g, (_, key) => fill[key]);
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  const chat = args.includes("--chat");
  const [input, output] = args.filter(a => a !== "--chat");
  if (!input || !output) {
    console.error("usage: node build-form.mjs <form.json> <page.html> [--chat]");
    process.exit(2);
  }
  try {
    const decider = prepare(readFiles(JSON.parse(fs.readFileSync(input, "utf8")), path.dirname(path.resolve(input))), { chat });
    const page = buildPage(decider, { mode: chat ? "chat" : "static" });
    if (chat) checkChatSize(page, decider);
    fs.writeFileSync(output, page);
    console.log(`wrote ${output}`);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
