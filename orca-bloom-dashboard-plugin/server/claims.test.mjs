// Tests for claimed reviews and their age (claims.mjs). Run: node --test "orca-bloom-dashboard-plugin/**/*.test.mjs"
import { test } from "node:test";
import assert from "node:assert/strict";
import { claimAge, claimAges, claimsOf, nightlyClaimAges, openClaims, weekdayHours } from "./claims.mjs";

// Local times: 2026-12-07 is a Monday, 12-11 a Friday, 12-12 a Saturday, 12-14 the next Monday.
const at = (day, hour, minute = 0) => new Date(2026, 11, day, hour, minute);
const iso = (day, hour, minute = 0) => at(day, hour, minute).toISOString();

test("weekdayHours counts the hours between two times that fall Monday to Friday", () => {
  assert.equal(weekdayHours(at(7, 9), at(7, 15)), 6);
  assert.equal(weekdayHours(at(7, 9), at(8, 9)), 24, "across midnight between weekdays");
  // Friday 17:00 to Monday 09:00: 7 hours of Friday, none of the weekend, 9 of Monday.
  assert.equal(weekdayHours(at(11, 17), at(14, 9)), 16);
  assert.equal(weekdayHours(at(12, 10), at(13, 22)), 0, "all on the weekend");
  assert.equal(weekdayHours(at(13, 20), at(14, 2)), 2, "from Sunday into Monday");
  assert.equal(weekdayHours(at(7, 9), at(7, 9)), 0);
  assert.equal(weekdayHours(at(8, 9), at(7, 9)), 0, "an end before the start");
  assert.equal(weekdayHours(at(7, 0), at(14, 0)), 120, "a whole week is five days of hours");
});

test("claimAge: a claim is stale after more than 18 weekday hours", () => {
  const claim = { by: "hatton", at: iso(7, 9) };
  assert.deepEqual(claimAge(claim, at(8, 3)), { ...claim, hours: 18, stale: false }, "exactly 18 hours is not yet stale");
  assert.deepEqual(claimAge(claim, at(8, 3, 1)), { ...claim, hours: 18, stale: true });
  assert.deepEqual(claimAge(claim, at(8, 5)), { ...claim, hours: 20, stale: true });
  // Claimed on Friday afternoon: the weekend does not make it stale.
  const friday = { by: "hatton", at: iso(11, 15) };
  assert.equal(claimAge(friday, at(14, 8)).stale, false, "9 hours on Friday and 8 on Monday");
  assert.equal(claimAge(friday, at(14, 10)).stale, true, "9 hours on Friday and 10 on Monday");
});

const asked = (actor, reviewer, createdAt) => ({ createdAt, actor: { login: actor }, requestedReviewer: { login: reviewer } });
const reviewed = (who, submittedAt) => ({ author: { login: who }, submittedAt });

test("openClaims: a request that the reviewer made themselves, still requested and not reviewed since", () => {
  const events = [asked("Hatton", "Hatton", iso(7, 9))];
  assert.deepEqual(openClaims({ requested: ["Hatton"], events }), [{ by: "Hatton", at: iso(7, 9) }]);
  assert.deepEqual(openClaims({ requested: ["hatton"], events, reviews: [reviewed("hatton", iso(7, 10))] }), [], "reviewed since the claim");
  assert.deepEqual(openClaims({ requested: ["hatton"], events, reviews: [reviewed("hatton", iso(6, 10)), reviewed("JohnThomson", iso(7, 10))] }),
    [{ by: "Hatton", at: iso(7, 9) }], "a review from before the claim, or by someone else, does not answer it");
  assert.deepEqual(openClaims({ requested: [], events }), [], "GitHub no longer asks them: unclaimed");
});

test("openClaims: only self-claims count; a request that the author made for a named person is not one", () => {
  assert.deepEqual(openClaims({ requested: ["hatton"], events: [asked("JohnThomson", "hatton", iso(7, 9))] }), []);
  // The author asked again after the claim: the request is now the author's.
  assert.deepEqual(openClaims({ requested: ["hatton"], events: [asked("hatton", "hatton", iso(7, 9)), asked("JohnThomson", "hatton", iso(8, 9))] }), []);
  // Claimed again after an earlier request from the author: the claim's time is the newer one, whatever order the events come in.
  assert.deepEqual(openClaims({ requested: ["hatton"], events: [asked("hatton", "hatton", iso(8, 9)), asked("JohnThomson", "hatton", iso(7, 9))] }), [{ by: "hatton", at: iso(8, 9) }]);
});

test("openClaims: each requested person's claim, oldest first", () => {
  const events = [asked("andrew-polk", "andrew-polk", iso(9, 9)), asked("hatton", "hatton", iso(7, 9)), asked("JohnThomson", "StephenMcConnel", iso(7, 9))];
  assert.deepEqual(openClaims({ requested: ["andrew-polk", "hatton", "StephenMcConnel"], events }).map(c => c.by), ["hatton", "andrew-polk"]);
});

test("claimsOf reads a PullRequest as GraphQL gives it, and a PR without those fields has no claims", () => {
  const pr = {
    reviewRequests: { nodes: [{ requestedReviewer: { login: "hatton" } }, { requestedReviewer: {} }] },
    reviews: { nodes: [] },
    timelineItems: { nodes: [asked("hatton", "hatton", iso(7, 9)), {}] },
  };
  assert.deepEqual(claimsOf(pr), [{ by: "hatton", at: iso(7, 9) }]);
  assert.deepEqual(claimsOf({}), []);
});

test("claimAges: the developer's stale claims go to the top of Yours to review, each group in its order", () => {
  const reviewRequests = [
    { pr: "asked" },
    { pr: "fresh", claimed: true, claimedAt: iso(8, 9) },
    { pr: "stale-newer", claimed: true, claimedAt: iso(7, 8) },
    { pr: "stale-older", claimed: true, claimedAt: iso(7, 7) },
  ];
  const out = claimAges({ reviewRequests, upForGrabs: null, other: 1 }, at(8, 10));
  assert.deepEqual(out.reviewRequests.map(f => f.pr), ["stale-newer", "stale-older", "asked", "fresh"]);
  assert.deepEqual(out.reviewRequests[0].claim, { at: iso(7, 8), hours: 26, stale: true });
  assert.deepEqual(out.reviewRequests[3].claim, { at: iso(8, 9), hours: 1, stale: false });
  assert.equal(out.reviewRequests[2].claim, undefined, "a request from the author has no claim");
  assert.equal(out.upForGrabs, null);
  assert.equal(out.other, 1, "other lists pass through");
});

test("claimAges: a PR that others claimed is up for grabs again in its own place only once every claim is stale", () => {
  const upForGrabs = [
    { pr: "blocker", blocks: [{ what: "nightly" }] },
    { pr: "stale", claims: [{ by: "hatton", at: iso(7, 8) }] },
    { pr: "fresh", claims: [{ by: "hatton", at: iso(8, 9) }] },
    { pr: "one-fresh", claims: [{ by: "hatton", at: iso(7, 8) }, { by: "JohnThomson", at: iso(8, 9) }] },
    { pr: "plain" },
  ];
  const out = claimAges({ reviewRequests: null, upForGrabs }, at(8, 10));
  assert.deepEqual(out.upForGrabs.map(f => f.pr), ["blocker", "stale", "plain"]);
  assert.deepEqual(out.upForGrabs[1].claims, [{ by: "hatton", at: iso(7, 8), hours: 26, stale: true }]);
  assert.equal(out.reviewRequests, null);
});

test("nightlyClaimAges ages each line's claims, stale or not", () => {
  const lines = [{ card: "BL-1", claims: [{ by: "hatton", at: iso(8, 9) }] }, { card: "BL-2", claims: [] }];
  assert.deepEqual(nightlyClaimAges(lines, at(8, 12)), [{ card: "BL-1", claims: [{ by: "hatton", at: iso(8, 9), hours: 3, stale: false }] }, lines[1]]);
  assert.deepEqual(nightlyClaimAges(undefined, at(8, 12)), []);
});
