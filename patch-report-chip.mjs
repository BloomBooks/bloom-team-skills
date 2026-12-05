// Sets the PR-state chip of a published preflight report to "ready" or "merged".
// Usage: node patch-report-chip.mjs <report.html> <ready|merged>
// Rewrites only what sits between the <!-- pr-state:begin --> and <!-- pr-state:end --> markers
// (preflight/references/report-artifact.md), so the report's own class names and styling stay.
// The chip may sit in the page's HTML or inside JSON page data, as on a page that
// decider/build-form.mjs builds, where each quote is \" and a "<" may be <; each region keeps
// the escaping that it had.
// Prints "patched", "NO CHANGE" (already in that state), or "NO MARKERS" (exit code 2). When a
// marked region still lacks the new data-pr-state or label after the patch, it writes nothing,
// says which, and exits with code 3.
import fs from "node:fs";

const LABELS = { draft: "Draft PR", ready: "Ready for review", merged: "Merged" };
const [file, state] = process.argv.slice(2);
if (!file || !(state in LABELS) || state === "draft") {
  console.error("usage: node patch-report-chip.mjs <report.html> <ready|merged>");
  process.exit(1);
}

const LT = String.raw`(?:<|\\u003c)`;
const REGION = new RegExp(`${LT}!-- pr-state:begin -->[\\s\\S]*?${LT}!-- pr-state:end -->`, "g");
const ATTR = /data-pr-state=(\\?")[a-z]+\1/g;
const LABEL = new RegExp(`>(${Object.values(LABELS).join("|")})(?=${LT})`, "g");

const s = fs.readFileSync(file, "utf8");
const regions = s.match(REGION);
if (!regions) {
  console.log("NO MARKERS");
  process.exit(2);
}

const problems = [];
const out = s.replace(REGION, m => {
  const patched = m.replace(ATTR, (_, q) => `data-pr-state=${q}${state}${q}`).replace(LABEL, `>${LABELS[state]}`);
  const hasAttr = [...patched.matchAll(/data-pr-state=(\\?")([a-z]+)\1/g)].some(a => a[2] === state);
  const hasLabel = new RegExp(`>${LABELS[state]}(?=${LT})`).test(patched);
  if (!hasAttr) problems.push(`no data-pr-state set to "${state}" in ${m}`);
  if (!hasLabel) problems.push(`no "${LABELS[state]}" label in ${m}`);
  return patched;
});
if (problems.length) {
  console.error(`NOT PATCHED: ${problems.join("; ")}`);
  process.exit(3);
}
if (out !== s) fs.writeFileSync(file, out);
console.log(out === s ? "NO CHANGE" : "patched");
