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
    PAGE: scriptJson({ mode, watcher: !!watcher }),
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
    const decider = prepare(JSON.parse(fs.readFileSync(input, "utf8")), { chat });
    fs.writeFileSync(output, buildPage(decider, { mode: chat ? "chat" : "static" }));
    console.log(`wrote ${output}`);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
