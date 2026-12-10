// The PRs that block something: a PR blocks something (the nightly, for one) when we know that it
// cannot pass without the PR. The Greenhouse knows which of its work items do, and answers GET
// /api/blocking with [{ card, workItem, prUrl, reason, what }]: every work item that blocks
// something now, with its PR's URL (null while it has none), a short reason, and what it blocks
// ("nightly", for one). The dashboard marks each PR line whose PR is in that list, and "Review up
// for grabs" puts such a PR first among the workers' PRs (up-for-grabs.mjs).
//
// When the Greenhouse cannot be read, or does not know the call yet (404), no PR is marked and every
// list shows as it would without this.
import { greenhouseUrl } from "./greenhouse-worker.mjs";

/** A PR's URL in the form that two spellings of one PR share: lower case, with no trailing slash
 * and no fragment or query. */
export const prKey = url => String(url ?? "").trim().replace(/[?#].*$/, "").replace(/\/+$/, "").toLowerCase();

/** { <prKey>: [{ what, reason }] } from the Greenhouse's answer to GET /api/blocking: for each PR
 * that blocks something, what it blocks and why ("" for either when the Greenhouse gives none), once
 * for each different pair. A work item with no PR yet has no line to mark, so it is left out, and so
 * is an answer that is not a list. */
export function blockingByPr(answer) {
  const out = {};
  if (!Array.isArray(answer)) return out;
  for (const item of answer) {
    const key = prKey(item?.prUrl);
    if (!key) continue;
    const entry = { what: String(item?.what ?? "").trim(), reason: String(item?.reason ?? "").trim() };
    const list = (out[key] ??= []);
    if (!list.some(e => e.what === entry.what && e.reason === entry.reason)) list.push(entry);
  }
  return out;
}

/** blockingByPr of the Greenhouse's GET /api/blocking (every kind of blocking, with no `what`
 * filter), or {} when the Greenhouse's address is not known, it answers with an error (404 while it
 * is not deployed), or it cannot be reached. `url` and `fetchFn` are for the tests. */
export async function readBlocking({ url = greenhouseUrl, fetchFn = fetch } = {}) {
  const base = await url();
  if (!base) return {};
  try {
    const response = await fetchFn(base + "/api/blocking", { signal: AbortSignal.timeout(20_000) });
    if (response.status === 404) {
      console.warn("the Greenhouse does not answer /api/blocking yet (404), so no PR is marked as blocking anything");
      return {};
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return blockingByPr(await response.json());
  } catch (error) {
    console.warn(`could not read which PRs block something from the Greenhouse, so none is marked: ${error.message}`);
    return {};
  }
}

/** One blocker of `what` as GET /api/blocking?what= gives it, in the shape that the Nightly tab
 * reads (nightly.mjs): { card, label, workItem, prUrl, reason, fixState, since }. `card` is null
 * for a blocker with no card, and `label` then says what it is (the reason when the Greenhouse gives
 * no label). `fixState` and `since` are null while the Greenhouse does not give them. */
export function blockerOf(item) {
  const text = v => (v == null ? "" : String(v).trim());
  const card = /^BL-\d+$/i.test(text(item?.card)) ? text(item.card).toUpperCase() : null;
  const reason = text(item?.reason);
  return {
    card, label: text(item?.label) || (card ? "" : reason), workItem: item?.workItem ?? null, prUrl: text(item?.prUrl) || null,
    reason, fixState: text(item?.fixState) || null, since: text(item?.since) || null,
  };
}

/** Every blocker of `what` ("nightly", for one) from the Greenhouse's GET /api/blocking?what=, each
 * by blockerOf, once for each card (or each label, for a blocker with no card). [] when the
 * Greenhouse answers 404 (the call is not deployed); throws when it cannot be read, so that the
 * caller can say so. `url` and `fetchFn` are for the tests. */
export async function readBlockers(what, { url = greenhouseUrl, fetchFn = fetch } = {}) {
  const base = await url();
  if (!base) throw new Error("Bloom's tool server did not say where the Greenhouse runs");
  const response = await fetchFn(`${base}/api/blocking?what=${encodeURIComponent(what)}`, { signal: AbortSignal.timeout(20_000) });
  if (response.status === 404) return [];
  if (!response.ok) throw new Error(`the Greenhouse answered ${response.status} to /api/blocking`);
  const answer = await response.json();
  const seen = new Set();
  return (Array.isArray(answer) ? answer : []).map(blockerOf).filter(b => {
    const key = b.card ?? "label:" + b.label;
    if ((!b.card && !b.label) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** `line` with `blocks`: the [{ what, reason }] of its PR (`line.pr`) in `blocking` (blockingByPr),
 * or null when its PR blocks nothing. */
export function markLine(line, blocking) {
  const key = prKey(line?.pr);
  const blocks = key && Object.hasOwn(blocking || {}, key) ? blocking[key] : null;
  return { ...line, blocks };
}

/** Each line of a list of PR lines marked by markLine; null (a list that could not be read) stays null. */
export const markLines = (lines, blocking) => (Array.isArray(lines) ? lines.map(l => markLine(l, blocking)) : lines ?? null);

/** A card's row (rows.mjs) marked by markLine, and each PR of its one-at-a-time sequence too, since
 * the row shows the PR of the box that is selected. */
export function markRow(row, blocking) {
  const marked = markLine(row, blocking);
  if (row?.sequence?.views) {
    marked.sequence = { ...row.sequence, views: Object.fromEntries(Object.entries(row.sequence.views).map(([n, v]) => [n, markLine(v, blocking)])) };
  }
  return marked;
}
