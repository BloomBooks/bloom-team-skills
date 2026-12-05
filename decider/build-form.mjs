// Builds a decider's page from its JSON (see SKILL.md) and form.html, for one of three places:
//
//   "chat"    shown inline in an Orca chat: paged, with the reminder; Send copies the answers block.
//   "served"  a browser page whose server sets window.DECIDER_ENDPOINT: stacked; Send posts there.
//   "static"  a published page with nowhere to send: stacked; Copy answers is the way back.
//
//   node build-form.mjs <form.json> <page.html> [--chat]     (static unless --chat)
//
// The page is one self-contained file: the text of decider-format.mjs and decider-view.mjs goes
// into its script, with their import line and `export` keywords removed.
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { isMain } from "../is-main.mjs";
import { deciderOr } from "./decider-format.mjs";
import { DECIDER_CSS } from "./decider-view.mjs";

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

const IMAGE_TYPES = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".svg": "image/svg+xml" };
/** The most that a chat page may weigh: Orca shows nothing larger. */
export const CHAT_PAGE_LIMIT = 512 * 1024;

/**
 * `markdown` with each picture, ![alt](src), replaced by what `replace(whole, alt, src)` returns.
 * Picture syntax inside a fenced code block, an indented code block or a code span is an example to
 * show, so it stays as it is. As in CommonMark: a fence closes only at a line of the same character, at least as long as
 * the one that opened it, with nothing after it but spaces, and an unclosed fence runs to the end; a
 * code span closes only at a run of as many backticks, within its paragraph; a backslash makes the
 * character after it plain text; and a picture that starts before a code span takes the span into
 * its alt text.
 */
export function eachPicture(markdown, replace) {
  const PICTURE = /!\[([^\]]*)\]\(([^)\s]+)\)/y;
  const inline = text => {
    let out = "";
    for (let i = 0; i < text.length;) {
      if (text[i] === "\\") { out += text.slice(i, i + 2); i += 2; continue; }
      PICTURE.lastIndex = i;
      const picture = text[i] === "!" && PICTURE.exec(text);
      if (picture) { out += replace(picture[0], picture[1], picture[2]); i += picture[0].length; continue; }
      if (text[i] === "`") {
        const run = /^`+/.exec(text.slice(i))[0];
        const paragraphEnd = text.slice(i).search(/\n[ \t]*\n/);
        const rest = text.slice(i + run.length, paragraphEnd < 0 ? undefined : i + paragraphEnd);
        const close = new RegExp(`(?<!\`)${run}(?!\`)`).exec(rest);
        const end = i + run.length + (close ? close.index + run.length : 0);
        out += text.slice(i, end);
        i = end;
        continue;
      }
      out += text[i++];
    }
    return out;
  };
  const lines = markdown.split(/(?<=\n)/);
  const blank = line => /^[ \t]*\r?\n?$/.test(line);
  const indented = line => /^( {4}|\t)/.test(line) && !blank(line);
  const listItem = line => /^ {0,3}([-*+]|\d{1,9}[.)])[ \t]/.test(line);
  let out = "", prose = "";
  for (let n = 0; n < lines.length; n++) {
    // An indented code block: lines indented four spaces or a tab, after a blank line (or at the
    // start) that does not follow a list item or its indented text, where indenting continues the item.
    if (indented(lines[n]) && (n === 0 || blank(lines[n - 1]))) {
      let before = n - 1;
      while (before >= 0 && blank(lines[before])) before--;
      if (before < 0 || (!listItem(lines[before]) && !indented(lines[before]))) {
        out += inline(prose);
        prose = "";
        while (n < lines.length && (indented(lines[n]) || (blank(lines[n]) && lines.slice(n).some(indented)))) out += lines[n++];
        n--;
        continue;
      }
    }
    // A fence may be indented any amount, so that one inside a list item counts.
    const open = /^[ \t]*(`{3,}|~{3,})/.exec(lines[n]);
    if (!open || (open[1][0] === "`" && lines[n].slice(open[0].length).includes("`"))) { prose += lines[n]; continue; }
    out += inline(prose) + lines[n];
    prose = "";
    const closing = new RegExp(`^[ \\t]*${open[1][0] === "`" ? "`" : "~"}{${open[1].length},}[ \\t]*\\r?\\n?$`);
    while (++n < lines.length) { out += lines[n]; if (closing.test(lines[n])) break; }
  }
  return out + inline(prose);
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
const scriptJson = value => JSON.stringify(value).replace(/</g, "\\u003c");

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
