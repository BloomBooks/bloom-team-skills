// Tests for the time wording in row.js, a plain browser script that the page loads with a <script>
// tag, so the test runs it in a context of its own. Run: node --test "orca-bloom-dashboard-plugin/**/*.test.mjs"
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const context = vm.createContext({});
vm.runInContext(fs.readFileSync(new URL("./row.js", import.meta.url), "utf8"), context);
const { claimAgo, claimedBy, daysAgo, drawWhenReleased, historyVerb, listNote, nameList, nightlyReviewableUrl, readinessButtonText } = context;

test("daysAgo counts calendar days in the viewer's time zone, not 24-hour spans", () => {
  const now = new Date(2026, 11, 3, 9, 0);
  const at = (day, hour) => new Date(2026, 11, day, hour, 0).toISOString();
  assert.equal(daysAgo(at(3, 1), now), "Today");
  assert.equal(daysAgo(at(2, 23), now), "Yesterday", "ten hours ago, but on the day before");
  assert.equal(daysAgo(at(2, 1), now), "Yesterday");
  assert.equal(daysAgo(at(1, 23), now), "2 days ago");
  assert.equal(daysAgo(new Date(2026, 10, 3, 12, 0).toISOString(), now), "30 days ago");
  assert.equal(daysAgo(at(4, 1), now), "Today", "a time later than now");
  assert.equal(daysAgo("", now), "");
});

test("historyVerb says what the developer did on a History line", () => {
  const did = more => ({ merged: false, approved: false, changes: false, commented: false, comments: 0, ...more });
  assert.equal(historyVerb("reviewed", did({ approved: true, merged: true })), "You approved and merged");
  assert.equal(historyVerb("reviewed", did({ merged: true })), "You merged");
  assert.equal(historyVerb("reviewed", did({ commented: true, comments: 3 })), "You commented (3)");
  assert.equal(historyVerb("reviewed", did({ commented: true, comments: 2, merged: true })), "You commented (2) and merged");
  assert.equal(historyVerb("reviewed", did({ changes: true, commented: true, comments: 4 })), "You asked for changes (4 comments)");
  assert.equal(historyVerb("reviewed", did({ approved: true, comments: 1 })), "You approved (1 comment)");
  assert.equal(historyVerb("reviewed", did({ changes: true, approved: true, merged: true })), "You asked for changes, approved and merged");
  // A line from a service that does not say what was done yet.
  assert.equal(historyVerb("reviewed", undefined), "You reviewed");
  assert.equal(historyVerb("finished", undefined), "Your PR");
  assert.equal(historyVerb("finished", did({ merged: true })), "Your PR was merged");
  assert.equal(historyVerb("finished", did({})), "Your PR went to review");
  assert.equal(historyVerb("worked", did({})), "You worked on");
  assert.equal(historyVerb("card", did({ tested: true, closed: true })), "You tested and closed");
  assert.equal(historyVerb("card", did({ commented: true, comments: 2, edited: true })), "You commented (2) and edited");
  assert.equal(historyVerb("card", did({ commented: true, comments: 1 })), "You commented");
  assert.equal(historyVerb("card", undefined), "You updated");
});

test("listNote says a list is still being read until the service has read it from GitHub", () => {
  assert.equal(listNote(null, undefined), "Still reading this list from GitHub…", "not read since the service started");
  assert.equal(listNote(undefined, undefined), "Still reading this list from GitHub…", "missing from the state");
  assert.equal(listNote([], undefined), "", "read, and empty");
  assert.equal(listNote([{ pr: "x" }], undefined), "");
  assert.match(listNote(null, "rate limited"), /^Couldn't read all of this list: rate limited\./, "a failed read gives its reason");
  assert.match(listNote([{ pr: "x" }], "rate limited"), /rate limited/);
});

test("blockingMark: 🚧 with what the PR blocks and why in its tooltip, nothing on a PR that blocks nothing", () => {
  // A stand-in for the few DOM calls that el() makes.
  const fakeDocument = { createElement: tag => ({ tag, attrs: {}, kids: [], setAttribute(k, v) { this.attrs[k] = v; }, append(k) { this.kids.push(k); } }) };
  const ctx = vm.createContext({ document: fakeDocument });
  vm.runInContext(fs.readFileSync(new URL("./row.js", import.meta.url), "utf8"), ctx);
  assert.equal(ctx.blockingMark(null), null);
  assert.equal(ctx.blockingMark([]), null);
  const mark = ctx.blockingMark([{ what: "nightly", reason: "the e2e suite fails on master without it" }]);
  assert.deepEqual(mark.kids, ["🚧"]);
  assert.equal(mark.attrs.title, "Blocks the nightly: it cannot pass without this. the e2e suite fails on master without it");
  assert.equal(ctx.blockingMark([{ what: "nightly", reason: "" }]).attrs.title, "Blocks the nightly: it cannot pass without this", "no reason given");
  assert.equal(ctx.blockingMark([{ what: "release", reason: "r" }, { what: "", reason: "" }]).attrs.title,
    "Blocks release: it cannot pass without this. r\nBlocks something: it cannot pass without this", "another kind, and one that does not say what");
});

test("nightlyReviewableUrl: a Nightly line links to Reviewable only while its fix PR still needs merging", () => {
  const pr = "https://github.com/BloomBooks/BloomDesktop/pull/9152";
  const line = kind => ({ fix: { kind, pr } });
  assert.equal(nightlyReviewableUrl(line("pr-open")), "https://reviewable.io/reviews/BloomBooks/BloomDesktop/9152");
  assert.equal(nightlyReviewableUrl(line("pr-draft")), "https://reviewable.io/reviews/BloomBooks/BloomDesktop/9152", "a draft too");
  for (const kind of ["pr-merged", "pr-closed", "pr-unknown", "none", "ready", "working", "no-pr"]) assert.equal(nightlyReviewableUrl(line(kind)), null, kind);
  assert.equal(nightlyReviewableUrl({ fix: { kind: "none", pr: null } }), null, "no PR");
  assert.equal(nightlyReviewableUrl({ fix: { kind: "pr-open", pr: "https://example.com/x" } }), null, "not a GitHub PR");
});

test("nameList joins names as words", () => {
  assert.equal(nameList(["a"]), "a");
  assert.equal(nameList(["a", "b"]), "a and b");
  assert.equal(nameList(["a", "b", "c"]), "a, b and c");
});

test("claimAgo and claimedBy say how long ago a review was claimed, in weekday hours", () => {
  assert.equal(claimAgo(20), "20 h ago");
  assert.equal(claimAgo(1), "1 h ago");
  assert.equal(claimAgo(0), "less than an hour ago");
  assert.equal(claimedBy([{ by: "hatton", hours: 20 }]), "claimed by hatton 20 h ago");
  assert.equal(claimedBy([{ by: "hatton", hours: 30 }, { by: "JohnThomson", hours: 0 }]), "claimed by hatton 30 h ago and JohnThomson less than an hour ago");
  assert.equal(claimedBy([{ by: "a", hours: 3 }, { by: "b", hours: 2 }, { by: "c", hours: 1 }]), "claimed by a 3 h ago, b 2 h ago and c 1 h ago");
  assert.equal(claimedBy([]), "");
  assert.equal(claimedBy(undefined), "");
});

test("drawWhenReleased holds a redraw while a mouse button is down, then does only the latest, after the release", () => {
  const handlers = {};
  const target = { addEventListener: (type, fn) => { handlers[type] = fn; } };
  const later = [];
  const draw = drawWhenReleased(target, f => later.push(f));
  const drawn = [];
  draw(() => drawn.push("a"));
  assert.deepEqual(drawn, ["a"], "nothing held: drawn at once");
  handlers.pointerdown();
  draw(() => drawn.push("b"));
  draw(() => drawn.push("c"));
  assert.deepEqual(drawn, ["a"], "held: the button under the pointer stays, so its click lands");
  handlers.pointerup();
  assert.deepEqual(drawn, ["a"], "the release's click is handled first");
  later.forEach(f => f());
  assert.deepEqual(drawn, ["a", "c"], "then only the latest state is drawn");
  handlers.pointerdown();
  handlers.pointercancel();
  assert.equal(later.length, 1, "a release with nothing waiting draws nothing");
});

test("drawWhenReleased: a release that the document never hears of counts once the window loses focus or the pointer moves with no button down", () => {
  const handlers = {};
  const target = { addEventListener: (type, fn) => { handlers[type] = fn; } };
  const later = [];
  const draw = drawWhenReleased(target, f => later.push(f));
  handlers.pointerdown();
  draw(() => {});
  handlers.pointermove({ buttons: 1 });
  assert.equal(later.length, 0, "still held while the button is down");
  handlers.pointermove({ buttons: 0 });
  assert.equal(later.length, 1, "released outside the window, then back over it");
  handlers.pointerdown();
  draw(() => {});
  handlers.blur();
  assert.equal(later.length, 2, "the window lost focus while held");
});

test("a release readiness button says Refresh only while a check's results show", () => {
  assert.equal(readinessButtonText({}), "Check", "never checked");
  assert.equal(readinessButtonText({ report: [] }), "Refresh", "a check that found nothing is still a result");
  assert.equal(readinessButtonText({ error: "timed out" }), "Check", "the last check failed");
  assert.equal(readinessButtonText({ report: [], running: true }), "Checking…");
});
