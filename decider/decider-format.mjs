// What a decider is, the check that one is well formed, and the text that carries a person's
// answers back. A decider is what a person is asked to decide: by a session, in the chat or on a
// page, or by the Greenhouse about a work item that needs help. SKILL.md gives the rules for
// writing one.
//
// This file imports nothing and uses nothing of Node or of the browser, because three things load
// it: build-form.mjs, the page itself (build-form.mjs puts this file's text into the page, so every
// export here is a plain `export const` or `export function`), and the Greenhouse's server.

/**
 * @typedef {"low" | "medium" | "high"} RiskLevel
 * @typedef {"ready" | "cancel"} Effect
 * @typedef {"done" | "now" | "next"} StepState
 *
 * @typedef {object} DeciderOption One course of action that a question offers.
 * @property {string} label The course of action, in a few words.
 * @property {string} why Markdown: why a person would pick it. The recommended option's says why it is recommended.
 * @property {{ level: RiskLevel, why: string }} risk How likely it is to go wrong, and in a few words what could.
 * @property {{ lines: number, why: string }} code The estimated lines of code added or changed (0 for none), and where they are.
 * @property {string} [html] An HTML document drawn under the option's label, in a sandboxed frame: a mockup, a swatch, a diagram. In the JSON that an agent writes it may be a path to an .html file, relative to the JSON, which build-form.mjs's readFiles reads in.
 * @property {boolean} [recommended]
 * @property {Effect} [effect] For a work item of the Greenhouse: `ready` puts it up again, `cancel` ends it.
 * @property {string} instruction What whoever acts on the pick is told, written to stand alone.
 *
 * @typedef {object} DeciderQuestion One decision that a person is asked to make.
 * @property {string} question The decision, as one question.
 * @property {string} context Markdown: what a person needs to know to answer it.
 * @property {DeciderOption[]} options
 * @property {string} [leaveAsIs] One line that says what stays as it is. With it, the question offers "Leave as is".
 * @property {string} [leaveAsIsRecommended] Markdown: why leaving it as it is is recommended. No option is then recommended.
 * @property {boolean} [codeComment] Offers "Leave comment": record the decision as a comment near the code.
 *
 * @typedef {object} DeciderStep One stage of the whole job, for the reminder above the questions.
 * @property {string} label
 * @property {StepState} state
 *
 * @typedef {object} Decider
 * @property {string} [id] Names the form in its answers. build-form.mjs gives one to a form that has none.
 * @property {string} [about] The projects, repositories and branches that the form is about, in one line.
 * @property {string} [url] Where the form is published, when it is.
 * @property {string} [date]
 * @property {string} [goal] The reminder: what the work is for, in one sentence.
 * @property {DeciderStep[]} [steps] The reminder: the stages of the whole job, exactly one of them `now`.
 * @property {string} [status] The reminder: what just finished, and why it led to these questions.
 * @property {string} [after] The reminder: what will be done with the answers.
 * @property {string} [context] Markdown: what several questions share.
 * @property {DeciderQuestion[]} questions
 *
 * @typedef {number | "leave" | "discuss" | "other" | null} Pick What a person picked for one question:
 *   the place of one of its options, "Leave as is", "Discuss this first", their own words, or nothing yet.
 * @typedef {object} Answer
 * @property {Pick} pick
 * @property {string} [words] The person's own words, for the pick "other".
 * @property {string} [notes]
 * @property {boolean} [comment] "Leave comment" is ticked.
 */

export const RISK_LEVELS = ["low", "medium", "high"];
export const EFFECTS = ["ready", "cancel"];
export const STEP_STATES = ["done", "now", "next"];
/** What a form's id and its name look like: lowercase letters, digits and hyphens. */
export const FORM_ID = /^[a-z0-9][a-z0-9-]*$/;

/** How many questions the Greenhouse lets one work item ask, and how many options each may have. */
export const WORK_ITEM_LIMITS = { questions: 5, minOptions: 2, maxOptions: 4 };
/** How many stages the reminder may show. */
export const STEP_LIMITS = { min: 3, max: 7 };

/** What a decider is, field by field, as a refusal says it. */
export const DECIDER_SHAPE =
  'a decider is { goal?, steps?, status?, after?, about?, url?, context?, questions: [{ question, context, options: [{ label, why, risk: { level, why }, code: { lines, why }, html?, recommended?, effect?, instruction }], leaveAsIs?, leaveAsIsRecommended?, codeComment? }] }, or one such question by itself: ' +
  '`question` is the decision as one question; each `context`, and each option\'s `why`, is Markdown, which may show pictures; ' +
  'an option\'s `risk.level` is "low", "medium" or "high", with a short phrase in `risk.why` that says what could go wrong, and its `code.lines` is the estimated number of lines of code added or changed, a whole number, 0 for none, with a short phrase in `code.why` that says where they are, such as "one test file" or "none"; ' +
  "at most one option of a question is `recommended`; `instruction` is what whoever acts on the pick is told, written to stand alone; " +
  "`leaveAsIs` is one line that says what stays as it is, for a question that may be left alone, and `leaveAsIsRecommended` says why leaving it is recommended; " +
  "the decider's own `context` is what several questions share; " +
  "the reminder is `goal` (what the work is for, in one sentence), `steps` (" + STEP_LIMITS.min + " to " + STEP_LIMITS.max + ' stages of the whole job as { label, state }, where `state` is "done", "now" or "next", the done ones first, then exactly one "now", then the next ones), `status` (what just finished and why it led to these questions) and `after` (what will be done with the answers)';

const text = v => (typeof v === "string" ? v.trim() : "");
const isObject = v => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * A decider as it is kept, or the reason why `d` is not one, as a sentence that ends with
 * DECIDER_SHAPE. One question by itself is a decider with that one question.
 *
 * @param {unknown} d
 * @param {object} [where] Where the decider will be answered, which decides what it must have.
 * @param {boolean} [where.chat] In a chat: the reminder (goal, steps, status, after) is required.
 * @param {boolean} [where.workItem] For a work item of the Greenhouse: every option has an `effect`,
 *   and WORK_ITEM_LIMITS holds.
 * @returns {Decider | string}
 */
export function deciderOr(d, { chat = false, workItem = false } = {}) {
  const refuse = what => `${what}. For reference, ${DECIDER_SHAPE}`;
  if (!isObject(d)) return refuse("A decider is an object");
  const asked = Array.isArray(d.questions) ? d.questions : d.questions === undefined ? [d] : null;
  if (!asked || asked.length < 1) return refuse("`questions` is a list of at least one question");
  if (workItem && asked.length > WORK_ITEM_LIMITS.questions) return refuse(`A work item asks at most ${WORK_ITEM_LIMITS.questions} questions, and this has ${asked.length}`);

  const questions = [];
  for (let n = 0; n < asked.length; n++) {
    const q = questionOr(asked[n], workItem);
    if (typeof q === "string") return refuse(`Question ${n + 1}${isObject(asked[n]) && text(asked[n].question) ? ` ("${text(asked[n].question)}")` : ""}: ${q}`);
    questions.push(q);
  }

  const whole = Array.isArray(d.questions);
  /** @type {Decider} */
  const out = {};
  for (const key of ["id", "about", "url", "date", "goal"]) if (whole && text(d[key])) out[key] = text(d[key]);
  if (out.id && !FORM_ID.test(out.id)) return refuse("`id` takes lowercase letters, digits and hyphens");
  if (whole && d.steps !== undefined) {
    const steps = stepsOr(d.steps);
    if (typeof steps === "string") return refuse(steps);
    out.steps = steps;
  }
  for (const key of ["status", "after", "context"]) if (whole && text(d[key])) out[key] = text(d[key]);
  if (chat) {
    const missing = ["goal", "steps", "status", "after"].filter(key => !out[key]);
    if (missing.length) return refuse(`A decider shown in a chat carries the reminder, and this one has no ${missing.map(m => "`" + m + "`").join(", ")}`);
  }
  out.questions = questions;
  return out;
}

/** The reminder's stages as they are kept, or the reason why `steps` are not that. */
function stepsOr(steps) {
  if (!Array.isArray(steps) || steps.length < STEP_LIMITS.min || steps.length > STEP_LIMITS.max)
    return `\`steps\` is a list of ${STEP_LIMITS.min} to ${STEP_LIMITS.max} stages of the whole job`;
  const out = [];
  for (const s of steps) {
    if (!isObject(s) || !text(s.label) || !STEP_STATES.includes(s.state)) return '`steps`: each stage is { label, state }, where `state` is "done", "now" or "next"';
    out.push({ label: text(s.label), state: s.state });
  }
  const order = out.map(s => STEP_STATES.indexOf(s.state));
  if (out.filter(s => s.state === "now").length !== 1 || order.some((at, n) => n > 0 && at < order[n - 1]))
    return '`steps`: the done stages come first, then exactly one "now", then the next ones';
  return out;
}

/** A question as it is kept, or the reason why `q` is not one. */
function questionOr(q, workItem) {
  if (!isObject(q)) return "a question is an object";
  if (!text(q.question) && text(q.title))
    return "this is the format that deciders had before: `title` is now `question`, `context` is now one Markdown text (it was a list of HTML paragraphs), and an option's `effort` is now `risk` and `code`";
  if (!text(q.question)) return "it has no `question`";
  if (typeof q.context !== "string" || !text(q.context)) return "its `context` is a Markdown text that says what a person needs to know to answer";
  const options = q.options ?? [];
  if (!Array.isArray(options)) return "its `options` is a list";
  const leaveAsIs = text(q.leaveAsIs), leaveAsIsRecommended = text(q.leaveAsIsRecommended);
  if (workItem && (options.length < WORK_ITEM_LIMITS.minOptions || options.length > WORK_ITEM_LIMITS.maxOptions))
    return `a work item's question has ${WORK_ITEM_LIMITS.minOptions} to ${WORK_ITEM_LIMITS.maxOptions} options, and this has ${options.length}`;
  if (!options.length && !leaveAsIsRecommended) return "it has no options";
  if (leaveAsIsRecommended && !leaveAsIs) return "it has `leaveAsIsRecommended` and no `leaveAsIs`";

  const kept = [];
  for (let n = 0; n < options.length; n++) {
    const o = options[n], where = `option ${n + 1}`;
    if (!isObject(o)) return `${where} is not an object`;
    for (const key of ["label", "why", "instruction"]) if (!text(o[key])) return `${where} has no \`${key}\``;
    if (!isObject(o.risk) || !RISK_LEVELS.includes(o.risk.level) || !text(o.risk.why)) return `${where} needs \`risk\`: { level: "low" | "medium" | "high", why }`;
    if (!isObject(o.code) || !Number.isInteger(o.code.lines) || o.code.lines < 0 || !text(o.code.why)) return `${where} needs \`code\`: { lines: a whole number, why }`;
    if (o.html !== undefined && !(typeof o.html === "string" && o.html.includes("<"))) return `${where} has an \`html\` that is not HTML: give the HTML itself, or a path to an .html file next to the form's JSON`;
    if (o.effect !== undefined && !EFFECTS.includes(o.effect)) return `${where} has an \`effect\` that is not "ready" or "cancel"`;
    if (workItem && o.effect === undefined) return `${where} has no \`effect\`: "ready" (the work item goes up again) or "cancel" (nobody will do it)`;
    kept.push({
      label: text(o.label),
      why: text(o.why),
      risk: { level: o.risk.level, why: text(o.risk.why) },
      code: { lines: o.code.lines, why: text(o.code.why) },
      ...(o.html !== undefined ? { html: o.html } : {}),
      ...(o.recommended === true ? { recommended: true } : {}),
      ...(o.effect !== undefined ? { effect: o.effect } : {}),
      instruction: text(o.instruction),
    });
  }
  const recommended = kept.filter(o => o.recommended).length;
  if (recommended > 1) return "more than one of its options is `recommended`";
  if (recommended && leaveAsIsRecommended) return "it recommends an option and leaving it as it is; recommend one";
  return {
    question: text(q.question),
    context: text(q.context),
    options: kept,
    ...(leaveAsIs ? { leaveAsIs } : {}),
    ...(leaveAsIsRecommended ? { leaveAsIsRecommended } : {}),
    ...(q.codeComment === true ? { codeComment: true } : {}),
  };
}

/**
 * Whether `answer` settles its question: a pick, and for "other" the person's own words.
 * @param {Answer | undefined} answer
 */
export function isAnswered(answer) {
  if (!answer || answer.pick === null || answer.pick === undefined) return false;
  return answer.pick !== "other" || text(answer.words) !== "";
}

/** The first and last lines of the answers of the form `id`, which a watcher looks for. */
export const blockStart = id => `[[bloom-decider ${id}]]`;
export const BLOCK_END = "[[end bloom-decider]]";

/**
 * The text that carries a person's answers back to whoever asked: readable by the person, and
 * complete for an agent that has never seen the form, since each pick is given as its option's
 * `instruction`.
 *
 * @param {Decider} decider
 * @param {(Answer | undefined)[]} answers One per question, in the questions' order.
 */
export function answersBlock(decider, answers) {
  const lines = [blockStart(decider.id || "form"), "Decisions from a decider form"];
  if (decider.about) lines.push(`About: ${decider.about}`);
  if (decider.date) lines.push(`Date: ${decider.date}`);
  if (decider.url) lines.push(`Form: ${decider.url}`);
  decider.questions.forEach((q, n) => {
    const a = answers[n] || { pick: null };
    const notes = text(a.notes);
    lines.push("", `${n + 1}. ${q.question}`);
    if (!isAnswered(a)) lines.push("No decision yet. Ask again later.");
    else if (a.pick === "other") lines.push(`Other: ${text(a.words)}`);
    else if (a.pick === "discuss") lines.push("Discuss this first: change nothing about it until you have talked it through with the developer.");
    else if (a.pick === "leave") lines.push(`Leave as is. Take no action on: ${q.leaveAsIs}`);
    else lines.push(`Picked: ${q.options[a.pick].label}`, `Do: ${q.options[a.pick].instruction}`);
    if (notes) lines.push(`Notes: ${notes}`);
    if (a.comment) lines.push("Also record this decision as a code comment near the code it concerns.");
  });
  lines.push("", BLOCK_END);
  return lines.join("\n");
}

/** What the id of a mini-decider looks like. */
export const MINI_ID = /mini-[0-9a-f]{8}/;
/** How many buttons a mini-decider may have, how long each label may be (a word or two), and how many questions go in one reply, which is what Orca shows. */
export const MINI_LIMITS = { buttons: 4, label: 24, questions: 8 };
/** What mini-deciders are, as a refusal says it. */
export const MINI_SHAPE = "mini-deciders come on stdin, one on each line, with its buttons after it, or none when only the developer's own words answer it: What shall I do? | One | Other";

/**
 * The mini-deciders in `lines`, as [{ question, buttons }], or the reason why they are not well
 * formed, as a sentence that ends with MINI_SHAPE. Each line is one question: its text, which may
 * hold `code`, **bold** and [links](https://…), then up to four labels, each after a "|". A "|"
 * inside a code span is part of the text.
 */
export function miniOr(lines) {
  const refuse = what => `${what}. For reference, ${MINI_SHAPE}`;
  const out = [];
  for (const line of text(lines).split(/\r?\n/).filter(l => l.trim())) {
    const [question, ...buttons] = line.replace(/`[^`]*`|\|/g, part => (part === "|" ? "\n" : part)).split("\n").map(text);
    const refuseLine = what => refuse(`"${line.trim()}" ${what}`);
    if (!question || buttons.some(b => !b)) return refuseLine("has an empty question or button");
    if (buttons.length > MINI_LIMITS.buttons) return refuseLine(`has ${buttons.length} buttons, and at most ${MINI_LIMITS.buttons} fit`);
    const long = buttons.find(b => b.length > MINI_LIMITS.label);
    if (long) return refuseLine(`has a button of more than ${MINI_LIMITS.label} characters ("${long}"): an answer that needs more than a word or two goes in a full decider`);
    if (new Set(buttons).size < buttons.length) return refuseLine("has two buttons with the same label");
    out.push({ question, buttons });
  }
  if (!out.length) return refuse("There is no question");
  if (out.length > MINI_LIMITS.questions) return refuse(`${out.length} questions are too many for one reply, which shows ${MINI_LIMITS.questions}`);
  return out;
}

// What a person typed may hold the first line of some block, and the watcher of that block would
// take it for its own. So on the clipboard an invisible character splits those words, and the
// watcher that sends the text to the chat takes it out again (asWritten).
const MARKER = "[[bloom-decider", SPLIT_MARKER = "[\u2060[bloom-decider";
/** The text of a mini-decider's block as the person wrote it. */
export const asWritten = block => block.replaceAll(SPLIT_MARKER, MARKER);
const miniBlock = (mini, lines) =>
  [blockStart(mini.id), ...[mini.question, ...lines].map(l => l.replaceAll(MARKER, SPLIT_MARKER)), BLOCK_END].join("\n");

/**
 * The text that carries the answer to a mini-decider back: the question, the label of the button
 * `pick` unless it is null, and the person's own `words` unless they are blank, each line of them
 * after "> ", so that no line of theirs can be taken for the block's last.
 */
export const miniAnswer = (mini, { pick, words }) => miniBlock(mini, [
  ...(pick === null ? [] : ["Picked: " + mini.buttons[pick]]),
  ...(words.trim() ? ["Wrote:", ...words.split("\n").map(l => "> " + l)] : []),
]);

const TELL_MORE = "Tell me more. (This is no answer: explain the question in the chat. Its box stays open.)";
/** The text that asks to be told more about a mini-decider, which leaves it unanswered. */
export const miniTellMore = mini => miniBlock(mini, [TELL_MORE]);
/** Whether a mini-decider's block asks to be told more. Its line comes right after the question, which is one line. */
export const isTellMore = block => block.split("\n")[2] === TELL_MORE;

/**
 * The answers of the form `id` in `clipboard`, from their first line to their last, or null when
 * the text holds none. Anything a person copied beside them is left out. The last line is the last
 * end line in the text, because a person's notes may hold the words of an end line themselves.
 *
 * @param {unknown} clipboard
 * @param {string} id
 */
export function answersIn(clipboard, id) {
  if (typeof clipboard !== "string") return null;
  const from = clipboard.indexOf(blockStart(id));
  if (from < 0) return null;
  const to = clipboard.lastIndexOf("\n" + BLOCK_END);
  return to < from ? null : clipboard.slice(from, to + 1 + BLOCK_END.length).replace(/\r\n/g, "\n");
}
