// Claimed reviews and their age. "Claim" under "Review up for grabs" adds the developer as a
// requested reviewer on GitHub (service.mjs, claimReview), so the PR moves to their "Yours to
// review" and leaves everyone else's "Review up for grabs". A claim that nobody answers would hold
// the PR there for good, so a claim goes stale after STALE_HOURS weekday hours with no review from
// its claimer:
//   - the claimer sees the PR at the top of "Yours to review", in the needs-you colour, and on My
//     Work under "Reviews you claimed";
//   - everyone else sees the PR back on "Review up for grabs", marked with who claimed it, and with
//     "Take over", which adds them as a reviewer too. Nothing removes the first claimer's request.
//   - the Nightly tab says who claimed a fix's PR and how long ago, stale or not.
//
// A claim is the latest request for a review from a person that the person made themselves (a
// ReviewRequestedEvent whose actor is its requested reviewer), while GitHub still lists that
// request and the person has submitted no review since. A request that the author made for a named
// person is not a claim, and never goes stale here.

/** A claim goes stale when more than this many weekday hours pass with no review from its claimer. */
export const STALE_HOURS = 18;

/** The GraphQL fields of a PullRequest that claimsOf reads. */
export const CLAIM_FIELDS = `reviewRequests(first: 20) { nodes { requestedReviewer { ... on User { login } } } }
  reviews(last: 100) { nodes { author { login } submittedAt } }
  timelineItems(itemTypes: [REVIEW_REQUESTED_EVENT], last: 50) { nodes { ... on ReviewRequestedEvent { createdAt actor { login } requestedReviewer { ... on User { login } } } } }`;

const lc = s => String(s || "").toLowerCase();

/**
 * The open claims on a PR: [{ by, at }], one for each person whom GitHub asks for a review
 * (`requested`, logins) whose latest request they made themselves (`events`: ReviewRequestedEvents
 * as GraphQL gives them, { createdAt, actor: { login }, requestedReviewer: { login } }, in any
 * order) and who has submitted no review since (`reviews`: { author: { login }, submittedAt }).
 * `by` is the login as the event spells it; `at` is when the claim was made (ISO). Oldest claim
 * first.
 */
export function openClaims({ requested = [], events = [], reviews = [] }) {
  const out = [];
  for (const who of new Set(requested.map(lc).filter(Boolean))) {
    const last = events.filter(e => lc(e?.requestedReviewer?.login) === who && e.createdAt)
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)).at(-1);
    if (!last || lc(last.actor?.login) !== who) continue;
    const at = Date.parse(last.createdAt);
    if (reviews.some(r => lc(r?.author?.login) === who && r.submittedAt && Date.parse(r.submittedAt) >= at)) continue;
    out.push({ by: last.requestedReviewer.login, at: new Date(at).toISOString() });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

/** openClaims of a PullRequest as GraphQL gives it with CLAIM_FIELDS (missing fields count as none). */
export const claimsOf = pr => openClaims({
  requested: (pr?.reviewRequests?.nodes || []).map(n => n?.requestedReviewer?.login).filter(Boolean),
  events: pr?.timelineItems?.nodes || [],
  reviews: pr?.reviews?.nodes || [],
});

/**
 * The hours from `from` to `to` (times in ms, or anything Date takes) that fall on a weekday,
 * Monday to Friday, by this machine's clock: Saturday and Sunday do not count. 0 when `to` is not
 * after `from`.
 */
export function weekdayHours(from, to) {
  const start = new Date(from).getTime(), end = new Date(to).getTime();
  if (!(end > start)) return 0;
  let ms = 0;
  const d = new Date(start);
  let day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  while (day.getTime() < end) {
    // The next midnight by the calendar, so that a day of 23 or 25 hours (summer time) counts right.
    const next = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
    if (day.getDay() % 6) ms += Math.min(end, next.getTime()) - Math.max(start, day.getTime());
    day = next;
  }
  return ms / 3_600_000;
}

/** How old a claim ({ by, at }) is at `now`: the claim with `hours` (whole weekday hours, rounded
 * down) and `stale` (more than STALE_HOURS weekday hours). */
export function claimAge(claim, now) {
  const exact = weekdayHours(Date.parse(claim.at), now);
  return { ...claim, hours: Math.floor(exact), stale: exact > STALE_HOURS };
}

/**
 * The review lists ({ reviewRequests, upForGrabs }, each a list of lines or null) as the page shows
 * them at `now`:
 *   reviewRequests  a line with claimedAt (the developer's own open claim) gets `claim` (claimAge,
 *                   by left out), and the lines whose claim is stale move to the top, each group
 *                   keeping its order.
 *   upForGrabs      a line with `claims` (the open claims of other people on its PR) stays only
 *                   when every one of them is stale, each with its age; the rest keep their place.
 * Other lists pass through.
 */
export function claimAges(lists, now) {
  let { reviewRequests, upForGrabs } = lists;
  if (reviewRequests) {
    const aged = reviewRequests.map(f => (f.claimedAt ? { ...f, claim: claimAge({ at: f.claimedAt }, now) } : f));
    reviewRequests = [...aged.filter(f => f.claim?.stale), ...aged.filter(f => !f.claim?.stale)];
  }
  if (upForGrabs) {
    upForGrabs = upForGrabs.flatMap(f => {
      if (!f.claims?.length) return [f];
      const claims = f.claims.map(c => claimAge(c, now));
      return claims.every(c => c.stale) ? [{ ...f, claims }] : [];
    });
  }
  return { ...lists, reviewRequests, upForGrabs };
}

/** The Nightly tab's lines with each line's `claims` (open claims on its fix's PR) aged at `now`. */
export const nightlyClaimAges = (lines, now) => (lines || []).map(l => (l.claims?.length ? { ...l, claims: l.claims.map(c => claimAge(c, now)) } : l));
