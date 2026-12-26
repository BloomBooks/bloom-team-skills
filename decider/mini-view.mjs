// The drawing of one mini-decider: a box with the question, a button for each answer, a field to
// type in, and "Tell me more". A click on a button, or typed words that are sent, answer the question
// and lock the box; "Tell me more" asks the session to explain it, and leaves it open. The page is
// mini.html, filled by build-form.mjs's buildMiniPage, which puts this file's text into it after
// decider-format.mjs's and decider-view.mjs's, so this file keeps to the same rules as
// decider-view.mjs: plain `export` declarations, one-line imports, and no top-level name that
// those two also declare.
import { miniAnswer, miniTellMore } from "./decider-format.mjs";
import { markdownWith, escapeHtml, copyText, copyForWatcher } from "./decider-view.mjs";

/**
 * @typedef {object} MiniState
 * @property {number | null} pick The place of the button that was clicked.
 * @property {string} words What is typed in the field.
 * @property {"idle" | "sending" | "sent"} send What became of the answer.
 * @property {boolean} asked "Tell me more" was clicked.
 * @property {string} line A few words on what the last click did.
 */
/** @type {MiniState} */
export const MINI_START = { pick: null, words: "", send: "idle", asked: false, line: "" };

/** The most that may be typed: the answer goes to Orca on a command line, which Windows limits. */
export const MOST_WORDS = 12_000;

/** The box of the question `mini` ({ id, question, buttons }) in the state `state`. */
export function questionBox(mini, state) {
  const locked = state.send !== "idle", wrote = state.words.trim();
  const buttons = mini.buttons.map((label, k) =>
    `<button type="button" data-pick="${k}" aria-pressed="${state.pick === k}"${locked ? " disabled" : ""}>${escapeHtml(label)}</button>`).join("");
  // The stylesheet shows Send once the field holds something, so typing draws nothing again. The
  // line break after <textarea> is not part of its text, and keeps one that the text starts with.
  const field = locked ? (wrote ? `<div class="wrote">${escapeHtml(state.words)}</div>` : "")
    : `<div class="field"><textarea rows="1" placeholder="Type a reply" aria-label="Type a reply">\n${escapeHtml(state.words)}</textarea><button type="button" data-act="send">Send</button></div>`;
  // The watcher puts the clipboard's earlier content back when it takes the answer, so Copy answer
  // copies it again, for a paste when the watcher did not deliver it.
  const link = state.send === "sent" ? '<button type="button" class="link" data-act="copy">Copy answer</button>'
    : locked ? "" : state.asked ? "<span>Asked</span>" : '<button type="button" class="link" data-act="more">Tell me more</button>';
  return `<div class="question${state.send === "sent" ? " answered" : ""}" role="group" aria-labelledby="ask"><div id="ask">${markdownWith()(mini.question)}</div><div class="answer">${buttons}${field}` +
    `<div class="foot" role="status">${state.line ? `<span>${escapeHtml(state.line)}</span>` : ""}${link}</div></div></div>`;
}

/** What Enter does in the field: "send", or null where the browser goes on as usual (Shift+Enter, and Enter that ends an input method's word). */
export const enterDoes = e => (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229 ? "send" : null);

/**
 * Draws `mini` into `element` and sends its answer, once, and its request to be told more. Sending
 * copies the text that carries it (miniAnswer, miniTellMore) with `send`; the watcher takes it from
 * the clipboard to the chat. When the copy fails, nothing was sent, and the box works as before.
 * `copy` copies an answer for a paste. Both resolve to whether the copy worked.
 */
export function mountMini(element, mini, { send: sendBlock = copyForWatcher, copy = text => copyText(text, { execFirst: true }) } = {}) {
  const PASTE = "Copied. Paste into the chat.", REFUSED = "The copy was refused. Answer in the chat.", TOO_LONG = "Too long to send from here. Paste it into the chat.";
  let state = MINI_START;
  const show = change => { state = { ...state, ...change }; element.innerHTML = questionBox(mini, state); };
  // Words typed before a click on a button go with it.
  const send = async pick => {
    if (state.send !== "idle" || (pick === null && !state.words.trim())) return;
    if (state.words.length > MOST_WORDS) return show({ line: TOO_LONG });
    show({ pick, send: "sending", line: "" });
    show(await sendBlock(miniAnswer(mini, state)) ? { send: "sent", line: "Sent" } : { pick: null, send: "idle", line: REFUSED });
  };
  const tellMore = async () => {
    show({ asked: true, line: "" });
    const copied = await sendBlock(miniTellMore(mini));
    // An answer may have been sent meanwhile, and its line stays.
    if (state.send === "idle") show(copied ? {} : { asked: false, line: REFUSED });
  };
  element.addEventListener("input", e => { state.words = e.target.value; });
  element.addEventListener("keydown", async e => {
    if (e.target.tagName !== "TEXTAREA" || enterDoes(e) !== "send") return;
    e.preventDefault();
    await send(null);
  });
  element.addEventListener("click", async e => {
    const { act, pick } = e.target.closest("button")?.dataset ?? {};
    if (pick !== undefined) await send(Number(pick));
    else if (act === "send") await send(null);
    else if (act === "more") await tellMore();
    else if (act === "copy") show({ line: await copy(miniAnswer(mini, state)) ? PASTE : REFUSED });
  });
  show({});
}
