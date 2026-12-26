// The drawing of a decider's questions: the reminder, each question with its options and their
// meters, the numbered buttons and Back/Next when paged, and the Send and Copy answers row. The
// decider's page (form.html, filled by build-form.mjs) and the Greenhouse's React app both draw
// with it.
//
// Everything that is a decision (which buttons exist, which one is lit, where Next goes, what is
// locked) is a pure function of the decider, its state and the options, so Node tests it without a
// DOM. mountDecider is the one part that needs a browser.
//
// build-form.mjs puts this file's text into the page after decider-format.mjs's, with the import
// line and the `export` keywords removed, so this file has only that import line and plain
// `export const` / `export function` declarations, and no top-level name that decider-format.mjs
// also declares.
import { isAnswered, answersBlock } from "./decider-format.mjs";

/**
 * @typedef {import("./decider-format.mjs").Decider} Decider
 * @typedef {import("./decider-format.mjs").Answer} Answer
 *
 * @typedef {object} ViewOptions
 * @property {boolean} [paged] One question at a time with numbered buttons and Back/Next (a chat),
 *   or all questions stacked (a browser page, the Greenhouse).
 * @property {boolean} [reminder] Draw the reminder when the decider has one.
 * @property {(markdown: string) => string} [markdown] Markdown to HTML, such as marked's `parse`.
 *   Whatever it returns, the view keeps the agent's own HTML out and opens every link in a new tab.
 * @property {boolean} [discuss] Offer "Discuss this first".
 * @property {boolean} [other] Offer "Other", with a box for the person's own words.
 * @property {string} [wordsPrompt] The prompt in the box for the person's own words under "Other".
 * @property {(question: import("./decider-format.mjs").DeciderQuestion, n: number, count: number) => string} [questionHead]
 *   HTML drawn in place of question `n`'s heading and context, for a host that draws them its own
 *   way. The view draws it as it is, so the host escapes what it puts in it (escapeHtml, markdownWith).
 * @property {boolean} [notes] A notes box under each question.
 * @property {boolean} [leaveAsIs] Offer "Leave as is" on a question that has `leaveAsIs`.
 * @property {(block: string, answers: Answer[]) => Promise<string | void>} [send] Sends the
 *   answers block. It resolves to a line shown under the buttons, or rejects with an Error whose
 *   message is shown. With none, no Send button is drawn.
 * @property {string} [sentLabel] What the Send button reads once the send succeeded.
 * @property {boolean | "after"} [copy] Draw a "Copy answers" button: `true` always, `"after"` only
 *   once the send succeeded, for copying the answers block again.
 * @property {(answers: Answer[]) => void} [onChange]
 * @property {boolean} [suspended] Draw no option as chosen, while keeping the picks.
 * @property {Answer[]} [answers] The answers to start with, in place of startAnswers.
 * @property {string} [uid] Makes the radios' names and the ids unique on the page.
 *
 * @typedef {object} ViewState
 * @property {Answer[]} answers One per question.
 * @property {number} at The current question, when paged.
 * @property {"idle" | "sending" | "sent" | "failed"} send
 * @property {string} line What the send resolved to, or the message of its error.
 * @property {"idle" | "copied" | "refused"} copy
 * @property {boolean} locked Set by the host with setLocked.
 * @property {boolean} suspended
 */

/** @type {ViewOptions} */
export const VIEW_DEFAULTS = { paged: false, reminder: true, discuss: true, other: true, wordsPrompt: "What you want done, in your own words", notes: true, leaveAsIs: true, copy: false, sentLabel: "✓ Sent", uid: "decider" };

export const escapeHtml = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** Plain text with its `code` spans drawn as code, for a question or an option's label. */
const inlineCode = s => escapeHtml(s).replace(/`([^`]+)`/g, "<code>$1</code>");

/** How big a change of `lines` lines is, in five steps: under 10, under 50, under 200, under 500, and more. No lines is no step. */
export const sizeOf = lines => (lines <= 0 ? 0 : lines < 10 ? 1 : lines < 50 ? 2 : lines < 200 ? 3 : lines < 500 ? 4 : 5);
const RISK_STEPS = { low: 1, medium: 2, high: 3 };
/** The color level of a code size, on risk's scale, so that both meters speak one color language: sizes 1-2 low, 3 medium, 4-5 high. */
export const codeLevel = size => (size <= 2 ? "low" : size === 3 ? "medium" : "high");

/**
 * Markdown to HTML with no renderer at hand: paragraphs, `code` spans, **bold**,
 * [links](https://…), whose label may hold code and bold, and ![pictures](data:image/…).
 * Everything else stays as escaped text.
 */
export function basicMarkdown(markdown) {
  // Code spans and bold, in text that holds no link.
  const plain = text => text.split(/(`[^`]+`)/).map((part, n) => n % 2
    ? "<code>" + escapeHtml(part.slice(1, -1)) + "</code>"
    : escapeHtml(part).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")).join("");
  // A paragraph is cut at its pictures, links and code spans, whichever starts first, so that a
  // link whose label is code is a link, and link syntax inside a code span stays code.
  const IMAGE = /^!\[([^\]]*)\]\(([^)\s]+)\)$/, LINK = /^\[([^\]]+)\]\(([^)\s]+)\)$/;
  return String(markdown ?? "").split(/\n\s*\n/).filter(p => p.trim()).map(p =>
    "<p>" + p.trim().split(/(!\[[^\]]*\]\([^)\s]+\)|\[[^\]]+\]\([^)\s]+\)|`[^`]+`)/).map(part => {
      const image = IMAGE.exec(part);
      if (image) return `<img src="${escapeHtml(image[2])}" alt="${escapeHtml(image[1])}">`;
      const link = LINK.exec(part);
      return link ? `<a href="${escapeHtml(link[2])}">${plain(link[1])}</a>` : plain(part);
    }).join("") + "</p>").join("");
}

/** A picture's address that a decider draws: one read into the form, or https. */
const IMAGE_SOURCE = /^(data:image\/(png|jpeg|webp|gif|svg\+xml);base64,|https:)/i;

// A character that stands in for "<" while a renderer runs, so that no tag the agent wrote reaches
// the renderer, and that becomes "&lt;" in what it returns.
const LT = "\uE000";

/**
 * The Markdown that markdownWith hands to its renderer: an autolink, <https://\u2026>, becomes the bare
 * address, which Markdown links by itself, and every other "<" becomes LT. build-form.mjs reads
 * pictures from this same text, so that it finds the pictures that the page will draw.
 */
export const withoutTags = markdown => String(markdown ?? "").replace(/<(https?:\/\/[^\s<>]+)>/g, "$1").replace(/</g, LT);

/**
 * A safe Markdown renderer made from `render`: the agent's own HTML is shown as text, every link
 * opens in a new tab, a link that is not http, https or mailto loses its address, and a picture
 * whose address is not a `data:` image or https is left out.
 * @param {(markdown: string) => string} [render] Defaults to basicMarkdown.
 */
export function markdownWith(render = basicMarkdown) {
  return markdown => String(render(withoutTags(markdown)) ?? "")
    .replace(/<a\s([^>]*)>/gi, (_, attrs) => {
      const kept = attrs.replace(/\s*\b(target|rel)="[^"]*"/gi, "").replace(/\bhref="([^"]*)"/i, (href, url) => (/^(https?:|mailto:)/i.test(url) ? href : ""));
      return `<${["a", kept.trim(), 'target="_blank"', 'rel="noreferrer"'].filter(Boolean).join(" ")}>`;
    })
    .replace(/<img\s[^>]*>/gi, tag => {
      const src = /\bsrc="([^"]*)"/i.exec(tag), alt = /\balt="([^"]*)"/i.exec(tag);
      return src && IMAGE_SOURCE.test(src[1]) ? `<img src="${src[1]}" alt="${alt ? alt[1] : ""}">` : "";
    })
    .split(LT).join("&lt;");
}

/**
 * The script that every option's HTML gets, first in its document. It reports the document's
 * height, and a click anywhere in it, to the form, and takes the theme's tokens that the form
 * sends it. The frame is sandboxed with scripts and no origin of its own, so its HTML cannot reach
 * the form, the page's clipboard answers or the page around the form.
 *
 * The document never shows a scrollbar: a scrollbar that came and went as the frame's height
 * changed would rewrap the text, change the height back, and keep the frame resizing for ever.
 * A height is reported only when it differs from the last one reported.
 */
const FRAME_SCRIPT = "<script>(()=>{" +
  "document.documentElement.style.overflow='hidden';" +
  "const tell=m=>parent.postMessage(Object.assign({deciderFrame:true},m),'*');" +
  "let last=0;const height=()=>{const h=Math.ceil(document.documentElement.getBoundingClientRect().height);if(h!==last){last=h;tell({height:h})}};" +
  "addEventListener('message',e=>{const t=e.source===parent&&e.data&&e.data.deciderTheme;if(!t)return;" +
  "const r=document.documentElement;for(const k in t.tokens)r.style.setProperty(k,t.tokens[k]);if(t.scheme)r.style.colorScheme=t.scheme;height()});" +
  "addEventListener('click',()=>tell({click:true}),true);" +
  "addEventListener('load',height);new ResizeObserver(height).observe(document.documentElement)" +
  "})()<\/script>";

/** The theme tokens that the form passes on to an option's HTML: Orca's, as a chat page has them. */
export const FRAME_TOKENS = ["background", "foreground", "card", "card-foreground", "popover", "popover-foreground", "primary", "primary-foreground",
  "secondary", "secondary-foreground", "muted", "muted-foreground", "accent", "accent-foreground", "destructive", "destructive-foreground",
  "border", "input", "ring", "radius", "font-sans", "font-mono", "chart-1", "chart-2", "chart-3", "chart-4", "chart-5"].map(t => "--" + t);

/** An option's own HTML, as a complete document with FRAME_SCRIPT first: after <head>, after the doctype, or at the start. */
export function frameDocument(html) {
  const at = /<head(\s[^>]*)?>/i.exec(html) || /<!doctype[^>]*>/i.exec(html);
  return at ? html.slice(0, at.index + at[0].length) + FRAME_SCRIPT + html.slice(at.index + at[0].length) : FRAME_SCRIPT + html;
}

/** The answers a new form starts with: no pick on any question. */
export function startAnswers(decider) {
  return decider.questions.map(() => ({ pick: null, words: "", notes: "", comment: false }));
}

/** @returns {ViewState} */
export function startState(decider, options = {}) {
  return {
    answers: options.answers ? options.answers.map(a => ({ ...a })) : startAnswers(decider),
    at: 0, send: "idle", line: "", copy: "idle", locked: false, suspended: !!options.suspended,
  };
}

/** Whether every pick, text box and checkbox is locked: while a send runs, after it succeeded, or when the host says so. */
export const isLocked = state => state.locked || state.send === "sending" || state.send === "sent";

/**
 * Which buttons exist and how each is drawn. Paged, Next is lit until every question is answered,
 * and from the last question it goes to the first other question with no answer, disabled and
 * plain when there is none. Send works at any time and is lit once every question is answered.
 */
export function controls(decider, state, options = {}) {
  const o = { ...VIEW_DEFAULTS, ...options };
  const n = decider.questions.length;
  const open = decider.questions.map((_, i) => i).filter(i => !isAnswered(state.answers[i]));
  const left = open.length, sent = state.send === "sent";
  const out = {
    left,
    count: sent ? "" : left ? `${left} of ${n} not answered yet.` : `All ${n} answered.`,
    locked: isLocked(state),
    dots: null, back: null, next: null, send: null, copy: null,
  };
  if (o.paged && n > 1) {
    const at = state.at;
    const to = at < n - 1 ? at + 1 : open.find(i => i !== at);
    out.dots = decider.questions.map((_, i) => ({
      to: i, current: i === at, answered: isAnswered(state.answers[i]),
      title: `Question ${i + 1}, ${isAnswered(state.answers[i]) ? "answered" : "not answered yet"}`,
    }));
    out.back = { to: at - 1, disabled: at === 0 };
    out.next = { to: to ?? at, disabled: to === undefined, lit: left > 0 && !sent && to !== undefined };
  }
  if (o.send) {
    out.send = {
      lit: left === 0 && !sent, done: sent, disabled: state.send === "sending" || sent,
      label: state.send === "sending" ? "Sending…" : sent ? o.sentLabel : "Send",
    };
  }
  if (o.copy === true || (o.copy === "after" && sent)) out.copy = { done: state.copy === "copied", label: state.copy === "copied" ? "✓ Copied" : "Copy answers" };
  return out;
}

/**
 * The button drawn in the corner of the option just picked, paged: Send once it is lit (every
 * question answered), otherwise Next while it goes somewhere, otherwise none. It does what the
 * button of the same name in the row does.
 * @returns {{ act: "send", label: string } | { go: number, label: "Next" } | null}
 */
export function quickAction(c) {
  if (c.send && c.send.lit && !c.send.disabled) return { act: "send", label: c.send.label };
  if (c.next && !c.next.disabled) return { go: c.next.to, label: "Next" };
  return null;
}

const hasReminder = d =>!!(d.goal || (d.steps && d.steps.length) || d.status || d.after);

/** The reminder: what the work is for, the stages of the whole job, what just finished and what comes after. */
export function reminderHtml(decider) {
  if (!hasReminder(decider)) return "";
  const stages = (decider.steps || []).map(s =>
    `<li class="decider-stage decider-${s.state}"${s.state === "now" ? ' aria-current="step"' : ""}>${escapeHtml(s.label)}</li>`).join('<li class="decider-sep" aria-hidden="true">›</li>');
  return '<section class="decider-reminder" aria-label="Reminder">' +
    (decider.goal ? `<p class="decider-eyebrow">What we are doing</p><p class="decider-goal">${escapeHtml(decider.goal)}</p>` : "") +
    (stages ? `<p class="decider-eyebrow">Where we are</p><ol class="decider-stages">${stages}</ol>` : "") +
    (decider.status ? `<p class="decider-status">${escapeHtml(decider.status)}</p>` : "") +
    (decider.after ? `<p class="decider-after"><b>After you answer:</b> ${escapeHtml(decider.after)}</p>` : "") +
    "</section>";
}

/**
 * An option's two meters: its risk in 3 steps colored by level, and its code in 5 squares. An
 * option of a decider that the Greenhouse keeps may have no `risk` or no `code`, and then that
 * meter is not drawn.
 */
function costHtml(option) {
  const marks = (count, on) => Array.from({ length: count }, (_, k) => `<i${k < on ? ' class="decider-on"' : ""}></i>`).join("");
  const { risk, code } = option;
  if (!risk && !code) return "";
  return '<div class="decider-cost">' +
    (risk ? `<div class="decider-risk decider-risk-${escapeHtml(risk.level)}"><div class="decider-meter">Risk <span class="decider-steps" role="img" aria-label="${escapeHtml(risk.level)} risk">${marks(3, RISK_STEPS[risk.level] || 0)}</span></div><p>${escapeHtml(risk.why)}</p></div>` : "") +
    (code ? `<div class="decider-code"><div class="decider-meter">Code <span class="decider-squares${sizeOf(code.lines) ? ` decider-code-${codeLevel(sizeOf(code.lines))}` : ""}" role="img" aria-label="size ${sizeOf(code.lines)} of 5">${marks(5, sizeOf(code.lines))}</span></div><p>${code.lines > 0 ? `~${code.lines} lines, ${escapeHtml(code.why)}` : "none"}</p></div>` : "") +
    "</div>";
}

/** quickAction's button, for the corner of the option just picked. */
const quickHtml = q => `<button type="button" class="decider-button decider-primary decider-quick" data-key="quick" ${"act" in q ? `data-act="${q.act}"` : `data-go="${q.go}"`}>${escapeHtml(q.label)}</button>`;

/** Question `n` with its options, the added choices, "Leave comment" and the notes box. */
export function questionHtml(decider, n, state, options = {}) {
  const o = { ...VIEW_DEFAULTS, ...options };
  const md = markdownWith(o.markdown);
  const q = decider.questions[n], a = state.answers[n] || { pick: null };
  const pick = state.suspended ? null : a.pick;
  const off = isLocked(state) ? " disabled" : "";
  const id = `${o.uid}-q${n}`;
  const quick = o.paged && pick !== null && !isLocked(state) ? quickAction(controls(decider, state, o)) : null;
  const choice = (value, label, body, recommended) => {
    const chosen = pick === value;
    return `<div class="decider-option${chosen ? " decider-chosen" : ""}" data-q="${n}" data-pick="${value}">` +
      `<label><input type="radio" name="${id}" value="${value}" data-q="${n}" data-key="q${n}-${value}"${chosen ? " checked" : ""}${off}>` +
      `<span class="decider-label">${inlineCode(label)}${recommended ? ' <span class="decider-tag">Recommended</span>' : ""}</span></label>` +
      (chosen && quick ? quickHtml(quick) : "") + `${body}</div>`;
  };
  const box = (field, label, rows) => `<textarea class="decider-${field}" rows="${rows}" data-q="${n}" data-field="${field}" data-key="q${n}-${field}" aria-label="${escapeHtml(label)}" placeholder="${escapeHtml(label)}"${off}>${escapeHtml(a[field])}</textarea>`;

  const pair = [];
  if (o.leaveAsIs && q.leaveAsIs)
    pair.push(choice("leave", "Leave as is", `<div class="decider-why"><p>${escapeHtml(q.leaveAsIs)}</p>${q.leaveAsIsRecommended ? md(q.leaveAsIsRecommended) : ""}</div>`, !!q.leaveAsIsRecommended));
  if (o.discuss) pair.push(choice("discuss", "Discuss this first", '<div class="decider-why"><p>Nothing is done about it until it has been talked through with you.</p></div>'));

  // With the host's own heading, the question names the group by itself.
  const named = o.questionHead ? `aria-label="${escapeHtml(q.question)}"` : `aria-labelledby="${id}-h"`;
  return `<section class="decider-question" ${named}>` +
    (o.questionHead
      ? o.questionHead(q, n, decider.questions.length)
      : `<h3 class="decider-ask" id="${id}-h">${decider.questions.length > 1 ? `${n + 1}. ` : ""}${inlineCode(q.question)}</h3>` +
        `<div class="decider-context">${md(q.context)}</div>`) +
    `<div class="decider-options" role="radiogroup" ${named}>` +
    q.options.map((opt, k) => choice(k, opt.label,
      (opt.html ? `<iframe class="decider-frame" sandbox="allow-scripts" data-frame="q${n}-${k}" title="${escapeHtml(opt.label)}" srcdoc="${escapeHtml(frameDocument(opt.html))}"></iframe>` : "") +
      `<div class="decider-why">${md(opt.why)}</div>${costHtml(opt)}`, opt.recommended)).join("") +
    (pair.length ? `<div class="decider-pair">${pair.join("")}</div>` : "") +
    (o.other ? choice("other", "Other", pick === "other" ? box("words", o.wordsPrompt, 3) : "") : "") +
    "</div>" +
    (q.codeComment ? `<label class="decider-comment" title="Record this decision as a code comment near the code it concerns"><input type="checkbox" data-q="${n}" data-field="comment" data-key="q${n}-comment"${a.comment ? " checked" : ""}${off}> Leave comment</label>` : "") +
    (o.notes ? box("notes", "Notes on this question", 2) : "") +
    "</section>";
}

/** The whole view: the reminder, the shared context, the questions, and the row of buttons. */
export function viewHtml(decider, state, options = {}) {
  const o = { ...VIEW_DEFAULTS, ...options };
  const c = controls(decider, state, o);
  const button = (attrs, label, { lit = false, done = false, disabled = false } = {}) =>
    `<button type="button" class="decider-button${lit ? " decider-primary" : ""}${done ? " decider-done" : ""}" ${attrs}${disabled ? " disabled" : ""}>${label}</button>`;
  let h = `<div class="decider${c.locked ? " decider-locked" : ""}">`;
  if (o.reminder) h += reminderHtml(decider);
  if (decider.context) h += `<div class="decider-context decider-shared">${markdownWith(o.markdown)(decider.context)}</div>`;
  if (c.dots) {
    h += `<nav class="decider-nav" aria-label="Questions"><span class="decider-nav-label">${decider.questions.length} decisions</span>` +
      c.dots.map(d => `<button type="button" class="decider-dot${d.answered ? " decider-answered" : ""}" data-go="${d.to}" data-key="go${d.to}" title="${d.title}"${d.current ? ' aria-current="step"' : ""}>${d.to + 1}</button>`).join("") + "</nav>";
  }
  h += o.paged ? questionHtml(decider, Math.min(state.at, decider.questions.length - 1), state, o) : decider.questions.map((_, n) => questionHtml(decider, n, state, o)).join("");
  if (c.back || c.send || c.copy) {
    h += '<div class="decider-row">' +
      (c.back ? button(`data-go="${c.back.to}" data-key="back"`, "Back", c.back) + button(`data-go="${c.next.to}" data-key="next"`, "Next", c.next) : "") +
      `<span class="decider-spacer"></span><span class="decider-count">${c.count}</span>` +
      (c.copy ? button('data-act="copy" data-key="copy"', c.copy.label, { done: c.copy.done }) : "") +
      (c.send ? button('data-act="send" data-key="send"', c.send.label, c.send) : "") +
      "</div>";
  }
  if (state.line) h += `<p class="decider-line${state.send === "failed" ? " decider-error" : ""}">${escapeHtml(state.line)}</p>`;
  if (state.copy === "refused") {
    h += '<p class="decider-line">The copy was refused. The answers are selected below: press Ctrl+C (⌘C on a Mac) and paste them where they are wanted.</p>' +
      `<textarea class="decider-out" readonly data-key="out" aria-label="The answers">${escapeHtml(answersBlock(decider, state.answers))}</textarea>`;
  }
  return h + "</div>";
}

/**
 * What a keystroke in a text box needs drawn again. The text box itself never is, so that the
 * person's typing, and an input method's composition, go on undisturbed. "controls" (the numbered
 * buttons, the row of buttons and the lines under it) when the keystroke settled or unsettled its
 * question, or cleared "✓ Copied"; "later", for the end of the composition, when that happened
 * while an input method was composing; otherwise "nothing".
 * @param {{ answeredBefore: boolean, answeredAfter: boolean, copy: ViewState["copy"], composing: boolean }} keystroke
 *   `copy` is the copy state before the keystroke.
 */
export function afterTyping({ answeredBefore, answeredAfter, copy, composing }) {
  if (answeredBefore === answeredAfter && copy === "idle") return "nothing";
  return composing ? "later" : "controls";
}

/**
 * What a served page shows after it posted the answers and got back HTTP `status`: the line, or
 * an Error whose message is shown. 409 means that the form was answered already: the session has
 * those first answers, and these went nowhere.
 */
export function afterPost(status) {
  if (status === 409) throw new Error("This form was answered already, and the session has those first answers, so these were not sent. To change an answer, tell the session in its chat.");
  if (status < 200 || status > 299) throw new Error(`The answers could not be sent (HTTP ${status}). Copy them and paste them into the chat.`);
  return "The session has your answers.";
}

/**
 * Copies `text` to the clipboard, and resolves to whether that worked. `execFirst` tries
 * document.execCommand before navigator.clipboard, for a frame that refuses the clipboard API: it
 * runs before the first await, so it still counts as part of the click.
 */
export async function copyText(text, { execFirst = false } = {}) {
  const viaExec = () => {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.cssText = "position:fixed;top:0;left:0;opacity:0";
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    area.remove();
    return ok;
  };
  // A clipboard request that waits on a permission prompt nobody answers counts as refused.
  const viaClipboard = async () => {
    try {
      return await Promise.race([navigator.clipboard.writeText(text).then(() => true), new Promise(done => setTimeout(() => done(false), 2000))]);
    } catch { return false; }
  };
  return execFirst ? viaExec() || (await viaClipboard()) : (await viaClipboard()) || viaExec();
}

/**
 * Starts to listen to the chat's other pages, and returns the function that copies a block of answers
 * for the watcher, after the blocks that those pages copied before it, and resolves to whether that
 * worked. While no watcher runs, each copy replaces the last one, so without those blocks only the
 * last click would be left. The watcher skips the ones that it delivered. A page calls this once, as
 * it is drawn, so that it hears what is copied from then on.
 */
export function watcherCopier() {
  // The blocks that the chat's pages have copied for the watcher, as far as this page has heard.
  const copied = new Set();
  // The order counts, since the watcher takes the last answer of a box that was answered twice.
  const putLast = block => { copied.delete(block); copied.add(block); };
  // Orca shows each page in a sandboxed frame, which can neither read the clipboard nor store
  // anything, but can post messages to the frames beside it.
  const tellNeighbours = message => { for (let n = 0; n < parent.length; n++) if (parent[n] !== window) parent[n].postMessage(message, "*"); };
  addEventListener("message", ({ data, source }) => {
    // An option's own frame lies inside this page, and may not hear the answers.
    if (!Array.isArray(data?.deciderBlocks) || source?.parent !== parent) return;
    data.deciderBlocks.forEach(putLast);
    if (data.asks) source.postMessage({ deciderBlocks: [...copied] }, "*");
  });
  // Asks for what was copied before this page was drawn.
  tellNeighbours({ deciderBlocks: [], asks: true });
  return async block => {
    const earlier = [...copied].filter(b => b !== block);
    if (!(await copyText([...earlier, block].join("\n"), { execFirst: true }))) return false;
    putLast(block);
    tellNeighbours({ deciderBlocks: [...copied] });
    return true;
  };
}

/**
 * Draws `decider` into `element` and keeps it drawn as the person answers. A pick, a click or a
 * send draws the view again from its state, keeping the focus; typing in a text box draws only
 * what afterTyping says. Picking an option while suspended ends the suspension.
 * @param {HTMLElement} element
 * @param {Decider} decider
 * @param {ViewOptions} [options]
 */
export function mountDecider(element, decider, options = {}) {
  const o = { ...VIEW_DEFAULTS, uid: "decider-" + Math.random().toString(36).slice(2, 8), ...options };
  const state = startState(decider, o);
  const doc = element.ownerDocument;
  let gone = false;
  if (!doc.querySelector("style[data-decider-css]")) {
    const style = doc.createElement("style");
    style.setAttribute("data-decider-css", "");
    style.textContent = DECIDER_CSS;
    doc.head.appendChild(style);
  }
  const answers = () => state.answers.map(a => ({ ...a }));

  // Options' frames: the height each last reported, and the theme tokens that each is sent.
  const heights = new Map();
  const sendTheme = frame => {
    const root = getComputedStyle(doc.documentElement);
    const tokens = {};
    for (const t of FRAME_TOKENS) { const v = root.getPropertyValue(t).trim(); if (v) tokens[t] = v; }
    frame.contentWindow?.postMessage({ deciderTheme: { tokens, scheme: root.colorScheme || "" } }, "*");
  };
  const onMessage = e => {
    const m = e.data;
    if (!m || m.deciderFrame !== true) return;
    const frame = [...element.querySelectorAll("iframe[data-frame]")].find(f => f.contentWindow === e.source);
    if (!frame) return;
    if (typeof m.height === "number" && m.height > 0) {
      const h = Math.min(Math.ceil(m.height), 2000);
      heights.set(frame.dataset.frame, h);
      frame.style.height = h + "px";
    }
    if (m.click) {
      const box = frame.closest(".decider-option");
      if (box) choose(Number(box.dataset.q), box.dataset.pick);
    }
  };
  doc.defaultView?.addEventListener("message", onMessage);
  // A host such as Orca changes its theme by changing the root element's tokens; the frames follow.
  const themeWatch = typeof MutationObserver === "function"
    ? new MutationObserver(() => element.querySelectorAll("iframe[data-frame]").forEach(sendTheme)) : null;
  themeWatch?.observe(doc.documentElement, { attributes: true, attributeFilter: ["style", "class", "data-theme"] });

  const draw = () => {
    if (gone) return;
    const active = doc.activeElement;
    const key = active && element.contains(active) ? active.getAttribute("data-key") : null;
    const range = active && active.tagName === "TEXTAREA" ? [active.selectionStart, active.selectionEnd, active.scrollTop] : null;
    // An option's frame that is drawn again keeps its document where the browser can move an
    // element without reloading it (moveBefore); elsewhere it reloads at the height it had.
    const keep = new Map(), holder = typeof element.moveBefore === "function" && element.parentNode ? doc.createElement("div") : null;
    if (holder) {
      holder.hidden = true;
      element.parentNode.insertBefore(holder, element);
      for (const frame of element.querySelectorAll("iframe[data-frame]")) { holder.moveBefore(frame, null); keep.set(frame.dataset.frame, frame); }
    }
    element.innerHTML = viewHtml(decider, state, o);
    for (const frame of element.querySelectorAll("iframe[data-frame]")) {
      const kept = keep.get(frame.dataset.frame);
      if (kept && kept.srcdoc === frame.srcdoc) { frame.parentNode.moveBefore(kept, frame); frame.remove(); continue; }
      if (heights.has(frame.dataset.frame)) frame.style.height = heights.get(frame.dataset.frame) + "px";
      frame.addEventListener("load", () => sendTheme(frame));
    }
    if (holder) holder.remove();
    const again = key && element.querySelector(`[data-key="${key}"]`);
    if (again && !again.disabled) {
      again.focus({ preventScroll: true });
      if (range && again.tagName === "TEXTAREA") { again.setSelectionRange(range[0], range[1]); again.scrollTop = range[2]; }
    }
  };
  // Draws again only the numbered buttons, the row of buttons and the lines under it, leaving the
  // questions, and so the text box being typed in, as they are.
  const drawControls = () => {
    const view = element.querySelector(".decider");
    if (gone || !view) return;
    const fresh = doc.createElement("div");
    fresh.innerHTML = viewHtml(decider, state, o);
    const now = fresh.firstElementChild;
    for (const part of [".decider-nav", ".decider-row"]) {
      const was = view.querySelector(`:scope > ${part}`), is = now.querySelector(`:scope > ${part}`);
      if (was && is) was.replaceWith(is);
    }
    // The picked option's corner button follows the row: typing in Other can answer the last question.
    const wasQuick = view.querySelector('[data-key="quick"]'), isQuick = now.querySelector('[data-key="quick"]');
    if (wasQuick && isQuick) wasQuick.replaceWith(isQuick);
    else if (wasQuick) wasQuick.remove();
    else if (isQuick) view.querySelector(".decider-option.decider-chosen > label")?.after(isQuick);
    const below = ":scope > .decider-line, :scope > .decider-out";
    view.querySelectorAll(below).forEach(e => e.remove());
    now.querySelectorAll(below).forEach(e => view.appendChild(e));
  };
  const changed = () => {
    state.copy = "idle";
    if (o.onChange) o.onChange(answers());
  };
  const choose = (n, value) => {
    if (isLocked(state)) return;
    state.answers[n].pick = /^\d+$/.test(value) ? Number(value) : value;
    state.suspended = false;
    changed();
    draw();
    if (value === "other") element.querySelector(`[data-key="q${n}-words"]`)?.focus();
  };
  const copy = async () => {
    state.copy = (await copyText(answersBlock(decider, state.answers), { execFirst: true })) ? "copied" : "refused";
    draw();
    // Once the answers are locked they cannot change, so "✓ Copied" shows for a moment and the
    // button is ready to copy them again.
    if (state.copy === "copied" && isLocked(state))
      setTimeout(() => { if (state.copy === "copied") { state.copy = "idle"; draw(); } }, 2000);
    const out = element.querySelector(".decider-out");
    if (out) { out.focus(); out.select(); }
  };
  const send = async () => {
    state.send = "sending";
    state.line = "";
    draw();
    try {
      const line = await o.send(answersBlock(decider, state.answers), answers());
      state.send = "sent";
      state.line = line ? String(line) : "";
    } catch (e) {
      state.send = "failed";
      state.line = e && e.message ? e.message : String(e);
    }
    draw();
  };

  const onClick = e => {
    const t = e.target;
    const go = t.closest("[data-go]");
    if (go) { if (!go.disabled) { state.at = Number(go.dataset.go); draw(); } return; }
    const act = t.closest("[data-act]");
    if (act) { if (!act.disabled) (act.dataset.act === "send" ? send : copy)(); return; }
    const box = t.closest(".decider-option");
    if (box && !t.closest("a, label, input, textarea, button, select")) choose(Number(box.dataset.q), box.dataset.pick);
  };
  const onChange = e => {
    const t = e.target;
    if (t.type === "radio") choose(Number(t.dataset.q), t.value);
    // The answers changed, so "✓ Copied" is no longer true of them.
    else if (t.dataset.field === "comment") { state.answers[Number(t.dataset.q)].comment = t.checked; changed(); drawControls(); }
  };
  const onInput = e => {
    const t = e.target, field = t.dataset.field;
    if (field !== "words" && field !== "notes") return;
    const a = state.answers[Number(t.dataset.q)];
    const answeredBefore = isAnswered(a), copyWas = state.copy;
    a[field] = t.value;
    changed();
    const todo = afterTyping({ answeredBefore, answeredAfter: isAnswered(a), copy: copyWas, composing: composing || !!e.isComposing });
    if (todo === "later") waiting = true;
    else if (todo === "controls") drawControls();
  };
  let composing = false, waiting = false;
  const onCompositionStart = () => { composing = true; };
  const onCompositionEnd = () => {
    composing = false;
    if (waiting) { waiting = false; drawControls(); }
  };
  const listeners = { click: onClick, change: onChange, input: onInput, compositionstart: onCompositionStart, compositionend: onCompositionEnd };
  for (const [type, listener] of Object.entries(listeners)) element.addEventListener(type, listener);
  draw();

  return {
    answers,
    setLocked(on) { state.locked = !!on; draw(); },
    setSuspended(on) { state.suspended = !!on; draw(); },
    destroy() {
      gone = true;
      for (const [type, listener] of Object.entries(listeners)) element.removeEventListener(type, listener);
      doc.defaultView?.removeEventListener("message", onMessage);
      themeWatch?.disconnect();
      element.innerHTML = "";
    },
  };
}

// Each color, radius and font is a custom property named --decider-…, with the fallback below, so
// that a host maps its own theme onto them.
export const DECIDER_THEME = {
  font: 'system-ui, -apple-system, "Segoe UI", sans-serif', "font-heading": 'Georgia, "Times New Roman", serif', "font-mono": "ui-monospace, Consolas, monospace", "font-size": "14px",
  radius: "8px", bg: "#ffffff", fg: "#1f1f1f", surface: "#ffffff", option: "#fafafa", border: "#d9d9d9", input: "#d4d4d4",
  muted: "#f0f0f0", "muted-fg": "#666666", primary: "#2563eb", "primary-fg": "#ffffff", secondary: "#ececec", "secondary-fg": "#1f1f1f",
  ring: "#2563eb", blue: "#2563eb", link: "#2563eb",
  low: "#a3a3a3", medium: "#6d81b8", high: "#1d4ed8", "meter-off": "#e2e2e2", ok: "#16a34a", error: "#dc2626",
};
function cssVar(name) { return `var(--decider-${name}, ${DECIDER_THEME[name]})`; }

export const DECIDER_CSS = `
.decider{font-family:${cssVar("font")};font-size:${cssVar("font-size")};line-height:1.5;color:${cssVar("fg")};background:color-mix(in srgb,${cssVar("blue")} 6%,${cssVar("bg")});border:1px solid color-mix(in srgb,${cssVar("blue")} 18%,transparent);border-radius:12px;padding:16px}
.decider *{box-sizing:border-box}
:where(.decider) p{margin:0 0 8px}
:where(.decider) a{color:${cssVar("link")}}
:where(.decider) code{font-family:${cssVar("font-mono")};font-size:.9em;background:${cssVar("muted")};padding:1px 4px;border-radius:4px}
:where(.decider) img{display:block;max-width:100%;height:auto}
:where(.decider) ul,:where(.decider) ol{margin:4px 0 8px;padding-left:22px}
.decider :focus-visible{outline:2px solid ${cssVar("ring")};outline-offset:2px}
.decider-reminder{border:1px solid ${cssVar("border")};border-radius:${cssVar("radius")};background:${cssVar("option")};padding:14px 16px;margin:0 0 14px}
.decider-eyebrow{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:${cssVar("muted-fg")};margin:0 0 2px}
.decider-goal{font-size:1.1em;font-weight:600;margin:0 0 12px}
.decider-stages{list-style:none;margin:2px 0 12px;padding:0;display:flex;flex-wrap:wrap;gap:6px 4px;align-items:center}
.decider-stage{display:flex;align-items:center;gap:6px;font-size:13px;padding:3px 10px;border-radius:999px;border:1px solid ${cssVar("border")};color:${cssVar("muted-fg")}}
.decider-stage.decider-done{color:${cssVar("fg")}}
.decider-stage.decider-done::before{content:"\\2713";color:${cssVar("ok")};font-weight:700}
.decider-stage.decider-now{background:${cssVar("secondary")};border-color:${cssVar("input")};color:${cssVar("secondary-fg")};font-weight:600}
.decider-sep{color:${cssVar("muted-fg")}}
.decider-after{margin:0;font-size:13px;color:${cssVar("muted-fg")}}
.decider-shared{margin:0 0 14px}
.decider-nav{display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin:0 0 10px}
.decider-nav-label{font-size:13px;color:${cssVar("muted-fg")};margin-right:4px}
.decider-dot{font:inherit;font-size:13px;width:30px;height:30px;padding:0;border-radius:999px;border:1px solid ${cssVar("border")};background:${cssVar("bg")};color:${cssVar("fg")};cursor:pointer}
.decider-dot.decider-answered{background:${cssVar("secondary")};color:${cssVar("secondary-fg")};font-weight:700}
.decider-dot[aria-current]{border-color:${cssVar("ring")};box-shadow:0 0 0 2px ${cssVar("ring")}}
.decider-question{border:1px solid ${cssVar("border")};border-radius:${cssVar("radius")};background:${cssVar("surface")};padding:14px 16px;margin:0 0 14px}
.decider-ask{font-family:${cssVar("font-heading")};font-size:1.5em;line-height:1.3;font-weight:400;margin:0 0 8px}
.decider-context,.decider-why{color:color-mix(in srgb,${cssVar("fg")} 80%,${cssVar("bg")})}
.decider-options{display:flex;flex-direction:column;gap:8px;margin:12px 0 0}
.decider-option{border:1px solid ${cssVar("border")};border-radius:${cssVar("radius")};background:${cssVar("option")};padding:10px 12px;cursor:pointer}
.decider-option.decider-chosen{border-color:${cssVar("blue")}}
.decider-option{position:relative}
.decider-option:has(> .decider-quick) > label{padding-right:84px}
.decider-button.decider-quick{position:absolute;top:6px;right:8px;padding:3px 14px;font-size:13px}
.decider-option.decider-chosen label{color:${cssVar("blue")}}
.decider-option label{display:flex;align-items:center;flex-wrap:wrap;gap:6px 10px;font-weight:500;cursor:pointer}
.decider-option input[type=radio]{width:16px;height:16px;margin:0;flex:none;accent-color:${cssVar("blue")}}
.decider-label{flex:1 1 0;min-width:0}
.decider-tag{display:inline-block;margin-left:4px;vertical-align:1px;font-size:11px;font-weight:600;padding:1px 8px;border-radius:999px;white-space:nowrap;background:color-mix(in srgb,${cssVar("blue")} 18%,transparent);color:${cssVar("blue")}}
.decider-frame{display:block;width:calc(100% - 26px);height:120px;margin:8px 0 6px 26px;border:1px solid ${cssVar("border")};border-radius:6px;background:transparent;color-scheme:inherit}
.decider-why{margin:4px 0 0 26px;font-size:.93em}
.decider-why p{margin:0 0 4px}
.decider-why p:last-child{margin:0}
.decider-cost{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 24px;margin:8px 0 0 26px;padding-top:8px;border-top:1px solid ${cssVar("border")};font-size:12.5px;color:${cssVar("muted-fg")}}
.decider-cost p{margin:2px 0 0}
.decider-meter{display:flex;align-items:center;gap:8px;font-weight:600;color:${cssVar("fg")}}
.decider-steps,.decider-squares{display:flex;gap:3px}
.decider-steps i{width:20px;height:7px;border-radius:2px;background:${cssVar("meter-off")}}
.decider-squares i{width:9px;height:9px;border-radius:2px;background:${cssVar("meter-off")}}
.decider-risk-low i.decider-on,.decider-code-low i.decider-on{background:${cssVar("low")}}
.decider-risk-medium i.decider-on,.decider-code-medium i.decider-on{background:${cssVar("medium")}}
.decider-risk-high i.decider-on,.decider-code-high i.decider-on{background:${cssVar("high")}}
.decider-pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px}
:where(.decider) textarea{display:block;width:100%;margin-top:8px;padding:8px;font:inherit;font-size:13px;resize:vertical;background:${cssVar("bg")};color:${cssVar("fg")};border:1px solid ${cssVar("input")};border-radius:${cssVar("radius")}}
.decider-out{min-height:180px;font-family:${cssVar("font-mono")}}
.decider-comment{display:inline-flex;align-items:center;gap:6px;margin-top:10px;font-size:13px;cursor:pointer}
.decider-comment input{accent-color:${cssVar("primary")}}
.decider-row{display:flex;align-items:center;flex-wrap:wrap;gap:10px;margin:4px 0 0}
.decider-spacer{flex:1}
.decider-count{font-size:12.5px;color:${cssVar("muted-fg")}}
.decider-button{font:inherit;padding:8px 16px;border-radius:${cssVar("radius")};border:1px solid ${cssVar("border")};background:${cssVar("secondary")};color:${cssVar("secondary-fg")};cursor:pointer}
.decider-button.decider-primary{background:${cssVar("blue")};border-color:${cssVar("blue")};color:${cssVar("primary-fg")};font-weight:600}
.decider-button:active:not(:disabled),.decider-dot:active{transform:translateY(1px);filter:brightness(.9)}
.decider-button:disabled{opacity:.5;cursor:default}
.decider-button.decider-done,.decider-button.decider-done:disabled{background:transparent;border-color:transparent;color:${cssVar("ok")};font-weight:600;opacity:1;padding-left:4px;padding-right:4px}
.decider-line{margin:10px 0 0;font-size:13px}
.decider-error{color:${cssVar("error")}}
.decider-locked .decider-option,.decider-locked .decider-option label{cursor:default}
@media (max-width:520px){.decider-cost{grid-template-columns:1fr}.decider-why,.decider-cost{margin-left:0}}
`;
